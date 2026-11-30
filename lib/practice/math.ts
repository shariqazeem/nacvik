/**
 * The numbers behind a practice trade, kept close to a real perps exchange so practice teaches the
 * real thing: taker fees on both sides, a little slippage (more on thin tokens), funding every hour,
 * and liquidation when the loss eats the margin down to the maintenance level.
 */

export type Side = 'long' | 'short'

/** Taker fee on each side of the trade, as a fraction of its size: Pacifica's base taker fee (0.04%). */
export const TAKER_FEE = 0.0004
/** Slippage on a perp: about half the spread of a busy order book. */
export const PERP_SLIPPAGE = 0.0002
/** Funding per hour on a token with no perp of its own: a typical rate, so holding still costs something. */
export const TOKEN_FUNDING = 0.0000125
/** Practice USDC everyone starts with, and their agent too. */
export const START_BALANCE = 1_000

/** Maintenance margin: half of what a position at the market's maximum leverage puts up. */
export const maintenanceRate = (maxLeverage: number) => 0.5 / Math.max(1, maxLeverage)

/** How far the fill lands from the mark: fixed on perps, growing with size against liquidity on tokens. */
export function slippage(kind: 'perp' | 'token', size: number, liquidity?: number | null): number {
  if (kind === 'perp') return PERP_SLIPPAGE
  const depth = Math.max(liquidity ?? 0, 1)
  return Math.min(0.03, Math.max(0.0005, (size / depth) * 0.5))
}

/** Buying pays up, selling gets less: opening a long or closing a short buys. */
export function fillPrice(mark: number, side: Side, slip: number, opening: boolean): number {
  const buying = (side === 'long') === opening
  return buying ? mark * (1 + slip) : mark * (1 - slip)
}

/** Where the position is liquidated: the move that leaves only maintenance margin. */
export function liquidationPrice(entry: number, side: Side, leverage: number, maxLeverage: number): number {
  const move = 1 / leverage - maintenanceRate(maxLeverage)
  return side === 'long' ? entry * (1 - move) : entry * (1 + move)
}

/** Profit or loss before fees and funding. */
export function grossPnl(side: Side, qty: number, entry: number, price: number): number {
  return side === 'long' ? qty * (price - entry) : qty * (entry - price)
}

export const hitStop = (side: Side, stop: number | null | undefined, price: number) => stop != null && (side === 'long' ? price <= stop : price >= stop)
export const hitTarget = (side: Side, target: number | null | undefined, price: number) => target != null && (side === 'long' ? price >= target : price <= target)
export const hitLiquidation = (side: Side, liq: number, price: number) => (side === 'long' ? price <= liq : price >= liq)

/** Funding for one hour: longs pay a positive rate, shorts receive it. Positive means the position pays. */
export const fundingFor = (side: Side, qty: number, mark: number, rate: number) => (side === 'long' ? 1 : -1) * qty * mark * rate

/** What's wrong with a stop or target, or null when it's fine. */
export function stopProblem(side: Side, entry: number, liq: number, stop: number | null, target: number | null): string | null {
  if (stop != null) {
    if (side === 'long' && stop >= entry) return 'A long’s stop loss goes below the entry price.'
    if (side === 'short' && stop <= entry) return 'A short’s stop loss goes above the entry price.'
    if (side === 'long' && stop <= liq) return 'That stop is past your liquidation price, so it would never trigger first.'
    if (side === 'short' && stop >= liq) return 'That stop is past your liquidation price, so it would never trigger first.'
  }
  if (target != null) {
    if (side === 'long' && target <= entry) return 'A long’s take profit goes above the entry price.'
    if (side === 'short' && target >= entry) return 'A short’s take profit goes below the entry price.'
  }
  return null
}
