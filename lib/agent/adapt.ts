import type { Side } from '@/lib/practice/math'
import { pastRun, type PastIn, type PastRun } from './backtest'
import type { Strategy } from './learn'
import { AGENT_LIMITS } from './limits'
import { endsOf, withEnds, type Ends } from './chartstop'
import { endsOn, onlyFar, ownSides, placeWords, timesWords } from './own'
import { PAST_TO_JUDGE } from './readiness'
import { wayWords, type WayOf } from './ways'

/**
 * When its rules don't hold up on past prices, it looks for one change that does, and asks you. It tries a small
 * set of nearby changes (which sides, how it goes in, the 1-hour trend, the stop and take profit) on the last 30
 * days, picks the best on the first 20 days only, then checks that one on the last 10, days the pick never saw. If
 * it holds up there too, it's offered; if not, nothing is. The change is yours to take, and its practice is what
 * makes it ready: past prices, not a promise. Pure, and it yields between tries so the engine's marking never waits.
 */

export type Change = { sides: Side[]; entry: Strategy['entry']; withTrendOnly: boolean } & Ends
export type Part = { trades: number; wins: number; pnl: number }
export type Found = {
  change: Change
  /** The change in words: "Short SOL on a bounce in a downtrend, stop 1%, take profit 2%". */
  words: string
  /** Where it was picked, where it was checked, and the whole window, in seconds. */
  picked: Part & { from: number; to: number }
  checked: Part & { from: number; to: number }
  all: Part
  /** Your own edit (lib/agent/edit.ts), tested on the whole window, rather than a change it found. */
  by?: 'you'
  /** For your edit: when you last kept it after it told you how you traded since (lib/agent/edit.ts, driftOf), in seconds. */
  kept?: number
}
/** `best` is its pick on the first 20 days with how it did on the last 10; `found` is the same, only when it held up. */
export type Adapted = { found: Found | null; best: Found | null; tried: number; base: Part; at: number }

/** Days the pick never sees: the end of the window, kept for the check. */
export const CHECK_DAYS = 10
const PAIRS: [number, number][] = [
  [0.01, 0.02],
  [0.015, 0.03],
  [0.02, 0.03],
  [0.02, 0.04],
  [0.03, 0.045],
]

const round2 = (n: number) => Math.round(n * 100) / 100
const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))

/** The changes it tries: every side, entry and trend choice, with its own stop and take profit and five common pairs. */
export function changesOf(s: Strategy): Change[] {
  const sides: Side[][] = [['long'], ['short'], ['long', 'short']]
  const pairs: Ends[] = [endsOf(s), ...PAIRS.map(([stopPct, targetPct]) => ({ stopPct, targetPct }))]
  const out = new Map<string, Change>()
  for (const sd of sides)
    for (const entry of new Set<Strategy['entry']>(['level', 'trend', s.entry]))
      for (const withTrendOnly of [true, false])
        for (const p of pairs) {
          const c: Change = { sides: sd, entry, withTrendOnly, ...p, stopPct: clamp(p.stopPct, AGENT_LIMITS.stopPct), targetPct: clamp(p.targetPct, AGENT_LIMITS.targetPct) }
          // Going in with the trend already follows it: the trend switch changes nothing there.
          if (entry === 'trend' && !withTrendOnly) continue
          // Your own conditions only go in on the sides they're for.
          if (entry === 'own' && !sd.every(x => ownSides(s.own ?? {}).includes(x))) continue
          // Nor does it add a side your way out says nothing about, with no take profit to end it either.
          if (!sd.every(x => endsOn(withEnds(s, c).own, x, c.targetPct))) continue
          out.set(JSON.stringify(c), c)
        }
  return [...out.values()].filter(c => !same(c, s))
}

const same = (c: Change, s: Strategy) =>
  c.entry === s.entry && c.withTrendOnly === s.withTrendOnly && c.stopPct === s.stopPct && c.targetPct === s.targetPct && Boolean(c.atChart) === Boolean(s.own?.stop) && c.times === endsOf(s).times && Boolean(c.toChart) === Boolean(s.own?.target) && c.sides.length === s.sides.length && c.sides.every(x => s.sides.includes(x))

