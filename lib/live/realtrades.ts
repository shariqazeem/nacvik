import { db } from '@/lib/db'
import type { Position } from '@/lib/practice/book'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import { readCandles, tradeContext, type MarketRead } from '@/lib/agent/read'
import { pacCandlesBetween, pacMaxLeverage } from '@/lib/markets/pacifica'
import { equityAt, fillsOf, keepRead, leveragesOf, ordersOf, readOf, type KeptOrder } from './history'
import { allMarks, markTolerance, marksAt, nearMarks, zonesAt } from '@/lib/agent/marks'
import { tripsFrom, type Trip } from './roundtrips'
import { ensure as liveTables } from './store'

/**
 * Your real trades, as your agent learns them. Each trade from your Pacifica fills gets what the fills
 * don't say:
 * - who placed it (you, or your agent through Nacvik);
 * - the stop and take profit it opened with, and whether the stop was later moved further away;
 * - how it ended (stop, take profit, closed by hand, liquidated);
 * - the account's size when it opened, so its risk is measured against what was there;
 * - the chart as it stood at entry (trend, levels, the run into it), so the agent can tell a trade at
 *   a level from a chase.
 * Trades placed elsewhere, on Pacifica's own app, count the same: they're yours.
 */

const STOPS = new Set(['stop_loss_market', 'stop_loss_limit', 'stop_market', 'stop_limit'])
const TARGETS = new Set(['take_profit_market', 'take_profit_limit'])
/** A stop placed within this long of the open counts as set with the trade. */
const WITH_OPEN_MS = 2 * 60_000

export type RealTrade = Trip & {
  who: 'you' | 'agent'
  /** Placed through Nacvik, or elsewhere (Pacifica's own app). */
  source: 'nacvik' | 'pacifica'
  stop: number | null
  target: number | null
  /** A later stop sat further from the entry than the first: more at risk than planned. */
  widened: boolean
  /** A later stop sat closer to the price than the first. */
  tightened?: boolean
  /** A later stop sat at the entry or past it: the trade could no longer lose more than fees. */
  breakeven?: boolean
  reason: 'stop' | 'target' | 'manual' | 'liquidated'
  /** The leverage set on the order (Nacvik) or on the market (Pacifica's settings); null if neither says. */
  leverage: number | null
  /** The account's equity when the trade opened. */
  equity: number | null
  because: Because | null
  read: MarketRead | null
}

export type Ours = { who: 'you' | 'agent'; stop: number | null; target: number | null; leverage: number; why: string | null }

function oursOf(wallet: string): Map<number, Ours> {
  liveTables()
  const rows = db().prepare('SELECT order_id, who, stop, target, leverage, why FROM live_orders WHERE wallet = ? AND order_id IS NOT NULL').all(wallet) as {
    order_id: number
    who: 'you' | 'agent'
    stop: string | null
    target: string | null
    leverage: number
    why: string | null
  }[]
  const num = (v: string | null) => (v == null || v === '' ? null : Number(v))
  return new Map(rows.map(r => [Number(r.order_id), { who: r.who, stop: num(r.stop), target: num(r.target), leverage: r.leverage, why: r.why }]))
}

/** How far a stop sits from the entry, on the losing side: bigger is more at risk. */
const room = (side: 'long' | 'short', entry: number, stop: number) => (side === 'long' ? entry - stop : stop - entry)

