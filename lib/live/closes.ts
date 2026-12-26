import { db, event, now } from '@/lib/db'
import { realCloseText, realPlaceText, step } from '@/lib/agent/steps'
import { forgetVerdict } from '@/lib/agent/verdict'
import { withPriority } from '@/lib/markets/pacbudget'
import { needsOpened, streamAccount } from '@/lib/markets/pacstream'
import { closeNotice, fillNotice, notify } from '@/lib/push/notify'
import { addsUp, firstFill, FOLLOW_SEC, neverFilled, openedBy, openedWith, settle, stillOpen, sum, tidy, type Settled } from './own'
import { soon } from './history'
import { pacOpenOrders, pacPositions, pacTrades, type PacOrder, type PacPosition, type PacTrade } from './pacifica'
import { allPositions, closePosition, hasStop, NoPositionError, UnseenCloseError } from './real'
import { ensure, type OrderRow } from './store'
import { followAccount } from './streamfills'

export { settle, type CloseReason, type Settled } from './own'

/**
 * Your agent's real trades, watched until they close. Pacifica runs each trade's stop loss and take profit
 * itself, so a close happens there: once the position is gone, Pacifica's trade history says how it ended
 * (its stop, its take profit, a liquidation, or a close by you) and what it made with fees. A position is its own only
 * when it's on its market, on its side, and opened as its order went out (./own.ts): one you open there afterwards is
 * yours, and nothing here touches it. The one thing this sends is the close of a trade of its own that lost its stop.
 * Each close is a step and, for a stop, a take profit or a
 * liquidation, a notification. The engine runs it once a minute, whatever your agent's mode, so a trade
 * still open when you switch your agent off or take the key back is still followed to its end.
 */

/** A new order's position can take a moment to show on Pacifica. */
const SETTLE_SEC = 20
/** An order whose fill never shows in the history this long after it went out never filled. */
const UNFILLED_SEC = 600
/** One seen open that a history with other fills in it still knows nothing of, this long after it was last seen: it was never its own. */
const NEVER_SEC = 1_800
/** An order fills within seconds: a position that opened later than this after it went out may be one you opened. */
const SURE_SEC = 20
/** The most fills one read gives, newest first: a full page may start after its opening fill, so it proves nothing. */
const FILLS_PAGE = 1_000

/** What the exchange couldn't answer yet is asked again in a minute, then two, then four, up to half an hour. */
const asked = new Map<number, { next: number; n: number }>()
const tooSoon = (id: number, t: number) => t < (asked.get(id)?.next ?? 0)
function askLater(id: number, t: number) {
  const n = (asked.get(id)?.n ?? -1) + 1
  // Five seconds under the minute, so the engine's next look is one of them.
  asked.set(id, { next: t + Math.min(1_800, 60 * 2 ** n) - 5, n })
  if (asked.size > 1_000) for (const [k, v] of asked) if (v.next < t - 3_600) asked.delete(k)
}

/** Writes the end of one order: the row, the step and, for a stop, a take profit or a liquidation, a notification that opens the trade. */
function record(o: OrderRow, s: Settled, trade: number | null) {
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
    notify(o.wallet, closeNotice({ account: 'real', id: o.id, symbol: o.symbol, side: o.side, reason: s.reason, exit: s.exit, pnl: s.pnl, at: s.closedAt, trade }))
  }
  // Its page plays the trade back from the account's history, which would only be read at the next round.
  soon.add(o.wallet)
  return true
}

let watching = false

/** How one of its trades stands in the account's fills since its order went out. */
function endOf(o: OrderRow, fills: PacTrade[]): Settled | 'open' | 'unfilled' {
  const yours = new Set(
    (db().prepare("SELECT order_id FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'you' AND reduce_only = 1 AND order_id IS NOT NULL AND at >= ?").all(o.wallet, o.symbol, o.at) as { order_id: number }[]).map(r => Number(r.order_id)),
  )
  return settle(sentAs(o), fills, yours)
}
const sentAs = (o: OrderRow) => ({ side: o.side, orderId: o.order_id, stop: o.stop == null ? null : Number(o.stop), target: o.target == null ? null : Number(o.target), at: o.at })

