import { db, event, now } from '@/lib/db'
import { getMarket, pricesFor } from '@/lib/markets/universe'
import { balanceOf, equityOf, lastClosed, openPosition, positionsOf, saveNote, type Position } from '@/lib/practice/book'
import type { Side } from '@/lib/practice/math'
import { learn, noteFor, type Learned, type Strategy } from './learn'
import { readMarket, tradeContext, type MarketRead } from './read'

/**
 * Your agent's life: it learns from every trade you close, and once you start it, it trades your
 * strategy with its own practice USDC, next to you, so you can see whether it trades you better
 * than you do before any real money is involved.
 */

export type AgentStatus = 'learning' | 'ready' | 'trading' | 'paused'
export type AgentRow = { wallet: string; status: AgentStatus; learned: Learned | null; trained_on: number; version: number; started_at: number | null; updated_at: number }

export function agentOf(wallet: string): AgentRow | null {
  const r = db().prepare('SELECT * FROM agents WHERE wallet = ?').get(wallet) as (Omit<AgentRow, 'learned'> & { learned: string | null }) | undefined
  if (!r) return null
  return { ...r, learned: r.learned ? (JSON.parse(r.learned) as Learned) : null }
}

/** Re-reads every trade you've closed and updates what the agent knows and its strategy. */
export function relearn(wallet: string): Learned {
  const learned = learn(positionsOf(wallet, 'you', 'closed', 500))
  const cur = agentOf(wallet)
  const status: AgentStatus = !learned.strategy ? (cur?.status === 'trading' ? 'trading' : 'learning') : cur?.status === 'learning' || !cur ? 'ready' : cur.status
  const changed = (cur?.trained_on ?? 0) !== learned.trades
  db()
    .prepare('UPDATE agents SET learned = ?, trained_on = ?, version = version + ?, status = ?, updated_at = ? WHERE wallet = ?')
    .run(JSON.stringify(learned), learned.trades, changed && learned.strategy ? 1 : 0, status, now(), wallet)
  if (cur?.status === 'learning' && status === 'ready') event(wallet, 'agent_ready', 'Your agent has a strategy from your trades. Start it to see how it does next to you.')
  return learned
}

export function setAgentStatus(wallet: string, status: 'trading' | 'paused') {
  const cur = agentOf(wallet)
  if (!cur?.learned?.strategy) throw new Error('Your agent needs a few more of your trades first.')
  db().prepare('UPDATE agents SET status = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE wallet = ?').run(status, now(), now(), wallet)
  event(wallet, status === 'trading' ? 'agent_start' : 'agent_pause', status === 'trading' ? 'Your agent started trading your strategy with its practice USDC.' : 'You paused your agent.')
}

/** After any close, yours or the agent's: its note on the trade, and for yours, a fresh look at you. */
export function afterClose(p: Position) {
  saveNote(p.id, noteFor(p))
  if (p.who === 'you') relearn(p.wallet)
}

/** Which way the strategy would trade this market now, with the reason in words; null to wait. */
export function decide(s: Strategy, r: MarketRead): { side: Side; why: string } | null {
  // It acts on moments, not states: a candle that just bounced off a level, or a pullback that just held.
  for (const side of s.sides) {
    const trendOk = !s.withTrendOnly || r.trend === (side === 'long' ? 'up' : 'down')
    if (!trendOk) continue
    const move = r.move1h ?? 0
    if (side === 'long' ? move > s.maxMove1h : move < -s.maxMove1h) continue
    const rsi = r.rsi15m ?? 50
    if (s.entry === 'level') {
      if (side === 'long' && r.bouncedSupport && rsi < 45 && r.support)
        return { side, why: `Price dipped to ${fmt(r.support)}, a level it bounced off before, and closed back above it${r.trend === 'up' ? ', with the 1-hour trend up' : ''}.` }
      if (side === 'short' && r.rejectedResistance && rsi > 55 && r.resistance)
        return { side, why: `Price rose to ${fmt(r.resistance)}, a level it turned down from before, and closed back below it${r.trend === 'down' ? ', with the 1-hour trend down' : ''}.` }
    } else {
      if (side === 'long' && r.heldPullbackUp && rsi < 60) return { side, why: 'The 1-hour trend is up, and price dipped to its recent average and held.' }
      if (side === 'short' && r.heldPullbackDown && rsi > 40) return { side, why: 'The 1-hour trend is down, and price bounced up to its recent average and turned down.' }
    }
  }
  return null
}

const fmt = (p: number) => (p >= 1 ? `$${p.toFixed(p >= 100 ? 2 : 3)}` : `$${Number(p.toPrecision(4))}`)

/** One look at the market for one agent: opens at most one new trade per market, inside its limits. */
export async function agentTick(wallet: string): Promise<number> {
  const a = agentOf(wallet)
  const s = a?.learned?.strategy
  if (!a || a.status !== 'trading' || !s) return 0
  const open = positionsOf(wallet, 'agent', 'open')
  const today = Math.floor(now() / 86_400) * 86_400
  const opensToday = (db().prepare("SELECT COUNT(*) AS n FROM positions WHERE wallet = ? AND who = 'agent' AND opened_at >= ?").get(wallet, today) as { n: number }).n
  if (opensToday >= s.maxPerDay) return 0
  const last = lastClosed(wallet, 'agent')
  if (last && last.pnl < 0 && now() - last.closedAt < s.cooldownMin * 60) return 0
  let opened = 0
  for (const m of s.markets) {
    if (open.some(p => p.market_id === m.id)) continue
    if (opensToday + opened >= s.maxPerDay) break
    const market = await getMarket(m.id)
    if (!market?.price) continue
    const read = await readMarket(m.id, market.price)
    if (!read) continue
    const call = decide(s, read)
    if (!call) continue
    const prices = await pricesFor(open.map(p => p.market_id))
    const { equity } = equityOf(wallet, 'agent', prices)
    const margin = Math.min(balanceOf(wallet, 'agent') * 0.98, equity * s.marginPct)
    if (margin < 1) continue
    const leverage = Math.max(1, Math.min(s.leverage, market.maxLeverage))
    const mark = market.price
    const stop = call.side === 'long' ? mark * (1 - s.stopPct) : mark * (1 + s.stopPct)
    const target = call.side === 'long' ? mark * (1 + s.targetPct) : mark * (1 - s.targetPct)
    try {
      await openPosition({
        wallet,
        who: 'agent',
        market,
        side: call.side,
        margin,
        leverage,
        stop,
        target,
        mark,
        equity,
        context: (entry, eq) => ({ ...tradeContext(read, { side: call.side, leverage, margin, equity: eq, entry, stop, target }, last, now()), why: call.why }),
      })
      opened++
    } catch {
      // A stop that would sit past liquidation, or too little balance: skip this one.
    }
  }
  return opened
}

/** Every agent that's trading, one tick each. */
export async function agentsTick(): Promise<number> {
  const rows = db().prepare("SELECT wallet FROM agents WHERE status = 'trading'").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) n += await agentTick(r.wallet).catch(() => 0)
  return n
}
