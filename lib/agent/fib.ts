/**
 * A Fib: how much of a move price has taken back. It's drawn from where the move began to where it ended, so 0 is where
 * it ended and 1 where it began. The chart, the page and the agent all read it here. Pure, no imports.
 */
export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const
/** The two your agent trades at. */
export const FIB_AT = [0.5, 0.618] as const

type Move = { price: number; price2?: number | null }
export const fibAt = (m: Move, share: number): number => (m.price2 == null ? m.price : m.price2 + (m.price - m.price2) * share)
/** How much of the move is taken back at this price: 0.4 is 40% of it. Under 0 price has gone on, over 1 it's back past the start. */
export const takenBack = (m: Move, price: number): number | null => (m.price2 == null || m.price2 === m.price ? null : (m.price2 - price) / (m.price2 - m.price))
