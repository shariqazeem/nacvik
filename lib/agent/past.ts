import { createHash } from 'node:crypto'
import { db, event, keeps, now } from '@/lib/db'
import { FRAME_MS, type Candle } from '@/lib/markets/types'
import { closedCandles, hoursOf, keptCandles, olderCandles, olderNow } from '@/lib/markets/history'
import { mayCall, priorityNow, waitTurn, withPriority } from '@/lib/markets/pacbudget'
import { MarketDataError } from '@/lib/markets/pacifica'
import { BUILDER, feeWith } from '@/lib/live/builder'
import { REAL_LIMITS } from '@/lib/live/limits'
import { TAKER_FEE } from '@/lib/practice/math'
import { andList } from '@/lib/client/format'
import { adaptOf, changeWords, CHECK_DAYS, type Adapted, type Change } from './adapt'
import { pastRun, PAST_DAYS, timesUp, type PastMarket, type PastRun } from './backtest'
import { dropChange, editWallets, restampTaken, takeChange, takenOf, withTaken } from './change'
import { driftOf, editOf, foundOfEdit, sameEdit, type Drift, type Since } from './edit'
import { lessonsOf } from '../live/realtrades'
import { changing, coached } from './coach'
import type { Strategy } from './learn'
import { allMarks, yourLevels, type MarkRow } from './marks'
import { ownSig } from './own'
import { olderFor, readerOf } from './ownread'
import { withPaths } from './path'
import { BEFORE_DAYS } from './read'
import { PAST_TO_JUDGE } from './readiness'
import type { Count } from './since'
import { heldBack } from './without'
import { signed, step } from './steps'
import { agentOf } from './trader'
import { styleOf, zoneHalfOf } from './style'

/**
 * Its rules on past prices, kept per agent: the engine tests them whenever the strategy (with your rules laid
 * over it) or your marks change, and again every 6 hours as the window moves; the result is a row every screen,
 * the unlock gate and the ready check read the same way. The candles are the ones its looks keep for every pair
 * (lib/markets/history.ts), so a test asks Pacifica for nothing new, or for one page in the background lane.
 */

/** A test this old is run again on the newer days. */
const STALE_S = 6 * 3600
/** After a test that couldn't run, the next try waits this long. */
const RETRY_S = 30 * 60