/** Its position is gone: the fills say how it ended. True when this look recorded it. */
async function readEnd(o: OrderRow, t: number): Promise<boolean> {
  if (tooSoon(o.id, t)) return false
  const fills = await watchDeps.fills(o)
  const s = endOf(o, fills)
  if (s !== 'open' && s !== 'unfilled') {
    asked.delete(o.id)
    return record(o, s, firstFill(sentAs(o), fills))
  }
  // One never seen is given ten minutes to show up. One whose position or fill was seen most likely did fill, and an
  // empty answer says nothing about it, so it's asked again; but what was seen can have been yours, and then the history
  // goes on without it.
  const since = t - Math.max(o.open_seen ?? 0, o.at)
  const late = o.open_seen == null && o.fill == null ? since <= UNFILLED_SEC : !fills.length || since <= NEVER_SEC
  if (s === 'unfilled' && fills.length < FILLS_PAGE && (!late || neverFilled(sentAs(o), fills))) {
    asked.delete(o.id)
    if (db().prepare("UPDATE live_orders SET closed_at = ?, close_reason = 'unfilled', fill = NULL WHERE id = ? AND closed_at IS NULL").run(t, o.id).changes === 1)
      step(o.wallet, 'real', 'place', `The exchange took my ${o.symbol} ${o.side} and never filled it, so there was no trade.`, { key: `o:${o.id}`, skipped: true, ref: { orderId: o.id, symbol: o.symbol } })
  } else askLater(o.id, t)
  return false
}

/**
 * Whether this open position is the one its order opened. Seen for the first time, it's kept as its own from here on
 * (./own.ts, openedBy). One that opened well after the order went out, or isn't the size it ordered, could be yours, opened
 * once its own had closed or when its own never filled: the fills say.
 */
async function itsOwn(o: OrderRow, p: PacPosition): Promise<boolean> {
  if (o.pos_ms != null) return true
  if (p.created_at / 1000 - o.at > SURE_SEC || Number(p.amount) !== Number(o.amount)) {
    const fills = await watchDeps.fills(o).catch(() => null)
    const end = fills ? endOf(o, fills) : 'unfilled'
    // Nothing of its own there: yours, when the history already shows what opened this position; else it may only be late.
    if (end === 'unfilled') return !fills?.some(f => f.at >= p.created_at - 1_000)
    // Closed, or opened by another order than its own: its own has closed then, though the history may not show it yet.
    if (end !== 'open' || !openedWith(sentAs(o), fills!, p)) return false
  }
  // Only a time the exchange itself gave: the stream doesn't say when one it found already open had opened.
  if (!needsOpened(o.wallet)) {
    db().prepare('UPDATE live_orders SET pos_ms = ? WHERE id = ?').run(p.created_at, o.id)
    o.pos_ms = p.created_at
  }
  return true
}

/**
 * One pass over every open trade your agent placed with real money. Returns how many it found closed. Its reads go like a
 * tap of yours, also when the exchange's window is nearly spent: a stop that's gone has to be seen then too.
 */
