import { db, event, now } from '@/lib/db'
import { getMarket, pricesFor } from '@/lib/markets/universe'
import { balanceOf, equityOf, lastClosed, openPosition, positionsOf, saveNote, type Position } from '@/lib/practice/book'
import type { Side } from '@/lib/practice/math'
import { learn, noteFor, type Learned } from './learn'
import { decide } from './decide'
import { readMarket, tradeContext, type MarketRead } from './read'
import { claudeOn, callTrade } from './claude'
import { overlay, refreshMind } from './mind'
import { marketContext } from '@/lib/coingecko'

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
  const raw = learn(positionsOf(wallet, 'you', 'closed', 500))
  // Claude's strategy, written from your record, when it has one; it rewrites it in the background below.
  const learned = overlay(raw, wallet)
  const cur = agentOf(wallet)
  const status: AgentStatus = !learned.strategy ? (cur?.status === 'trading' ? 'trading' : 'learning') : cur?.status === 'learning' || !cur ? 'ready' : cur.status
  const changed = (cur?.trained_on ?? 0) !== learned.trades
  db()
    .prepare('UPDATE agents SET learned = ?, trained_on = ?, version = version + ?, status = ?, updated_at = ? WHERE wallet = ?')
    .run(JSON.stringify(learned), learned.trades, changed && learned.strategy ? 1 : 0, status, now(), wallet)
  if (cur?.status === 'learning' && status === 'ready') event(wallet, 'agent_ready', 'Your agent has a strategy from your trades. Start it to see how it does next to you.')
  refreshMind(wallet, raw, () => {
    const fresh = overlay(learn(positionsOf(wallet, 'you', 'closed', 500)), wallet)
    db().prepare('UPDATE agents SET learned = ?, version = version + 1, updated_at = ? WHERE wallet = ?').run(JSON.stringify(fresh), now(), wallet)
  })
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
    // Claude decides whether this is a setup you'd take now, from your strategy, the read and CoinGecko's
    // market context. It only ever says yes or no and why; size, stop and leverage stay your strategy's.
    let why = call.why
    if (claudeOn() && s.by === 'claude') {
      const verdict = await callTrade({
        strategy: { headline: s.headline, rules: s.lines?.map(l => l.text) ?? s.rules, sides: s.sides, entry: s.entry, withTrendOnly: s.withTrendOnly, leverage: s.leverage, stopPct: s.stopPct, targetPct: s.targetPct },
        setup: { market: m.symbol, side: call.side, found: call.why },
        read,
        coingecko: await marketContext(m.symbol),
        yourRecentTrades: positionsOf(wallet, 'agent', 'closed', 5).map(p => ({ symbol: p.symbol, side: p.side, pnl: p.pnl, how: p.reason })),
        account: { balance: balanceOf(wallet, 'agent'), openTrades: open.length },
      }).catch(() => null)
      if (!verdict?.take) {
        passed(wallet, m.symbol, verdict?.why ?? null)
        continue
      }
      why = verdict.why
    }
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
        context: (entry, eq) => ({ ...tradeContext(read, { side: call.side, leverage, margin, equity: eq, entry, stop, target }, last, now()), why }),
      })
      opened++
    } catch {
      // A stop that would sit past liquidation, or too little balance: skip this one.
    }
  }
  return opened
}

// A pass is worth telling you, but not every minute: at most one note per market an hour.
const lastPass = new Map<string, number>()
function passed(wallet: string, symbol: string, why: string | null) {
  const k = `${wallet}:${symbol}`
  if (now() - (lastPass.get(k) ?? 0) < 3600) return
  lastPass.set(k, now())
  if (why) event(wallet, 'agent_pass', `${symbol}: ${why}`)
}

/** Every agent that's trading, one tick each. */
export async function agentsTick(): Promise<number> {
  const rows = db().prepare("SELECT wallet FROM agents WHERE status = 'trading'").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) n += await agentTick(r.wallet).catch(() => 0)
  return n
}
