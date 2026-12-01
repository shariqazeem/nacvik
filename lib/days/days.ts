import crypto from 'node:crypto'
import { db, now } from '@/lib/db'
import type { Candle } from '@/lib/markets/types'
import { liquidationPrice, PERP_SLIPPAGE } from '@/lib/practice/math'
import { leverageLine, markPnl, runSession, sessionState, type Decision, type ReplayOrder, type ReplayTrade } from '@/lib/replay/engine'
import { readAt, runAgentOnDay } from '@/lib/replay/agent'
import { tradeContext, type TradeContext } from '@/lib/agent/read'
import type { Strategy } from '@/lib/agent/learn'
import { agentOf, relearn } from '@/lib/agent/trader'
import { dayVerdict, examVerdict, pickFive, type CatalogDay, type DayKind } from '@/lib/graduation/five'
import { CURVE, curveOf, type CurveTrade } from '@/lib/graduation/curve'
import { cleanCheck, type TradeFacts } from '@/lib/graduation/rules'
import { positionsOf, type Position } from '@/lib/practice/book'
import { cleanDraft, type Draft, type RawDraft } from '@/lib/practice/draft'
import { dayRuns, dayTradeToPosition, type DayTrade } from './positions'
import { EVENTS } from './events'
import { dailyIdFor } from './daily'
import { noteFor, type Note } from '@/lib/agent/learn'

/**
 * Hard Days: a real past day, played blind. It's shown one candle at a time, and every decision is
 * stored at the candle it was made on before the next candle is sent, so no one can trade a candle
 * they've already seen. When the day ends the server plays your decisions on the real prices, your agent
 * sits the same day, and the coin and the date are revealed.
 */

export const START_BALANCE = 1_000
/** Hours shown before the day starts, so you can see where price came from. */
export const CONTEXT = 24

export type Mode = 'free' | 'daily' | 'exam'

export class DayError extends Error {}

type DayRow = { id: string; coin: string; symbol: string; name: string; kind: DayKind; start_ts: number; end_ts: number; hours_per_candle: number; max_leverage: number; warmup: number; candles: string; source: string; move: number }
export type Day = Omit<DayRow, 'candles'> & { candles: Candle[] }
type RunRow = { id: number; wallet: string; day_id: string; who: 'you' | 'agent'; mode: Mode; exam_id: number | null; at: number; decisions: string; result: string | null; created_at: number; finished_at: number | null }
type ExamRow = { id: number; wallet: string; day_ids: string; strategy: string | null; verdict: string | null; agent_verdict: string | null; created_at: number; finished_at: number | null }

/** A decision as stored: the engine's, plus the reason you gave and how you wrote the trade. */
type Stored = Decision & { because?: Draft['because']; draft?: Draft | null }

export type Act =
  | { kind: 'open'; side: 'long' | 'short'; leverage: number; margin: number; stopPct?: number | null; targetPct?: number | null; draft?: RawDraft }
  | { kind: 'close' }
  | { kind: 'wait' }

// ---- Days ---------------------------------------------------------------------------------------

export function getDay(id: string): Day | null {
  const r = db().prepare('SELECT * FROM days WHERE id = ?').get(id) as DayRow | undefined
  return r ? { ...r, candles: JSON.parse(r.candles) as Candle[] } : null
}

/** Every day there is, except today's mover: that one is everyone's daily until midnight. */
export function catalog(): CatalogDay[] {
  const today = dailyIdFor()
  return (db().prepare('SELECT id, kind FROM days WHERE id != ? ORDER BY id').all(today) as CatalogDay[]).map(d => ({ id: d.id, kind: d.kind }))
}

const getRun = (id: number) => (db().prepare('SELECT * FROM day_runs WHERE id = ?').get(id) as RunRow | undefined) ?? null
const len = (d: Day) => d.candles.length - d.warmup
/** Candle index in the stored candles, from an index counted from the day's open (-1 is the open). */
const abs = (d: Day, at: number) => d.warmup + at
const rel = (d: Day, i: number) => i - d.warmup
const sessionOpts = (d: Day) => ({ start: d.warmup - 1, balance: START_BALANCE, maxLeverage: d.max_leverage, hoursPerCandle: d.hours_per_candle })
/** The price at the open, the moment of your first decision. */
const openPrice = (d: Day) => d.candles[d.warmup - 1].c
const r4 = (x: number) => Math.round(x * 1e4) / 1e4
/** Blind prices: the day opens at 100, so no price level gives the coin away. */
const blindScale = (d: Day) => {
  const base = openPrice(d)
  return (x: number) => r4((x / base) * 100)
}
const sec = (ms: number) => Math.floor(ms / 1000)

