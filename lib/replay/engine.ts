import type { Candle } from '@/lib/markets/types'
import { liquidationPrice, maintenanceRate, TAKER_FEE, PERP_SLIPPAGE, TOKEN_FUNDING, type Side } from '@/lib/practice/math'

/**
 * Hard Days: a real past market day replayed candle by candle. Everything here is a pure function of
 * the candles and the decisions, so a day plays the same in the browser, on the server and in tests,
 * and your agent can sit the very same day.
 *
 * Replays run on historical spot prices, so a liquidation here is modelled, not what an exchange did:
 * maintenance margin as in practice, the practice taker fee, a typical funding rate, and the worst case
 * inside a candle (a stop and a take profit touched in one candle: the stop is assumed first). The
 * screen states these assumptions wherever it shows a result.
 */

export const REPLAY_FUNDING_PER_HOUR = TOKEN_FUNDING

export type ReplayOrder = {
  side: Side
  margin: number
  leverage: number
  /** Distance to the stop and the take profit, as fractions of the entry; null for none. */
  stopPct: number | null
  targetPct: number | null
}

export type ReplayTrade = ReplayOrder & {
  /** Opened at the close of candle `openAt`. */
  openAt: number
  entry: number
  liq: number
  stop: number | null
  target: number | null
  size: number
  qty: number
  closedAt: number | null
  exit: number | null
  reason: 'stop' | 'target' | 'liquidated' | 'closed' | 'end' | null
  fees: number
  funding: number
  pnl: number | null
  /** The worst price the trade saw, and how far that was against it (fraction of entry). */
  worst: number
  worstPct: number
}

/** Opens at the close of candle i, with the practice taker fee and slippage. */
export function openAt(candles: Candle[], i: number, o: ReplayOrder, maxLeverage: number): ReplayTrade {
  const mark = candles[i].c
  const entry = o.side === 'long' ? mark * (1 + PERP_SLIPPAGE) : mark * (1 - PERP_SLIPPAGE)
  const size = o.margin * o.leverage
  const liq = liquidationPrice(entry, o.side, o.leverage, maxLeverage)
  const stop = o.stopPct != null ? (o.side === 'long' ? entry * (1 - o.stopPct) : entry * (1 + o.stopPct)) : null
  const target = o.targetPct != null ? (o.side === 'long' ? entry * (1 + o.targetPct) : entry * (1 - o.targetPct)) : null
  return { ...o, openAt: i, entry, liq, stop, target, size, qty: size / entry, closedAt: null, exit: null, reason: null, fees: size * TAKER_FEE, funding: 0, pnl: null, worst: entry, worstPct: 0 }
}

const gross = (t: ReplayTrade, price: number) => (t.side === 'long' ? t.qty * (price - t.entry) : t.qty * (t.entry - price))

function settle(t: ReplayTrade, at: number, price: number, reason: NonNullable<ReplayTrade['reason']>): ReplayTrade {
  const exit = reason === 'liquidated' ? price : t.side === 'long' ? price * (1 - PERP_SLIPPAGE) : price * (1 + PERP_SLIPPAGE)
  const closeFee = reason === 'liquidated' ? 0 : t.qty * exit * TAKER_FEE
  const fees = t.fees + closeFee
  // A liquidation takes the whole margin; otherwise the result is the move, less fees and funding.
  const pnl = reason === 'liquidated' ? -t.margin : Math.max(-t.margin, gross(t, exit) - fees - t.funding)
  return { ...t, closedAt: at, exit, reason, fees, pnl }
}

/**
 * Walks an open trade through candle i. Inside one candle the order of highs and lows is unknown, so
 * it takes the worst case for the trader: a gap through the stop fills at the open; a candle that
 * touches both the stop and the take profit is a stop.
 */
export function stepTrade(t: ReplayTrade, candles: Candle[], i: number, hoursPerCandle: number): ReplayTrade {
  if (t.closedAt != null) return t
  const k = candles[i]
  const long = t.side === 'long'
  const worstPrice = long ? k.l : k.h
  const worstPct = long ? (t.entry - worstPrice) / t.entry : (worstPrice - t.entry) / t.entry
  const cur: ReplayTrade = { ...t, funding: t.funding + t.size * REPLAY_FUNDING_PER_HOUR * hoursPerCandle, worst: worstPct > t.worstPct ? worstPrice : t.worst, worstPct: Math.max(t.worstPct, worstPct) }
  const through = (level: number) => (long ? k.l <= level : k.h >= level)
  const gapped = (level: number) => (long ? k.o <= level : k.o >= level)
  if (cur.stop != null && through(cur.stop)) {
    // The stop sits before liquidation, so a continuous path reaches it first; a gap fills at the open.
    const fill = gapped(cur.stop) ? k.o : cur.stop
    if (through(cur.liq) && gapped(cur.liq)) return settle(cur, i, cur.liq, 'liquidated')
    return settle(cur, i, fill, 'stop')
  }
  if (through(cur.liq)) return settle(cur, i, cur.liq, 'liquidated')
  // A take profit fills at its price, even when the candle gaps past it (the conservative fill).
  if (cur.target != null && (long ? k.h >= cur.target : k.l <= cur.target)) return settle(cur, i, cur.target, 'target')
  return cur
}

