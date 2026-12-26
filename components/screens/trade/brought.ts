import { OPEN_SLIP, type MarketSpec } from '@/lib/live/limits'
import { liquidationPrice, type Side } from '@/lib/practice/math'
import { away, type Kept, type Lines } from './order'
import { reach, targetFor } from './start'

/** There's still something to be made on the way to it: more than an order may slip as it goes in. */
const takes = (side: Side, price: number, target: number | null | undefined) => target != null && ((side === 'long' ? 1 : -1) * (target - price)) / price > OPEN_SLIP
/** Your agent's practice trade can still be taken as it is: the price is between its stop and its target, and near neither. */
export const takeable = (t: { side: Side; stop: number | null; target: number | null }, price: number) =>
  t.stop != null && ((t.side === 'long' ? 1 : -1) * (price - t.stop)) / price > OPEN_SLIP && (t.target == null || takes(t.side, price, t.target))

/** A trade as your agent has it. */
export type Brought = { side: Side; stop: number; target?: number }

/**
 * Your agent's trade at the price there is now: its stop, its target, and your own amount. It opens nothing. From here on
 * it's an order like any other. Pure.
 */
export function broughtAt(c: Brought, o: { price: number; spec: MarketSpec; start: { amount: number; lev: number }; maxLev: number; /** Where the lines of a new one go. */ usual: Lines; levels: number[] }): Kept {
  const { side } = c
  const { price, spec } = o
  // The market has gone past its stop since: it starts where any other one does.
  const own = (side === 'long' ? 1 : -1) * (price - c.stop) > 0
  const want = own ? c.stop : o.usual.stop

  // The stop stays where it is. When its leverage would close it out before that, there's less leverage.
  const liq = (lev: number) => liquidationPrice(price, side, lev, spec.maxLeverage)
  let lev = Math.max(1, Math.min(o.start.lev, o.maxLev))
  while (lev > 1 && away(price, want) > away(price, liq(lev)) * 0.94) lev--
  const [lo, hi] = reach(side, price, liq(lev)).stop
  const stop = Math.min(hi, Math.max(lo, want))
  const target = !own ? o.usual.target : takes(side, price, c.target) ? c.target! : targetFor(side, price, stop, o.levels)
  return { side, stop, target, lev, amount: o.start.amount, own: false }
}
