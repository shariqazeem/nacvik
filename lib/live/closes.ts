import { db, now } from '@/lib/db'
import { realCloseText, realPlaceText, step } from '@/lib/agent/steps'
import { forgetVerdict } from '@/lib/agent/verdict'
import { closeNotice, fillNotice, notify } from '@/lib/push/notify'
import { pacOpenOrders, pacPositions, pacTrades, type PacOrder, type PacTrade } from './pacifica'
import { closePosition, hasStop } from './real'
import { ensure, type OrderRow } from './store'
import { followAccount } from './streamfills'

/**
 * Your agent's real trades, watched until they close. Pacifica runs each trade's stop loss and take profit
 * itself, so a close happens there: once the position is gone, Pacifica's trade history says how it ended
 * (its stop, its take profit, a liquidation, or a close by you) and what it made with fees. Reads only:
 * nothing here sends anything to Pacifica. Each close is a step and, for a stop, a take profit or a
 * liquidation, a notification. The engine runs it once a minute, whatever your agent's mode, so a trade
 * still open when you switch your agent off or take the key back is still followed to its end.
 */

export type CloseReason = NonNullable<OrderRow['close_reason']>
export type Settled = { reason: Exclude<CloseReason, 'unfilled'>; entry: number; exit: number; pnl: number; closedAt: number }

/** Followed this long at most. */
const WATCH_DAYS = 14
/** A new order's position can take a moment to show on Pacifica. */
const SETTLE_SEC = 20
/** An order whose fill never shows in the history this long after it went out never filled. */
const UNFILLED_SEC = 600
/** A stop or take profit fills at its price or a little past it; this much on the near side still counts. */
const NEAR = 0.002

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
/** An average price without the float dust (69.38, not 69.38000000000001). */
const tidy = (x: number) => Number(x.toPrecision(10))

/**
 * How one of your agent's orders ended, from the account's fills on that market. 'open' while the closing
 * fills don't yet cover what it opened; 'unfilled' when its opening fill isn't there. `yours`: Pacifica
 * order ids of your own closes through the app.
 */