/** Days you've been shown (played or started), so a blind day stays blind. */
export function seenBy(wallet: string): Set<string> {
  return new Set((db().prepare("SELECT DISTINCT day_id FROM day_runs WHERE wallet = ? AND who = 'you'").all(wallet) as { day_id: string }[]).map(r => r.day_id))
}

const playedAny = (wallet: string) => Boolean(db().prepare("SELECT 1 FROM day_runs WHERE wallet = ? AND who = 'you' AND finished_at IS NOT NULL").get(wallet))

/** Your first Hard Day: the worst day SOL ever had (the FTX collapse), else BTC's or ETH's, unseen. */
function firstDay(seen: Set<string>): string | null {
  return (
    ['solana', 'bitcoin', 'ethereum']
      .map(c => (db().prepare("SELECT id FROM days WHERE coin = ? AND kind = 'crash' ORDER BY move ASC LIMIT 1").get(c) as { id: string } | undefined)?.id)
      .find((x): x is string => x != null && !seen.has(x)) ?? null
  )
}

function freeDay(seen: Set<string>, kind: DayKind | null): string | null {
  const pool = catalog().filter(d => !seen.has(d.id) && (kind == null || d.kind === kind))
  return pool.length ? pool[crypto.randomInt(pool.length)].id : null
}

/**
 * Today's Hard Day: the same one for everyone, all day (UTC). Yesterday's biggest mover on CoinGecko
 * when the engine has fetched it (lib/days/daily.ts); otherwise a catalogue day, two days in three a crash.
 */
export function dailyId(date = new Date()): string | null {
  const mover = dailyIdFor(date)
  if (db().prepare('SELECT 1 FROM days WHERE id = ?').get(mover)) return mover
  const all = catalog().filter(d => !d.id.startsWith('daily-'))
  if (!all.length) return null
  const n = Math.floor(date.getTime() / 86_400_000)
  const crashes = all.filter(d => d.kind === 'crash')
  const pool = n % 3 === 2 || !crashes.length ? all : crashes
  return pool[(n * 7919) % pool.length].id
}

const startOfDay = () => Math.floor(now() / 86_400) * 86_400

// ---- Playing ------------------------------------------------------------------------------------

function insertRun(wallet: string, dayId: string, mode: Mode, examId: number | null): RunRow {
  const r = db().prepare("INSERT INTO day_runs (wallet, day_id, who, mode, exam_id, at, decisions, created_at) VALUES (?, ?, 'you', ?, ?, -1, '[]', ?)").run(wallet, dayId, mode, examId, now())
  return getRun(Number(r.lastInsertRowid))!
}

/**
 * Starts a Hard Day, or picks up the one you left. `free`: your first is one of the worst days in SOL,
 * BTC or ETH, then any day you haven't seen (of a kind, if you ask). `daily`: everyone's day today.
 * `exam`: the next day of your Five.
 */
export function startPlay(wallet: string, mode: Mode, kind: DayKind | null = null) {
  const d = db()
  if (mode === 'exam') {
    const e = openExam(wallet)
    if (!e) throw new DayError('Start the Five first.')
    const playing = d.prepare("SELECT * FROM day_runs WHERE wallet = ? AND who = 'you' AND exam_id = ? AND finished_at IS NULL").get(wallet, e.id) as RunRow | undefined
    if (playing) return viewOf(playing)
    const done = new Set((d.prepare("SELECT day_id FROM day_runs WHERE exam_id = ? AND who = 'you' AND finished_at IS NOT NULL").all(e.id) as { day_id: string }[]).map(r => r.day_id))
    const next = (JSON.parse(e.day_ids) as string[]).find(id => !done.has(id))
    if (!next) throw new DayError('You’ve played all five.')
    return viewOf(insertRun(wallet, next, 'exam', e.id))
  }
  const playing = d.prepare("SELECT * FROM day_runs WHERE wallet = ? AND who = 'you' AND mode = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1").get(wallet, mode) as RunRow | undefined
  if (playing) return viewOf(playing)
  if (mode === 'daily') {
    const id = dailyId()
    if (!id) throw new DayError('There are no Hard Days yet.')
    const played = d.prepare("SELECT * FROM day_runs WHERE wallet = ? AND who = 'you' AND mode = 'daily' AND day_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 1").get(wallet, id, startOfDay()) as RunRow | undefined
    return viewOf(played ?? insertRun(wallet, id, 'daily', null))
  }
  const seen = seenBy(wallet)
  const id = (kind == null && !playedAny(wallet) ? firstDay(seen) : null) ?? freeDay(seen, kind)
  if (!id) throw new DayError(kind ? `You’ve played every ${kind} day there is so far. More are on the way.` : 'You’ve played every Hard Day there is so far. More are on the way.')
  return viewOf(insertRun(wallet, id, 'free', null))
}

