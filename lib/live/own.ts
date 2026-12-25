import type { PacPosition, PacTrade } from './pacifica'
import type { OrderRow } from './store'

/**
 * Whose position it is, and how a trade ended, from what the exchange shows. Pure on purpose (types only): what follows
 * your agent's trades (./closes.ts), what closes one (./real.ts) and the screens all read it the same way.
 */

export type CloseReason = NonNullable<OrderRow['close_reason']>
export type Settled = { reason: Exclude<CloseReason, 'unfilled'>; entry: number; exit: number; pnl: number; closedAt: number }

/** A position opens within moments of its order. A clock may be a few seconds off, and a slow exchange takes its time. */
const BEFORE_SEC = 10
const AFTER_SEC = 120
/** The stream's reading of when a position opened, and the API's, agree to within this. */
const SAME_MS = 10_000
/** A stop or take profit fills at its price or a little past it; this much on the near side still counts. */
const NEAR = 0.002
/** A trade is followed for as long as its position is open, and this long after it was last seen open: its end isn't coming then. */
export const FOLLOW_SEC = 14 * 86_400

/**
 * The open position one of our orders opened: its market, its side, and opened as the order went out. One market holds
 * one position at a time, so after your agent's has closed, the position you open there next is never taken for its own.
 * Once it has been seen open (`pos_ms`), it's that position and no other, however soon after it yours opened.
 */
export function openedBy(o: { symbol: string; side: 'long' | 'short'; at: number; pos_ms?: number | null }, p: Pick<PacPosition, 'symbol' | 'side' | 'created_at'>): boolean {
  if (p.symbol !== o.symbol || (p.side === 'bid') !== (o.side === 'long') || !p.created_at) return false
  if (o.pos_ms != null) return Math.abs(p.created_at - o.pos_ms) <= SAME_MS
  const after = p.created_at / 1000 - o.at
  return after >= -BEFORE_SEC && after <= AFTER_SEC
}

/** The exchange took its close this recently, and its history may not show it yet. */
const TAKEN_SEC = 300

/**
 * What your agent may still close of a position, as an amount to send, or null when there's nothing: never more than is
 * its own (`own`: what its order opened, less what has closed since). You may have added to it, so the position can
 * outlast its part, and the history can run minutes behind a close of its own. So that close counts first: one the
 * exchange took is done; one that filled in part left what was seen right after it (`rest`); and one that wasn't answered
 * did what the position shows, which shrank by what it closed. Not seen, not answered, and the position isn't as it was:
 * part of it may have closed and you may have added some, so nothing goes until the history says.
 */
export function leftToClose(own: string, open: string, last: { amount: string; held: string; rest?: number | null; state: OrderRow['state']; at: number } | null, nowSec: number): string | null {
  if (last?.state === 'sent' && nowSec - last.at < TAKEN_SEC) return null
  if (last && last.rest == null && (last.state === 'unknown' || last.state === 'sending') && Number(open) !== Number(last.held)) return null
  const after = last ? Math.min(last.rest ?? Infinity, Number(last.amount) - Math.max(0, Number(last.held) - Number(open))) : Infinity
  const amount = Math.min(Number(own), Number(open), after).toFixed((own.split('.')[1] ?? '').length)
  return Number(amount) > 0 ? amount : null
}

export const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
/** An average price without the float dust (69.38, not 69.38000000000001). */
export const tidy = (x: number) => Number(x.toPrecision(10))

type Sent = { side: 'long' | 'short'; orderId: number | null; stop: number | null; target: number | null; at: number }

/** The fills that opened an order, and the ones that closed it since, oldest first. `left`: how much of it is still open. */
function fillsOf(o: Sent, fills: PacTrade[]) {
  const [opening, closing] = [`open_${o.side}`, `close_${o.side}`]
  const sorted = [...fills].sort((a, b) => a.at - b.at)
  const opens = sorted.filter(f => f.side === opening && (o.orderId != null ? f.orderId === o.orderId : f.at >= o.at * 1000 - 30_000))
  const size = sum(opens.map(f => f.amount))
  // Each closing fill, and the part of it that closed this order: one that closed more also closed what you added to it.
  const closes: (PacTrade & { of: number })[] = []
  let left = size
  for (const f of sorted) {
    if (left <= size * 1e-6) break
    if (f.at < opens[0].at || f.side !== closing) continue
    closes.push({ ...f, of: f.amount > 0 ? Math.min(1, left / f.amount) : 0 })
    left -= f.amount
  }
  return { opens, closes, size, left: Math.max(0, left) }
}

