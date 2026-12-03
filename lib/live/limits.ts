import { liquidationPrice, stopProblem, TAKER_FEE, type Side } from '@/lib/practice/math'

/**
 * Real money's one set of limits and the pure checks behind every real order, yours or your agent's:
 * up to $25 a trade, 3× at most, a stop on every order, and trading stops for the day at −$10. Pure on
 * purpose (no database, no network, no secrets), so the browser, the server, the engine and the tests
 * all run the same arithmetic.
 */

export type RealLimits = { perTradeUsd: number; maxLeverage: number; stopRequired: true; dailyLossUsd: number }
export const REAL_LIMITS: RealLimits = { perTradeUsd: 25, maxLeverage: 3, stopRequired: true, dailyLossUsd: 10 }

/** The most a trade can be: $25 at 3×. */
export const MAX_NOTIONAL_USD = REAL_LIMITS.perTradeUsd * REAL_LIMITS.maxLeverage
/** Pacifica's smallest order, as notional. */
export const MIN_NOTIONAL_USD = 10
/** A stop closer than this would be hit by the fill itself. */
export const MIN_STOP_PCT = 0.002
/** A proposal waits this long for Place it or Skip this one. */
export const PROPOSAL_TTL_SEC = 600
/** Slippage allowed on a market order, in percent: opening, and closing (wider, so a close fills). */
export const OPEN_SLIPPAGE = '0.5'
export const CLOSE_SLIPPAGE = '1'
/** Pacifica's withdrawal fee, taken from the amount. */
export const WITHDRAW_FEE_USD = 1

export type AgentMode = 'off' | 'ask' | 'auto'

/** The agent's mode from what's stored, old values included: 'on' was auto; 'off' and 'paused' are off. */
export function modeOf(status: string | null | undefined): AgentMode {
  if (status === 'auto' || status === 'on') return 'auto'
  if (status === 'ask') return 'ask'
  return 'off'
}

export const utcDay = (sec: number) => Math.floor(sec / 86_400)

const decimalsOf = (step: number) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))

/** Rounds down to the market's step (lot size for amounts, tick size for prices) and writes it plainly. */
export function toStep(value: number, step: number): string {
  if (!(step > 0)) return String(value)
  const n = Math.floor(value / step + 1e-9) * step
  return n.toFixed(decimalsOf(step))
}

/** Rounds up to the market's step. */
export function toStepUp(value: number, step: number): string {
  if (!(step > 0)) return String(value)
  const n = Math.ceil(value / step - 1e-9) * step
  return n.toFixed(decimalsOf(step))
}

/** What the order checks need to know about a Pacifica market. */
export type MarketSpec = { symbol: string; maxLeverage: number; minOrder: number; tick: number; lot: number }

/** A real order as asked for. The stop and target come as a distance from the price, or as prices. */
export type OrderAsk = {
  side: Side
  marginUsd: number
  leverage: number
  stopPct?: number | null
  targetPct?: number | null
  stopPrice?: number | null
  targetPrice?: number | null
}

/** A real order ready for Pacifica: the amount on the lot, the stop and target on the tick, and its worst case. */
export type BuiltOrder = {
  symbol: string
  side: Side
  /** Pacifica's side: bid buys, ask sells. */
  pacSide: 'bid' | 'ask'
  amount: string
  mark: number
  notional: number
  marginUsd: number
  leverage: number
  stop: string
  target: string | null
  /** Where this trade alone would be liquidated (an estimate; Pacifica's own number shows once it fills). */
  liquidation: number
  /** The loss if the stop fills at its price, with the taker fee on both sides. */
  worstUsd: number
}

