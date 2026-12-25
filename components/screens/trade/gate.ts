import { usd } from '@/lib/client/format'
import type { Problem } from './order'

/**
 * What stands between you and an order: one thing at a time, and the button does it. A wallet, USDC, your yes to letting
 * Nacvik place orders; then the order itself. Pure.
 */
export type Gate =
  | { is: 'connect' | 'add' | 'approve' | 'open' }
  /** Nothing to press yet, and why. */
  | { is: 'reading'; words: string }
  /** Nothing to open here, and why. `limits`: your own limits are the reason. */
  | { is: 'shut'; words: string; limits?: boolean; /** The market to go back to. */ back?: { id: string; words: string } }

/**
 * What comes after a practice trade: your own wallet, USDC in it, or the next one with your own money. While your account
 * hasn't said what's in it, nobody knows, and nothing is promised.
 */
export type Then = 'connect' | 'add' | 'real' | 'unread'
export const thenOf = (g: Gate['is'], funded: boolean): Then => (g === 'connect' || g === 'add' ? g : funded ? 'real' : 'unread')

/**
 * What the order's button does. The figure in its words can change with every price, "Make it $9.42", and it's still the
 * same button: a press on it is meant.
 */
export const doesOf = (g: Gate['is'], p: Problem | null) => (g !== 'open' ? g : !p ? 'open' : `${p.fix ? 'fix' : p.raise ? 'raise' : p.add ? 'add' : 'say'} ${p.at}`)

export function gateOf(o: {
  symbol: string
  /** It can be traded: it has a perp. */
  perp: boolean
  connected: boolean
  /** Your account has said what's in it. One that isn't there yet has said so too: nothing. */
  read: boolean
  /** It should have been by now. */
  late: boolean
  funded: boolean
  approved: boolean
  /** What your day stop is, once it's reached. */
  stopped: number | null
}): Gate {
  if (!o.perp) return { is: 'shut', words: `${o.symbol} has no perp here, so it can’t be traded. Pick another market.` }
  if (!o.connected) return { is: 'connect' }
  if (!o.read) return { is: 'reading', words: o.late ? 'Your account didn’t load. Trying again' : 'Reading your account' }
  if (!o.funded) return { is: 'add' }
  if (!o.approved) return { is: 'approve' }
  if (o.stopped != null) return { is: 'shut', limits: true, words: `Your day stop is reached${o.stopped > 0 ? ` (−${usd(o.stopped)})` : ''}. Trading opens again at 00:00 UTC.` }
  return { is: 'open' }
}