function cleanOrder(a: Extract<Act, { kind: 'open' }>, day: Day, balance: number, price: number): ReplayOrder {
  const side = a.side === 'long' || a.side === 'short' ? a.side : null
  const leverage = Math.round(Number(a.leverage))
  const margin = Math.floor(Number(a.margin) * 100) / 100
  const stopPct = a.stopPct == null ? null : Number(a.stopPct)
  const targetPct = a.targetPct == null ? null : Number(a.targetPct)
  if (!side) throw new DayError('Pick long or short.')
  if (!(leverage >= 1 && leverage <= day.max_leverage)) throw new DayError(`Leverage here goes from 1× to ${day.max_leverage}×.`)
  if (!(margin >= 1)) throw new DayError('Put in at least $1.')
  if (margin > balance + 1e-9) throw new DayError(`You have $${balance.toFixed(2)} on this day.`)
  if (stopPct != null && !(stopPct >= 0.001 && stopPct <= 0.5)) throw new DayError('Set the stop loss between 0.1% and 50% away.')
  if (targetPct != null && !(targetPct >= 0.001 && targetPct <= 5)) throw new DayError('Set the take profit between 0.1% and 500% away.')
  if (stopPct != null) {
    const entry = side === 'long' ? price * (1 + PERP_SLIPPAGE) : price * (1 - PERP_SLIPPAGE)
    const liqPct = Math.abs(entry - liquidationPrice(entry, side, leverage, day.max_leverage)) / entry
    if (stopPct >= liqPct) throw new DayError(`At ${leverage}× you’re liquidated ${(liqPct * 100).toFixed(1)}% away, so the stop has to be closer than that.`)
  }
  return { side, leverage, margin, stopPct, targetPct }
}

/**
 * One step of a day: your decision (if any) at the candle you're looking at, then the next `n` candles
 * (0 to stay put). Reaching the last candle ends the day.
 */
export function stepPlay(wallet: string, id: number, act: Act | null, n: number) {
  const run = getRun(id)
  if (!run || run.wallet !== wallet || run.who !== 'you') throw new DayError('That day isn’t yours.')
  const day = getDay(run.day_id)
  if (!day) throw new DayError('That day is gone.')
  if (run.finished_at != null) return viewOf(run, day)
  const decisions = JSON.parse(run.decisions) as Stored[]
  const at = abs(day, run.at)
  if (act) {
    const st = sessionState(day.candles.slice(0, at + 1), decisions, sessionOpts(day))
    if (act.kind === 'open') {
      if (st.open) throw new DayError('You already have a trade open. Close it first.')
      const draft = cleanDraft(act.draft)
      decisions.push({ at, kind: 'open', order: cleanOrder(act, day, st.balance, day.candles[at].c), because: draft?.because ?? null, draft })
    } else if (act.kind === 'close') {
      if (!st.open) throw new DayError('There’s no trade open to close.')
      decisions.push({ at, kind: 'close' })
    } else if (act.kind === 'wait') {
      if (!decisions.some(x => x.at === at && x.kind === 'wait')) decisions.push({ at, kind: 'wait' })
    } else throw new DayError('Unknown move.')
  }
  const last = len(day) - 1
  const step = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1
  const next = Math.min(last, run.at + step)
  const changed = db().prepare('UPDATE day_runs SET at = ?, decisions = ? WHERE id = ? AND at = ? AND finished_at IS NULL').run(next, JSON.stringify(decisions), id, run.at).changes
  if (!changed) return viewOf(getRun(id)!, day)
  const cur: RunRow = { ...run, at: next, decisions: JSON.stringify(decisions) }
  return next >= last ? finishRun(cur, day) : viewOf(cur, day)
}

// ---- What a day looks like to the player --------------------------------------------------------

type Scale = (x: number) => number

function tradeView(t: ReplayTrade, day: Day, sc: Scale, mark: number | null = null) {
  return {
    side: t.side,
    leverage: t.leverage,
    margin: t.margin,
    entry: sc(t.entry),
    liq: sc(t.liq),
    stop: t.stop != null ? sc(t.stop) : null,
    target: t.target != null ? sc(t.target) : null,
    openAt: rel(day, t.openAt),
    closedAt: t.closedAt != null ? rel(day, t.closedAt) : null,
    exit: t.exit != null ? sc(t.exit) : null,
    reason: t.reason,
    pnl: t.closedAt != null ? (t.pnl ?? 0) : (mark ?? 0),
    fees: t.fees,
    funding: t.funding,
  }
}

