import type { Change, Found } from './adapt'
import type { PastRun } from './backtest'
import type { Strategy } from './learn'

/**
 * Your edit to its rules, on the Agent page: which way, how it goes in, the 1-hour trend, the stop and the take
 * profit. Pure. Kept inside its limits here, tested on past prices the way its own rules are (`tryEdit` in
 * lib/agent/past.ts), and laid over the strategy the way a change it found is (lib/agent/change.ts), marked as yours.
 */

/** The stop and take profit an edit can set. */
export const EDIT = { stop: [0.005, 0.05], target: [0.005, 0.1] } as const

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
const r4 = (x: number) => Math.round(x * 10_000) / 10_000
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The edit as the screen sent it, inside the bounds; null when a part is missing. */
export function cleanEdit(x: unknown): Change | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const raw = Array.isArray(o.sides) ? o.sides : []
  const sides = (['long', 'short'] as const).filter(s => raw.includes(s))
  const entry = o.entry === 'level' || o.entry === 'trend' ? o.entry : null
  const stop = num(o.stopPct)
  const target = num(o.targetPct)
  if (!sides.length || !entry || stop == null || target == null) return null
  // Going in with the trend is with the trend: the way its changes are tried (lib/agent/adapt.ts) and said.
  return { sides: [...sides], entry, withTrendOnly: entry === 'trend' || o.withTrendOnly === true, stopPct: r4(clamp(stop, EDIT.stop)), targetPct: r4(clamp(target, EDIT.target)) }
}

/** What it trades by now, as an edit: where the screen starts. */
export const editOf = (s: Pick<Strategy, 'sides' | 'entry' | 'withTrendOnly' | 'stopPct' | 'targetPct'>): Change => ({
  sides: (['long', 'short'] as const).filter(x => s.sides.includes(x)),
  entry: s.entry,
  withTrendOnly: s.withTrendOnly,
  stopPct: r4(s.stopPct),
  targetPct: r4(s.targetPct),
})

/** The same rules: the trend only counts where it changes anything, going in at a level. */
export const sameEdit = (a: Change, b: Change) =>
  a.entry === b.entry && (a.entry !== 'level' || a.withTrendOnly === b.withTrendOnly) && r4(a.stopPct) === r4(b.stopPct) && r4(a.targetPct) === r4(b.targetPct) && editOf(a).sides.join() === editOf(b).sides.join()

/** Your edit with its test, kept the way a change it found is. There's no pick to check: the whole window is both. */
export function foundOfEdit(c: Change, run: Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'from' | 'to'>, words: string): Found {
  const all = { trades: run.trades, wins: run.wins, pnl: run.pnl }
  const part = { ...all, from: run.from, to: run.to }
  return { change: c, words, picked: part, checked: part, all, by: 'you' }
}

/**
 * After you edit its rules, your agent keeps learning from your trades underneath. Once a few trades have closed
 * since your edit (or since you last kept it), it compares how you traded them with your edit: where your trades
 * went against your edit, and what it learned from all your trades leans the same way, it tells you, so an edit
 * never stops it learning. Your edit itself is never the news: only how you traded since.
 */
export const DRIFT_TRADES = 3
export type DriftField = 'sides' | 'entry' | 'trend' | 'stop' | 'target'
/** One of your trades since your edit, as its context recorded it (lib/agent/market-read.ts, TradeContext). */
export type Since = { side: 'long' | 'short'; stopPct: number | null; targetPct: number | null; withTrend: boolean | null; atLevel: boolean | null }
export type Drift = { n: number; fields: DriftField[]; edit: Change; learned: Change; used: string; yours: string; its: string }

const apart = (a: number, b: number) => Math.abs(a - b) > Math.max(0.001, 0.25 * Math.max(a, b))
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null
}
const most = (n: number, of: number) => of > 0 && n * 2 >= of

const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`
const way = (s: Change['sides']) => (s.length > 1 ? 'both ways' : s[0] === 'short' ? 'short only' : 'long only')
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/** A setting as the editor names it: "stop 1%", "long only", "at a level", "only with the 1-hour trend". */
const said = (f: DriftField, c: Change): string =>
  f === 'sides' ? way(c.sides) : f === 'entry' ? (c.entry === 'level' ? 'at a level' : 'with the trend') : f === 'trend' ? (c.withTrendOnly ? 'only with the 1-hour trend' : 'either way of the 1-hour trend') : f === 'stop' ? `stop ${pc(c.stopPct)}` : `take profit ${pc(c.targetPct)}`

/**
 * `since` is your trades opened after your edit (or after you last kept it), oldest first; `learned` is what it
 * learned from all your trades, without your edit. Null before DRIFT_TRADES trades, or when nothing you did since
 * goes against your edit with what it learned leaning the same way.
 */
export function driftOf(edit: Change, learned: Change, since: Since[]): Drift | null {
  const n = since.length
  if (n < DRIFT_TRADES) return null
  const fields: DriftField[] = []
  const used: string[] = []

  // Which way: most of your trades since went a way your edit leaves out, and it learned that way too.
  const out = since.filter(t => !edit.sides.includes(t.side))
  if (most(out.length, n) && out.every(t => learned.sides.includes(t.side))) {
    fields.push('sides')
    const sides = new Set(out.map(t => t.side))
    used.push(sides.size > 1 ? 'went both ways' : `went ${[...sides][0]}`)
  }
  // How it goes in: most of your trades since went in the other way, and it learned that way.
  const atLevel = since.filter(t => t.atLevel === true).length
  const known = since.filter(t => t.atLevel != null).length
  if (learned.entry !== edit.entry && known >= DRIFT_TRADES) {
    if (edit.entry === 'level' && most(known - atLevel, known)) (fields.push('entry'), used.push('went in away from levels'))
    if (edit.entry === 'trend' && most(atLevel, known)) (fields.push('entry'), used.push('went in at levels'))
  }
  // The 1-hour trend: your edit says only with it, most of your trades since went against it, and it learned either way.
  const against = since.filter(t => t.withTrend === false).length
  const read = since.filter(t => t.withTrend != null).length
  if (!fields.includes('entry') && edit.entry === 'level' && learned.entry === 'level' && edit.withTrendOnly && !learned.withTrendOnly && read >= DRIFT_TRADES && most(against, read)) {
    fields.push('trend')
    used.push('went against the 1-hour trend')
  }
  // Stop and take profit: what you used since sits apart from your edit, and it learned on the same side of it.
  for (const [f, k, name] of [['stop', 'stopPct', 'stop'], ['target', 'targetPct', 'take profit']] as const) {
    const m = median(since.map(t => t[k]).filter((x): x is number => x != null && x > 0))
    const vals = since.filter(t => t[k] != null && t[k]! > 0).length
    if (m == null || vals < DRIFT_TRADES || !apart(m, edit[k]) || !apart(learned[k], edit[k]) || Math.sign(m - edit[k]) !== Math.sign(learned[k] - edit[k])) continue
    fields.push(f)
    used.push(`used a ${pc(m)} ${name}`)
  }
  if (!fields.length) return null
  return { n, fields, edit, learned, used: listed(used), yours: listed(fields.map(f => said(f, edit))), its: listed(fields.map(f => said(f, learned))) }
}
