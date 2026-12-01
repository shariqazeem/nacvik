/**
 * What makes a trade clean. Graduation counts discipline, never luck: a stop set before entry, risk
 * inside your limit, leverage inside your range, no stop widened mid-trade, no chasing a move that
 * already ran, no bigger trade straight after a loss, and never liquidated. PnL plays no part.
 */

export const LIMITS = {
  /** The most of your balance one trade may lose at its stop. */
  riskAtStop: 0.05,
  /** The highest leverage that counts as clean while you're learning. */
  maxLeverage: 5,
  /** "Straight after a loss": minutes, and how much bigger counts as bigger. */
  afterLossMin: 15,
  biggerThan: 1.25,
}

export type TradeFacts = {
  /** Fraction of the entry to the stop, set when the trade opened; null for none. */
  stopPct: number | null
  /** Margin as a share of the account when it opened. */
  riskPct: number
  leverage: number
  widened?: boolean
  chased?: boolean | null
  lastResult?: 'win' | 'loss' | null
  sinceLastMin?: number | null
  sizeVsLast?: number | null
  liquidated?: boolean
  /** For your agent's trades: you said you wouldn't have taken it. */
  reviewedNo?: boolean
}

export type RuleKey = 'stop' | 'risk' | 'leverage' | 'widened' | 'chased' | 'after-loss' | 'liquidated' | 'review'

export const RULE_TEXT: Record<RuleKey, string> = {
  stop: 'No stop loss when it opened',
  risk: 'Risked more than 5% of the balance at its stop',
  leverage: 'Above 5×',
  widened: 'Stop moved further away mid-trade',
  chased: 'Chased a move that already ran',
  'after-loss': 'Bigger trade straight after a loss',
  liquidated: 'Liquidated',
  review: 'You said you wouldn’t have taken it',
}

/** The share of the balance the trade loses if its stop is hit (the whole margin when there's no stop). */
export const riskAtStop = (f: TradeFacts) => (f.stopPct == null ? f.riskPct : f.riskPct * f.leverage * f.stopPct)

export function cleanCheck(f: TradeFacts): { clean: boolean; broken: RuleKey[] } {
  const broken: RuleKey[] = []
  if (f.liquidated) broken.push('liquidated')
  if (f.stopPct == null) broken.push('stop')
  if (riskAtStop(f) > LIMITS.riskAtStop + 1e-9) broken.push('risk')
  if (f.leverage > LIMITS.maxLeverage) broken.push('leverage')
  if (f.widened) broken.push('widened')
  if (f.chased) broken.push('chased')
  if (f.lastResult === 'loss' && f.sinceLastMin != null && f.sinceLastMin < LIMITS.afterLossMin && (f.sizeVsLast ?? 0) >= LIMITS.biggerThan) broken.push('after-loss')
  if (f.reviewedNo) broken.push('review')
  return { clean: broken.length === 0, broken }
}