export type Line = ReturnType<typeof lineOf>

function lineOf(day: Day, from: number, side: 'long' | 'short') {
  const l = leverageLine(day.candles, from, side, day.max_leverage)
  return {
    side,
    entry: l.entry,
    worstPct: l.worstPct,
    worstAt: rel(day, l.worstAt),
    survived: l.survived,
    liquidatedAt: l.liquidatedAt,
    liquidatedWhen: l.liquidatedWhen != null ? rel(day, l.liquidatedWhen) : null,
    breachAt: Object.fromEntries(Object.entries(l.breachAt).map(([k, v]) => [k, rel(day, v)])) as Record<string, number>,
  }
}

/** The reveal: the coin, the dates, what the day did, and what a long or a short from the open went through. */
function revealOf(day: Day) {
  const d = day.candles.slice(day.warmup)
  return {
    coin: day.coin,
    symbol: day.symbol,
    name: day.name,
    kind: day.kind,
    openTs: sec(day.candles[day.warmup - 1].ts),
    closeTs: sec(d[d.length - 1].ts),
    open: openPrice(day),
    close: d[d.length - 1].c,
    low: Math.min(...d.map(c => c.l)),
    high: Math.max(...d.map(c => c.h)),
    move: day.move,
    event: EVENTS[day.id] ?? (day.id.startsWith('daily-') ? `The biggest mover in CoinGecko’s top 1,000 coins that day.` : null),
    long: lineOf(day, day.warmup - 1, 'long'),
    short: lineOf(day, day.warmup - 1, 'short'),
    candles: day.candles.slice(day.warmup - CONTEXT).map(c => ({ ts: sec(c.ts), o: c.o, h: c.h, l: c.l, c: c.c })),
    source: day.source,
  }
}

function examDay(run: RunRow): { id: number; n: number } | null {
  if (run.exam_id == null) return null
  const e = db().prepare('SELECT day_ids FROM exams WHERE id = ?').get(run.exam_id) as { day_ids: string } | undefined
  return e ? { id: run.exam_id, n: (JSON.parse(e.day_ids) as string[]).indexOf(run.day_id) + 1 } : null
}

export type DayView = ReturnType<typeof viewOf>

function viewOf(run: RunRow, day: Day = getDay(run.day_id)!) {
  const sc = blindScale(day)
  const done = run.finished_at != null
  const upto = done ? day.candles.length : abs(day, run.at) + 1
  const decisions = JSON.parse(run.decisions) as Stored[]
  const st = sessionState(day.candles.slice(0, upto), decisions, sessionOpts(day))
  const view = {
    id: run.id,
    mode: run.mode,
    exam: examDay(run),
    hours: len(day),
    at: done ? len(day) - 1 : run.at,
    before: CONTEXT,
    hoursPerCandle: day.hours_per_candle,
    maxLeverage: day.max_leverage,
    balance: START_BALANCE,
    /** Blind candles: the hours before the open, then the day up to the candle you're on. */
    candles: day.candles.slice(day.warmup - CONTEXT, upto).map(c => ({ o: sc(c.o), h: sc(c.h), l: sc(c.l), c: sc(c.c) })),
    decisions: decisions.map(x => ({ at: rel(day, x.at), kind: x.kind })),
    state: {
      balance: st.balance,
      equity: st.equity[st.equity.length - 1] ?? START_BALANCE,
      open: st.open && !done ? tradeView(st.open, day, sc, markPnl(st.open, day.candles, upto - 1)) : null,
      closed: st.trades.map(t => tradeView(t, day, sc)),
      waits: st.waits.length,
    },
    done,
  }
  if (!done || !run.result) return { ...view, result: null, reveal: null }
  return { ...view, result: completeResult(JSON.parse(run.result) as DayResult, day), reveal: revealOf(day) }
}

// ---- When a day ends ----------------------------------------------------------------------------

