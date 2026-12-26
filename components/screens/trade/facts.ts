import { priceWords } from '@/components/stage/chart'
import { cash } from '@/components/ui/Numbers'
import { usd } from '@/lib/client/format'
import { OPEN_SLIP } from '@/lib/live/limits'
import type { Side } from '@/lib/practice/math'
import type { Order } from './order'
import { shortOf } from './start'

/**
 * What stands beside an order: its size and what it costs, where its leverage closes it out, and then only what's worth
 * knowing about this one, two lines at most. Pure.
 */
export type Fact = { key: 'size' | 'liq' | 'touch' | 'limit' | 'days' | 'hold'; words: string; /** Its last words. A press on them says what's in the loss at the stop. */ opens?: string }

/** A size in words: whole dollars, once a few cents say nothing. */
export const about = (n: number) => cash(n >= 50 ? Math.round(n) : n)
/** Near your limit: this much of it. */
const NEAR = 0.9

const opening = (before: string, fees: number): Fact => ({ key: 'size', words: `${before}, ${usd(fees)} in fees`, opens: `${usd(fees)} in fees` })
/** How big it is, and both its fees. */
export const sizeOf = (size: number, symbol: string, fees: number) => opening(`${about(size)} of ${symbol}`, fees)

const cents = (x: number) => Math.round(x * 100) / 100
/**
 * What's in a loss at a stop, in two lines that add up to it: the way there, both fees, and for real money what the price can
 * slip while it fills. The fees stay where they stood, because they're what you pressed. `dist`: how far the stop is, as a
 * share of the price. `amount`: what you put in, when it can't lose more than that.
 */
export function lossOf(o: { size: number; loses: number; fees: number; dist: number; amount?: number; slips: boolean }, whose: 'your' | 'its' = 'your'): Fact[] {
  const fees = cents(o.fees)
  const slip = o.slips ? cents(o.size * OPEN_SLIP) : 0
  // Leverage would close it out before it loses all three.
  const most = o.amount != null && o.loses > o.amount - 0.005 ? o.amount : null
  const way = most != null ? cents(o.size * o.dist) : cents(o.loses - fees - slip)
  return [opening(`${usd(way)} to ${whose} stop`, fees), { key: 'liq', words: `${slip ? `${usd(slip)} if the price slips${most != null ? ', and ' : ': '}` : ''}${most != null ? `${cash(most)} at most` : `${usd(o.loses)} in all`}` }]
}

export function factsOf(o: {
  symbol: string
  side: Side
  amount: number
  lev: number
  order: Order
  /** The amount came down by itself to fit your limit. */
  down: boolean
  /** A hand is on it, and what's wrong with it is only said once that lets go. */
  waits?: boolean
  price: number
  /** How many of its last days are drawn into it, for someone who sees them for the first time. */
  days?: number | null
  /** What holding it costs an hour, as a share of its size: longs pay when it's over zero. */
  funding: number | null
  /** Prices it has turned at. */
  levels: number[]
}): Fact[] {
  const { order: r, side, lev } = o
  const more: (Fact | null)[] = []
  const touch = shortOf(side, o.price, r.stop, o.levels)
  more.push(touch == null ? null : { key: 'touch', words: `A touch of ${priceWords(touch)} would end it` })
  if (r.cap != null) {
    if (o.down) more.push({ key: 'limit', words: `${cash(o.amount)} keeps a loss under your ${usd(r.cap)} limit` })
    // Past it, the order's own sentence names it, unless that has to wait.
    else if (r.loses > r.cap * NEAR && (r.loses <= r.cap + 0.005 || o.waits)) more.push({ key: 'limit', words: `Your limit is ${usd(r.cap)} a trade` })
  }
  if (o.funding != null && Math.abs(o.funding) * 24 >= 0.0005) {
    const day = r.size * o.funding * 24 * (side === 'long' ? 1 : -1)
    if (Math.abs(day) >= 0.01) more.push({ key: 'hold', words: day > 0 ? `Holding it costs ${usd(day)} a day` : `Holding it pays you ${usd(-day)} a day` })
  }
  if (o.days) more.push({ key: 'days', words: `Each thread is one of the last ${o.days} days` })
  return [
    sizeOf(r.size, o.symbol, r.fees),
    { key: 'liq', words: lev === 1 && side === 'long' ? 'No leverage to close you out' : `${lev}× closes you out at ${priceWords(r.liq)}` },
    ...more.filter(x => x != null).slice(0, 2),
  ]
}
