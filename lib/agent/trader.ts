import { db, event, now } from '@/lib/db'
import { yourLevelsFor } from './marks'
import { getMarket, pricesFor } from '@/lib/markets/universe'
import { balanceOf, equityOf, lastClosed, openPosition, positionsOf, saveNote, type Position } from '@/lib/practice/book'
import { lessonsOf } from '@/lib/live/realtrades'
import { skillsFrom } from './skills'
import { callSize } from '@/lib/live/callsize'
import type { Side } from '@/lib/practice/math'
import { learn, noteFor, type Learned } from './learn'
import { decide } from './decide'
import { readMarket, tradeContext } from './read'
import { overlay, refreshMind } from './mind'
import { debriefText, practiceCloseText, practicePlaceText, signed, step } from './steps'
import { coached, correctionValues } from './coach'
import { verdictFor } from './verdict'
import { MIN_PRACTICE_MARGIN } from './limits'
import { withInherited } from './inherit'
import { ensureProposals, expirePractice, practiceRecentlyAnswered, practiceWaiting, proposePractice } from './proposals'

/**
 * Your agent's life: it learns from every real trade you close, and as soon as it has a strategy it makes
 * calls: trades with no money on live prices, each the size its real trade would be on your Pacifica account
 * (your equity, your limits, its earned size and 3×; lib/live/callsize.ts). Its calls are its record beside yours,
 * and they are how it earns the next step (lib/agent/gates.ts): asking you first with real money, then
 * trading on its own.
 */

export type AgentStatus = 'learning' | 'ready' | 'trading' | 'asking' | 'paused'
export type AgentRow = { wallet: string; status: AgentStatus; learned: Learned | null; trained_on: number; version: number; started_at: number | null; updated_at: number }

export function agentOf(wallet: string): AgentRow | null {
  const r = db().prepare('SELECT * FROM agents WHERE wallet = ?').get(wallet) as (Omit<AgentRow, 'learned'> & { learned: string | null }) | undefined
  if (!r) return null
  return { ...r, learned: r.learned ? (JSON.parse(r.learned) as Learned) : null }
}

/** What it learned, with the six skills drawn from the same trades. */
const withSkills = (l: Learned, lessons: Position[]): Learned => ({ ...l, skills: skillsFrom(lessons, l) })

/** Re-reads every real trade you've closed (on Nacvik and on Pacifica itself) and updates what the agent knows and its strategy. */
export function relearn(wallet: string): Learned {
  const lessons = lessonsOf(wallet)
  const raw = learn(lessons)
  // Claude's strategy, written from your record, when it has one; it rewrites it in the background below.
  // A skill passed on to you, laid in while you trade by it (lib/agent/inherit.ts).
  const learned = withInherited(withSkills(overlay(raw, wallet), lessons), wallet)
  const cur = agentOf(wallet)
  const seen = new Set((cur?.learned?.mistakes ?? []).map(f => f.key))
  // Calls start on their own once there's a strategy, and never ask: asking you first is for real money.
  const on = cur?.status === 'trading' || cur?.status === 'asking'
  const status: AgentStatus = !learned.strategy ? (on ? cur.status : 'learning') : 'trading'
  const changed = (cur?.trained_on ?? 0) !== learned.trades
  db()
    .prepare('UPDATE agents SET learned = ?, trained_on = ?, version = version + ?, status = ?, started_at = CASE WHEN ? THEN COALESCE(started_at, ?) ELSE started_at END, updated_at = ? WHERE wallet = ?')
    .run(JSON.stringify(learned), learned.trades, changed && learned.strategy ? 1 : 0, status, status === 'trading' ? 1 : 0, now(), now(), wallet)
  // An inherited skill says where it came from when it is accepted (lib/agent/pass.ts), not here.
  if ((cur?.status ?? 'learning') === 'learning' && learned.strategy && !learned.inherited) {
    const id = event(wallet, 'agent_ready', 'Your agent has a strategy from your trades. It practises it now: practice money on live prices, sized like its real trades. It tells you when it’s ready.')
    step(wallet, 'practice', 'learn', 'I have a strategy from your trades. I practise it now: practice money, live prices, sized like my real trades.', { key: `e:${id}` })
  }
  // A habit it hadn't seen in your trades before: noticed once.
  if (cur?.learned) {
    for (const f of learned.mistakes) if (!seen.has(f.key)) step(wallet, 'practice', 'notice', `I noticed: ${f.title}. ${signed(f.impact)} so far.`, { key: `n:${f.key}` })
  }
  refreshMind(wallet, raw, () => {
    const again = lessonsOf(wallet)
    const fresh = withInherited(withSkills(overlay(learn(again), wallet), again), wallet)
    db().prepare('UPDATE agents SET learned = ?, version = version + 1, updated_at = ? WHERE wallet = ?').run(JSON.stringify(fresh), now(), wallet)
  })
  return learned
}