export const watchReal = (): Promise<number> => withPriority('user', watch)
/** A trade a newer version opened, with a way out of its trader's own that this one can't follow: said once, and its stop stands. */
function onlyItsStop(o: OrderRow) {
  const text = `My ${o.symbol} ${o.side} should close by its rule, and I can’t follow that right now. Its stop is on the exchange, and you can close it on the Trade page.`
  step(o.wallet, 'real', 'close', text, { key: `noway:${o.id}`, ref: { orderId: o.id, symbol: o.symbol } })
  notify(o.wallet, { kind: 'close', key: `noway:${o.id}`, title: `Your agent’s ${o.symbol} trade needs you`, body: text, url: '/' })
}
async function watch(): Promise<number> {
  if (watching) return 0
  watching = true
  try {
    ensure()
    const t = now()
    const rows = db()
      .prepare("SELECT * FROM live_orders WHERE who = 'agent' AND reduce_only = 0 AND state = 'sent' AND closed_at IS NULL AND COALESCE(open_seen, at) > ? AND at < ? ORDER BY wallet, id")
      .all(t - FOLLOW_SEC, t - SETTLE_SEC) as OrderRow[]
    const byWallet = new Map<string, OrderRow[]>()
    for (const o of rows) byWallet.set(o.wallet, [...(byWallet.get(o.wallet) ?? []), o])
    let closed = 0
    for (const [wallet, orders] of byWallet) {
      try {
        // Followed on the live stream while its trade is open: the positions below cost no request, but for a read that
        // says when one the stream found already open had opened, and one when the stream leaves a trade of its own out:
        // that one has closed, or the stream missed it, and then nobody was watching its stop.
        followAccount(wallet, 10 * 60_000)
        const live = streamAccount(wallet)?.positions
        const positions = await pacPositions(wallet, { fresh: needsOpened(wallet) || orders.some(o => !live?.some(x => openedBy(o, x))) })
        const held: OrderRow[] = []
        for (const o of orders) {
          const p = positions.find(x => openedBy(o, x))
          if (p && (await itsOwn(o, p))) held.push(o)
        }
        const gone = orders.filter(o => !held.includes(o))
        if (held.length) {
          const book = await pacOpenOrders(wallet).catch((e: unknown) => {
            console.error('watch real, open orders', e instanceof Error ? e.message : e)
            return null
          })
          for (const o of held) {
            asked.delete(o.id)
            if ((o as { leave_by?: string | null }).leave_by) onlyItsStop(o)
            if (t - (o.open_seen ?? 0) > 600) db().prepare('UPDATE live_orders SET open_seen = ? WHERE id = ?').run(t, o.id)
            // Every trade it makes keeps its stop: checked on each look while the trade is open, not only after the
            // fill. A read that fails proves nothing: the next look checks again.
            if (book && (await keepStop(o, book, t)) === 'gone') gone.push(o)
          }
        }
        for (const o of gone) if (await readEnd(o, t)) closed++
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
/** The longest a trade with no stop waits for a history running late to show what you did to it. */
const LATE_SEC = 300

export const watchDeps = {
  /** Closes this trade of its own, the `amount` of it still open, and nothing else on the account (./real.ts). A trade with no stop doesn't wait for room. */
  close: (o: OrderRow, amount: string) => withPriority('user', () => closePosition(o.wallet, o.symbol, 'agent', { ...o, amount })),
  positions: allPositions,
  fills: (o: OrderRow) => pacTrades(o.wallet, { symbol: o.symbol, startMs: o.at * 1000 - 60_000, limit: FILLS_PAGE }),
}

/**
 * One of its open trades, against the account's open orders: its stop is there, or it was missing on two looks in a
 * row (the exchange catching up can hide it once), and then it closes the trade rather than hold it with no stop. Only
 * its own: the position still has to be the one its order opened, and its fills have to say it's still open. 'gone'
 * means it has closed already, so its end is there to read.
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
  const held = still.find(p => openedBy(o, p))
  if (!held) return 'gone'
  // One you opened on the same side moments after its own closed looks the same from its time alone; the fills tell.
  const fills = await watchDeps.fills(o).catch(() => null)
  const end = fills && endOf(o, fills)
  if (!end || end === 'unfilled') return 'seen'
  if (end !== 'open' || !openedWith(sentAs(o), fills, held)) return 'gone'
  if (!addsUp(sentAs(o), fills, held.amount) && t - o.nostop_seen < LATE_SEC) return 'seen'
  let went: 'closed' | 'sent' | 'open' = 'closed'
  try {
    await watchDeps.close(o, stillOpen(sentAs(o), fills).toFixed((o.amount.split('.')[1] ?? '').length))
  } catch (e) {
    if (e instanceof NoPositionError) return 'gone'
    // Said below: still open, with no stop, or not seen closed yet. The next look tries again if it has to.
    went = e instanceof UnseenCloseError ? 'sent' : 'open'
  }
  const [title, text] = {
    closed: [`Your agent closed its ${o.symbol} trade`, `My ${o.symbol} ${o.side} had no stop on the exchange, so I closed it. Every trade I make has a stop.`],
    sent: [`Your agent is closing its ${o.symbol} trade`, `My ${o.symbol} ${o.side} had no stop on the exchange, so I sent its close. I look again in a minute to see that it went through.`],
    open: [`Your agent’s ${o.symbol} trade has no stop`, `My ${o.symbol} ${o.side} has no stop on the exchange, and my close didn’t go through. Close it on your desk now.`],
  }[went]
  const key = `nostop:${o.id}:${went}`
  step(o.wallet, 'real', 'close', text, { key, ref: { orderId: o.id, symbol: o.symbol } })
  notify(o.wallet, { kind: 'close', key, title, body: text, url: '/' })
  if (went === 'closed') db().prepare('UPDATE live_orders SET nostop_seen = NULL WHERE id = ?').run(o.id)
  return went === 'closed' ? 'closed' : 'failed'
}

/** A row still 'sending' this long after it went out: the app stopped mid-order. */
const SENDING_SEC = 60
/** Its fill is from the moment it went out to this long after, or it didn't go through. */
const NOFILL_SEC = 120
/** Longer still before it's put down as not gone through, for a history that runs late: what it lost would count. */
const SAY_SEC = 300
/** With a position open that could be its own, longer still: that position may be one you opened yourself meanwhile. */
const GIVE_UP_SEC = 900

/** A close the exchange filled only in part, on its row for good. */
export const PART_CLOSED = 'Only part of it closed.'

/** What an order filled at, and how much of it, from the fills that carry the id it was sent with: never another order's. */
export function fillOfOrder(clientId: string | null | undefined, fills: PacTrade[]): { orderId: number; price: number; amount: number } | null {
  const its = clientId ? fills.filter(f => f.clientId === clientId) : []
  if (!its.length) return null
  const amount = sum(its.map(f => f.amount))
  return { orderId: its[0].orderId, price: tidy(sum(its.map(f => f.price * f.amount)) / amount), amount: tidy(amount) }
}

/**
 * Orders and closes the exchange didn't answer (a timeout, a gateway error) or that were mid-send when the app restarted,
 * looked up in the account's fills by the id each was sent with, however long ago that was. Found: it's the trade it is,
 * with its fill, its stop check (watchReal) and, for your agent's, its place line and notice; a yes of yours it came from
 * is placed. Not found minutes on, with no position open that could be its own: it didn't go through.
 *
 * Yours that the exchange took are looked up once too, when their fill never showed: nobody else follows them, and one
 * it never filled was no trade. Reads only, and like a tap of yours: until it's found, nothing says a trade is open.
 */
export const reconcileOrders = (): Promise<number> => withPriority('user', findOrders)
async function findOrders(): Promise<number> {
  ensure()
  const t = now()
  const rows = db()
    .prepare(
      `SELECT * FROM live_orders WHERE
         (order_id IS NULL AND (reduce_only = 0 OR client_id IS NOT NULL) AND (state = 'unknown' OR (state = 'sending' AND at < ?)))
         OR (who = 'you' AND reduce_only = 0 AND state = 'sent' AND client_id IS NOT NULL AND fill IS NULL AND closed_at IS NULL AND at < ? AND at > ?)
       ORDER BY id`,
    )
    .all(t - SENDING_SEC, t - UNFILLED_SEC, t - FOLLOW_SEC) as OrderRow[]
  let found = 0
  for (const o of rows) {
    if (tooSoon(o.id, t)) continue
    try {
      // Only the two minutes it could have filled in: a busy account's later fills never push it off the page.
      const fills = await pacTrades(o.wallet, { symbol: o.symbol, startMs: o.at * 1000 - 5_000, endMs: (o.at + NOFILL_SEC) * 1000, limit: FILLS_PAGE })
      const m = fillOfOrder(o.client_id, fills)
      if (o.state === 'sent') {
        if (m) {
          asked.delete(o.id)
          db().prepare('UPDATE live_orders SET fill = ? WHERE id = ? AND fill IS NULL').run(m.price, o.id)
        } else if (!asked.has(o.id) || (await watchDeps.positions(o.wallet)).some(p => openedBy(o, p))) askLater(o.id, t)
        else {
          // Nothing of its own there on two looks, and no position it could have opened.
          asked.delete(o.id)
          if (db().prepare("UPDATE live_orders SET closed_at = ?, close_reason = 'unfilled' WHERE id = ? AND closed_at IS NULL AND fill IS NULL").run(t, o.id).changes === 1) event(o.wallet, 'live_order_you', `The exchange took your ${o.symbol} ${o.side} and never filled it, so there was no trade.`)
        }
        continue
      }
      if (m) {
        asked.delete(o.id)
        const part = o.reduce_only && m.amount < Number(o.amount) * 0.999
        if (db().prepare("UPDATE live_orders SET state = 'sent', order_id = ?, fill = ?, error = ? WHERE id = ? AND order_id IS NULL").run(m.orderId, m.price, part ? PART_CLOSED : null, o.id).changes !== 1) continue
        found++
        if (o.reduce_only) {
          // Its fills say how much of its own is left, so the next look (keepStop) closes the rest without waiting for this one.
          if (part) db().prepare('UPDATE live_orders SET held = NULL WHERE id = ?').run(o.id)
          if (o.who === 'you') event(o.wallet, 'live_close', `You closed ${part ? 'part of ' : ''}your ${o.symbol} ${o.side}. Order ${m.orderId}.`)
          continue
        }
        if (o.proposal_id != null) db().prepare("UPDATE live_proposals SET status = 'placed', order_row = ? WHERE id = ? AND status IN ('placing', 'pending', 'expired')").run(o.id, o.proposal_id)
        if (o.who === 'agent') {
          step(o.wallet, 'real', 'place', `${realPlaceText({ symbol: o.symbol, side: o.side, notional: o.notional, leverage: o.leverage, stop: o.stop, why: null })} The exchange was slow to confirm it.`, { key: `o:${o.id}`, ref: { orderId: o.id, symbol: o.symbol }, by: o.by })
          // One you said yes to is a notice too: the app couldn't tell you whether it had gone through.
          notify(o.wallet, fillNotice({ account: 'real', id: o.id, symbol: o.symbol, side: o.side, marginUsd: o.notional / o.leverage, leverage: o.leverage, fill: m.price, stop: o.stop == null ? null : Number(o.stop) }))
        }
        continue
      }
      if (t - o.at >= SAY_SEC) {
        // Filled, with its history running late, its position is there, and the one a close was for is gone: it isn't put
        // down as failed while that may be so.
        if (t - o.at < GIVE_UP_SEC) {
          const held = await watchDeps.positions(o.wallet)
          if (o.reduce_only ? !held.some(p => p.symbol === o.symbol && (p.side === 'bid') === (o.side === 'long') && p.created_at < (o.at + 1) * 1000) : held.some(p => openedBy(o, p))) {
            askLater(o.id, t)
            continue
          }
        }
        asked.delete(o.id)
        db().prepare("UPDATE live_orders SET state = 'failed', error = ? WHERE id = ? AND order_id IS NULL AND state IN ('unknown', 'sending')").run('It didn’t go through: the exchange shows no fill for it.', o.id)
        if (o.proposal_id != null) db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ? AND status = 'placing'").run(o.proposal_id)
      }
    } catch (e) {
      // The history didn't answer: the next pass looks again.
      console.error('reconcile', e instanceof Error ? e.message : e)
    }
  }
  return found
}
