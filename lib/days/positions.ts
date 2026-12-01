import { db } from '@/lib/db'
import type { Position } from '@/lib/practice/book'
import { TAKER_FEE } from '@/lib/practice/math'
import type { TradeContext } from '@/lib/agent/read'
import type { Draft } from '@/lib/practice/draft'

/**
 * Hard Day trades as your agent sees them: the same shape as a practice trade, with the market read at
 * the moment you took it, so it learns from a past crash the way it learns from today's market.
 */

/** A trade from a finished Hard Day, as stored with the run's result. Prices are the real ones. */
export type DayTrade = {
  side: 'long' | 'short'
  leverage: number
  margin: number
  size: number
  qty: number
  entry: number
  liq: number
  stop: number | null
  target: number | null
  stopPct: number | null
  targetPct: number | null
  exit: number | null
  reason: 'stop' | 'target' | 'liquidated' | 'closed' | 'end' | null
  fees: number
  funding: number
  pnl: number
  /** Candle indexes from the day's open (-1 is the open itself). */
  openAt: number
  closedAt: number | null
  /** Unix seconds, the real time on the day. */
  openTs: number
  closeTs: number | null
  hi: number
  lo: number
  because: Draft['because']
  draft: Draft | null
  ctx: TradeContext
  /** Held from this entry to the end of the day: which leverage survived and when the higher ones died. */
  line?: { side: 'long' | 'short'; entry: number; worstPct: number; worstAt: number; survived: number; liquidatedAt: number | null; liquidatedWhen: number | null; breachAt: Record<string, number> }
}

/** Practice markets for the coins Hard Days come from, so what it learns points at a market it can trade. */
export const PRACTICE_MARKET: Record<string, { id: string; symbol: string }> = {
  SOL: { id: 'pac-SOL', symbol: 'SOL' },
  BTC: { id: 'pac-BTC', symbol: 'BTC' },
  ETH: { id: 'pac-ETH', symbol: 'ETH' },
  WIF: { id: 'pac-WIF', symbol: 'WIF' },
  BONK: { id: 'pac-kBONK', symbol: 'kBONK' },
  JUP: { id: 'sol-JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP' },
}

/** A Hard Day trade's id: negative, so it never collides with a practice position's. */
export const dayTradeId = (runId: number, i: number) => -(runId * 100 + i + 1)

/** Finished Hard Days, yours or your agent's, with their trades, oldest first. */
export function dayRuns(wallet: string, who: 'you' | 'agent') {
  const rows = db()
    .prepare('SELECT r.id, r.result, r.finished_at, d.symbol, d.max_leverage, d.id AS day_id FROM day_runs r JOIN days d ON d.id = r.day_id WHERE r.wallet = ? AND r.who = ? AND r.result IS NOT NULL ORDER BY r.id')
    .all(wallet, who) as { id: number; result: string; finished_at: number; symbol: string; max_leverage: number; day_id: string }[]
  return rows.map(r => ({ id: r.id, finished_at: r.finished_at, symbol: r.symbol, max_leverage: r.max_leverage, day_id: r.day_id, trades: (JSON.parse(r.result) as { trades: DayTrade[] }).trades }))
}

/** A Hard Day trade in the shape of a practice position: what the learner and the trade notes read. */
export function dayTradeToPosition(t: DayTrade, o: { id: number; wallet: string; who: 'you' | 'agent'; symbol: string; maxLeverage: number; dayId: string }): Position {
  const m = PRACTICE_MARKET[o.symbol] ?? { id: `day-${o.symbol}`, symbol: o.symbol }
  const feeOpen = t.size * TAKER_FEE
  return {
    id: o.id,
    wallet: o.wallet,
    who: o.who,
    market_id: m.id,
    symbol: m.symbol,
    kind: 'perp',
    side: t.side,
    leverage: t.leverage,
    max_leverage: o.maxLeverage,
    margin: t.margin,
    size: t.size,
    qty: t.qty,
    entry: t.entry,
    liq: t.liq,
    stop: t.stop,
    target: t.target,
    fee_open: feeOpen,
    funding: t.funding,
    funded_at: t.closeTs ?? t.openTs,
    liquidity: null,
    status: 'closed',
    opened_at: t.openTs,
    closed_at: t.closeTs,
    exit: t.exit,
    fee_close: Math.max(0, t.fees - feeOpen),
    pnl: t.pnl,
    reason: t.reason === 'closed' || t.reason === 'end' ? 'manual' : t.reason,
    hi: t.hi,
    lo: t.lo,
    context: JSON.stringify({ ...t.ctx, day: o.dayId, because: t.because, draft: t.draft }),
    note: null,
  }
}

export function dayPositions(wallet: string, who: 'you' | 'agent' = 'you'): Position[] {
  return dayRuns(wallet, who).flatMap(r => r.trades.map((t, i) => dayTradeToPosition(t, { id: dayTradeId(r.id, i), wallet, who, symbol: r.symbol, maxLeverage: r.max_leverage, dayId: r.day_id })))
}