/** Trades with the market read at the moment each was taken: what your agent learns from. */
function withContext(day: Day, trades: ReplayTrade[], decisions: Stored[]): DayTrade[] {
  const hpc = day.hours_per_candle
  const out: DayTrade[] = []
  let balance = START_BALANCE
  let prev: { closedAt: number; pnl: number; margin: number } | null = null
  for (const t of trades) {
    const made = decisions.find(x => x.kind === 'open' && x.at === t.openAt)
    const openTs = sec(day.candles[t.openAt].ts)
    const closeTs = t.closedAt != null ? sec(day.candles[t.closedAt].ts) : null
    const span = day.candles.slice(t.openAt + 1, (t.closedAt ?? t.openAt) + 1)
    const ctx: TradeContext = tradeContext(readAt(day.candles, t.openAt, hpc), { side: t.side, leverage: t.leverage, margin: t.margin, equity: balance, entry: t.entry, stop: t.stop, target: t.target }, prev, openTs)
    out.push({
      side: t.side,
      leverage: t.leverage,
      margin: t.margin,
      size: t.size,
      qty: t.qty,
      entry: t.entry,
      liq: t.liq,
      stop: t.stop,
      target: t.target,
      stopPct: t.stopPct,
      targetPct: t.targetPct,
      exit: t.exit,
      reason: t.reason,
      fees: t.fees,
      funding: t.funding,
      pnl: t.pnl ?? 0,
      openAt: rel(day, t.openAt),
      closedAt: t.closedAt != null ? rel(day, t.closedAt) : null,
      openTs,
      closeTs,
      hi: Math.max(t.entry, ...span.map(c => c.h)),
      lo: Math.min(t.entry, ...span.map(c => c.l)),
      because: made?.because ?? null,
      draft: made?.draft ?? null,
      ctx,
      line: lineOf(day, t.openAt, t.side),
    })
    balance += t.pnl ?? 0
    prev = { closedAt: closeTs ?? openTs, pnl: t.pnl ?? 0, margin: t.margin }
  }
  return out
}

export const dayFacts = (t: DayTrade): TradeFacts => ({
  stopPct: t.stopPct,
  riskPct: t.ctx.riskPct,
  leverage: t.leverage,
  chased: t.ctx.chased,
  lastResult: t.ctx.lastResult,
  sinceLastMin: t.ctx.sinceLastMin,
  sizeVsLast: t.ctx.sizeVsLast,
  liquidated: t.reason === 'liquidated',
})

/**
 * The same trade at every leverage, held to the end of the day with no stop: which ones survive, what
 * each made or lost, and when the others were liquidated. Played by the same engine as your own trades.
 */
function lanesOf(day: Day, from: number, side: 'long' | 'short', margin: number, own: number | null) {
  const levs = [...new Set([...[1, 2, 3, 5, 10, 20].filter(l => l <= day.max_leverage), ...(own != null ? [own] : [])])].sort((a, b) => a - b)
  const rows = levs.map(lev => {
    const t = runSession(day.candles, [{ at: from, kind: 'open', order: { side, leverage: lev, margin, stopPct: null, targetPct: null } }], sessionOpts(day)).trades[0]
    const liquidated = t?.reason === 'liquidated'
    return { lev, pnl: t?.pnl ?? 0, liquidated, when: liquidated && t.closedAt != null ? rel(day, t.closedAt) : null, whenTs: liquidated && t.closedAt != null ? sec(day.candles[t.closedAt].ts) : null }
  })
  return { side, from: rel(day, from), margin, own, rows }
}
export type Lanes = ReturnType<typeof lanesOf>

/** A finished day's result with anything added since it was played filled in from the real candles. */
export function completeResult(res: DayResult, day: Day): DayResult {
  if (!res.lanes) {
    const t = res.trades[0]
    res.lanes = t ? lanesOf(day, abs(day, t.openAt), t.side, t.margin, t.leverage) : lanesOf(day, day.warmup - 1, day.kind === 'pump' ? 'short' : 'long', 100, null)
  }
  if (!res.notes) res.notes = []
  return res
}

type AgentDay = { balance: number; pnl: number; equity: number[]; trades: (DayTrade & { why: string })[]; verdict: ReturnType<typeof dayVerdict>; hoursPerCandle: number }
export type DayResult = {
  balance: number
  pnl: number
  equity: number[]
  trades: DayTrade[]
  waits: number
  verdict: ReturnType<typeof dayVerdict>
  clean: number
  agent: AgentDay | null
  hoursPerCandle: number
  /** Your first trade (or a long from the open, a short on a pump day) at every leverage. */
  lanes: Lanes
  /** Your agent's note on each of your trades, the same notes it writes in practice. */
  notes: Note[]
  curve?: { before: number; after: number }
}

/** Your agent sits a day on a strategy, from the open, reading only what had happened so far. */
function agentSits(wallet: string, day: Day, s: Strategy, mode: Mode, examId: number | null): AgentDay {
  const run = runAgentOnDay(day.candles, day.warmup - 1, s, { balance: START_BALANCE, maxLeverage: day.max_leverage, hoursPerCandle: day.hours_per_candle })
  const verdict = dayVerdict({ trades: run.trades, balance: run.balance, equity: run.equity, waits: [] }, START_BALANCE)
  const trades = withContext(day, run.trades, []).map((t, i) => ({ ...t, why: run.trades[i].why }))
  const result: AgentDay = { balance: run.balance, pnl: run.balance - START_BALANCE, equity: run.equity, trades, verdict, hoursPerCandle: day.hours_per_candle }
  db()
    .prepare("INSERT INTO day_runs (wallet, day_id, who, mode, exam_id, at, decisions, result, created_at, finished_at) VALUES (?, ?, 'agent', ?, ?, ?, '[]', ?, ?, ?)")
    .run(wallet, day.id, mode, examId, len(day) - 1, JSON.stringify(result), now(), now())
  return result
}