/** A strategy with a change laid over it. */
export const withChange = (s: Strategy, { sides, entry, withTrendOnly, ...ends }: Change): Strategy => ({ ...s, sides, entry, withTrendOnly, ...withEnds(s, ends) })

/** One run's trades split at a moment (seconds): those that went in before, and those after. */
function split(run: PastRun, at: number): { before: Part; after: Part } {
  const part = (f: (t: number) => boolean): Part => {
    const ts = run.list.filter(t => t.pnl != null && f(t.at))
    return { trades: ts.length, wins: ts.filter(t => (t.pnl ?? 0) > 0).length, pnl: round2(ts.reduce((a, t) => a + (t.pnl ?? 0), 0)) }
  }
  return { before: part(t => t < at), after: part(t => t >= at) }
}

const pctWords = (x: number) => `${Number((x * 100).toFixed(2))}%`

/**
 * A strategy's way in, in words: "Short SOL on a bounce in a downtrend, stop 1%, take profit 2%". A way out of your own
 * stays as it is, whatever changes, and ends its trades: a take profit that's only as far as one goes says nothing of them.
 */
export function changeWords(c: Change, symbols: string[], s: Pick<WayOf, 'rsi' | 'rangeH' | 'own'> = {}): string {
  const m = symbols.length === 1 ? symbols[0] : symbols.length === 2 ? `${symbols[0]} and ${symbols[1]}` : 'its markets'
  const ways = c.sides.map(side => wayWords({ ...s, entry: c.entry }, side, m)).join(', and ')
  const trend = c.entry !== 'trend' && c.withTrendOnly ? ', only with the 1-hour trend' : ''
  const leave = s.own?.leave
  const ends = [`stop ${c.atChart && s.own?.stop ? placeWords(s.own.stop, c.sides) : pctWords(c.stopPct)}`, ...(c.toChart && s.own?.target ? [`take profit ${placeWords(s.own.target, c.sides, 'target')}`] : c.times ? [`take profit ${timesWords(c.times)}`] : onlyFar(leave, c.targetPct) ? [] : [`take profit ${pctWords(c.targetPct)}`]), ...(leave ? ['closing by your rule'] : [])].join(', ')
  const text = `${ways}${trend}, ${ends}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Looks for one change that holds up: the best on the first 20 days (at least PAST_TO_JUDGE trades, above $0), then
 * checked on the last 10 (at least 3 trades there, $0 or better), and $0 or better over all 30 and better than
 * yours there. Only the pick is checked: trying the next one after it fails would let the last 10 days choose.
 */
export async function adaptOf(i: Omit<PastIn, 's'> & { s: Strategy }, base: PastRun, o: { yieldEvery?: number } = {}): Promise<Adapted> {
  const to = base.to
  const cut = to - CHECK_DAYS * 86_400
  const tried: { c: Change; run: PastRun; parts: { before: Part; after: Part } }[] = []
  const all = changesOf(i.s)
  for (let k = 0; k < all.length; k++) {
    if (o.yieldEvery !== 0 && k % (o.yieldEvery ?? 4) === 0) await new Promise(r => setImmediate(r))
    const run = pastRun({ ...i, s: withChange(i.s, all[k]) })
    tried.push({ c: all[k], run, parts: split(run, cut) })
  }
  const part = (r: PastRun): Part => ({ trades: r.trades, wins: r.wins, pnl: r.pnl })
  const res: Adapted = { found: null, best: null, tried: tried.length, base: part(base), at: Math.floor(Date.now() / 1000) }
  const pick = tried.filter(t => t.parts.before.trades >= PAST_TO_JUDGE && t.parts.before.pnl > 0).sort((a, b) => b.parts.before.pnl - a.parts.before.pnl)[0]
  if (!pick) return res
  const { before, after } = pick.parts
  res.best = {
    change: pick.c,
    words: changeWords(pick.c, base.markets, i.s),
    picked: { ...before, from: base.from, to: cut },
    checked: { ...after, from: cut, to },
    all: part(pick.run),
  }
  const holds = after.trades >= 3 && after.pnl >= 0 && pick.run.pnl >= 0 && pick.run.trades >= PAST_TO_JUDGE && pick.run.pnl > base.pnl
  if (holds) res.found = res.best
  return res
}