function protection(t: Trip, orders: KeptOrder[]) {
  const end = t.closedAt ?? Number.POSITIVE_INFINITY
  const opens = new Set(t.openOrders)
  const near = orders.filter(o => o.symbol === t.symbol && o.stop != null && o.at >= t.openedAt - 5_000 && o.at <= end && (o.parent == null || opens.has(o.parent)))
  const stops = near.filter(o => STOPS.has(o.type))
  const targets = near.filter(o => TARGETS.has(o.type))
  const first = stops[0]
  const stop = first && first.at - t.openedAt <= WITH_OPEN_MS ? first.stop : null
  const widened = first != null && stops.slice(1).some(o => room(t.side, t.entry, o.stop!) > room(t.side, t.entry, first.stop!) * 1.05 + t.entry * 1e-6)
  const tightened = first != null && stops.slice(1).some(o => room(t.side, t.entry, o.stop!) < room(t.side, t.entry, first.stop!) * 0.95 - t.entry * 1e-6)
  const breakeven = first != null && stops.slice(1).some(o => room(t.side, t.entry, o.stop!) <= t.entry * 0.0005)
  const target = targets[0] && targets[0].at - t.openedAt <= WITH_OPEN_MS ? targets[0].stop : null

  // How it ended. When a stop or take profit triggers, Pacifica cancels it and closes with a new market
  // order, so the order ids don't say; the price does. A close at or beyond the stop that was live then (on
  // the losing side) was the stop, and at or beyond the live take profit was the take profit.
  let reason: RealTrade['reason'] = 'manual'
  if (t.liquidated) reason = 'liquidated'
  else if (t.closedAt != null && t.exit != null) {
    const tol = t.entry * 0.002
    const liveStop = stops.filter(o => o.at <= t.closedAt!).at(-1)?.stop ?? null
    const liveTarget = targets.filter(o => o.at <= t.closedAt!).at(-1)?.stop ?? null
    const long = t.side === 'long'
    if (liveStop != null && (long ? t.exit <= liveStop + tol : t.exit >= liveStop - tol)) reason = 'stop'
    else if (liveTarget != null && (long ? t.exit >= liveTarget - tol : t.exit <= liveTarget + tol)) reason = 'target'
  }
  return { stop, target, widened, tightened, breakeven, reason }
}

const isBecause = (v: string | null): v is Because => v != null && (BECAUSE as readonly string[]).includes(v)

/** Every real trade on the wallet's Pacifica account that we have the fills for, oldest first. */
export function realTrades(wallet: string): RealTrade[] {
  const fills = fillsOf(wallet)
  if (!fills.length) return []
  return tradesFrom({ fills, orders: ordersOf(wallet), levs: leveragesOf(wallet), equityAt: at => equityAt(wallet, at), ours: oursOf(wallet), readAt: readOf })
}

/** What a set of trades is read from: kept for a wallet (above), or held in memory for an address (./readaddress.ts). */
export type TradesInput = {
  fills: import('./roundtrips').Fill[]
  orders: KeptOrder[]
  /** The leverage set per market on the account. */
  levs: Record<string, number>
  equityAt: (at: number) => number | null
  /** Orders placed through Nacvik, by order id: who placed each and what it carried. None for an address read. */
  ours?: Map<number, Ours>
  /** A trade's chart read at entry, when one was made. */
  readAt?: (key: string) => string | null | undefined
}

/** The trades in a history, oldest first, each with its stop, its target, how it ended and the account's size when it opened. */
export function tradesFrom({ fills, orders, levs, equityAt: equityWhen, ours = new Map(), readAt = () => undefined }: TradesInput): RealTrade[] {
  if (!fills.length) return []
  return tripsFrom(fills).map(t => {
    const mine = t.openOrders.map(id => ours.get(id)).find(Boolean)
    const p = protection(t, orders)
    const raw = readAt(t.key)
    let read: MarketRead | null = null
    try {
      read = raw ? (JSON.parse(raw) as MarketRead) : null
    } catch {
      read = null
    }
    return {
      ...t,
      who: mine?.who ?? 'you',
      source: mine ? 'nacvik' : 'pacifica',
      stop: mine?.stop ?? p.stop,
      target: mine?.target ?? p.target,
      widened: p.widened,
      tightened: p.tightened,
      breakeven: p.breakeven,
      reason: p.reason,
      leverage: mine?.leverage ?? levs[t.symbol] ?? null,
      equity: equityWhen(t.openedAt),
      because: mine && isBecause(mine.why) ? mine.why : null,
      read,
    }
  })
}

/**
 * The trades your agent learns from: yours (not its own), closed, and whole (opened inside the history we
 * have). Shaped like the practice book's positions so the learner, the notes and the clean-trade check read
 * real trades the way they always read trades.
 */
