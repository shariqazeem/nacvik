import type { Change, Found } from './adapt'
import type { PastRun } from './backtest'
import { endsOf, type Ends } from './chartstop'
import type { Strategy } from './learn'
import { andList } from '@/lib/client/format'
import { AGENT_LIMITS } from './limits'
import { endsOn, goesIn, ownSides, timesWords, type Own } from './own'
import type { Count, CountsFor } from './since'
import { isWay, WAY_CHIP } from './ways'

/**
 * Your edit to its rules, on the Agent page: which way, how it goes in, the 1-hour trend, the stop and the take
 * profit. Pure. Kept inside its limits here, tested on past prices the way its own rules are (`tryEdit` in
 * lib/agent/past.ts), and laid over the strategy the way a change it found is (lib/agent/change.ts), marked as yours.
 */

/** The stop and take profit an edit can set: any its strategy can have, so changing one thing never moves another. */
export const EDIT = { stop: AGENT_LIMITS.stopPct, target: AGENT_LIMITS.targetPct } as const

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
const r4 = (x: number) => Math.round(x * 10_000) / 10_000
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/**
 * The edit as the screen sent it, inside the bounds; null when a part is missing. `own`: the conditions you gave its
 * strategy, which it can go in on again, on the sides they're for. `was`: what it trades by now. A side that nothing but
 * its stop would end is left out, unless it trades it that way already.
 */
export function cleanEdit(x: unknown, own?: Own, was?: Pick<Change, 'sides' | 'targetPct'>): Change | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const raw = Array.isArray(o.sides) ? o.sides : []
  const entry = isWay(o.entry) ? o.entry : o.entry === 'own' && goesIn(own) ? 'own' : null
  const stop = num(o.stopPct)
  const target = num(o.targetPct)
  if (!entry || stop == null || target == null) return null
  // A take profit the chart sets, or one that goes by its stop, ends either side; one of so many percent has to be nearer than a backstop.
  const kept = own && { ...own, ...(o.atChart === true && o.times != null ? {} : { stop: undefined }), ...(o.toChart === true ? {} : { target: undefined }) }
  const ends = (s: 'long' | 'short') => endsOn(kept, s, clamp(target, EDIT.target)) || Boolean(was?.sides.includes(s) && !endsOn(own, s, was.targetPct))
  const sides = (entry === 'own' ? ownSides(own!) : (['long', 'short'] as const)).filter(s => raw.includes(s) && ends(s))
  if (!sides.length) return null
  // What the chart sets is the strategy's own: an edit keeps it, or has a percent in its place.
  const at = o.atChart === true ? own?.stop : undefined
  const to = o.toChart === true ? own?.target : undefined
  if ((o.atChart === true && !at) || (o.toChart === true && !to)) return null
  // Going in with the trend is with the trend: the way its changes are tried (lib/agent/adapt.ts) and said.
  return { sides: [...sides], entry, withTrendOnly: entry === 'trend' || o.withTrendOnly === true, stopPct: r4(clamp(stop, EDIT.stop)), targetPct: r4(clamp(target, EDIT.target)), ...(at ? { atChart: true as const } : {}), ...(to ? { toChart: true as const } : at?.r && o.times === at.r ? { times: at.r } : {}) }
}

/** What it trades by now, as an edit: where the screen starts. */
export const editOf = (s: Pick<Strategy, 'sides' | 'entry' | 'withTrendOnly' | 'stopPct' | 'targetPct'> & Partial<Pick<Strategy, 'own'>>): Change => ({
  sides: (['long', 'short'] as const).filter(x => s.sides.includes(x)),
  entry: s.entry,
  withTrendOnly: s.withTrendOnly,
  ...endsOf(s),
  stopPct: r4(s.stopPct),
  targetPct: r4(s.targetPct),
})

/** The same stop, and the same take profit: the chart's is one stop, however far it may be. */
export const sameStop = (a: Ends, b: Ends) => Boolean(a.atChart) === Boolean(b.atChart) && (a.atChart === true || r4(a.stopPct) === r4(b.stopPct))
export const sameTarget = (a: Ends, b: Ends) => a.times === b.times && Boolean(a.toChart) === Boolean(b.toChart) && (a.times != null || a.toChart === true || r4(a.targetPct) === r4(b.targetPct))

/** The same rules: the trend only counts where it changes anything (going in with the trend is always with it). */
export const sameEdit = (a: Change, b: Change) =>
  a.entry === b.entry && (a.entry === 'trend' || a.withTrendOnly === b.withTrendOnly) && sameStop(a, b) && sameTarget(a, b) && editOf(a).sides.join() === editOf(b).sides.join()

/**
 * Its practice counts for `on`, the rules it was made on. Whether it says nothing about `to`, which you made of `from`:
 * another way in, a side it didn't trade, no longer only with the trend, or a stop or take profit more than a quarter
 * away. A side fewer, or only with the trend, just leaves out some of the trades it practised, so what it learned on the
 * rest still stands, and all of them do once you go back. Only what you moved is looked at: a number it has learned to
 * set otherwise since is no change of yours.
 */
export function startsOver(on: Change, from: Change, to: Change): boolean {
  const trend = (c: Change) => c.entry === 'trend' || c.withTrendOnly
  const far = (k: 'stopPct' | 'targetPct') => {
    const [same, by] = k === 'stopPct' ? [sameStop, (c: Change) => c.atChart] : [sameTarget, (c: Change) => c.toChart ?? c.times]
    // Set by the chart, or by its stop, it's another one altogether.
    return !same(from, to) && (by(on) !== by(to) || (by(to) == null && apart(on[k], to[k])))
  }
  return (
    (from.entry !== to.entry && on.entry !== to.entry) ||
    to.sides.some(x => !from.sides.includes(x) && !on.sides.includes(x)) ||
    (trend(from) && !trend(to) && trend(on)) ||
    far('stopPct') ||
    far('targetPct')
  )
}

/** What a change of yours does to its practice count, for the page that says it before you press and the server that does it. */
export function countAfter(c: CountsFor<Change> | null | undefined, from: Change, to: Change): Count {
  if (c?.back && !startsOver(c.back.on, c.back.left, to)) return 'back'
  return startsOver(c?.on ?? from, from, to) ? 'again' : null
}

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
/** A setting as the editor names it: "stop 1%", "long only", "at a level", "only with the 1-hour trend". */
const said = (f: DriftField, c: Change): string =>
  f === 'sides' ? way(c.sides) : f === 'entry' ? WAY_CHIP[c.entry].toLowerCase().replace('rsi', 'RSI') : f === 'trend' ? (c.withTrendOnly ? 'only with the 1-hour trend' : 'with or against the 1-hour trend') : f === 'stop' ? (c.atChart ? 'its stop by the chart' : `stop ${pc(c.stopPct)}`) : c.toChart ? 'its take profit by the chart' : `take profit ${c.times ? timesWords(c.times) : pc(c.targetPct)}`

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
    // What the chart sets has no percent to hold yours against.
    if (f === 'stop' ? edit.atChart : edit.times || edit.toChart) continue
    if (m == null || vals < DRIFT_TRADES || !apart(m, edit[k]) || !apart(learned[k], edit[k]) || Math.sign(m - edit[k]) !== Math.sign(learned[k] - edit[k])) continue
    fields.push(f)
    used.push(`used a ${pc(m)} ${name}`)
  }
  if (!fields.length) return null
  return { n, fields, edit, learned, used: andList(used), yours: andList(fields.map(f => said(f, edit))), its: andList(fields.map(f => said(f, learned))) }
}
