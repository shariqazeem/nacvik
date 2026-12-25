import { losesAt } from '@/lib/live/move'
import { MIN_STOP_PCT, OPEN_SLIP, riskCapUsd, type MyLimits } from '@/lib/live/limits'
import type { Side } from '@/lib/practice/math'

/** An open trade's sums: what it makes now, and how far each of its lines can go. Pure. */

export type Trade = { side: Side; entry: number; amount: number; stop: number | null; target: number | null; liq: number | null }

const dirOf = (side: Side) => (side === 'long' ? 1 : -1)

/** How far a price is, as a share of the one now. */
export const away = (price: number, to: number) => Math.abs(price - to) / price

/** What it makes if it closes at this price, both fees in. */
export const makesAt = (t: Pick<Trade, 'side' | 'entry' | 'amount'>, price: number, fee: number) => t.amount * (dirOf(t.side) * (price - t.entry) - (t.entry + price) * fee)

/**
 * How far its lines go. A stop goes as close to the price as the exchange takes, and as far as your limit a trade: one you
 * could drag your way past would be no limit. Where it stands now is always inside, also when your account has shrunk since.
 * `limited`: your limit is what ends it.
 */
export function boundsFor(t: Trade, price: number, o: { equity: number; mine: MyLimits | null; fee: number }): { stop: [number, number]; target: [number, number]; limited: boolean } {
  const d = dirOf(t.side)
  const near = MIN_STOP_PCT + 0.0005
  const close = price * (1 - d * near)
  // Before leverage closes it out, with the room a new order leaves.
  let far = t.liq != null && t.liq > 0 ? price - (price - t.liq) * 0.94 : price * (1 - d * 0.9)
  let limited = false
  if (o.mine) {
    // Half a cent inside it: the tick it lands on can be a little further.
    const cap = riskCapUsd(o.equity, o.mine) - 0.005
    const at = t.entry * (1 - d * (cap / (t.entry * t.amount) - OPEN_SLIP - 2 * o.fee))
    if (d * (at - far) > 0) {
      far = at
      limited = true
    }
  }
  if (t.stop != null && d * (t.stop - far) < 0) {
    far = t.stop
    limited = false
  }
  // It has moved so far that your limit is on the other side of the price: then it only comes closer.
  if (d * (far - close) > 0) {
    far = t.stop ?? close
    limited = false
  }
  const pair = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
  return { stop: pair(close, far), target: pair(price * (1 + d * near), price * (1 + d * 0.9)), limited }
}

/** What a stop of an open trade means, for the words beside it: what's lost there, or what's kept. `exact`: practice money, which closes right at its stop. */
export function atStop(t: Pick<Trade, 'side' | 'entry' | 'amount'>, stop: number, fee: number, exact = false): { loses: number } | { keeps: number } {
  const makes = makesAt(t, stop, fee)
  const loses = exact ? -makes : losesAt(t, stop, fee)
  return loses > 0 ? { loses } : { keeps: Math.max(0, makes) }
}
