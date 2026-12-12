/**
 * How a market moves, from a year of daily closes (CoinGecko's, across venues): a normal day (the median
 * move, up or down), a rough day (the move only 1 day in 20 is bigger than), and the worst day each way.
 * Put next to your leverage, these turn "5×" into dollars on an ordinary day, and show where an ordinary
 * bad day meets your liquidation. Pure: closes in, numbers out.
 */

export type Moves = {
  /** The median daily move, as a fraction (0.038 is 3.8%), either way. */
  normal: number
  /** The daily move 1 day in 20 is bigger than (the 95th percentile), either way. */
  rough: number
  /** The worst fall in one day (negative). */
  worstDown: number
  /** The biggest rise in one day (positive): the worst day for a short. */
  worstUp: number
  /** How many daily moves it read. */
  days: number
}

/** The fewest daily moves it reads a market from: under three weeks says too little. */
export const MIN_DAYS = 20

/** Linear interpolation between the closest ranks, on values sorted ascending. */
function quantile(sorted: number[], p: number) {
  const i = (sorted.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}

export function movesOf(closes: number[]): Moves | null {
  const r: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1]
    const b = closes[i]
    if (a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) r.push(b / a - 1)
  }
  if (r.length < MIN_DAYS) return null
  const abs = r.map(Math.abs).sort((a, b) => a - b)
  return { normal: quantile(abs, 0.5), rough: quantile(abs, 0.95), worstDown: Math.min(0, ...r), worstUp: Math.max(0, ...r), days: r.length }
}

/** The worst day for your side: a fall for a long, a rise for a short. Signed. */
export const worstFor = (m: Moves, side: 'long' | 'short') => (side === 'long' ? m.worstDown : m.worstUp)

/**
 * What a move of `move` (a fraction, either sign) does to `margin` dollars at `lev`×, in dollars: never more
 * than the margin, since liquidation takes all of it and no more.
 */
export const dollarsAt = (move: number, margin: number, lev: number) => Math.min(margin, Math.abs(move) * lev * margin)

/** True when a move that size, against you, reaches where `lev`× liquidates (`liqDist`, a fraction). */
export const wouldLiquidate = (move: number, liqDist: number) => Math.abs(move) >= liqDist
