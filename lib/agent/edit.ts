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
