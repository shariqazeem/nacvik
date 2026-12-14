import { createHash } from 'node:crypto'
import { db, event, now } from '@/lib/db'
import type { Candle } from '@/lib/markets/types'
import { pacCandlesBetween } from '@/lib/markets/pacifica'
import { mayCall } from '@/lib/markets/pacbudget'
import { REAL_LIMITS } from '@/lib/live/limits'
import { adaptOf, changeWords, CHECK_DAYS, type Adapted, type Change } from './adapt'
import { pastRun, PAST_DAYS, type PastMarket, type PastRun } from './backtest'
import { dropChange, editWallets, restampTaken, takeChange, takenOf, withTaken } from './change'
import { driftOf, editOf, foundOfEdit, sameEdit, type Drift, type Since } from './edit'
import { lessonsOf } from '../live/realtrades'
import { coached } from './coach'
import type { Strategy } from './learn'
import { allMarks, yourLevels, type MarkRow } from './marks'
import { PAST_TO_JUDGE } from './readiness'
import { signed, step } from './steps'
import { agentOf } from './trader'
import { styleOf, zoneHalfOf } from './style'

/**
 * Its rules on past prices, kept per agent: the engine tests them whenever the strategy (with your rules laid
 * over it) or your marks change, and again every 6 hours as the window moves; the result is a row every screen,
 * the unlock gate and the ready check read the same way. Candles are fetched once per market for everyone (two
 * requests: 15-minute and hourly), in the background lane, so a test never takes the credits a trade needs.
 */

/** A test this old is run again on the newer days. */
const STALE_S = 6 * 3600
/** After a test that couldn't run, the next try waits this long. */
const RETRY_S = 30 * 60
const CANDLES_MS = 20 * 60_000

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
  ready = true
}

/** The size every past trade is: its starting real size, $25 at its leverage (3× at most). */
export const pastSize = (s: Strategy) => ({ marginUsd: REAL_LIMITS.perTradeUsd, leverage: Math.max(1, Math.min(REAL_LIMITS.maxLeverage, Math.floor(s.leverage) || 1)) })

