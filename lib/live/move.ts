import { endAtStop, MIN_STOP_PCT, stopOnTick, toStep, toStepUp } from './limits'
import type { PacOrder, PacPosition } from './pacifica'

/**
 * Moving the stop or the take profit of an open trade: which of the exchange's open orders are that trade's, and where a
 * new one may stand. Pure on purpose, so the chart can say no while you drag, in the words and with the arithmetic the
 * server uses (./real.ts, moveLine). A stop can always move closer. Further away, the trade can lose more, so your limit
 * a trade and your day stop hold for it as they did when it opened: one you could drag your way past would be no limit.
 */

/** The two lines of an open trade. */
export type Part = 'stop' | 'target'
type Side = 'long' | 'short'

/** An open trade, as a line on it needs to know it. `price`: the market's now. */
export type OpenTrade = { side: Side; entry: number; amount: number; price: number; liquidation: number | null }

export const partWord = (part: Part) => (part === 'stop' ? 'stop' : 'take profit')

/** A stop belongs on the losing side of the price, a take profit on the other. */
const under = (side: Side, part: Part) => (part === 'stop') === (side === 'long')

/** Whether the price still has to come to it. */
export const lineAhead = (side: Side, part: Part, at: number, price: number) => (under(side, part) ? at < price : at > price)

/** A price for a line on the market's tick, rounded as an order's is: a stop never tighter than asked, a take profit never further. */
export const lineOnTick = (side: Side, part: Part, price: number, tick: number): string => (part === 'stop' ? stopOnTick(side, price, tick) : side === 'long' ? toStep(price, tick) : toStepUp(price, tick))

/** Why a line can't stand at a price, in a sentence, or null when it can. */
export function lineProblem(p: OpenTrade, part: Part, to: number): string | null {
  if (!(to > 0) || !(p.price > 0)) return `Pick a price for your ${partWord(part)}.`
  if (!lineAhead(p.side, part, to, p.price)) return `A ${p.side}’s ${partWord(part)} goes ${under(p.side, part) ? 'below' : 'above'} the price.`
  if (Math.abs(p.price - to) / p.price < MIN_STOP_PCT - 1e-12) return `That close to the price it would end the trade at once. Leave at least ${(MIN_STOP_PCT * 100).toFixed(1)}%, or close the trade.`
  // The same room before liquidation a new order leaves.
  if (part === 'stop' && p.liquidation != null && p.liquidation > 0 && Math.abs(p.price - to) >= Math.abs(p.price - p.liquidation) * 0.95) return 'That stop is past where this trade would be liquidated, so it would never trigger first.'
  return null
}

/** What an open trade loses at a stop there, up to the cent, with the fees and the slippage its ticket counted. Nothing once the stop is far enough past its entry. */
export const losesAt = (p: Pick<OpenTrade, 'side' | 'entry' | 'amount'>, stop: number, fee?: number): number =>
  Math.max(0, Math.ceil(-endAtStop({ side: p.side, entry: p.entry, margin: p.entry * p.amount, lev: 1, stop }, fee) * 100 - 1e-6) / 100)

/** Whether a stop there can only lose less than the one it replaces. The first one a trade gets always does. */
export const isCloser = (side: Side, was: number | null, to: number) => was == null || (side === 'long' ? to >= was : to <= was)

/** The stops, or the take profits, of an open position among the account's open orders. */
export const linesOf = (orders: PacOrder[], p: Pick<PacPosition, 'symbol' | 'side'>, part: Part): PacOrder[] =>
  orders.filter(x => x.symbol === p.symbol && x.reduce_only && x.side !== p.side && x.stop_price != null && x.order_type.startsWith('take_profit') === (part === 'target'))

/** One for the whole position, whatever its size becomes: the exchange lists those with no amount. */
export const isWhole = (x: Pick<PacOrder, 'initial_amount'>, p: Pick<PacPosition, 'amount'>) => !(Number(x.initial_amount) > 0) || Number(x.initial_amount) >= Number(p.amount) * 0.999

/** Of several, the price of the one that fills first: the nearest to the market's. */
export function firstToFill(side: Side, part: Part, lines: Pick<PacOrder, 'stop_price'>[]): number | null {
  const at = lines.map(x => Number(x.stop_price)).filter(x => x > 0)
  return at.length ? (under(side, part) ? Math.max(...at) : Math.min(...at)) : null
}
