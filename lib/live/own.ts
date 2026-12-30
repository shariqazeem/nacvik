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
/** What an order says that the exchange never answered, once its history shows no fill for it minutes on (./closes.ts, findOrders). */
export const NO_FILL = 'It didn’t go through: the exchange shows no fill for it.'
/** From when it went out: that history can run this late, so its fill is looked for once more then. */
export const GIVE_UP_SEC = 900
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

/** An order fills within seconds: a position that opened later than this after it went out may be one you opened. */
const SURE_SEC = 20
/**
 * Whether the position it may have opened (openedBy) is its own for certain, with no look at the fills: known as that
 * already, or opened within seconds of its order, at the size that was for. Any other can be yours, opened there once its
 * own had closed, also within the same two minutes.
 */
export const surelyIts = (o: Pick<OrderRow, 'at' | 'amount' | 'pos_ms'>, p: Pick<PacPosition, 'amount' | 'created_at'>) =>
  o.pos_ms != null || (p.created_at / 1000 - o.at <= SURE_SEC && Number(p.amount) === Number(o.amount))

/** One price, as two of the exchange's lists give it: the same to the digit on its public accounts (25 Dec), and numbers here. */
const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 2e-7

/**
 * Whether a position still stands as its order left it: the size that was ordered, at the price it filled at. Nobody has
 * added to it or sold any of it, so all of it is that order's, whatever the history shows of it yet.
 */
export const asItWas = (o: Pick<OrderRow, 'amount' | 'fill'>, p: Pick<PacPosition, 'amount' | 'entry_price'>) =>
  o.fill != null && Number(p.amount) === Number(o.amount) && samePrice(Number(p.entry_price), o.fill)

/**
 * What your agent may still close of a position, as an amount to send, or null when there's nothing: never more than is
 * its own (`own`: what its order opened, less what has closed since, as ./closes.ts works it out). You may have added to
 * it, so the position can outlast its part, and the history can run minutes behind a close of its own. So that close
 * counts first: one that went through was for all there was, and one that filled in part left what was seen right after it
 * (`rest`), less what has gone since. While nobody knows what became of one, nothing goes once the position isn't as it
 * was: part of it may have closed and you may have added some. Unless the history explains it as it stands (`explained`).
 */
export function leftToClose(own: string, open: string, last: { amount: string; held: string; rest?: number | null; state: OrderRow['state'] } | null, explained = false): string | null {
  if (last && (last.state === 'sent' || last.rest === 0)) return null
  let most = Math.min(Number(own), Number(open))
  if (last && !explained) {
    if (last.rest != null) most = Math.min(most, last.rest, Number(last.amount) - Math.max(0, Number(last.held) - Number(open)))
    else if (Number(open) !== Number(last.held)) return null
  }
  const amount = most.toFixed((own.split('.')[1] ?? '').length)
  return Number(amount) > 0 ? amount : null
}

export const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
/** An average price without the float dust (69.38, not 69.38000000000001). */
export const tidy = (x: number) => Number(x.toPrecision(10))

type Sent = { side: 'long' | 'short'; orderId: number | null; stop: number | null; target: number | null; at: number }

/** Oldest first; two of one moment by their number. */
const inTime = (a: PacTrade, b: PacTrade) => a.at - b.at || (a.id ?? 0) - (b.id ?? 0)