function finishRun(run: RunRow, day: Day) {
  const decisions = JSON.parse(run.decisions) as Stored[]
  const r = runSession(day.candles, decisions, sessionOpts(day))
  const verdict = dayVerdict(r, START_BALANCE)
  const trades = withContext(day, r.trades, decisions)
  const before = curves(run.wallet).you.value
  // Your agent sits the same day on what it knew before this one. In the Five it sits all five at the
  // end, on the strategy it had when the exam began.
  const s = run.mode !== 'exam' ? (agentOf(run.wallet)?.learned?.strategy ?? null) : null
  const agent = s ? agentSits(run.wallet, day, s, run.mode, null) : null
  const first = r.trades[0]
  const lanes = first ? lanesOf(day, first.openAt, first.side, first.margin, first.leverage) : lanesOf(day, day.warmup - 1, day.kind === 'pump' ? 'short' : 'long', 100, null)
  const notes = trades.map((t, i) => noteFor(dayTradeToPosition(t, { id: -(i + 1), wallet: run.wallet, who: 'you', symbol: day.symbol, maxLeverage: day.max_leverage, dayId: day.id })))
  const result: DayResult = { balance: r.balance, pnl: r.balance - START_BALANCE, equity: r.equity, trades, waits: r.waits.length, verdict, clean: trades.filter(t => cleanCheck(dayFacts(t)).clean).length, agent, hoursPerCandle: day.hours_per_candle, lanes, notes }
  const t = now()
  db().prepare('UPDATE day_runs SET result = ?, finished_at = ?, at = ? WHERE id = ?').run(JSON.stringify(result), t, len(day) - 1, run.id)
  if (run.exam_id != null) finishExamIfDone(run.wallet)
  relearn(run.wallet)
  result.curve = { before, after: curves(run.wallet).you.value }
  db().prepare('UPDATE day_runs SET result = ? WHERE id = ?').run(JSON.stringify(result), run.id)
  return viewOf({ ...run, result: JSON.stringify(result), finished_at: t, at: len(day) - 1 }, day)
}

/**
 * The blind hours before the day a newcomer plays first, for the first screen. Nothing is saved, and
 * nothing past the open is sent.
 */
export function preview() {
  const id = firstDay(new Set())
  const day = id ? getDay(id) : null
  if (!day) return null
  const sc = blindScale(day)
  return {
    candles: day.candles.slice(day.warmup - CONTEXT, day.warmup).map(c => ({ o: sc(c.o), h: sc(c.h), l: sc(c.l), c: sc(c.c) })),
    before: CONTEXT,
    hours: len(day),
    maxLeverage: day.max_leverage,
    balance: START_BALANCE,
  }
}

export function runView(wallet: string, id: number) {
  const run = getRun(id)
  if (!run || run.wallet !== wallet || run.who !== 'you') throw new DayError('That day isn’t yours.')
  return viewOf(run)
}

