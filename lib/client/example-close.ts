import type { Candle } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import type { Closed } from '@/components/venue/store'
import { readCandles, tradeContext } from '@/lib/agent/market-read'
import type { Sample } from './samples'
import { MIN_POINTS, type How } from './runback'

/**
 * The close, as an example (?demo=closed). The trade the ticket starts with ($20 long at 3×, a 2% stop) is
 * opened two hours ago on the market's real 5-minute prices and closed by hand on the last one, or at its stop
 * if a candle reached it first. The result counts both fees and funding at the market's rate. It is labelled
 * Example and moves no money: the same run-back, result and lessons a real close gets, for anyone who hasn't
 * placed a trade yet.
 */

const FIVE = 300_000
/** How long the example is held: two hours by the clock. Pacifica skips a five-minute candle when nothing traded in it. */
export const EX_HELD_MS = 2 * 3_600_000
/** How much of the price before the entry leads into it, as a grey line. */
export const EX_BEFORE_MS = 60 * 60_000

export type ExampleClose = {
  closed: Closed
  lesson: PositionView
  /** The readings the run-back draws: each five-minute candle's close, at the moment it closed. */
  samples: Sample[]
  how: How
}

export function exampleClose(o: {
  marketId: string
  symbol: string
  m5: Candle[]
  m15: Candle[]
  h1: Candle[]
  /** Taker plus any builder fee, as a share of size. */
  feeRate: number
  /** The market's funding per hour, as a fraction (positive: longs pay). */
  funding: number | null
  /** ms */
  now: number
  margin?: number
  lev?: number
  stopPct?: number
}): ExampleClose | null {
  const margin = o.margin ?? 20
  const lev = o.lev ?? 3
  const stopPct = o.stopPct ?? 0.02
  // Only candles that have closed: the one still forming has no close yet.
  const done = o.m5.filter(k => k.ts + FIVE <= o.now).sort((a, b) => a.ts - b.ts)
  if (done.length < 2) return null
  // The entry: the last reading at least two hours before the newest one.
  const newest = done[done.length - 1].ts + FIVE
  let i0 = -1
  for (let i = done.length - 1; i >= 0; i--)
    if (done[i].ts + FIVE <= newest - EX_HELD_MS) {
      i0 = i
      break
    }
  // A market too quiet to draw a path from (or too new to have a price before the entry) gets no example.
  if (i0 < 1 || done.length - 2 - i0 < MIN_POINTS) return null
  const entry = done[i0].c
  if (!(entry > 0)) return null
  const openedAt = done[i0].ts + FIVE
  const stop = entry * (1 - stopPct)

  // Closed by hand on the newest reading, unless a candle reached the stop first: then it filled there, inside that candle.
  let how: How = 'hand'
  let last = done.length - 1
  let exit = done[last].c
  let closedAt = done[last].ts + FIVE
  for (let i = i0 + 1; i < done.length; i++) {
    if (done[i].l <= stop) {
      how = 'stop'
      last = i
      exit = stop
      closedAt = done[i].ts + FIVE / 2
      break
    }
  }

  const size = margin * lev
  const qty = size / entry
  const feeOpen = size * o.feeRate
  const feeClose = qty * exit * o.feeRate
  const move = (exit - entry) * qty
  // Funding paid (positive) or received (negative) over the hold, at the market's rate now.
  const hours = (closedAt - openedAt) / 3_600_000
  const funding = (o.funding ?? 0) * hours * size
  const pnl = move - feeOpen - feeClose - funding

  // What your agent reads at the entry, from the candles before it: the same read a real trade gets.
  const m15 = o.m15.filter(k => k.ts < openedAt)
  const h1 = o.h1.filter(k => k.ts < openedAt)
  const read = m15.length >= 20 && h1.length >= 20 ? readCandles(m15, h1, entry, 15) : null
  const openedSec = Math.floor(openedAt / 1000)
  const closedSec = Math.floor(closedAt / 1000)
  // Equity 0: the account behind an example is unknown, so no share of it is claimed.
  const context = { ...tradeContext(read, { side: 'long', leverage: lev, margin, equity: 0, entry, stop, target: null }, null, openedSec), widened: false }

  const path = done.slice(i0, last + 1)
  const lesson: PositionView = {
    id: -1,
    wallet: '',
    who: 'you',
    market_id: o.marketId,
    symbol: o.symbol,
    kind: 'perp',
    side: 'long',
    leverage: lev,
    max_leverage: lev,
    margin,
    size,
    qty,
    entry,
    liq: 0,
    stop,
    target: null,
    fee_open: feeOpen,
    funding,
    funded_at: closedSec,
    liquidity: null,
    status: 'closed',
    opened_at: openedSec,
    closed_at: closedSec,
    exit,
    fee_close: feeClose,
    pnl,
    reason: how === 'stop' ? 'stop' : 'manual',
    hi: Math.max(entry, ...path.map(k => k.h)),
    lo: Math.min(entry, ...path.map(k => k.l)),
    context,
    note: null,
    mark: null,
    upnl: null,
    why: null,
  }
  const closed: Closed = {
    symbol: o.symbol,
    marketId: o.marketId,
    side: 'long',
    margin,
    lev,
    entry,
    at: closedSec,
    pnl,
    how: how === 'stop' ? 'order' : 'you',
    exit,
    openedAt: openedSec,
    stop,
    target: null,
  }
  const samples = done.filter(k => k.ts + FIVE >= openedAt - EX_BEFORE_MS).map(k => ({ t: k.ts + FIVE, p: k.c }))
  return { closed, lesson, samples, how }
}