export function lessonsOf(wallet: string, trades: RealTrade[] = realTrades(wallet), marks: ReturnType<typeof allMarks> = allMarks(wallet)): Position[] {
  const yours = trades.filter(t => t.who === 'you' && t.closedAt != null && !t.truncated && t.exit != null)
  const out: Position[] = []
  let prev: { closedAt: number; pnl: number; margin: number } | null = null
  // Your own marks on the chart (read once by the caller): each trade is read against the ones that stood when it opened.
  for (const t of yours.sort((a, b) => a.openedAt - b.openedAt)) {
    // Without the leverage, the position against the account is the leverage the account actually ran.
    const exposure = t.equity && t.equity > 0 ? t.notional / t.equity : null
    const leverage = t.leverage ?? (exposure != null ? Math.max(1, Math.round(exposure * 10) / 10) : 1)
    const margin = t.notional / leverage
    const openedSec = Math.floor(t.openedAt / 1000)
    const closedSec = Math.floor(t.closedAt! / 1000)
    const ctx: Record<string, unknown> = {
      ...tradeContext(t.read, { side: t.side, leverage, margin, equity: t.equity ?? 0, entry: t.entry, stop: t.stop, target: t.target }, prev && prev.closedAt <= openedSec ? prev : null, openedSec),
      because: t.because,
      widened: t.widened,
      tightened: t.tightened,
      breakeven: t.breakeven,
      source: t.source,
    }
    // Unknown is not "nothing at risk".
    if (!(t.equity && t.equity > 0)) delete ctx.riskPct
    const near = marks.length ? nearMarks(marksAt(marks, t.symbol, t.openedAt), { entry: t.entry, stop: t.stop, target: t.target }, markTolerance(t.read?.atr1h), zonesAt(marks, t.symbol, t.openedAt)) : null
    if (near) ctx.marks = near
    const liq = t.liquidated ? t.exit! : t.side === 'long' ? t.entry * (1 - 1 / leverage) : t.entry * (1 + 1 / leverage)
    out.push({
      id: t.fillIds[0],
      wallet,
      who: 'you',
      market_id: `pac-${t.symbol}`,
      symbol: t.symbol,
      kind: 'perp',
      side: t.side,
      leverage,
      // The market's own maximum. The trade's leverage here capped the strategy at the lowest leverage used in any
      // market (1.2× for an account that won at 25×, 17 Dec).
      max_leverage: Math.max(leverage, pacMaxLeverage(t.symbol) ?? leverage),
      margin,
      size: t.notional,
      qty: t.qty,
      entry: t.entry,
      liq,
      stop: t.stop,
      target: t.target,
      fee_open: 0,
      funding: 0,
      funded_at: openedSec,
      liquidity: null,
      status: 'closed',
      opened_at: openedSec,
      closed_at: closedSec,
      exit: t.exit,
      fee_close: t.fees,
      pnl: t.pnl,
      reason: t.reason,
      hi: Math.max(t.entry, t.exit!),
      lo: Math.min(t.entry, t.exit!),
      context: JSON.stringify(ctx),
      note: null,
    })
    prev = { closedAt: closedSec, pnl: t.pnl, margin }
  }
  return out.sort((a, b) => (b.closed_at ?? 0) - (a.closed_at ?? 0))
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Reads the chart as it stood when each of your recent trades opened, once per trade: 15-minute candles for
 * the two days before, hourly ones for the eight days before. The newest trades go first; a trade whose
 * candles Pacifica doesn't have is marked so it isn't asked for again.
 */
export async function readEntries(wallet: string, max = 60, gapMs = Number(process.env.PAC_HISTORY_GAP_MS ?? 1_200)): Promise<number> {
  const todo = realTrades(wallet)
    .filter(t => t.who === 'you' && !t.truncated && readOf(t.key) === undefined)
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, max)
  let done = 0
  let misses = 0
  for (const t of todo) {
    try {
      const m15 = await pacCandlesBetween(t.symbol, '15m', t.openedAt - 50 * 3_600_000, t.openedAt, 'background')
      await pause(gapMs)
      const h1 = await pacCandlesBetween(t.symbol, '1h', t.openedAt - 200 * 3_600_000, t.openedAt, 'background')
      await pause(gapMs)
      keepRead(wallet, t.key, m15.length >= 20 && h1.length >= 20 ? JSON.stringify(readCandles(m15, h1, t.entry, 15)) : null)
      done++
      misses = 0
    } catch {
      // Pacifica didn't answer (often its burst limit, shared with the live prices): back off, and after
      // three misses in a row leave the rest for the next round.
      if (++misses >= 3) break
      await pause(gapMs * 5)
    }
  }
  return done
}
