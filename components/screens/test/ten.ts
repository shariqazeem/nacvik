import { TEST_LOSS_USD, TEST_TRADES, type LiveTest } from '@/lib/live/livetest'
import { lean, type Box } from '../rules/run'
import type { Trade } from '../past/trades'

/**
 * A live test as one line of money: ten places from left to right, a trade for each. It starts at nothing, goes through
 * every trade the way that trade went, and stands over the floor it stops before. Pure.
 */

export type Spot = {
  /** 1 to 10. */
  n: number
  /** `next`: it's looking for this one. `still`: it isn't its turn yet. */
  is: 'over' | 'open' | 'next' | 'still'
  /** Null for one your account hasn't told us about yet, and for one that's still to come. */
  trade: Trade | null
  /** What the test has made after it, in dollars; for one that's open, what it stands at now. */
  at: number
  /** The way there from the one before: dollars, at even steps. */
  went: number[]
}
export type Ten = {
  spots: Spot[]
  /** The top of the picture, in dollars. Its floor is −$2. */
  top: number
  /** What it has made with what's open now. */
  now: number
}

const FLOOR = -TEST_LOSS_USD
/** One trade's way in dollars, from nothing to what it made: its path is in units of what it risked, before fees. */
export function wentOf(t: Pick<Trade, 'path' | 'pnl' | 'view'>): number[] {
  const { path, pnl, view: v } = t
  const n = path.length - 1
  if (n < 1) return [0, pnl]
  const risked = v?.stop != null && v.entry > 0 ? (v.size * Math.abs(v.entry - v.stop)) / v.entry : 0
  const unit = risked || Math.abs(pnl) / Math.max(0.2, Math.abs(path[n]))
  const off = path[n] * unit - pnl
  return path.map((r, i) => r * unit - (off * i) / n)
}

/** Its trades of this test, oldest first: none can be from another, since the account makes no other real trade while one runs. */
export const tradesOf = (test: Pick<LiveTest, 'startedAt' | 'endedAt'>, real: Trade[]) =>
  real.filter(t => t.closedAt != null && t.at >= test.startedAt - 5 && t.at <= (test.endedAt ?? Infinity) + 5).sort((a, b) => a.at - b.at)

export function tenOf(test: LiveTest | null, real: Trade[], open: Trade | null): Ten {
  const spots: Spot[] = []
  let sum = 0
  const add = (is: Spot['is'], trade: Trade | null, went: number[]) => {
    const from = sum
    sum = from + went[went.length - 1]
    spots.push({ n: spots.length + 1, is, trade, at: sum, went: went.map(x => from + x) })
  }
  const running = test != null && test.endedAt == null
  if (test) {
    const known = tradesOf(test, real).slice(0, test.closed)
    for (const t of known) add('over', t, wentOf(t))
    // Its count comes before its trades do: the ones on their way share what's left of its result.
    const missing = test.closed - known.length
    const rest = test.pnl - sum
    for (let i = 0; i < missing; i++) add('over', null, [0, rest / missing])
    if (open && spots.length < TEST_TRADES) add('open', open, [0, open.pnl])
    else if (test.open > 0 && spots.length < TEST_TRADES) add('open', null, [0, 0])
  }
  const now = sum
  if (running && !spots.some(s => s.is === 'open') && spots.length < TEST_TRADES) spots.push({ n: spots.length + 1, is: 'next', trade: null, at: now, went: [] })
  // One that's over has no more to come.
  if (!test || running) while (spots.length < TEST_TRADES) spots.push({ n: spots.length + 1, is: 'still', trade: null, at: now, went: [] })
  return { spots, top: Math.max(0.6, ...spots.flatMap(s => [s.at, ...s.went])) * 1.16, now }
}

/** Where they stand, for a picture `box` wide and high: its start on the left, the ten places evenly to the right edge. */
export const xOf = (n: number, b: Box) => b.x0 + (n / TEST_TRADES) * (b.x1 - b.x0)
export const yOf = (usd: number, top: number, b: Box) => b.y0 + ((top - Math.max(FLOOR, usd)) / (top - FLOOR)) * (b.y1 - b.y0)

/** How high and how low the line runs within `half` of `x`: what words that stand there have to be clear of. `y` is the place itself. */
export function runsAt(x: number, y: number, half: number, ways: [number, number][][]): [number, number] {
  let [lo, hi] = [y, y]
  for (const w of ways)
    for (let i = 1; i < w.length; i++) {
      const [[ax, ay], [bx, by]] = [w[i - 1], w[i]]
      const [l, r] = [Math.max(x - half, ax), Math.min(x + half, bx)]
      if (l > r) continue
      // Where it comes into that room, and where it leaves it.
      for (const q of [l, r]) {
        const at = bx === ax ? by : ay + ((by - ay) * (q - ax)) / (bx - ax)
        lo = Math.min(lo, at)
        hi = Math.max(hi, at)
      }
    }
  return [lo, hi]
}

/**
 * Whether a result stands over its place or under it. What won stands over the line and what lost under it, unless the
 * other side is much nearer to its place, or there's no room before the floor.
 */
export function sideOf(y: number, won: boolean, [lo, hi]: [number, number]): 'over' | 'under' {
  const [up, down] = [y - lo, hi - y]
  if (hi > 86) return 'over'
  return won ? (up - down > FAR ? 'under' : 'over') : down - up > FAR ? 'over' : 'under'
}
/** How much further from its place it may stand on its own side, in hundredths of the picture's height. */
const FAR = 7

/** The points of one trade's way. It's wire: it bends, it doesn't fold. */
export const wayOf = (s: Spot, top: number, b: Box): [number, number][] =>
  lean(lean(s.went.map((m, i): [number, number] => [xOf(s.n - 1 + i / Math.max(1, s.went.length - 1), b), yOf(m, top, b)])))
