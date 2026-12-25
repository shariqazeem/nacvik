import type { Candle } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'

/**
 * A closed trade as it went: what it was worth over time, in units of what it risked, so a trade on SOL and one on PEPE
 * read the same way. 0 is where it opened and −1 is its stop. Points at equal steps from the open to the close: enough
 * to bend a line, not to read a price from. Pure.
 */
export const PATH_N = 25

export type PathOf = { side: Side; entry: number; exit: number; stop: number | null }

/** What a price is worth to a trade, in units of what it risked: with no stop, of 1% of the price. */
const worth = (t: PathOf) => {
  const risk = (t.stop != null && Math.abs(t.entry - t.stop)) || t.entry * 0.01
  const d = t.side === 'long' ? 1 : -1
  return (price: number) => (d * (price - t.entry)) / risk
}
const round = (x: number) => Math.round(Math.max(-9.99, Math.min(9.99, x)) * 100) / 100

/** All that's known without its candles: where it opened, and where it closed. */
export const lineTo = (t: PathOf): number[] => [0, round(worth(t)(t.exit))]

type Ran = { symbol: string; side: Side; at: number; entry: number; stop: number; exitAt: number | null; exit: number | null }
/**
 * The closed trades of a run on past prices, each as it went. Only for a run someone looks at: looking for a better
 * rule makes up to ninety of them (./adapt.ts), and nobody sees those.
 */
export function withPaths<T extends Ran>(list: T[], candles: (symbol: string) => Candle[] | undefined, frameMs: number): (T & { path?: number[] })[] {
  return list.map(t => {
    const cs = candles(t.symbol)
    if (t.exit == null || t.exitAt == null || !cs?.length) return t
    const openedAt = t.at * 1000
    const closedAt = t.exitAt * 1000
    // Its own candles, found without reading the whole month for every trade.
    let i = 0
    for (let n = cs.length; n > 0; ) {
      const half = n >> 1
      if (cs[i + half].ts + frameMs <= openedAt) (i += half + 1), (n -= half + 1)
      else n = half
    }
    let k = i
    while (k < cs.length && cs[k].ts < closedAt) k++
    return { ...t, path: pathBetween({ side: t.side, entry: t.entry, exit: t.exit, stop: t.stop, openedAt, closedAt }, cs.slice(i, k), frameMs) }
  })
}

/** Its path through the candles that closed while it was open (ms). None of them: the straight line. */
export function pathBetween(t: PathOf & { openedAt: number; closedAt: number }, candles: Candle[], frameMs: number): number[] {
  const at = worth(t)
  const pts: [number, number][] = [[t.openedAt, 0]]
  for (const c of candles) if (c.ts + frameMs > t.openedAt && c.ts + frameMs < t.closedAt) pts.push([c.ts + frameMs, at(c.c)])
  if (pts.length === 1) return lineTo(t)
  pts.push([t.closedAt, at(t.exit)])
  const out: number[] = []
  for (let i = 0, k = 0; i < PATH_N; i++) {
    const ms = t.openedAt + ((t.closedAt - t.openedAt) * i) / (PATH_N - 1)
    while (k < pts.length - 2 && pts[k + 1][0] < ms) k++
    const [t0, a] = pts[k]
    const [t1, b] = pts[k + 1]
    out.push(round(a + (b - a) * Math.max(0, Math.min(1, (ms - t0) / (t1 - t0 || 1)))))
  }
  return out
}

/**
 * Which of its practice an agent's ring is wound from, oldest first: once it has rules of its own, only the trades its
 * climb counts. What it did by other rules says nothing about these. `counted`: how many steps its climb has.
 */
export const onRing = <T>(practice: T[], counted: number, rules: boolean): T[] => (rules ? practice.slice(Math.max(0, practice.length - counted)) : practice)
