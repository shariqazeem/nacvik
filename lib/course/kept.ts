import type { Side } from '@/lib/practice/math'
import type { FirstTrade } from './first'

/**
 * A visitor's closed practice trades, apart from the day they were made on (./first.ts, ./firstrun.ts): your agent's ring
 * shows them on every page, the day itself runs on Trade alone. Pure.
 */

/** How many of them are kept. */
export const FIRST_KEPT = 20

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const HOW = ['stop', 'target', 'hand', 'liquidated', 'now']

/** Trades as they may be kept: anything that isn't a closed trade of ours is dropped. */
export function cleanTrades(x: unknown): FirstTrade[] {
  if (!Array.isArray(x)) return []
  return (x as FirstTrade[])
    .filter(t => t && typeof t.symbol === 'string' && (t.side === 'long' || t.side === 'short') && [t.margin, t.lev, t.entry, t.at, t.stop, t.firstStop, t.liq, t.hi, t.lo, t.exit, t.closedAt, t.pnl].every(num) && t.entry > 0 && HOW.includes(t.how as string))
    .slice(-FIRST_KEPT)
}

const dir = (side: Side) => (side === 'long' ? 1 : -1)
/** You moved the stop further from the entry than you first put it: a habit it won't copy. */
export const widened = (t: FirstTrade) => dir(t.side) * (t.stop - t.firstStop) < -t.entry * 0.0005
/** You moved the stop to your entry or past it: what the trade had made was kept. */
export const keptEven = (t: FirstTrade) => dir(t.side) * (t.stop - t.entry) >= 0