/**
 * Whether a position is the one this order's own fill opened: the exchange gives both the same moment (within a tenth of
 * a second on its public accounts, 22 Dec). One you open on the same market right after its own closed says a later one,
 * also while the history still leaves that close out.
 */
export function openedWith(o: Sent, fills: PacTrade[], p: Pick<PacPosition, 'created_at'>): boolean {
  const { opens } = fillsOf(o, fills)
  return opens.length > 0 && Math.abs(p.created_at - opens[0].at) <= SAME_MS
}

/** The number of the fill that opened it, which is the number its trade goes by (./realtrades.ts): of several at one moment, the lowest. */
export function firstFill(o: Sent, fills: PacTrade[]): number | null {
  const { opens } = fillsOf(o, fills)
  const ids = opens.filter(f => f.at === opens[0].at).flatMap(f => f.id ?? [])
  return ids.length ? Math.min(...ids) : null
}

/** How much of what its order opened is still open, from the fills: an order can fill in part, and part of it may have closed. */
export const stillOpen = (o: Sent, fills: PacTrade[]) => fillsOf(o, fills).left

/**
 * Whether the fills explain the position its order opened as it stands now: everything opened on that side since, less
 * everything closed. When they don't, the history is running late: you added to it or closed some of it, and which part
 * is the order's own can't be told yet.
 */
export function addsUp(o: Sent, fills: PacTrade[], open: string): boolean {
  const { opens } = fillsOf(o, fills)
  const since = fills.filter(f => opens.length && f.at >= opens[0].at)
  const net = sum(since.map(f => (f.side === `open_${o.side}` ? f.amount : f.side === `close_${o.side}` ? -f.amount : 0)))
  return Math.abs(net - Number(open)) <= Number(open) * 1e-6
}

/**
 * An order the exchange took and never filled: the history has nothing of its own, though it already shows something on
 * this market from a minute later, so it isn't only running late. A position seen there since then was yours.
 */
export const neverFilled = (o: Sent, fills: PacTrade[]) => !fillsOf(o, fills).opens.length && fills.some(f => f.at > (o.at + 60) * 1000)

/**
 * How one of your agent's orders ended, from the account's fills on that market. 'open' while the closing
 * fills don't yet cover what it opened; 'unfilled' when its opening fill isn't there. `yours`: Pacifica
 * order ids of your own closes through the app.
 */
export function settle(o: Sent, fills: PacTrade[], yours: Set<number>): Settled | 'open' | 'unfilled' {
  const { opens, closes, size, left } = fillsOf(o, fills)
  if (!opens.length) return 'unfilled'
  if (!closes.length || left > size * 0.001) return 'open'
  const closed = sum(closes.map(f => f.amount * f.of))
  const exit = tidy(sum(closes.map(f => f.price * f.amount * f.of)) / closed)
  const entry = tidy(sum(opens.map(f => f.price * f.amount)) / size)
  const pnl = Math.round((sum(opens.map(f => f.pnl)) + sum(closes.map(f => f.pnl * f.of))) * 100) / 100
  // The fill that ended it says how.
  const last = closes[closes.length - 1]
  const long = o.side === 'long'
  let reason: Settled['reason']
  if (closes.some(f => /liquidation/.test(f.cause))) reason = 'liquidated'
  else if (closes.some(f => f.cause === 'settlement')) reason = 'settled'
  else if (yours.has(last.orderId)) reason = 'you'
  else if (o.target != null && (long ? last.price >= o.target * (1 - NEAR) : last.price <= o.target * (1 + NEAR))) reason = 'target'
  else if (o.stop != null && (long ? last.price <= o.stop * (1 + NEAR) : last.price >= o.stop * (1 - NEAR))) reason = 'stop'
  else reason = 'closed'
  return { reason, entry, exit, pnl, closedAt: Math.floor(last.at / 1000) }
}