/** A test's result, with what it found when the rules didn't hold up (adapt), and your answer to that: 'kept' yours. */
export type PastState = { state: 'ok'; run: PastRun; at: number; adapt: Adapted | null; answer: 'kept' | null } | { state: 'testing' } | { state: 'failed'; at: number } | { state: 'none' }

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_past (
      wallet TEXT PRIMARY KEY,
      sig TEXT NOT NULL,
      at INTEGER NOT NULL,
      run TEXT,
      error TEXT
    );
  `)
  // What it found when the rules didn't hold up, and your answer, came a pass later: added to a table that has neither.
  const has = new Set((db().prepare('PRAGMA table_info(agent_past)').all() as { name: string }[]).map(c => c.name))
  for (const col of ['adapt', 'answer'])
    if (!has.has(col))
      try {
        db().exec(`ALTER TABLE agent_past ADD COLUMN ${col} TEXT`)
      } catch (e) {
        if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
      }
  ready = keeps()
}

/**
 * The size every past trade is: its starting real size, $25 at its leverage (3× at most). Its fee each way is a real
 * order's: the exchange's, and Nacvik's on top where this server charges one.
 */
export const pastSize = (s: Strategy) => ({ marginUsd: REAL_LIMITS.perTradeUsd, leverage: Math.max(1, Math.min(REAL_LIMITS.maxLeverage, Math.floor(s.leverage) || 1)), fee: feeWith(TAKER_FEE, BUILDER) })

/** What the test depends on: the decision's numbers and your marks, so a change to either runs it again. */
function sigOf(s: Strategy, marks: MarkRow[], zoneHalf: number | null): string {
  const k = { ...(BUILDER ? { fee: pastSize(s).fee } : {}), m: s.markets.map(m => m.id), sides: s.sides, t: s.withTrendOnly, e: s.entry, mv: s.maxMove1h, ...(s.rsi ? { rsi: s.rsi } : {}), ...(s.rangeH ? { rh: s.rangeH } : {}), ...(s.own ? { own: ownSig(s.own) } : {}), lev: s.leverage, st: s.stopPct, tg: s.targetPct, cd: s.cooldownMin, ...(s.anyLoss ? { al: 1 } : {}), d: s.maxPerDay, marks: marks.map(m => [m.id, m.gone]), zh: zoneHalf }
  return createHash('sha1').update(JSON.stringify(k)).digest('hex').slice(0, 16)
}

/** The strategy it trades now (yours, with your rules laid over it) and your marks; null without a strategy. */
function inputsOf(wallet: string): { s: Strategy; marks: MarkRow[]; zoneHalf: number | null; sig: string } | null {
  const learned = agentOf(wallet)?.learned?.strategy
  if (!learned) return null
  const s = coached(wallet, learned, 'practice').strategy
  const marks = allMarks(wallet)
  const zoneHalf = zoneHalfOf(styleOf(marks))
  return { s, marks, zoneHalf, sig: sigOf(s, marks, zoneHalf) }
}

type Row = { sig: string; at: number; run: string | null; error: string | null; adapt: string | null; answer: string | null }
const rowOf = (wallet: string) => (table(), db().prepare('SELECT sig, at, run, error, adapt, answer FROM agent_past WHERE wallet = ?').get(wallet) as Row | undefined)

/** Its test as every screen reads it: the result for the rules it trades now, testing, couldn't, or no strategy yet. */
export function pastStateOf(wallet: string): PastState {
  const i = inputsOf(wallet)
  if (!i) return { state: 'none' }
  const r = rowOf(wallet)
  if (!r || r.sig !== i.sig) return { state: 'testing' }
  if (r.run) return { state: 'ok', run: JSON.parse(r.run) as PastRun, at: r.at, adapt: r.adapt ? (JSON.parse(r.adapt) as Adapted) : null, answer: r.answer === 'kept' ? 'kept' : null }
  return { state: 'failed', at: r.at }
}

const lost = (run: PastRun) => run.trades >= PAST_TO_JUDGE && run.pnl < 0

/** A test of the same rules that couldn't run again, while its last result stands: when to try it next. */
const waits = new Map<string, { sig: string; until: number }>()
const waiting = (wallet: string, sig: string) => {
  const w = waits.get(wallet)
  return w != null && w.sig === sig && now() < w.until
}

/** Tested on these rules, they lost, and no change has been looked for yet: the engine's to do. */
function adaptDue(wallet: string): boolean {
  const i = inputsOf(wallet)
  const r = i ? rowOf(wallet) : undefined
  return Boolean(i && r && r.sig === i.sig && r.run && !r.adapt && !waiting(wallet, i.sig) && lost(JSON.parse(r.run) as PastRun))
}

/** Due for a test: never tested on these rules, tested over 6 hours ago, or a failed try over 30 minutes ago. */
function due(wallet: string): boolean {
  const i = inputsOf(wallet)
  if (!i || waiting(wallet, i.sig)) return false
  const r = rowOf(wallet)
  return !r || r.sig !== i.sig || now() - r.at > (r.run ? STALE_S : RETRY_S)
}

/** A test reads 30 days, so the ones kept stand in when only the newest hours can't be had just now. */
const KEPT_FOR = 24 * 3_600_000

/** A market's kept candles (lib/markets/history.ts): 38 days of closed 15-minute ones, and the hours built from them. */
async function candlesOf(symbol: string): Promise<{ m15: Candle[]; h1: Candle[] }> {
  const kind = priorityNow() ?? 'background'
  const read = () => closedCandles(symbol, { kind })
  const m15 = await read()
    // One you're watching: when Pacifica's window is nearly spent, it waits a few seconds for its turn.
    .catch(async e => {
      if (kind !== 'view' || !(e instanceof MarketDataError) || !(await waitTurn('view', 8_000, 12))) throw e
      return read()
    })
    .catch(e => {
      const kept = keptCandles(symbol)
      if ((kept[kept.length - 1]?.ts ?? 0) < Date.now() - KEPT_FOR) throw e
      return kept
    })
  return { m15, h1: hoursOf(m15) }
}

/**
 * Where its candles come from (Pacifica, kept; tests swap it), and whether this process looks for a change when its
 * rules lose: the engine does (engine/main.ts); the web, which serves screens, only runs the test itself.
 */
export const pastDeps = { candlesOf, older: (symbol: string, tfs: Parameters<typeof olderCandles>[1]) => olderCandles(symbol, tfs), adapt: false, lessonsOf, run: pastRun }

/**
 * Whether a test of this strategy has to wait for prices from further back than are kept. Asking is what has them read,
 * one page after another (lib/markets/history.ts), so a screen says so and asks again.
 */
export function stillReading(s: Strategy): boolean {
  const far = olderFor(s.own, BEFORE_DAYS)
  if (!far.length) return false
  // All of them are asked, so none is left to ask for once the first has come.
  return s.markets.filter(m => m.id.startsWith('pac-') && !olderNow(m.id.slice(4), far)).length > 0
}

const QUARTER = FRAME_MS['15m']
/** The longest this process works on that before it lets everyone else in, in milliseconds. */
const SLICE = 8
/**
 * Works out what a strategy's own conditions read at every moment of the test before it runs, a few milliseconds at a
 * time. The run then finds it all kept: conditions that read far back are seconds of work, and orders are placed by the
 * process that does it.
 */
async function workOut(s: Strategy, markets: PastMarket[], to: number) {
  const lists = [...(s.own?.long ?? []), ...(s.own?.short ?? []), ...(s.own?.leave?.long ?? []), ...(s.own?.leave?.short ?? [])]
  if (!lists.length) return
  let since = Date.now()
  for (const m of markets) {
    const read = readerOf(m.m15, m.older)
    for (let T = Math.floor(to / QUARTER) * QUARTER - PAST_DAYS * 86_400_000; T <= to; T += QUARTER) {
      for (const list of lists) for (const c of list) read.row(c, T)
      if (Date.now() - since < SLICE) continue
      await new Promise(r => setImmediate(r))
      since = Date.now()
    }
  }
}

/**
 * Its markets' candles, for the test and for trying a change (lib/agent/adapt.ts). A pair too young to test is left
 * out. One whose candles couldn't be read just now stops the test instead: a result from half its pairs isn't its rules'.
 */
export async function pastMarketsOf(s: Strategy): Promise<PastMarket[]> {
  const out: PastMarket[] = []
  // Conditions of your own that read further back than the candles kept need the older ones too.
  const far = olderFor(s.own, BEFORE_DAYS)
  for (const m of s.markets.filter(x => x.id.startsWith('pac-'))) {
    const c = await pastDeps.candlesOf(m.id.slice(4))
    if (c.m15.length > 200 && c.h1.length > 200) out.push({ id: m.id, symbol: m.symbol, maxLeverage: m.maxLeverage, m15: c.m15, h1: c.h1, ...(far.length ? { older: await pastDeps.older(m.id.slice(4), far) } : {}) })
  }
  await workOut(s, out, Date.now())
  return out
}

/** A run someone looks at, with each of its trades as it went. */
const drawn = (run: PastRun, markets: PastMarket[]): PastRun => ({ ...run, list: withPaths(run.list, symbol => markets.find(m => m.symbol === symbol)?.m15, FRAME_MS['15m']) })

/** Your marks on a market as they stood at a moment: drawn by then, not yet moved or removed. */
export const marksAt = (marks: MarkRow[]) => (symbol: string, price: number, sec: number) => yourLevels(marks.filter(m => m.symbol === symbol && m.at <= sec && (m.gone == null || m.gone > sec)), price, sec)

const running = new Set<string>()

/** Tests its rules on the last 30 days and keeps the result. Null when it couldn't (no candles, or no strategy). */
export async function testPast(wallet: string): Promise<PastRun | null> {
  const i = inputsOf(wallet)
  if (!i || running.has(wallet)) return null
  running.add(wallet)
  try {
    const markets = await pastMarketsOf(i.s)
    const input = { s: i.s, markets, to: Date.now(), ...pastSize(i.s), yours: marksAt(i.marks), zoneHalf: i.zoneHalf }
    const run = markets.length ? pastRun(input) : null
    savePast(wallet, run && drawn(run, markets), i.sig)
    // Its rules didn't hold up: it looks for one change that does, and tells you either way, once for these rules.
    // About 50 runs, up to 90: one at a time, letting everything else in between.
    if (pastDeps.adapt && run && lost(run)) {
      const a = await adaptOf(input, run, { yieldEvery: 1 })
      db().prepare('UPDATE agent_past SET adapt = ? WHERE wallet = ? AND sig = ?').run(JSON.stringify(a), wallet, i.sig)
      const where = `the last ${run.days} days of ${andList(run.markets)}`
      const text = a.found
        ? `My rules made ${signed(run.pnl)} on ${where}. I tested ${a.tried} changes: one held up on the ${CHECK_DAYS} days I didn’t pick it from. ${a.found.words}: ${signed(a.found.checked.pnl)} there. It’s yours to take, on the Agent page.`
        : `My rules made ${signed(run.pnl)} on ${where}. I tested ${a.tried} changes, and none held up on the ${CHECK_DAYS} days I didn’t pick from, so I keep practising yours.`
      step(wallet, 'practice', 'learn', text, { key: `adapt:${i.sig}` })
    }
    return run
  } catch (e) {
    savePast(wallet, null, i.sig, e instanceof Error ? e.message : String(e))
    return null
  } finally {
    running.delete(wallet)
  }
}

/** What it learned from your trades and rules, without your edit or a change you took. Null when it trades by a strategy you gave it in words: your trades don't write that one. */
function learnedNow(wallet: string): Change | null {
  const s = agentOf(wallet)?.learned?.strategy
  return s && s.by !== 'you' ? editOf(coached(wallet, s, 'practice', { taken: false }).strategy) : null
}

/** Your trades opened after `from` (seconds), as their context recorded them, oldest first. */
function sinceOf(wallet: string, from: number): Since[] {
  const out: Since[] = []
  for (const p of pastDeps.lessonsOf(wallet)) {
    if (p.opened_at <= from) continue
    let c: Partial<Since> | null = null
    try {
      c = p.context ? (JSON.parse(p.context) as Partial<Since>) : null
    } catch {
      c = null
    }
    out.push({ side: p.side, stopPct: c?.stopPct ?? null, targetPct: c?.targetPct ?? null, withTrend: c?.withTrend ?? null, atLevel: c?.atLevel ?? null })
  }
  return out.reverse()
}

/**
 * Under your edit, how you traded since it (or since you last kept it) went against it, with what it learned
 * leaning the same way (lib/agent/edit.ts, driftOf). Null without an edit of yours, or before a few trades.
 */
export function editDrift(wallet: string): Drift | null {
  const t = takenOf(wallet)
  if (!t || t.found.by !== 'you') return null
  const learned = learnedNow(wallet)
  return learned ? driftOf(t.change, learned, sinceOf(wallet, t.found.kept ?? t.at)) : null
}

/** You keep your edit after it told you how you traded since: it trades by your edit, and counts your trades from here. */
export function stayWithEdit(wallet: string): string {
  const t = takenOf(wallet)
  if (!t || t.found.by !== 'you') throw new Error('There’s no edit of yours to keep.')
  const at = now()
  restampTaken(wallet, { ...t.found, kept: at })
  step(wallet, 'practice', 'learn', 'You kept your edit. I trade by it, and tell you if your next trades go against it again.', { key: `stay:${at}` })
  return 'It keeps your edit.'
}

/** The engine's turn: says in its work, once each time, how you traded against your edit. */
export function driftAll(): number {
  let n = 0
  for (const wallet of editWallets()) {
    const d = editDrift(wallet)
    const t = d && takenOf(wallet)
    if (!d || !t) continue
    // One line each time it notices: the count in it grows with your trades, and keeping your edit starts a new one.
    const key = `drift:${t.at}:${t.found.kept ?? 0}:${d.fields.join(',')}`
    step(wallet, 'practice', 'learn', `Since your edit, your ${d.n} trades ${d.used}. You set ${d.yours}; from all your trades I learned ${d.its}. I still trade by your edit. Keep it, or trade what I learned, on the Agent page.`, { key })
    n++
  }
  return n
}

/** The strategy it trades now, your rules and edit laid over it; null without one. */
export const tradedNow = (wallet: string): Strategy | null => inputsOf(wallet)?.s ?? null

/** What it trades by now, as an edit (lib/agent/edit.ts): where the Agent page's editor starts. Null without a strategy. */
export function editNow(wallet: string): Change | null {
  const i = inputsOf(wallet)
  return i ? editOf(i.s) : null
}

/** Your edit, tested on the same 30 days the way its rules are, with your marks. Nothing is kept. */
export const tryEdit = async (wallet: string, c: Change): Promise<PastRun | null> => (await tryEdits(wallet, [c]))[0]

/** Several edits on the same 30 days, in the order they came: what each other value of a rule would have done, side by side. */
export async function tryEdits(wallet: string, cs: Change[]): Promise<(PastRun | null)[]> {
  const i = inputsOf(wallet)
  if (!i) return cs.map(() => null)
  // You're waiting on these, so their prices are read like a chart's, ahead of practice. An edit never changes the pairs.
  const markets = await withPriority('view', () => pastMarketsOf(i.s))
  const out: (PastRun | null)[] = []
  const to = Date.now()
  for (const c of cs) {
    // Each one is a tenth of a second's work: whoever else is waiting goes in between.
    if (out.length) await new Promise(r => setImmediate(r))
    const s = withTaken(i.s, { change: c })
    out.push(markets.length ? drawn(pastDeps.run({ s, markets, to, ...pastSize(s), yours: marksAt(i.marks), zoneHalf: i.zoneHalf }), markets) : null)
  }
  return out
}

/** A strategy it hasn't been given yet, with your standing rules laid over it, on the same 30 days. Nothing is kept. `times`: with how often it came up. */
export async function tryStrategy(wallet: string, given: Strategy, { times = false } = {}): Promise<PastRun | null> {
  const s = coached(wallet, given, 'practice', { taken: false }).strategy
  const marks = allMarks(wallet)
  const markets = await withPriority('view', () => pastMarketsOf(s))
  if (!markets.length) return null
  const input = { s, markets, to: Date.now(), ...pastSize(s), yours: marksAt(marks), zoneHalf: zoneHalfOf(styleOf(marks)) }
  const run = pastRun(input)
  const held = run.trades || run.open ? null : await heldBack(input)
  const often = times ? await timesUp(input) : null
  return drawn({ ...run, ...(held ? { held } : {}), ...(often ? { times: often } : {}) }, markets)
}

/** What a change of yours did to its practice count, as a sentence of its work. */
const COUNTED: Record<Exclude<Count, null>, string> = { again: ' My practice counts from here.', back: ' My practice goes on from where it stood.' }
const counted = (count: Count) => (count ? COUNTED[count] : '')

/**
 * You keep your edit: laid over its strategy like a change it found (practice and real, lib/agent/coach.ts), said in
 * its work with what it made on past prices, and tested again. Back to yours drops it, as it drops a change it found.
 */
export async function keepEdit(wallet: string, c: Change, retest: (wallet: string) => void = testPastSoon): Promise<{ said: string; count: Count }> {
  const i = inputsOf(wallet)
  if (!i) throw new Error('Your agent has no strategy to edit yet.')
  if (sameEdit(editOf(i.s), c)) throw new Error('That’s how it trades now.')
  const run = await tryEdit(wallet, c).catch(() => null)
  if (!run) throw new Error('It couldn’t test your edit on past prices just now. Try again in a minute.')
  const found = foundOfEdit(c, run, changeWords(c, run.markets, i.s))
  const { count } = changing(wallet, () => takeChange(wallet, found))
  const id = event(wallet, 'agent_edit', `You edited your agent’s rules: ${found.words}. It practises them now, and tests them on past prices.`)
  step(wallet, 'practice', 'learn', `You edited my rules: ${found.words}. On the last ${run.days} days of ${andList(run.markets)} they made ${signed(run.pnl)} after fees, in ${run.trades} trade${run.trades === 1 ? '' : 's'}. I practise them now, and my real trades take them once 5 practice trades hold up.${counted(count)} I’m ready when my practice and past prices both hold up.`, { key: `e:${id}` })
  retest(wallet)
  return { said: 'It practises your edit now.', count }
}

/**
 * Keeps a test's result for the rules it ran on (the current ones when `sig` is left out: tests). A test that couldn't
 * run never takes the place of a result for the same rules: that one stands, and the test is tried again in a while.
 */
export function savePast(wallet: string, run: PastRun | null, sig?: string, error?: string) {
  table()
  const s = sig ?? inputsOf(wallet)?.sig
  if (!s) return
  const was = rowOf(wallet)
  if (!run && was?.run && was.sig === s) {
    waits.set(wallet, { sig: s, until: now() + RETRY_S })
    return
  }
  waits.delete(wallet)
  db()
    .prepare(
      'INSERT INTO agent_past (wallet, sig, at, run, error, adapt, answer) VALUES (?, ?, ?, ?, ?, NULL, NULL) ON CONFLICT(wallet) DO UPDATE SET at = excluded.at, run = excluded.run, error = excluded.error, adapt = CASE WHEN sig = excluded.sig THEN adapt END, answer = CASE WHEN sig = excluded.sig THEN answer END, sig = excluded.sig',
    )
    .run(wallet, s, now(), run ? JSON.stringify(run) : null, run ? null : (error ?? 'no candles'))
}

/** Starts a test when one is due and none is running; the screen reads the result once it lands. */
export function testPastSoon(wallet: string) {
  if (due(wallet) && !running.has(wallet)) void testPast(wallet)
}

/** The engine's turn: tests up to `max` agents that are due one, while Pacifica's window has room for background reads. */
export async function pastAll(max = 2): Promise<number> {
  const rows = db().prepare("SELECT wallet FROM agents WHERE json_extract(learned, '$.strategy') IS NOT NULL AND substr(wallet, 1, 6) != 'guest_' ORDER BY updated_at DESC").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) {
    if (n >= max || !mayCall('background', 4)) break
    if (!due(r.wallet) && !(pastDeps.adapt && adaptDue(r.wallet))) continue
    n++
    await testPast(r.wallet)
  }
  return n
}

/**
 * Your answer to the change it found: take it (it's laid over your strategy and tested again), keep yours, or go
 * back to yours after taking one. Each is a line in its work.
 */
export function answerChange(wallet: string, answer: 'take' | 'keep' | 'back', retest: (wallet: string) => void = testPastSoon): { said: string; count: Count } {
  const p = pastStateOf(wallet)
  if (answer === 'back') {
    const { out: dropped, count } = changing(wallet, () => dropChange(wallet))
    if (!dropped) throw new Error('Your agent trades by your rules already.')
    const id = event(wallet, 'agent_change_back', 'Back to your rules. Your agent practises them again, and tests them on past prices.')
    step(wallet, 'practice', 'learn', `Back to your rules. I practise them again, and test them on past prices.${counted(count)}`, { key: `e:${id}` })
    retest(wallet)
    return { said: 'Back to your rules.', count }
  }
  const found = p.state === 'ok' ? p.adapt?.found : null
  if (!found) throw new Error('There’s no change to answer now. Its test may have run again: look once more.')
  if (answer === 'keep') {
    table()
    db().prepare("UPDATE agent_past SET answer = 'kept' WHERE wallet = ?").run(wallet)
    step(wallet, 'practice', 'learn', 'You kept your rules. I keep practising them.', { key: `kept:${p.state === 'ok' ? p.at : 0}` })
    return { said: 'You kept your rules.', count: null }
  }
  const { count } = changing(wallet, () => takeChange(wallet, found))
  const id = event(wallet, 'agent_change', `You took your agent’s change: ${found.words}. It practises it now, and tests it on past prices.`)
  step(wallet, 'practice', 'learn', `You took my change: ${found.words}. I practise it now, and my real trades take it once 5 practice trades hold up.${counted(count)} I’m ready when my practice and past prices both hold up.`, { key: `e:${id}` })
  retest(wallet)
  return { said: 'It practises the change now.', count }
}