const money = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`
const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/**
 * Every check a real order goes through before it's signed, with the reason in a sentence when it fails:
 * the amount and leverage inside the limits, a stop on the right side of the price and before liquidation,
 * a take profit on the other side, Pacifica's $10 minimum after rounding to the lot.
 */
export function buildOrder(m: MarketSpec, mark: number, o: OrderAsk, takerFee = TAKER_FEE): BuiltOrder {
  if (!(mark > 0)) throw new Error(`No live price for ${m.symbol} on Pacifica right now. Try again in a moment.`)
  if (o.side !== 'long' && o.side !== 'short') throw new Error('Pick long or short.')
  if (!ok(o.marginUsd) || o.marginUsd <= 0) throw new Error('Pick an amount for the trade.')
  if (o.marginUsd > REAL_LIMITS.perTradeUsd + 1e-9) throw new Error(`Real trades are up to ${money(REAL_LIMITS.perTradeUsd)} each.`)
  const maxLev = Math.max(1, Math.min(REAL_LIMITS.maxLeverage, Math.floor(m.maxLeverage) || 1))
  if (!ok(o.leverage) || !Number.isInteger(o.leverage) || o.leverage < 1) throw new Error(`Pick a whole leverage from 1× to ${maxLev}×.`)
  if (o.leverage > maxLev) throw new Error(maxLev < REAL_LIMITS.maxLeverage ? `${m.symbol} goes up to ${maxLev}× on Pacifica.` : `Real trades go up to ${REAL_LIMITS.maxLeverage}×.`)

  const long = o.side === 'long'
  const stopRaw = ok(o.stopPrice) ? o.stopPrice : ok(o.stopPct) && o.stopPct > 0 ? (long ? mark * (1 - o.stopPct) : mark * (1 + o.stopPct)) : null
  if (stopRaw == null || !(stopRaw > 0)) throw new Error('Every real order needs a stop loss.')
  const targetRaw = ok(o.targetPrice) ? o.targetPrice : ok(o.targetPct) && o.targetPct > 0 ? (long ? mark * (1 + o.targetPct) : mark * (1 - o.targetPct)) : null

  const amount = toStep((o.marginUsd * o.leverage) / mark, m.lot)
  const notional = Number(amount) * mark
  const minimum = Math.max(MIN_NOTIONAL_USD, ok(m.minOrder) ? m.minOrder : 0)
  if (!(Number(amount) > 0) || notional < minimum - 1e-9) {
    throw new Error(`Pacifica’s smallest order is ${money(minimum)}. ${money(o.marginUsd)} at ${o.leverage}× comes to ${money(notional)}.`)
  }

  // Stops round away from the price (never tighter than asked); take profits round toward it.
  const stop = long ? toStep(stopRaw, m.tick) : toStepUp(stopRaw, m.tick)
  const target = targetRaw == null ? null : long ? toStep(targetRaw, m.tick) : toStepUp(targetRaw, m.tick)
  const stopN = Number(stop)
  const liquidation = liquidationPrice(mark, o.side, o.leverage, m.maxLeverage)
  const wrong = stopProblem(o.side, mark, liquidation, stopN, target == null ? null : Number(target))
  if (wrong) throw new Error(wrong)
  const stopDist = Math.abs(mark - stopN) / mark
  if (stopDist < MIN_STOP_PCT - 1e-12) throw new Error(`Put the stop at least ${(MIN_STOP_PCT * 100).toFixed(1)}% from the price.`)
  const liqDist = Math.abs(mark - liquidation) / mark
  if (stopDist >= liqDist * 0.95) throw new Error('That stop is past where this trade would be liquidated, so it would never trigger first.')

  const worstUsd = Math.ceil((notional * stopDist + notional * takerFee * 2) * 100) / 100
  return { symbol: m.symbol, side: o.side, pacSide: long ? 'bid' : 'ask', amount, mark, notional, marginUsd: o.marginUsd, leverage: o.leverage, stop, target, liquidation, worstUsd }
}

/** The smallest margin whose amount, rounded down to the lot, still meets Pacifica's minimum at this leverage. */
export function leastMargin(m: MarketSpec, mark: number, leverage: number): number {
  const lots = Math.ceil(Math.max(MIN_NOTIONAL_USD, ok(m.minOrder) ? m.minOrder : 0) / (mark * m.lot) - 1e-9)
  return Math.ceil(((lots * m.lot * mark * 1.002) / Math.max(1, leverage)) * 100) / 100
}

/**
 * Your agent's size for a real trade: its strategy's share of the account, at its leverage, inside the
 * limits ($25, 3×) and your size rule if you set one. A small account (or a small rule) still gets
 * Pacifica's $10 minimum when there's room for it; null when there isn't.
 */
export function agentSize(o: { equity: number; available: number; marginPct: number; leverage: number; market: MarketSpec; mark: number; maxMarginUsd?: number | null }): { marginUsd: number; leverage: number } | null {
  const m = o.market
  if (!(o.mark > 0) || !(m.lot > 0)) return null
  const leverage = Math.max(1, Math.min(Math.floor(o.leverage) || 1, REAL_LIMITS.maxLeverage, Math.floor(m.maxLeverage) || 1))
  const least = leastMargin(m, o.mark, leverage)
  const want = ok(o.equity) && ok(o.marginPct) ? Math.floor(o.equity * o.marginPct * 100) / 100 : 0
  if (least > REAL_LIMITS.perTradeUsd) return null
  const cap = Math.min(REAL_LIMITS.perTradeUsd, ok(o.maxMarginUsd) && o.maxMarginUsd > 0 ? o.maxMarginUsd : Infinity)
  const marginUsd = Math.max(least, Math.min(cap, Math.max(want, least)))
  if (!(o.available * 0.9 >= marginUsd)) return null
  return { marginUsd, leverage }
}

export const stoppedToday = (pnl: number) => pnl <= -REAL_LIMITS.dailyLossUsd + 1e-9

/**
 * Today's profit or loss on Pacifica, from its own equity history (points every 15 minutes, each with the
 * PnL since the account opened): the equity now, less what was deposited (taken from the latest point,
 * plus any deposit or withdrawal since), less the PnL at 00:00 UTC. Deposits and withdrawals never count.
 */
export function pnlToday(o: { equityNow: number; points: { equity: number; pnl: number; at: number }[]; flows: { amount: number; at: number }[]; dayStartMs: number }): number | null {
  const pts = o.points.filter(p => ok(p.equity) && ok(p.pnl) && ok(p.at)).sort((a, b) => a.at - b.at)
  if (!pts.length || !ok(o.equityNow)) return null
  const before = pts.filter(p => p.at <= o.dayStartMs).pop()
  // No point before midnight: the account opened today, or its history is sparse; start from the first one.
  const pnlStart = before ? before.pnl : pts[0].pnl
  const latest = pts[pts.length - 1]
  const deposited = latest.equity - latest.pnl + o.flows.filter(f => ok(f.amount) && f.at > latest.at).reduce((s, f) => s + f.amount, 0)
  return o.equityNow - deposited - pnlStart
}

/** Balance-history events that move money in or out rather than win or lose it. */
export const FLOW_EVENTS = new Set(['deposit', 'withdraw', 'subaccount_transfer', 'payout'])