/** The fills that opened an order, and the ones that closed it since, oldest first. `left`: how much of it is still open. */
function fillsOf(o: Sent, fills: PacTrade[]) {
  const [opening, closing] = [`open_${o.side}`, `close_${o.side}`]
  const sorted = [...fills].sort(inTime)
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

/** How much its order opened, from the fills: all it was for, unless it filled in part or the history doesn't show all of it yet. */
export const opened = (o: Sent, fills: PacTrade[]) => fillsOf(o, fills).size

/** How much of what its order opened is still open, from the fills: an order can fill in part, and part of it may have closed. */
export const stillOpen = (o: Sent, fills: PacTrade[]) => fillsOf(o, fills).left

/** What the fills say was open on its side at a moment (ms): everything opened there since its order's own fill, less everything closed. */
function openAt(o: Sent, fills: PacTrade[], opened: number, at = Infinity): number {
  const since = fills.filter(f => f.at >= opened && f.at <= at)
  return sum(since.map(f => (f.side === `open_${o.side}` ? f.amount : f.side === `close_${o.side}` ? -f.amount : 0)))
}

/**
 * Whether the fills show that another order than this one opened the position: its own opened an earlier one, or isn't
 * there at all while the others account for all that's open. That one is yours, opened moments after its own was taken and
 * never filled, and it can have the same size. (To an order without a number, whatever opened there since is its own.)
 */
export function openedByAnother(o: Sent, fills: PacTrade[], p: Pick<PacPosition, 'created_at' | 'amount'>): boolean {
  if (fillsOf(o, fills).opens.length) return !openedWith(o, fills, p)
  return Math.abs(openAt(o, fills, p.created_at - 1_000) - Number(p.amount)) <= Number(p.amount) * 1e-6
}

/**
 * Whether the fills explain what's open on its side now (null for nothing): its size, and what it cost on average, which
 * the exchange writes on every opening fill and no closing one changes (2,256 of 2,256 on its public accounts, 25 Dec).
 * When they don't, the history is running late: you added to it or closed some of it, and which part is the order's own
 * can't be told yet, also when the size is back to what it was; or its order filled in pieces, and what it made can't.
 * `sizeOnly`: the price has had long enough to agree.
 */
export function addsUp(o: Sent, fills: PacTrade[], open: Pick<PacPosition, 'amount' | 'entry_price'> | null, sizeOnly = false): boolean {
  const { opens, size } = fillsOf(o, fills)
  const net = opens.length ? openAt(o, fills, opens[0].at) : 0
  const amount = Number(open?.amount ?? 0)
  if (Math.abs(net - amount) > Math.max(size, amount) * 1e-6) return false
  if (!open || sizeOnly) return true
  const last = fills.filter(f => f.side === `open_${o.side}`).sort(inTime).at(-1)
  return last != null && samePrice(last.entry, Number(open.entry_price))
}

/**
 * The most that can still be its own of a position the fills don't explain yet: what they leave of it, less what the
 * position is short of by them. That was sold and isn't there yet, and what's sold first is its own.
 */
export function atMost(o: Sent, fills: PacTrade[], open: string): number {
  const { opens, left } = fillsOf(o, fills)
  const net = opens.length ? openAt(o, fills, opens[0].at) : 0
  return Math.max(0, Math.min(Number(open), left - Math.max(0, net - Number(open))))
}

/**
 * Whether nothing was left open there as the last of its own closed: all of the position went then, with one order, so one
 * that's open now was opened since, however soon. Asked of fills that explain what's open now (addsUp).
 */
export function endedWhole(o: Sent, fills: PacTrade[]): boolean {
  const { opens, closes, size, left } = fillsOf(o, fills)
  if (!closes.length || left > size * 0.001) return false
  const last = closes[closes.length - 1]
  // An order that closes all of it can fill in pieces, some of them a moment later.
  const over = Math.max(last.at, ...fills.filter(f => f.side === last.side && f.orderId === last.orderId).map(f => f.at))
  return openAt(o, fills, opens[0].at, over) <= size * 1e-6
}

/**
 * An order the exchange took and never filled: the history has nothing of its own, though it already shows something on
 * this market from a minute later, so it isn't only running late. A position seen there since then was yours.
 */
export const neverFilled = (o: Sent, fills: PacTrade[]) => !fillsOf(o, fills).opens.length && fills.some(f => f.at > (o.at + 60) * 1000)

/**
 * How one of your agent's orders ended, from the account's fills on that market. 'open' while the closing
 * fills don't yet cover what it opened; 'unfilled' when its opening fill isn't there. `yours`: Pacifica
 * order ids of your own closes through the app; `its`: those your agent sent, for its rule or for want of a stop. `rest`:
 * what you added to it is still open. Its stop and its take profit close all of a position, so with some of it left open
 * neither did this, whatever price it closed at: you sold its part. What it made is counted from its own price in: with
 * some of yours in there the exchange counts each close from the average of both.
 */
export function settle(o: Sent, fills: PacTrade[], yours: Set<number>, its: Map<number, 'rule' | 'closed'> = new Map(), rest = false): Settled | 'open' | 'unfilled' {
  const { opens, closes, size, left } = fillsOf(o, fills)
  if (!opens.length) return 'unfilled'
  if (!closes.length || left > size * 0.001) return 'open'
  const closed = sum(closes.map(f => f.amount * f.of))
  const exit = tidy(sum(closes.map(f => f.price * f.amount * f.of)) / closed)
  const entry = tidy(sum(opens.map(f => f.price * f.amount)) / size)
  // The fill that ended it says how.
  const last = closes[closes.length - 1]
  const long = o.side === 'long'
  const added = fills.some(f => f.side === `open_${o.side}` && f.at >= opens[0].at && f.at <= last.at && !opens.includes(f))
  const ofIts = added ? sum(closes.map(f => (f.entry - entry) * f.amount * f.of)) * (long ? 1 : -1) : 0
  const pnl = Math.round((sum(opens.map(f => f.pnl)) + sum(closes.map(f => f.pnl * f.of)) + ofIts) * 100) / 100
  let reason: Settled['reason']
  if (closes.some(f => /liquidation/.test(f.cause))) reason = 'liquidated'
  else if (closes.some(f => f.cause === 'settlement')) reason = 'settled'
  else if (yours.has(last.orderId)) reason = 'you'
  else if (its.has(last.orderId)) reason = its.get(last.orderId)!
  else if (rest || !endedWhole(o, fills)) reason = 'closed'
  else if (o.target != null && (long ? last.price >= o.target * (1 - NEAR) : last.price <= o.target * (1 + NEAR))) reason = 'target'
  else if (o.stop != null && (long ? last.price <= o.stop * (1 + NEAR) : last.price >= o.stop * (1 - NEAR))) reason = 'stop'
  else reason = 'closed'
  return { reason, entry, exit, pnl, closedAt: Math.floor(last.at / 1000) }
}