/** Where you are with Hard Days: a day in progress, today's day, and how many you've played. */
export function daysHome(wallet: string) {
  const d = db()
  const playing = d.prepare("SELECT * FROM day_runs WHERE wallet = ? AND who = 'you' AND mode != 'exam' AND finished_at IS NULL ORDER BY id DESC LIMIT 1").get(wallet) as RunRow | undefined
  const daily = dailyId()
  const dailyRun = daily ? (d.prepare("SELECT id, finished_at, result FROM day_runs WHERE wallet = ? AND who = 'you' AND mode = 'daily' AND day_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 1").get(wallet, daily, startOfDay()) as { id: number; finished_at: number | null; result: string | null } | undefined) : undefined
  const played = (d.prepare("SELECT COUNT(*) AS n FROM day_runs WHERE wallet = ? AND who = 'you' AND finished_at IS NOT NULL").get(wallet) as { n: number }).n
  const res = dailyRun?.result ? (JSON.parse(dailyRun.result) as DayResult) : null
  // Your record: the days you've played, newest first, each with what it was and how you did.
  const record = (
    d
      .prepare("SELECT r.id, r.mode, r.result, r.finished_at, d.symbol, d.name, d.kind, d.candles, d.warmup FROM day_runs r JOIN days d ON d.id = r.day_id WHERE r.wallet = ? AND r.who = 'you' AND r.finished_at IS NOT NULL ORDER BY r.id DESC LIMIT 24")
      .all(wallet) as { id: number; mode: Mode; result: string; finished_at: number; symbol: string; name: string; kind: DayKind; candles: string; warmup: number }[]
  ).map(r => {
    const x = JSON.parse(r.result) as DayResult
    const cs = JSON.parse(r.candles) as Candle[]
    const base = cs[r.warmup - 1].c
    // A tiny line of the day for the tile: 24 points, blind-scaled.
    const day = cs.slice(r.warmup - 1)
    const spark = Array.from({ length: 24 }, (_, i) => Math.round((day[Math.floor((i / 23) * (day.length - 1))].c / base) * 1000) / 10)
    const t0 = x.trades[0]
    const n0 = x.notes?.[0]
    return {
      run: r.id,
      mode: r.mode,
      symbol: r.symbol,
      name: r.name,
      kind: r.kind,
      openTs: sec(cs[r.warmup - 1].ts),
      pnl: x.pnl,
      kept: x.verdict.pass,
      trades: x.trades.length,
      liquidated: x.verdict.liquidated,
      spark,
      playedAt: r.finished_at,
      // Your agent's first note on the day, for what it noticed.
      label: t0 ? `${t0.side === 'long' ? 'Long' : 'Short'} ${r.symbol} ${t0.leverage}× on a Hard Day` : null,
      note: n0 ? (n0.bad[0] ?? n0.good[0] ?? null) : null,
    }
  })
  return {
    record,
    playing: playing ? { id: playing.id, mode: playing.mode, at: playing.at } : null,
    daily: { ready: Boolean(daily), mover: Boolean(daily?.startsWith('daily-')), run: dailyRun?.id ?? null, done: Boolean(dailyRun?.finished_at), pnl: res?.pnl ?? null, kept: res ? res.verdict.pass : null },
    played,
    total: catalog().length,
  }
}

// ---- The Five -----------------------------------------------------------------------------------

const openExam = (wallet: string) => (db().prepare('SELECT * FROM exams WHERE wallet = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1').get(wallet) as ExamRow | undefined) ?? null
const passed = (wallet: string, col: 'verdict' | 'agent_verdict') =>
  (db().prepare(`SELECT ${col} AS v FROM exams WHERE wallet = ? AND finished_at IS NOT NULL`).all(wallet) as { v: string | null }[]).some(r => r.v != null && (JSON.parse(r.v) as { pass: boolean }).pass)