/** What the test depends on: the decision's numbers and your marks, so a change to either runs it again. */
function sigOf(s: Strategy, marks: MarkRow[], zoneHalf: number | null): string {
  const k = { m: s.markets.map(m => m.id), sides: s.sides, t: s.withTrendOnly, e: s.entry, mv: s.maxMove1h, lev: s.leverage, st: s.stopPct, tg: s.targetPct, cd: s.cooldownMin, d: s.maxPerDay, marks: marks.map(m => [m.id, m.gone]), zh: zoneHalf }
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

/** Tested on these rules, they lost, and no change has been looked for yet: the engine's to do. */
function adaptDue(wallet: string): boolean {
  const i = inputsOf(wallet)
  const r = i ? rowOf(wallet) : undefined
  return Boolean(i && r && r.sig === i.sig && r.run && !r.adapt && lost(JSON.parse(r.run) as PastRun))
}

/** Due for a test: never tested on these rules, tested over 6 hours ago, or a failed try over 30 minutes ago. */
function due(wallet: string): boolean {
  const i = inputsOf(wallet)
  if (!i) return false
  const r = rowOf(wallet)
  return !r || r.sig !== i.sig || now() - r.at > (r.run ? STALE_S : RETRY_S)
}

const cache = new Map<string, { at: number; m15: Candle[]; h1: Candle[] }>()
const loading = new Map<string, Promise<{ m15: Candle[]; h1: Candle[] }>>()

/** A market's last 31 days of 15-minute candles and 38 days of hourly ones (the read needs 160 hours before day one). */
async function candlesOf(symbol: string): Promise<{ m15: Candle[]; h1: Candle[] }> {
  const hit = cache.get(symbol)
  if (hit && Date.now() - hit.at < CANDLES_MS) return hit
  const going = loading.get(symbol)
  if (going) return going
  const p = (async () => {
    const end = Date.now()
    const [m15, h1] = await Promise.all([
      pacCandlesBetween(symbol, '15m', end - (PAST_DAYS + 1.5) * 86_400_000, end, 'background'),
      pacCandlesBetween(symbol, '1h', end - (PAST_DAYS + 8) * 86_400_000, end, 'background'),
    ])
    const v = { at: Date.now(), m15, h1 }
    cache.set(symbol, v)
    return v
  })().finally(() => loading.delete(symbol))
  loading.set(symbol, p)
  return p
}

/**
 * Where its candles come from (Pacifica, cached; tests swap it), and whether this process looks for a change when its
 * rules lose: the engine does (engine/main.ts); the web, which serves screens, only runs the test itself.
 */
export const pastDeps = { candlesOf, adapt: false, lessonsOf }

/** Its markets' candles, for the test and for trying a change (lib/agent/adapt.ts). Markets with none are left out. */
export async function pastMarketsOf(s: Strategy): Promise<PastMarket[]> {
  const out: PastMarket[] = []
  for (const m of s.markets.filter(x => x.id.startsWith('pac-'))) {
    const c = await pastDeps.candlesOf(m.id.slice(4)).catch(() => null)
    if (c && c.m15.length > 200 && c.h1.length > 200) out.push({ id: m.id, symbol: m.symbol, maxLeverage: m.maxLeverage, m15: c.m15, h1: c.h1 })
  }
  return out
}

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
    savePast(wallet, run, i.sig)
    // Its rules didn't hold up: it looks for one change that does, and tells you either way, once for these rules.
    // About 50 runs: one at a time, letting everything else in between.
    if (pastDeps.adapt && run && lost(run)) {
      const a = await adaptOf(input, run, { yieldEvery: 1 })
      db().prepare('UPDATE agent_past SET adapt = ? WHERE wallet = ? AND sig = ?').run(JSON.stringify(a), wallet, i.sig)
      const where = `the last ${run.days} days of ${run.markets.join(' and ')}`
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

/** What it trades by now, as an edit (lib/agent/edit.ts): where the Agent page's editor starts. Null without a strategy. */
/** What it learned from your trades and rules, without your edit or a change you took. */
function learnedNow(wallet: string): Change | null {
  const s = agentOf(wallet)?.learned?.strategy
  return s ? editOf(coached(wallet, s, 'practice', { taken: false }).strategy) : null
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

export function editNow(wallet: string): Change | null {
  const i = inputsOf(wallet)
  return i ? editOf(i.s) : null
}

/** Your edit, tested on the same 30 days the way its rules are, with your marks. Nothing is kept. */
export async function tryEdit(wallet: string, c: Change): Promise<PastRun | null> {
  const i = inputsOf(wallet)
  if (!i) return null
  const s = withTaken(i.s, { change: c })
  const markets = await pastMarketsOf(s)
  return markets.length ? pastRun({ s, markets, to: Date.now(), ...pastSize(s), yours: marksAt(i.marks), zoneHalf: i.zoneHalf }) : null
}

/**
 * You keep your edit: laid over its strategy like a change it found (practice and real, lib/agent/coach.ts), said in
 * its work with what it made on past prices, and tested again. Back to yours drops it, as it drops a change it found.
 */
export async function keepEdit(wallet: string, c: Change, retest: (wallet: string) => void = testPastSoon): Promise<string> {
  const i = inputsOf(wallet)
  if (!i) throw new Error('Your agent has no strategy to edit yet.')
  if (sameEdit(editOf(i.s), c)) throw new Error('That’s how it trades now.')
  const run = await tryEdit(wallet, c)
  if (!run) throw new Error('It couldn’t test your edit on past prices just now. Try again in a minute.')
  const found = foundOfEdit(c, run, changeWords(c, run.markets))
  takeChange(wallet, found)
  const id = event(wallet, 'agent_edit', `You edited your agent’s rules: ${found.words}. It practises them now, and tests them on past prices.`)
  step(wallet, 'practice', 'learn', `You edited my rules: ${found.words}. On the last ${run.days} days of ${run.markets.join(' and ')} they made ${signed(run.pnl)} after fees, in ${run.trades} trade${run.trades === 1 ? '' : 's'}. I practise them now, and my real trades take them once 5 practice trades hold up. I’m ready when my practice and past prices both hold up.`, { key: `e:${id}` })
  retest(wallet)
  return 'It practises your edit now.'
}

/** Keeps a test's result for the rules it ran on (the current ones when `sig` is left out: tests). */
export function savePast(wallet: string, run: PastRun | null, sig?: string, error?: string) {
  table()
  const s = sig ?? inputsOf(wallet)?.sig
  if (!s) return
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
export function answerChange(wallet: string, answer: 'take' | 'keep' | 'back', retest: (wallet: string) => void = testPastSoon): string {
  const p = pastStateOf(wallet)
  if (answer === 'back') {
    if (!dropChange(wallet)) throw new Error('Your agent trades by your rules already.')
    const id = event(wallet, 'agent_change_back', 'Back to your rules. Your agent practises them again, and tests them on past prices.')
    step(wallet, 'practice', 'learn', 'Back to your rules. I practise them again, and test them on past prices.', { key: `e:${id}` })
    retest(wallet)
    return 'Back to your rules.'
  }
  const found = p.state === 'ok' ? p.adapt?.found : null
  if (!found) throw new Error('There’s no change to answer now. Its test may have run again: look once more.')
  if (answer === 'keep') {
    table()
    db().prepare("UPDATE agent_past SET answer = 'kept' WHERE wallet = ?").run(wallet)
    step(wallet, 'practice', 'learn', 'You kept your rules. I keep practising them.', { key: `kept:${p.state === 'ok' ? p.at : 0}` })
    return 'You kept your rules.'
  }
  takeChange(wallet, found)
  const id = event(wallet, 'agent_change', `You took your agent’s change: ${found.words}. It practises it now, and tests it on past prices.`)
  step(wallet, 'practice', 'learn', `You took my change: ${found.words}. I practise it now, and my real trades take it once 5 practice trades hold up. I’m ready when my practice and past prices both hold up.`, { key: `e:${id}` })
  retest(wallet)
  return 'It practises the change now.'
}