export function closeAt(t: ReplayTrade, candles: Candle[], i: number, reason: 'closed' | 'end' = 'closed'): ReplayTrade {
  if (t.closedAt != null) return t
  return settle(t, i, candles[i].c, reason)
}

/** Unrealised PnL at the close of candle i. */
export function markPnl(t: ReplayTrade, candles: Candle[], i: number): number {
  if (t.closedAt != null) return t.pnl ?? 0
  return Math.max(-t.margin, gross(t, candles[i].c) - t.fees - t.funding)
}

export type Decision = { at: number; kind: 'open'; order: ReplayOrder } | { at: number; kind: 'close' } | { at: number; kind: 'wait' }

export type SessionResult = {
  trades: ReplayTrade[]
  balance: number
  /** Balance after each candle, marked to market. */
  equity: number[]
  waits: number[]
}

export type SessionState = {
  /** Trades closed so far, oldest first. */
  trades: ReplayTrade[]
  /** The trade still open at the last candle given, if any. */
  open: ReplayTrade | null
  balance: number
  /** Balance after each candle, marked to market. */
  equity: number[]
  waits: number[]
}

/**
 * A session up to the last candle given: decisions are made at the close of a candle and act from the
 * next one, one position at a time. Whatever is open at the end stays open, marked to market, so the
 * same function shows a day in progress and (with `runSession`) a finished one.
 */
export function sessionState(candles: Candle[], decisions: Decision[], opts: { start: number; balance: number; maxLeverage: number; hoursPerCandle: number }): SessionState {
  const trades: ReplayTrade[] = []
  const equity: number[] = []
  const waits: number[] = []
  let balance = opts.balance
  let open: ReplayTrade | null = null
  const byAt = new Map<number, Decision[]>()
  for (const d of decisions) byAt.set(d.at, [...(byAt.get(d.at) ?? []), d])
  for (let i = opts.start; i < candles.length; i++) {
    if (open && i > open.openAt) {
      open = stepTrade(open, candles, i, opts.hoursPerCandle)
      if (open.closedAt != null) {
        balance += open.pnl ?? 0
        trades.push(open)
        open = null
      }
    }
    for (const d of byAt.get(i) ?? []) {
      if (d.kind === 'wait') waits.push(i)
      else if (d.kind === 'close' && open) {
        open = closeAt(open, candles, i)
        balance += open.pnl ?? 0
        trades.push(open)
        open = null
      } else if (d.kind === 'open' && !open && d.order.margin > 0 && d.order.margin <= balance) {
        open = openAt(candles, i, d.order, opts.maxLeverage)
      }
    }
    equity.push(balance + (open ? markPnl(open, candles, i) : 0))
  }
  return { trades, open, balance, equity, waits }
}

/** A whole session: whatever is still open at the end of the day is closed at the last close. */
export function runSession(candles: Candle[], decisions: Decision[], opts: { start: number; balance: number; maxLeverage: number; hoursPerCandle: number }): SessionResult {
  const st = sessionState(candles, decisions, opts)
  let { balance } = st
  const trades = [...st.trades]
  const equity = [...st.equity]
  if (st.open) {
    const t = closeAt(st.open, candles, candles.length - 1, 'end')
    balance += t.pnl ?? 0
    trades.push(t)
    equity[equity.length - 1] = balance
  }
  return { trades, balance, equity, waits: st.waits }
}

/**
 * The leverage line: a position opened at candle `from` and held to the end of the day. Which
 * leverage survived, and when each higher one was liquidated. Uses the same maintenance margin as
 * practice, so "survived at 3×, liquidated at 4×" means the same thing everywhere in the app.
 */
export function leverageLine(candles: Candle[], from: number, side: Side, maxLeverage: number) {
  const entry = candles[from].c
  const mmr = maintenanceRate(maxLeverage)
  let worstPct = 0
  let worstAt = from
  const breachAt = new Map<number, number>()
  for (let i = from + 1; i < candles.length; i++) {
    const k = candles[i]
    const adverse = side === 'long' ? (entry - k.l) / entry : (k.h - entry) / entry
    if (adverse > worstPct) {
      worstPct = adverse
      worstAt = i
    }
    for (let lev = 2; lev <= maxLeverage; lev++) {
      if (!breachAt.has(lev) && adverse >= 1 / lev - mmr) breachAt.set(lev, i)
    }
  }
  // The highest whole leverage whose liquidation distance the day never reached.
  let survived = 1
  for (let lev = 2; lev <= maxLeverage; lev++) if (!breachAt.has(lev)) survived = lev
  const firstDead = survived < maxLeverage ? survived + 1 : null
  return { entry, side, worstPct, worstAt, survived, liquidatedAt: firstDead, liquidatedWhen: firstDead != null ? (breachAt.get(firstDead) ?? null) : null, breachAt: Object.fromEntries(breachAt) as Record<number, number> }
}

/** Aggregates candles into larger ones (15-minute into hourly, for example), oldest first. */
export function aggregate(candles: Candle[], per: number): Candle[] {
  const out: Candle[] = []
  for (let i = 0; i + per <= candles.length; i += per) {
    const g = candles.slice(i, i + per)
    out.push({ ts: g[0].ts, o: g[0].o, h: Math.max(...g.map(c => c.h)), l: Math.min(...g.map(c => c.l)), c: g[g.length - 1].c, v: g.reduce((s, c) => s + c.v, 0) })
  }
  return out
}