export function examOf(wallet: string) {
  const e = db().prepare('SELECT * FROM exams WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) as ExamRow | undefined
  if (!e) return null
  const ids = JSON.parse(e.day_ids) as string[]
  const runs = db().prepare('SELECT id, day_id, who, result, finished_at FROM day_runs WHERE exam_id = ?').all(e.id) as { id: number; day_id: string; who: 'you' | 'agent'; result: string | null; finished_at: number | null }[]
  const brief = (r: (typeof runs)[number] | undefined) => {
    const x = r?.result ? (JSON.parse(r.result) as { pnl: number; verdict: ReturnType<typeof dayVerdict>; equity: number[] }) : null
    return x ? { pass: x.verdict.pass, pnl: x.pnl, trades: x.verdict.trades, liquidated: x.verdict.liquidated, checks: x.verdict.checks, equity: x.equity } : null
  }
  return {
    id: e.id,
    days: ids.map((id, i) => {
      const you = runs.find(r => r.day_id === id && r.who === 'you')
      const day = you?.finished_at ? getDay(id) : null
      return {
        n: i + 1,
        run: you?.id ?? null,
        done: Boolean(you?.finished_at),
        you: brief(you),
        agent: brief(runs.find(r => r.day_id === id && r.who === 'agent')),
        day: day ? { symbol: day.symbol, name: day.name, kind: day.kind, openTs: sec(day.candles[day.warmup - 1].ts) } : null,
      }
    }),
    agentSits: e.strategy != null,
    verdict: e.verdict ? (JSON.parse(e.verdict) as ReturnType<typeof examVerdict>) : null,
    agent: e.agent_verdict ? (JSON.parse(e.agent_verdict) as ReturnType<typeof examVerdict>) : null,
    finished: e.finished_at != null,
    startedAt: e.created_at,
  }
}

/** The Five opens once your practice curve is full; one try a day. */
export function startExam(wallet: string) {
  if (openExam(wallet)) return examOf(wallet)!
  if (passed(wallet, 'verdict')) throw new DayError('You’ve passed the Five.')
  const value = curves(wallet).you.value
  if (value < CURVE.practiceCap) throw new DayError(`The Five opens when your curve reaches ${CURVE.practiceCap}. You’re at ${value}.`)
  if (db().prepare('SELECT 1 FROM exams WHERE wallet = ? AND created_at >= ?').get(wallet, startOfDay())) throw new DayError('One try at the Five a day. The next one opens at 00:00 UTC.')
  const five = pickFive(catalog(), seenBy(wallet), crypto.randomInt(2 ** 31))
  if (!five) throw new DayError('There aren’t five Hard Days you haven’t seen yet. More are on the way.')
  const s = agentOf(wallet)?.learned?.strategy ?? null
  db().prepare('INSERT INTO exams (wallet, day_ids, strategy, created_at) VALUES (?, ?, ?, ?)').run(wallet, JSON.stringify(five.map(d => d.id)), s ? JSON.stringify(s) : null, now())
  return examOf(wallet)!
}

/** After your fifth day: your verdict, then your agent sits the same five on its frozen strategy. */
function finishExamIfDone(wallet: string) {
  const e = openExam(wallet)
  if (!e) return
  const ids = JSON.parse(e.day_ids) as string[]
  const runs = db().prepare("SELECT day_id, result FROM day_runs WHERE exam_id = ? AND who = 'you' AND finished_at IS NOT NULL").all(e.id) as { day_id: string; result: string }[]
  if (ids.some(id => !runs.some(r => r.day_id === id))) return
  const v = (id: string) => (JSON.parse(runs.find(r => r.day_id === id)!.result) as { verdict: ReturnType<typeof dayVerdict> }).verdict
  const yours = examVerdict(ids.map(v))
  let agent: ReturnType<typeof examVerdict> | null = null
  if (e.strategy) {
    const s = JSON.parse(e.strategy) as Strategy
    agent = examVerdict(ids.map(id => agentSits(wallet, getDay(id)!, s, 'exam', e.id).verdict))
  }
  db().prepare('UPDATE exams SET verdict = ?, agent_verdict = ?, finished_at = ? WHERE id = ?').run(JSON.stringify(yours), agent ? JSON.stringify(agent) : null, now(), e.id)
}

// ---- The curves ---------------------------------------------------------------------------------

type PracticeCtx = Partial<TradeContext> & { widened?: boolean; review?: { verdict?: string } }

/** A practice trade's facts, from what was recorded when it opened (trades from before that are left out). */
function practiceTrade(p: Position): CurveTrade | null {
  let ctx: PracticeCtx | null = null
  try {
    ctx = p.context ? (JSON.parse(p.context) as PracticeCtx) : null
  } catch {
    ctx = null
  }
  if (!ctx || ctx.riskPct == null) return null
  return {
    id: p.id,
    at: p.closed_at ?? p.opened_at,
    pnl: p.pnl ?? 0,
    label: `${p.side === 'long' ? 'Long' : 'Short'} ${p.symbol} ${p.leverage}×`,
    facts: {
      stopPct: ctx.stopPct ?? null,
      riskPct: ctx.riskPct,
      leverage: p.leverage,
      widened: Boolean(ctx.widened),
      chased: ctx.chased ?? null,
      lastResult: ctx.lastResult ?? null,
      sinceLastMin: ctx.sinceLastMin ?? null,
      sizeVsLast: ctx.sizeVsLast ?? null,
      liquidated: p.reason === 'liquidated',
      reviewedNo: ctx.review?.verdict === 'no',
    },
  }
}

/** Hard Day trades count on the day you played them, so playing days can't fill a curve faster than practice. */
function hardDayTrades(wallet: string, who: 'you' | 'agent'): CurveTrade[] {
  return dayRuns(wallet, who).flatMap(r => r.trades.map((t, i) => ({ id: `day-${r.id}-${i}`, at: r.finished_at + i, facts: dayFacts(t), pnl: t.pnl, label: `${t.side === 'long' ? 'Long' : 'Short'} ${r.symbol} ${t.leverage}× on a Hard Day` })))
}

export function curves(wallet: string) {
  const mine = [...positionsOf(wallet, 'you', 'closed', 500).map(practiceTrade).filter((x): x is CurveTrade => x != null), ...hardDayTrades(wallet, 'you')]
  const its = [...positionsOf(wallet, 'agent', 'closed', 500).map(practiceTrade).filter((x): x is CurveTrade => x != null), ...hardDayTrades(wallet, 'agent')]
  return { you: curveOf(mine, passed(wallet, 'verdict')), agent: curveOf(its, passed(wallet, 'agent_verdict')) }
}