export function settle(o: { side: 'long' | 'short'; orderId: number | null; stop: number | null; target: number | null; at: number }, fills: PacTrade[], yours: Set<number>): Settled | 'open' | 'unfilled' {
  const opening = o.side === 'long' ? 'open_long' : 'open_short'
  const closing = o.side === 'long' ? 'close_long' : 'close_short'
  const sorted = [...fills].sort((a, b) => a.at - b.at)
  const opens = sorted.filter(f => f.side === opening && (o.orderId != null ? f.orderId === o.orderId : f.at >= o.at * 1000 - 30_000))
  if (!opens.length) return 'unfilled'
  const size = sum(opens.map(f => f.amount))
  const from = opens[0].at
  const closes: PacTrade[] = []
  let left = size
  for (const f of sorted) {
    if (left <= size * 1e-6) break
    if (f.at < from || f.side !== closing) continue
    closes.push(f)
    left -= f.amount
  }
  if (!closes.length || left > size * 0.001) return 'open'
  const closed = sum(closes.map(f => f.amount))
  const exit = tidy(sum(closes.map(f => f.price * f.amount)) / closed)
  const entry = tidy(sum(opens.map(f => f.price * f.amount)) / size)
  const pnl = Math.round((sum(opens.map(f => f.pnl)) + sum(closes.map(f => f.pnl))) * 100) / 100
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

/** Writes the end of one order: the row, the step and, for a stop, a take profit or a liquidation, a notification. */
function record(o: OrderRow, s: Settled) {
  const d = db()
  const done = d
    .prepare('UPDATE live_orders SET closed_at = ?, exit = ?, pnl = ?, close_reason = ?, fill = COALESCE(fill, ?) WHERE id = ? AND closed_at IS NULL')
    .run(s.closedAt, s.exit, s.pnl, s.reason, s.entry, o.id).changes
  if (done !== 1) return false
  // A yes it remembered on this market no longer stands once a trade there has closed (lib/agent/verdict.ts).
  forgetVerdict(o.wallet, 'real', `pac-${o.symbol}`)
  const ref = { orderId: o.id, symbol: o.symbol }
  step(o.wallet, 'real', 'close', realCloseText({ symbol: o.symbol, side: o.side, reason: s.reason, exit: s.exit, pnl: s.pnl }), { key: `oc:${o.id}`, at: s.closedAt, ref, money: s.pnl })
  if (s.reason === 'stop' || s.reason === 'target' || s.reason === 'liquidated') {
    notify(o.wallet, closeNotice({ account: 'real', id: o.id, symbol: o.symbol, side: o.side, reason: s.reason, exit: s.exit, pnl: s.pnl, at: s.closedAt }))
  }
  return true
}

let watching = false

/** One pass over every open trade your agent placed with real money. Returns how many it found closed. */
export async function watchReal(): Promise<number> {
  if (watching) return 0
  watching = true
  try {
    ensure()
    const t = now()
    const rows = db()
      .prepare("SELECT * FROM live_orders WHERE who = 'agent' AND reduce_only = 0 AND state = 'sent' AND closed_at IS NULL AND at > ? AND at < ? ORDER BY wallet, id")
      .all(t - WATCH_DAYS * 86_400, t - SETTLE_SEC) as OrderRow[]
    const byWallet = new Map<string, OrderRow[]>()
    for (const o of rows) byWallet.set(o.wallet, [...(byWallet.get(o.wallet) ?? []), o])
    let closed = 0
    for (const [wallet, orders] of byWallet) {
      try {
        // Followed on the live stream while its trade is open: the positions below cost no request.
        followAccount(wallet, 10 * 60_000)
        const open = new Set((await pacPositions(wallet)).map(p => p.symbol))
        // Every trade it makes keeps its stop: checked on each look while the trade is open, not only after the fill.
        const held = orders.filter(o => open.has(o.symbol))
        if (held.length) {
          const book = await pacOpenOrders(wallet).catch(() => null)
          // A read that fails proves nothing: the next look checks again.
          if (book) for (const o of held) await keepStop(o, book, t)
        }
        for (const o of orders) {
          if (open.has(o.symbol)) continue
          const fills = await pacTrades(wallet, { symbol: o.symbol, startMs: o.at * 1000 - 60_000 })
          const yours = new Set(
            (db().prepare("SELECT order_id FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'you' AND reduce_only = 1 AND order_id IS NOT NULL AND at >= ?").all(wallet, o.symbol, o.at) as { order_id: number }[]).map(r => Number(r.order_id)),
          )
          const s = settle({ side: o.side, orderId: o.order_id, stop: o.stop == null ? null : Number(o.stop), target: o.target == null ? null : Number(o.target), at: o.at }, fills, yours)
          if (s === 'open') continue
          if (s === 'unfilled') {
            if (t - o.at > UNFILLED_SEC) db().prepare("UPDATE live_orders SET closed_at = ?, close_reason = 'unfilled' WHERE id = ? AND closed_at IS NULL").run(t, o.id)
            continue
          }
          if (record(o, s)) closed++
        }
      } catch (e) {
        // Pacifica didn't answer: the next pass looks again.
        console.error('watch real', e instanceof Error ? e.message : e)
      }
    }
    return closed
  } finally {
    watching = false
  }
}

/** Seconds between the two looks that must both find no stop before it closes the trade. */
const NOSTOP_SEC = 45

export const watchDeps = {
  close: (wallet: string, symbol: string) => closePosition(wallet, symbol, 'agent'),
  positions: (wallet: string) => pacPositions(wallet, { strict: true }),
}

/**
 * One of its open trades, against the account's open orders: its stop is there, or it was missing on two looks in a
 * row (the exchange catching up can hide it once), and then it closes the trade rather than hold it with no stop.
 */
export async function keepStop(o: OrderRow, book: PacOrder[], t: number): Promise<'ok' | 'seen' | 'closed' | 'failed' | 'gone'> {
  if (hasStop(book, o.symbol, o.side === 'long' ? 'bid' : 'ask')) {
    if (o.nostop_seen != null) db().prepare('UPDATE live_orders SET nostop_seen = NULL WHERE id = ?').run(o.id)
    return 'ok'
  }
  if (o.nostop_seen == null) {
    db().prepare('UPDATE live_orders SET nostop_seen = ? WHERE id = ?').run(t, o.id)
    return 'seen'
  }
  if (t - o.nostop_seen < NOSTOP_SEC) return 'seen'
  // A stop that just filled leaves no stop and no position: read the positions fresh before acting on it.
  const still = await watchDeps.positions(o.wallet).catch(() => null)
  if (!still) return 'seen'
  if (!still.some(p => p.symbol === o.symbol)) return 'gone'
  let closed = false
  try {
    await watchDeps.close(o.wallet, o.symbol)
    closed = true
  } catch {
    // Said below: the trade is still open, with no stop. The next look tries again.
  }
  const text = closed
    ? `My ${o.symbol} ${o.side} had no stop on the exchange any more, so I closed it. Every trade I make has a stop.`
    : `My ${o.symbol} ${o.side} has no stop on the exchange, and my close didn’t go through. Close it on your desk now.`
  step(o.wallet, 'real', 'close', text, { key: `nostop:${o.id}:${closed ? 'closed' : 'open'}`, ref: { orderId: o.id, symbol: o.symbol } })
  notify(o.wallet, { kind: 'close', key: `nostop:${o.id}:${closed ? 'closed' : 'open'}`, title: closed ? `Your agent closed its ${o.symbol} trade` : `Your agent’s ${o.symbol} trade has no stop`, body: text, url: '/' })
  if (closed) db().prepare('UPDATE live_orders SET nostop_seen = NULL WHERE id = ?').run(o.id)
  return closed ? 'closed' : 'failed'
}

/** Looked for this long after it went out. */
const RECONCILE_SEC = 900
/** A row still 'sending' this long after it went out: the app stopped mid-order. */
const SENDING_SEC = 60
/** No opening fill this long after it went out: it didn't go through. */
const NOFILL_SEC = 120

/**
 * The opening fills of one order the exchange didn't confirm: its side, after it went out, from one order id whose
 * fills add up to its amount (2% either way). `taken`: order ids already recorded on other rows.
 */
export function matchFill(o: { side: 'long' | 'short'; amount: string; at: number }, fills: PacTrade[], taken: Set<number>): { orderId: number; price: number } | null {
  const opening = o.side === 'long' ? 'open_long' : 'open_short'
  const want = Number(o.amount)
  if (!(want > 0)) return null
  const groups = new Map<number, PacTrade[]>()
  for (const f of [...fills].sort((a, b) => a.at - b.at)) {
    if (f.side !== opening || f.at < o.at * 1000 - 5_000 || taken.has(f.orderId)) continue
    groups.set(f.orderId, [...(groups.get(f.orderId) ?? []), f])
  }
  for (const [orderId, fs] of groups) {
    const amount = sum(fs.map(f => f.amount))
    if (Math.abs(amount - want) / want <= 0.02) return { orderId, price: tidy(sum(fs.map(f => f.price * f.amount)) / amount) }
  }
  return null
}

/**
 * Orders the exchange didn't answer (a timeout, a gateway error) or that were mid-send when the app restarted, looked
 * up in the account's fills. Found: it's the trade it is, with its fill, its stop check (watchReal) and, for your
 * agent's, its place line and notice. Not found two minutes on: it didn't go through. Reads only.
 */
export async function reconcileOrders(): Promise<number> {
  ensure()
  const t = now()
  const rows = db()
    .prepare("SELECT * FROM live_orders WHERE reduce_only = 0 AND order_id IS NULL AND at > ? AND (state = 'unknown' OR (state = 'sending' AND at < ?)) ORDER BY id")
    .all(t - RECONCILE_SEC, t - SENDING_SEC) as OrderRow[]
  let found = 0
  for (const o of rows) {
    try {
      const fills = await pacTrades(o.wallet, { symbol: o.symbol, startMs: o.at * 1000 - 5_000 })
      const taken = new Set(
        (db().prepare('SELECT order_id FROM live_orders WHERE wallet = ? AND symbol = ? AND order_id IS NOT NULL AND at >= ?').all(o.wallet, o.symbol, o.at - 60) as { order_id: number }[]).map(r => Number(r.order_id)),
      )
      const m = matchFill(o, fills, taken)
      if (m) {
        if (db().prepare("UPDATE live_orders SET state = 'sent', order_id = ?, fill = ?, error = NULL WHERE id = ? AND order_id IS NULL").run(m.orderId, m.price, o.id).changes !== 1) continue
        found++
        if (o.who === 'agent') {
          step(o.wallet, 'real', 'place', `${realPlaceText({ symbol: o.symbol, side: o.side, notional: o.notional, leverage: o.leverage, stop: o.stop, why: null })} The exchange was slow to confirm it.`, { key: `o:${o.id}`, ref: { orderId: o.id, symbol: o.symbol }, by: o.by })
          if (o.proposal_id == null) notify(o.wallet, fillNotice({ account: 'real', id: o.id, symbol: o.symbol, side: o.side, marginUsd: o.notional / o.leverage, leverage: o.leverage, fill: m.price, stop: o.stop == null ? null : Number(o.stop) }))
        }
        continue
      }
      if (t - o.at >= NOFILL_SEC) {
        db().prepare("UPDATE live_orders SET state = 'failed', error = ? WHERE id = ? AND order_id IS NULL AND state IN ('unknown', 'sending')").run('It didn’t go through: the exchange shows no fill for it.', o.id)
      }
    } catch (e) {
      // The history didn't answer: the next pass looks again.
      console.error('reconcile', e instanceof Error ? e.message : e)
    }
  }
  return found
}