/** The calls' state, for tests and older agents: making calls, asking first (no longer offered) or paused. Waiting proposals end with a change. */
export function setAgentStatus(wallet: string, status: 'trading' | 'asking' | 'paused') {
  const cur = agentOf(wallet)
  if (!cur?.learned?.strategy) throw new Error('Your agent needs a few more of your trades first.')
  db().prepare('UPDATE agents SET status = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE wallet = ?').run(status, now(), now(), wallet)
  ensureProposals()
  db().prepare("UPDATE agent_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
  const text = { trading: 'Your agent practises your strategy: practice money, live prices.', asking: 'Your agent asks you first before each practice trade.', paused: 'Your agent’s practice is paused.' }[status]
  event(wallet, status === 'trading' ? 'agent_start' : status === 'asking' ? 'agent_ask' : 'agent_pause', text)
}

/** After any close, yours or the agent's: its note on the trade, and for yours, a fresh look at you. */
export function afterClose(p: Position) {
  const note = noteFor(p)
  saveNote(p.id, note)
  const ref = { positionId: p.id, symbol: p.symbol }
  const at = p.closed_at ?? undefined
  // A call closing is its record, not news: no notice. Real money sends its own (lib/live/real.ts).
  if (p.who === 'agent') step(p.wallet, 'practice', 'close', practiceCloseText(p), { key: `p-close:${p.id}`, at, ref, money: p.pnl })
  const debrief = debriefText(p, note)
  if (debrief) step(p.wallet, 'practice', 'debrief', debrief, { key: `p-note:${p.id}`, at, ref })
  // An old practice session's last open trade can still close at its stop; its agent learns nothing from it.
  if (p.who === 'you' && !p.wallet.startsWith('guest_')) relearn(p.wallet)
}

/**
 * One look at the market for one agent's calls. It opens at most one call per market, each the size its real
 * trade would be on your account; an older agent left asking you first proposes instead. Your rules are laid over the strategy first, Claude says yes or no
 * to each setup (remembered while the setup lasts), and the last check before a trade or a proposal shares
 * one write transaction with it, so the engine and the web app can't both act on the same market.
 */
export async function agentTick(wallet: string): Promise<number> {
  const a = agentOf(wallet)
  const learnedStrategy = a?.learned?.strategy
  if (!a || a.status === 'paused' || a.status === 'learning' || !learnedStrategy) return 0
  const asking = a.status === 'asking'
  const { strategy: s, maxMarginUsd, rules } = coached(wallet, learnedStrategy, 'practice')
  expirePractice(wallet)
  const open = positionsOf(wallet, 'agent', 'open')
  const today = Math.floor(now() / 86_400) * 86_400
  const opensToday = (db().prepare("SELECT COUNT(*) AS n FROM positions WHERE wallet = ? AND who = 'agent' AND opened_at >= ?").get(wallet, today) as { n: number }).n
  const waiting = practiceWaiting(wallet)
  if (opensToday + waiting.length >= s.maxPerDay) return 0
  const last = lastClosed(wallet, 'agent')
  if (last && last.pnl < 0 && now() - last.closedAt < s.cooldownMin * 60) return 0
  let acted = 0
  // Calls only where its real trades go: Pacifica's markets.
  for (const m of s.markets.filter(x => x.id.startsWith('pac-'))) {
    if (open.some(p => p.market_id === m.id) || waiting.includes(m.id)) continue
    if (opensToday + waiting.length + acted >= s.maxPerDay) break
    if (asking && practiceRecentlyAnswered(wallet, m.id)) continue
    const market = await getMarket(m.id)
    if (!market?.price) continue
    // Its read of the market, with your marks there as the levels it trades at first.
    const read = await readMarket(m.id, market.price, yourLevelsFor(wallet, m.symbol, market.price))
    if (!read) continue
    const call = decide(s, read)
    if (!call) continue
    readStep(wallet, 'practice', m.symbol, call.side, call.why)
    // A call is the real trade it would place on your account now (lib/live/callsize.ts), sized before Claude
    // is asked. A setup it couldn't take for real says why, once per setup each half hour, and asks Claude
    // nothing; the key is the one its real trades use, so the same reason is one step.
    const symbol = m.id.slice(4)
    const size = await callSize(wallet, { symbol, marginPct: s.marginPct, leverage: s.leverage, stopPct: s.stopPct, maxMarginUsd })
    if (!size) continue
    if ('why' in size) {
      step(wallet, 'practice', 'propose', `I passed on ${m.symbol}: ${size.why}`, { skipped: true, key: `nosize:${symbol}:${call.side}:${Math.floor(now() / 1800)}`, ref: { symbol: m.symbol } })
      continue
    }
    // Claude decides whether this is a setup you'd take now, from your strategy, your rules, the read and
    // CoinGecko's context. It only says yes or no and why; size, stop and leverage stay the strategy's.
    const verdict = await verdictFor({
      wallet,
      account: 'practice',
      marketId: m.id,
      symbol: m.symbol,
      side: call.side,
      found: call.why,
      strategy: s,
      rules,
      read,
      mark: market.price,
      recentTrades: positionsOf(wallet, 'agent', 'closed', 5).map(p => ({ symbol: p.symbol, side: p.side, pnl: p.pnl, how: p.reason })),
      money: { openCalls: open.length, thisCall: { marginUsd: size.marginUsd, leverage: size.leverage, sizedAs: 'its real trade on your account now' } },
    })
    if (!verdict) continue
    if (!verdict.take) {
      if (verdict.fresh) passed(wallet, 'practice', m.symbol, verdict.why)
      continue
    }
    const { why, by } = verdict
    const prices = await pricesFor(open.map(p => p.market_id))
    const { equity } = equityOf(wallet, 'agent', prices)
    const balance = balanceOf(wallet, 'agent')
    const { marginUsd: margin, leverage } = size
    if (margin < MIN_PRACTICE_MARGIN || margin > balance * 0.98) continue
    const mark = market.price
    const stop = call.side === 'long' ? mark * (1 - s.stopPct) : mark * (1 + s.stopPct)
    const target = call.side === 'long' ? mark * (1 + s.targetPct) : mark * (1 - s.targetPct)
    // Anything opened or proposed for this market since the look began (the web app's first look, say) wins.
    const taken = () => (db().prepare("SELECT 1 FROM positions WHERE wallet = ? AND who = 'agent' AND market_id = ? AND status = 'open' LIMIT 1").get(wallet, m.id) ? `Your agent’s ${m.symbol} trade is already open.` : null)
    if (asking) {
      const { size: sizeRule, leverage: leverageRule } = correctionValues(wallet)
      const id = proposePractice({ wallet, market, side: call.side, marginUsd: Math.floor(margin * 100) / 100, leverage, mark, stop, target, why, by, read, balance, sizeRule, leverageRule })
      if (id != null) acted++
      continue
    }
    try {
      const p = await openPosition({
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
        context: (entry, eq) => ({ ...tradeContext(read, { side: call.side, leverage, margin, equity: eq, entry, stop, target }, last, now()), why, by }),
        guard: () => taken() ?? (practiceWaiting(wallet).includes(m.id) ? `Your agent is already asking you about ${m.symbol}.` : null),
      })
      step(wallet, 'practice', 'place', practicePlaceText(p, why), { key: `p-open:${p.id}`, at: p.opened_at, ref: { positionId: p.id, symbol: p.symbol }, by })
      acted++
    } catch {
      // A stop that would sit past liquidation, too little balance, or this market taken a moment ago: skip it.
    }
  }
  return acted
}

// Each fresh no is a step (a verdict stands half an hour, so that's at most twice an hour per market). The
// older event feed gets one an hour, and a step that has its event shares the event's key, so the log's
// fill-in never writes it twice.
const lastPass = new Map<string, number>()
export function passed(wallet: string, account: 'practice' | 'real', symbol: string, why: string) {
  const text = `I passed on ${symbol}: ${why}`
  const data = { skipped: true, by: 'claude' as const, ref: { symbol } }
  const k = `${wallet}:${symbol}`
  if (account !== 'practice' || now() - (lastPass.get(k) ?? 0) < 3600) return step(wallet, account, 'propose', text, data)
  lastPass.set(k, now())
  if (lastPass.size > 20_000) lastPass.clear()
  const id = event(wallet, 'agent_pass', `${symbol}: ${why}`)
  step(wallet, account, 'propose', text, { ...data, key: `e:${id}` })
}

// A setup it found, logged once while it lasts (the same market and side within half an hour is the same setup).
const lastRead = new Map<string, number>()
export function readStep(wallet: string, account: 'practice' | 'real', symbol: string, side: Side, why: string) {
  const k = `${account}:${wallet}:${symbol}:${side}`
  if (now() - (lastRead.get(k) ?? 0) < 1800) return
  lastRead.set(k, now())
  if (lastRead.size > 20_000) lastRead.clear()
  step(wallet, account, 'read', `I read ${symbol}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`, { ref: { symbol } })
}

/** Every agent with a strategy, one look each for its calls. */
export async function agentsTick(): Promise<number> {
  expirePractice()
  // Agents from before calls started on their own (ready to start, paused, or asking you first about calls)
  // make calls now. Asking you first is for real money (lib/live/real.ts).
  // An old practice session (a guest) has no wallet to learn from or trade for, so its agent stays still:
  // no calls, and none of Claude's day spent on it.
  db()
    .prepare("UPDATE agents SET status = 'trading', started_at = COALESCE(started_at, ?), updated_at = ? WHERE status IN ('ready', 'paused', 'asking') AND json_extract(learned, '$.strategy') IS NOT NULL AND substr(wallet, 1, 6) != 'guest_'")
    .run(now(), now())
  const rows = db().prepare("SELECT wallet FROM agents WHERE status IN ('trading', 'asking') AND substr(wallet, 1, 6) != 'guest_'").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) n += await agentTick(r.wallet).catch(() => 0)
  return n
}
