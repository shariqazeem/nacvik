import { db, event, now } from '@/lib/db'
import { realCloseText, realPlaceText, step } from '@/lib/agent/steps'
import { leftWords, type WentWith } from '@/lib/agent/own'
import { leavesNow } from '@/lib/agent/read'
import { forgetVerdict } from '@/lib/agent/verdict'
import { withPriority } from '@/lib/markets/pacbudget'
import { needsOpened, streamAccount } from '@/lib/markets/pacstream'
import { closeNotice, fillNotice, notify } from '@/lib/push/notify'
import { addsUp, asItWas, atMost, endedWhole, firstFill, FOLLOW_SEC, GIVE_UP_SEC, neverFilled, NO_FILL, opened, openedBy, openedByAnother, openedWith, settle, stillOpen, sum, surelyIts, tidy, type Settled } from './own'
import { soon } from './history'
import { pacOpenOrders, pacPositions, pacTrades, type PacOrder, type PacPosition, type PacTrade } from './pacifica'
import { allPositions, CLOSED_IT, closePosition, hasStop, ItChangedError, NoKeyError, NoPositionError, NotItsError, UnseenCloseError, type CloseWhy } from './real'
import { accountRow, ensure, isBound, unread, type OrderRow } from './store'
import { followAccount } from './streamfills'

export { settle, type CloseReason, type Settled } from './own'

/**
 * Your agent's real trades, watched until they close. Pacifica runs each trade's stop loss and take profit
 * itself, so a close happens there: once the position is gone, Pacifica's trade history says how it ended
 * (its stop, its take profit, a liquidation, or a close by you) and what it made with fees. A position is its own only
 * when it's on its market, on its side, and opened as its order went out (./own.ts): one you open there afterwards is
 * yours, and nothing here touches it. The one thing this sends is the close of a trade of its own, that lost its stop or
 * whose way out has come true (the one you gave your agent: "sell when RSI is over 70", "after 4 hours").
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

/**
 * Writes the end of one order: the row, the step and, for a stop, a take profit or a liquidation, a notification that opens
 * the trade. With the `rest` of its position still open, that opens its market: the trade joins the list once all of it has closed.
 */
function record(o: OrderRow, s: Settled, trade: number | null, rest: boolean) {
  const d = db()
  const done = d
    .prepare('UPDATE live_orders SET closed_at = ?, exit = ?, pnl = ?, close_reason = ?, fill = COALESCE(fill, ?) WHERE id = ? AND closed_at IS NULL')
    .run(s.closedAt, s.exit, s.pnl, s.reason, s.entry, o.id).changes
  if (done !== 1) return false
  unread.delete(o.id)
  endless.delete(o.id)
  // A yes it remembered on this market no longer stands once a trade there has closed (lib/agent/verdict.ts).
  forgetVerdict(o.wallet, 'real', `pac-${o.symbol}`)
  const ref = { orderId: o.id, symbol: o.symbol }
  const left = s.reason === 'rule' ? leftOf(o)?.words : null
  step(o.wallet, 'real', 'close', realCloseText({ symbol: o.symbol, side: o.side, reason: s.reason, exit: s.exit, pnl: s.pnl, left }), { key: `oc:${o.id}`, at: s.closedAt, ref, money: s.pnl })
  if (s.reason === 'stop' || s.reason === 'target' || s.reason === 'rule' || s.reason === 'liquidated') {
    const notice = closeNotice({ account: 'real', id: o.id, symbol: o.symbol, side: o.side, reason: s.reason, exit: s.exit, pnl: s.pnl, at: s.closedAt, trade, left })
    notify(o.wallet, rest ? { ...notice, url: itsPage(o) } : notice)
  }
  // Its page plays the trade back from the account's history, which would only be read at the next round.
  soon.add(o.wallet)
  return true
}

let watching = false

/** How one of its trades stands in the account's fills since its order went out. `rest`: the position is still open, with what you added to it. */
function endOf(o: OrderRow, fills: PacTrade[], rest = false): Settled | 'open' | 'unfilled' {
  const closes = db().prepare('SELECT who, order_id, client_id, close_reason FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 1 AND at >= ?').all(o.wallet, o.symbol, o.at) as Pick<OrderRow, 'who' | 'order_id' | 'client_id' | 'close_reason'>[]
  // One the exchange never confirmed is known by the id it went out with.
  const ids = (r: (typeof closes)[number]) => [...(r.order_id != null ? [Number(r.order_id)] : []), ...fills.filter(f => r.client_id && f.clientId === r.client_id).map(f => f.orderId)]
  const its = closes.filter(r => r.who === 'agent').flatMap(r => ids(r).map(id => [id, r.close_reason === 'rule' ? 'rule' : 'closed'] as const))
  return settle(sentAs(o), fills, new Set(closes.filter(r => r.who === 'you').flatMap(ids)), new Map(its), rest)
}
type OwnClose = { id: number; state: OrderRow['state']; amount: string; held: string | null; rest: number | null; order_id: number | null; client_id: string | null }
/**
 * Its own last close of this trade, unless it was refused. 'done': it went through, for all that was its own as it went out
 * (./real.ts, closePosition), so what's there now is yours. The exchange took it; or it never said, and the position has
 * been smaller since by all of that close. A read made after it (`now`) shows that, and it's kept on the row, because you
 * may add to the position long before the history shows the close. 'out' while nobody knows what became of it. `whole`: it
 * was for all that was open there.
 */
function lastClose(o: OrderRow, now: PacPosition | null = null): (OwnClose & { is: 'done' | 'out'; whole: boolean }) | null {
  const c = db().prepare("SELECT id, state, amount, held, rest, order_id, client_id FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'agent' AND reduce_only = 1 AND state != 'failed' AND at >= ? ORDER BY id DESC LIMIT 1").get(o.wallet, o.symbol, o.at) as OwnClose | undefined
  // One that was for less than its own lost its `held` when that was found out (leftSome).
  if (!c || (c.state === 'sent' && c.held == null)) return null
  const [held, amount] = [Number(c.held), Number(c.amount)]
  if (now && c.held != null && c.state !== 'sent' && c.rest !== 0 && Number(now.amount) <= held - amount + held * 1e-6) {
    db().prepare('UPDATE live_orders SET rest = 0 WHERE id = ?').run(c.id)
    c.rest = 0
  }
  return { ...c, is: c.state === 'sent' || c.rest === 0 ? 'done' : 'out', whole: c.held != null && amount >= held * (1 - 1e-6) }
}
/**
 * Whether a close that went through was for less than its own: its order filled in pieces, and the history showed one of
 * them as that close went out. Only once the fills show that close and explain the position as it stands. Then what's left
 * of its own is followed again, and closed.
 */
async function leftSome(o: OrderRow, p: PacPosition, c: OwnClose, read: Read): Promise<boolean> {
  const fills = await read()
  if (!fills || !addsUp(sentAs(o), fills, p) || endOf(o, fills, true) !== 'open') return false
  const went = sum(fills.filter(f => (c.order_id != null && f.orderId === c.order_id) || (c.client_id != null && f.clientId === c.client_id)).map(f => f.amount))
  if (!went || (c.rest === 0 && went < Number(c.amount) * (1 - 1e-6))) return false
  db().prepare('UPDATE live_orders SET held = NULL, error = ? WHERE id = ?').run(PART_CLOSED, c.id)
  return true
}
/** The fills on a trade's market since its order went out, or null when the exchange doesn't say: read once in a look, however often they're asked for. */
type Read = () => Promise<PacTrade[] | null>
const once = (o: OrderRow): Read => {
  let fills: Promise<PacTrade[] | null> | null = null
  return () => (fills ??= watchDeps.fills(o).catch((e: unknown) => {
    console.error('watch real, fills', e instanceof Error ? e.message : e)
    return null
  }))
}
const sentAs = (o: OrderRow) => ({ side: o.side, orderId: o.order_id, stop: o.stop == null ? null : Number(o.stop), target: o.target == null ? null : Number(o.target), at: o.at })

/** The trades that are gone while nothing says how they ended, and since when each of them was looked for. */
const endless = new Map<number, number>()
/** A quarter of an hour, but for the minute one look may take. */
const NO_END_SEC = 840
/** It makes no other trade while it doesn't know (./real.ts, closingNow): that's said once, when it takes long. */
function noEnd(o: OrderRow, t: number) {
  const since = endless.get(o.id) ?? t
  endless.set(o.id, since)
  if (endless.size > 1_000) endless.delete(endless.keys().next().value!)
  if (t - since >= NO_END_SEC) step(o.wallet, 'real', 'manage', `My ${o.symbol} ${o.side} isn’t open any more, and the exchange doesn’t show yet how it ended. I keep looking, and my next trade waits for that.`, { key: `noend:${o.id}`, skipped: true, ref: { orderId: o.id, symbol: o.symbol } })
}

/** How often the fills may leave something of an ended trade unexplained before what they do show is taken: about a quarter of an hour. */
const ENOUGH = 4
/** What's open on its side of its market, in a list of positions. */
const openOn = (o: OrderRow, positions: PacPosition[]) => positions.find(p => p.symbol === o.symbol && (p.side === 'bid') === (o.side === 'long')) ?? null

/**
 * Its position is gone, or only its own part of it (`rest`): the fills say how it ended, once they explain what's open there
 * now (`positions`). An order can fill in pieces, and a history that shows one of them yet would make it a smaller trade.
 * True when this look recorded it.
 */
async function readEnd(o: OrderRow, t: number, rest: boolean, positions: PacPosition[], read: Read): Promise<boolean> {
  if (tooSoon(o.id, t)) return false
  const fills = await read()
  // The history didn't answer: the next look asks again.
  if (!fills) {
    noEnd(o, t)
    return false
  }
  const s = endOf(o, fills, rest)
  if (s !== 'open' && s !== 'unfilled') {
    // By their sizes alone: that what's left isn't its own was settled before it got here, and its price with it.
    const explained = (ps: PacPosition[]) => addsUp(sentAs(o), fills, openOn(o, ps), true)
    // Less of its order there than went out: a piece of it may still be missing, and with it what that piece made, also
    // when the pieces missing from its close make up for it. A quarter of an hour on it filled in part, and that's all.
    const whole = t - o.at >= GIVE_UP_SEC || opened(sentAs(o), fills) >= Number(o.amount) * (1 - 1e-6)
    // The list is from before the fills: something can have closed in between. And one that leaves the trade out can be
    // short of it, just when the fills shown so far come to nothing: a list that agrees with the account's own count says.
    if ((asked.get(o.id)?.n ?? -1) < ENOUGH - 1 && (!whole || !openOn(o, positions) || !explained(positions))) {
      const there = whole ? await watchDeps.positions(o.wallet).catch(() => null) : null
      if (!there || !explained(there)) {
        askLater(o.id, t)
        return false
      }
    }
    asked.delete(o.id)
    return record(o, s, firstFill(sentAs(o), fills), rest)
  }
  // One never seen is given ten minutes to show up. One whose position or fill was seen most likely did fill, and an
  // empty answer says nothing about it, so it's asked again; but what was seen can have been yours, and then the history
  // goes on without it.
  // And once other orders account for all that's open there, those were yours, and its own never filled.
  const p = openOn(o, positions)
  const yours = p != null && t - o.at >= NOFILL_SEC && openedByAnother(sentAs(o), fills, p)
  const since = t - Math.max(o.open_seen ?? 0, o.at)
  const late = o.open_seen == null && o.fill == null ? since <= UNFILLED_SEC : !fills.length || since <= NEVER_SEC
  if (s === 'unfilled' && fills.length < FILLS_PAGE && (!late || yours || neverFilled(sentAs(o), fills))) {
    asked.delete(o.id)
    if (db().prepare("UPDATE live_orders SET closed_at = ?, close_reason = 'unfilled', fill = NULL WHERE id = ? AND closed_at IS NULL").run(t, o.id).changes === 1)
      step(o.wallet, 'real', 'place', `The exchange took my ${o.symbol} ${o.side} and never filled it, so there was no trade.`, { key: `o:${o.id}`, skipped: true, ref: { orderId: o.id, symbol: o.symbol } })
  } else {
    askLater(o.id, t)
    noEnd(o, t)
  }
  return false
}

/**
 * Whether this open position is the one its order opened. Seen for the first time, it's kept as that from here on
 * (./own.ts, openedBy). One that opened well after the order went out, or isn't the size it ordered, could be yours, opened
 * once its own had closed or when its own never filled: the fills say. How much of it is still its own is partGone's to say.
 */
async function itsOwn(o: OrderRow, p: PacPosition, read: Read): Promise<boolean> {
  if (o.pos_ms != null) return true
  if (!surelyIts(o, p)) {
    const fills = await read()
    const end = fills ? endOf(o, fills) : 'unfilled'
    // Nothing of its own there: yours, when the history already shows what opened this position; else it may only be late.
    if (end === 'unfilled') return !fills?.some(f => f.at >= p.created_at - 1_000)
    // Opened by another order than its own: its own has closed then, though the history may not show it yet.
    if (!openedWith(sentAs(o), fills!, p)) return false
  }
  // Only a time the exchange itself gave: the stream doesn't say when one it found already open had opened.
  if (!needsOpened(o.wallet)) {
    db().prepare('UPDATE live_orders SET pos_ms = ? WHERE id = ?').run(p.created_at, o.id)
    o.pos_ms = p.created_at
  }
  return true
}

/** What each open position looked like when its fills were last read for it (its size and its entry price), and when they are again. */
const looks = new Map<number, { is: string; next: number; n: number }>()
/**
 * You can add to its position on the exchange's own app, and sell some of it there: what closes first is its own. Whether
 * all of that has gone with the rest still open: its trade has ended then, and what's left is yours. Sell as much as you
 * added and the size is its order's again; its entry price isn't, since what you added counts in it. The fills are read
 * once for each new size or entry, and while they don't explain the position as it stands (the history runs late, or shows
 * only part of its own yet) again in a minute, then two, then four, up to half an hour. 'gone': they say another order
 * than its own opened this one, since all there was closed with its own.
 */
async function partGone(o: OrderRow, p: PacPosition, t: number, read: Read): Promise<'its' | 'part' | 'gone'> {
  const is = `${Number(p.amount)} at ${Number(p.entry_price)}`
  const had = looks.get(o.id)
  if (!had && (asItWas(o, p) || (o.fill == null && Number(p.amount) === Number(o.amount)))) {
    // As its order left it, or with a fill nobody saw as it's found: only a change from that is read.
    if (o.fill == null) looks.set(o.id, { is, next: Infinity, n: 0 })
    return 'its'
  }
  const { next, n } = had?.is === is ? had : { next: 0, n: 0 }
  if (t < next) return 'its'
  const fills = await read()
  const explained = fills != null && addsUp(sentAs(o), fills, p, n >= ENOUGH)
  const end = explained ? endOf(o, fills, true) : 'open'
  const its = end === 'open' || end === 'unfilled'
  looks.set(o.id, { is, next: explained && its ? Infinity : t + Math.min(1_800, 60 * 2 ** n) - 5, n: n + 1 })
  // Some of it may have closed at a loss that isn't there to read yet: it makes no other trade before that, for as long as
  // a history can run late.
  if (!explained && n < ENOUGH) unread.add(o.id)
  else unread.delete(o.id)
  if (looks.size > 1_000) looks.delete(looks.keys().next().value!)
  return its ? 'its' : openedWith(sentAs(o), fills!, p) && !endedWhole(sentAs(o), fills!) ? 'part' : 'gone'
}

/** What an open position is to the trade whose order may have opened it: its own, what's left once its part has closed, or another one altogether. */
async function standing(o: OrderRow, p: PacPosition, t: number, read: Read): Promise<'its' | 'part' | 'gone'> {
  if (!(await itsOwn(o, p, read))) return 'gone'
  const last = lastClose(o)
  if (last?.is === 'done' && (tooSoon(o.id, t) || !(await leftSome(o, p, last, read)))) return last.whole ? 'gone' : 'part'
  return partGone(o, p, t, read)
}

/**
 * One pass over every open trade your agent placed with real money. Returns how many it found closed. Its reads go like a
 * tap of yours, also when the exchange's window is nearly spent: a stop that's gone has to be seen then too.
 */
export const watchReal = (): Promise<number> => withPriority('user', watch)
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
        /** The ones that have ended, whether what you added to it is still open (`rest`), and their fills. */
        const gone = new Map<OrderRow, { rest: boolean; read: Read }>()
        for (const o of orders) {
          const read = once(o)
          const p = positions.find(x => openedBy(o, x))
          const is = p ? await standing(o, p, t, read) : 'gone'
          if (is === 'its') held.push(o)
          else gone.set(o, { rest: is === 'part', read })
        }
        if (held.length) {
          const book = await pacOpenOrders(wallet).catch((e: unknown) => {
            console.error('watch real, open orders', e instanceof Error ? e.message : e)
            return null
          })
          for (const o of held) {
            if (t - (o.open_seen ?? 0) > 600) db().prepare('UPDATE live_orders SET open_seen = ? WHERE id = ?').run(t, o.id)
            // Every trade it makes keeps its stop: checked on each look while the trade is open, not only after the
            // fill. A read that fails proves nothing: the next look checks again.
            const kept = book ? await keepStop(o, book, t) : 'ok'
            // Then the way out you gave it, unless it has just been closed, or tried to be, for want of a stop.
            const went = kept === 'ok' || kept === 'seen' ? await keepRule(o, t) : kept
            if (went === 'gone' || went === 'part') gone.set(o, { rest: went === 'part', read: once(o) })
            else {
              asked.delete(o.id)
              endless.delete(o.id)
            }
          }
        }
        for (const [o, { rest, read }] of gone) if (await readEnd(o, t, rest, positions, read)) closed++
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
/** And the longest the price of a position may differ from what its fills say before its size alone counts. */
const PRICE_SEC = 900
/** A close that waits for that history this long is told to you: you can close it yourself. */
const TELL_SEC = 180
/** A close by its rule that hasn't gone through is tried at each look for this long, and from then on every so often: its stop stands all the while. */
const TRY_SEC = 600
const THEN_SEC = 300
/** When it last tried each of those. */
const tried = new Map<number, number>()
/** Trades whose close found no trading key to sign it with: nothing is read for them until it's back. */
const keyless = new Set<number>()

export const watchDeps = {
  /** Closes this trade of its own, the `amount` still open of a position of the size `of`, and nothing else on the account (./real.ts). A trade with no stop doesn't wait for room. */
  close: (o: OrderRow, amount: string, why: CloseWhy, of: string, explained = false) => withPriority('user', () => closePosition(o.wallet, o.symbol, 'agent', { ...o, amount, of, explained }, why)),
  /** Whether its way out has come true since its setup, its minutes counted from when its position opened (lib/agent/read.ts). */
  leaves: (o: OrderRow, leave: WentWith, t: number) => leavesNow(o.symbol, leave, o.side, o.pos_ms ?? o.at * 1000, t * 1000),
  positions: allPositions,
  orders: pacOpenOrders,
  /** Whether there's a trading key to sign a close with. */
  signs: (wallet: string) => isBound(accountRow(wallet)),
  fills: (o: OrderRow) => pacTrades(o.wallet, { symbol: o.symbol, startMs: o.at * 1000 - 60_000, limit: FILLS_PAGE }),
}

/**
 * Closes one of its open trades: what of it is still open, and nothing else on the account. The positions are read fresh
 * first: the one on this market still has to be the one its order opened. How much of it is its own is known when the fills
 * explain the position as it stands, or when it still stands as its order left it. Otherwise you did something there that
 * the history doesn't show yet, and what it can't tell from its own is yours: a close by its rule waits, its stop there all
 * the while. One with no stop closes what an earlier close of its own left, when the position hasn't changed since; and it
 * can't wait past LATE_SEC of `since`, when the reason to close it was first seen (seconds): then it closes the most that
 * can still be its own. But never while an earlier close of its own may have gone through: that would close it twice.
 * 'wait': the exchange can't say yet, so nothing was sent and the next look asks again. 'gone': it has closed already, so
 * its end is there to read, and 'part' is the same with what you added to it still open. 'sent': its close went out, and
 * nothing has shown yet that all of it closed. 'nokey': you took the trading key back, so there's nothing to sign with.
 */
async function closeIts(o: OrderRow, t: number, since: number, why: CloseWhy): Promise<'closed' | 'sent' | 'open' | 'gone' | 'part' | 'wait' | 'nokey'> {
  if (keyless.has(o.id) && !watchDeps.signs(o.wallet)) return 'nokey'
  keyless.delete(o.id)
  const still = await watchDeps.positions(o.wallet).catch(() => null)
  const p = still?.find(x => openedBy(o, x)) ?? null
  if (still && !p) return 'gone'
  const last = lastClose(o, p)
  // With a close of its own on its way, seeing that through is what it waits for.
  const later = last ? 'sent' : 'wait'
  if (!p) return later
  if (last?.is === 'done') return last.whole ? 'gone' : 'part'
  const fills = await watchDeps.fills(o).catch(() => null)
  const end = fills ? endOf(o, fills, true) : 'unfilled'
  // One you opened on the same side moments after its own closed, or was taken and never filled, looks the same from its
  // time, and can have its size; the fills tell.
  if (fills && openedByAnother(sentAs(o), fills, p)) return 'gone'
  const explained = fills != null && end !== 'unfilled' && addsUp(sentAs(o), fills, p, !last && t - since >= PRICE_SEC)
  // All the history shows of it has closed. That's all there was once it explains what's still open; before, some of its own can be in there.
  if (end !== 'unfilled' && end !== 'open') return !explained ? later : endedWhole(sentAs(o), fills!) ? 'gone' : 'part'
  let own = explained ? stillOpen(sentAs(o), fills!) : asItWas(o, p) ? Number(p.amount) : null
  let most = own ?? 0
  if (own == null && !why.rule) {
    if (last) most = own = leftOver(last, p) ?? 0
    else if (end === 'open' && t - since >= LATE_SEC) most = atMost(sentAs(o), fills!, p.amount)
  }
  const amount = most.toFixed((o.amount.split('.')[1] ?? '').length)
  if (!(Number(amount) > 0)) return later
  try {
    await watchDeps.close(o, amount, why, p.amount, explained)
    // Closed for certain only when that was all of it for certain.
    return own != null ? 'closed' : 'sent'
  } catch (e) {
    // Its last close got no answer and the position has changed since: whether that was the close, the history says.
    if (e instanceof NotItsError || e instanceof ItChangedError) return later
    if (e instanceof NoPositionError) return 'gone'
    if (e instanceof NoKeyError) keyless.add(o.id)
    return e instanceof UnseenCloseError ? 'sent' : e instanceof NoKeyError ? 'nokey' : 'open'
  }
}

/** What an earlier close of its own left of its part, when that was seen right after it and nothing has changed since; or null. */
function leftOver(last: OwnClose, p: PacPosition): number | null {
  if (last.rest == null || last.held == null) return null
  const then = Number(last.held) - (Number(last.amount) - last.rest)
  return Math.abs(Number(p.amount) - then) <= then * 1e-6 ? last.rest : null
}

/** Why a close waits: you did something there that the history doesn't show yet. */
const MIXED = 'The exchange doesn’t show yet how much of that position is mine, so I haven’t closed it.'

/**
 * One of its open trades, against the account's open orders: its stop is there, or it was missing on two looks in a
 * row (the exchange catching up can hide it once), and then it closes the trade rather than hold it with no stop. The
 * orders are asked for once more before that: a list wrongly empty at both looks would close a trade that has its stop. A
 * stop that just filled leaves no stop and no position, so the positions are read fresh before it acts (closeIts). 'gone'
 * and 'part' mean it has closed already, so its end is there to read.
 */
export async function keepStop(o: OrderRow, book: PacOrder[], t: number): Promise<'ok' | 'seen' | 'closed' | 'failed' | 'gone' | 'part'> {
  const there = (orders: PacOrder[]) => hasStop(orders, o.symbol, o.side === 'long' ? 'bid' : 'ask')
  const itsThere = () => {
    if (o.nostop_seen != null) db().prepare('UPDATE live_orders SET nostop_seen = NULL WHERE id = ?').run(o.id)
    return 'ok' as const
  }
  if (there(book)) return itsThere()
  if (o.nostop_seen == null) {
    db().prepare('UPDATE live_orders SET nostop_seen = ? WHERE id = ?').run(t, o.id)
    return 'seen'
  }
  if (t - o.nostop_seen < NOSTOP_SEC) return 'seen'
  const again = await watchDeps.orders(o.wallet).catch(() => null)
  if (again && there(again)) return itsThere()
  // No answer proves nothing, for as long as a trade can wait with no stop.
  if (!again && t - o.nostop_seen < TELL_SEC) return 'seen'
  const went = await closeIts(o, t, o.nostop_seen, { words: 'Closed: it had no stop.' })
  if (went === 'gone' || went === 'part') return went
  if (went === 'wait' && t - o.nostop_seen < TELL_SEC) return 'seen'
  // Said, also when it's still open with no stop, or not seen closed yet. The next look tries again if it has to.
  const [title, text] = {
    closed: [`Your agent closed its ${o.symbol} trade`, `My ${o.symbol} ${o.side} had no stop on the exchange, so I closed it. Every trade I make has a stop.`],
    sent: [`Your agent is closing its ${o.symbol} trade`, `My ${o.symbol} ${o.side} had no stop on the exchange, so I sent its close. I look again in a minute to see that it went through.`],
    open: [`Your agent’s ${o.symbol} trade has no stop`, `My ${o.symbol} ${o.side} has no stop on the exchange, and my close didn’t go through. Close it on the Trade page now.`],
    // Its own part can have closed already, and then what's there is yours.
    wait: [`Your ${o.symbol} ${o.side} has no stop`, `Your ${o.symbol} ${o.side} has no stop on the exchange. ${MIXED} I look again every minute, and you can close it on the Trade page.`],
    nokey: [`Your agent’s ${o.symbol} trade has no stop`, `My ${o.symbol} ${o.side} has no stop on the exchange, and without your trading key I can’t close it. Close it on Pacifica now, or approve trading again.`],
  }[went]
  const key = `nostop:${o.id}:${went}`
  step(o.wallet, 'real', 'close', text, { key, ref: { orderId: o.id, symbol: o.symbol } })
  notify(o.wallet, { kind: 'close', key, title, body: text, url: itsPage(o) })
  if (went === 'closed') db().prepare('UPDATE live_orders SET nostop_seen = NULL WHERE id = ?').run(o.id)
  return went === 'closed' ? 'closed' : went === 'wait' ? 'seen' : 'failed'
}

const parsed = <T>(s: string | null | undefined): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null
  } catch {
    return null
  }
}
const leftOf = (o: OrderRow) => parsed<{ at: number; words: string }>(o.leave_now)
/** Where you can close it yourself. */
const itsPage = (o: OrderRow) => `/trade?m=pac-${o.symbol}`

/**
 * One of its open trades, against the way out you gave your agent as it went in. Once that has come true it's on the row
 * for good, and the trade is closed, or tried again at each look until it is; its stop and its take profit stand on the
 * exchange all the while. How it ended is read from the fills once the position is gone, as for every trade.
 */
export async function keepRule(o: OrderRow, t: number): Promise<'ok' | 'wait' | 'closed' | 'failed' | 'gone' | 'part'> {
  const leave = parsed<WentWith>(o.leave_by)
  if (!leave) return 'ok'
  let left = leftOf(o)
  if (!left) {
    const came = await watchDeps.leaves(o, leave, t)
    if (!came) return 'ok'
    left = { at: t, words: leftWords({ leave }, came) }
    o.leave_now = JSON.stringify(left)
    db().prepare('UPDATE live_orders SET leave_now = ? WHERE id = ? AND leave_now IS NULL').run(o.leave_now, o.id)
  }
  if (t - left.at > TRY_SEC && t - (tried.get(o.id) ?? 0) < THEN_SEC - 5) return 'wait'
  const went = await closeIts(o, t, left.at, { words: `Closed by its rule: ${left.words}.`, rule: true })
  if (went === 'gone' || went === 'part' || went === 'closed') {
    tried.delete(o.id)
    return went
  }
  // Without your key nothing is sent, so nothing has to wait once it's back.
  if (went !== 'nokey') tried.set(o.id, t)
  if (tried.size > 1_000) tried.delete(tried.keys().next().value!)
  // A history a few seconds behind, which the next look most often has.
  if (went === 'wait' && t === left.at) return 'wait'
  const should = `My ${o.symbol} ${o.side} should close by its rule now (${left.words})`
  const noKey = `${should}, and without your trading key I can’t close it. Approve trading again, or close it on Pacifica.`
  const [log, told] = {
    open: [`${should}, and my close didn’t go through. I keep trying.`, `${should}, and my close didn’t go through. I keep trying, and you can close it on the Trade page.`],
    sent: [`${should}, and I sent its close. I look again in a minute to see that it went through.`, `${should}. I sent its close, and nothing shows yet that it went through. I keep looking, and you can close it on the Trade page.`],
    wait: [`${should}. ${MIXED} I keep looking.`, `${should}. ${MIXED} I keep looking, and you can close it on the Trade page.`],
    nokey: [noKey, noKey],
  }[went]
  const key = `rule:${o.id}:${went}`
  step(o.wallet, 'real', 'close', log, { key, ref: { orderId: o.id, symbol: o.symbol } })
  // Once is a moment's trouble at the exchange, and the next look most often closes it. Twice, you hear about it, whatever
  // stands in the way; a history can run minutes behind before that's worth a word; and what only you can put right, you
  // hear at once.
  if (went === 'nokey' || t - left.at >= (went === 'wait' ? TELL_SEC : 1)) notify(o.wallet, { kind: 'close', key, title: went === 'nokey' ? `Your agent can’t close its ${o.symbol} trade` : `Your agent’s ${o.symbol} trade didn’t close yet`, body: told, url: itsPage(o) })
  return went === 'wait' ? 'wait' : 'failed'
}

/** A row still 'sending' this long after it went out: the app stopped mid-order. */
const SENDING_SEC = 60
/** Its fill is from the moment it went out to this long after, or it didn't go through. */
const NOFILL_SEC = 120
/** Longer still before it's put down as not gone through, for a history that runs late: what it lost would count. */
const SAY_SEC = 300
/** A history can run later than that, so its fill is looked for twice more: after GIVE_UP_SEC, and after this long. */
const ONCE_MORE_SEC = 1_800

/** A close that left some of what it was for, on its row for good. */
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
 * is placed. Not found minutes on, with no position open that could be its own: it didn't go through. A close of its own is
 * put down as that only once it's certain (whatBecame), because another one would go out then.
 *
 * Yours that the exchange took are looked up once too, when their fill never showed: nobody else follows them, and one
 * it never filled was no trade. Reads only, and like a tap of yours: until it's found, nothing says a trade is open.
 */
export const reconcileOrders = (): Promise<number> => withPriority('user', findOrders)

/**
 * What became of a close of its own that the exchange never confirmed, minutes on, with no fill of it in the history: 'went'
 * when the position has been smaller by all of it, 'nothing' when it stands as its order left it or the fills explain it
 * without this close, null while neither can be said.
 */
async function whatBecame(c: OrderRow, t: number): Promise<'went' | 'nothing' | null> {
  if (c.rest === 0) return 'went'
  const o = db().prepare("SELECT * FROM live_orders WHERE wallet = ? AND symbol = ? AND side = ? AND who = 'agent' AND reduce_only = 0 AND state = 'sent' AND closed_at IS NULL AND at <= ? ORDER BY id DESC LIMIT 1").get(c.wallet, c.symbol, c.side, c.at) as OrderRow | undefined
  // How its trade ended is written down: nothing hangs on this one any more.
  if (!o) return 'nothing'
  const p = (await watchDeps.positions(c.wallet)).find(x => openedBy(o, x))
  // The position is gone, by this close or by its stop: a history that runs late says which.
  if (!p) return t - c.at < GIVE_UP_SEC ? null : 'nothing'
  const last = lastClose(o, p)
  if (last?.id === c.id && last.is === 'done') return 'went'
  return asItWas(o, p) || addsUp(sentAs(o), await watchDeps.fills(o), p) ? 'nothing' : null
}

async function findOrders(): Promise<number> {
  ensure()
  const t = now()
  const rows = db()
    .prepare(
      `SELECT * FROM live_orders WHERE
         (order_id IS NULL AND (reduce_only = 0 OR client_id IS NOT NULL) AND (state = 'unknown' OR (state = 'sending' AND at < ?)))
         OR (who = 'you' AND reduce_only = 0 AND state = 'sent' AND client_id IS NOT NULL AND fill IS NULL AND closed_at IS NULL AND at < ? AND at > ?)
         OR (order_id IS NULL AND client_id IS NOT NULL AND state = 'failed' AND error = ? AND at < ? AND at > ?)
       ORDER BY id`,
    )
    .all(t - SENDING_SEC, t - UNFILLED_SEC, t - FOLLOW_SEC, NO_FILL, t - GIVE_UP_SEC, t - 2 * ONCE_MORE_SEC) as OrderRow[]
  let found = 0
  for (const o of rows) {
    if (tooSoon(o.id, t)) continue
    try {
      // Only the two minutes it could have filled in, by a clock that may be a few seconds off: a busy account's later fills never push it off the page.
      const fills = await pacTrades(o.wallet, { symbol: o.symbol, startMs: o.at * 1000 - 12_000, endMs: (o.at + NOFILL_SEC) * 1000, limit: FILLS_PAGE })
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
        // A close of its own found in part counts as done until the fills explain what's left (leftSome): a history running
        // late can show one piece of it first.
        const part = o.reduce_only && o.who === 'you' && m.amount < Number(o.amount) * 0.999
        if (db().prepare("UPDATE live_orders SET state = 'sent', order_id = ?, fill = ?, error = ? WHERE id = ? AND order_id IS NULL").run(m.orderId, m.price, part ? PART_CLOSED : null, o.id).changes !== 1) continue
        found++
        if (o.reduce_only) {
          if (o.who === 'you') event(o.wallet, 'live_close', `${o.why && o.why !== CLOSED_IT ? o.why : `You closed ${part ? 'part of ' : ''}your ${o.symbol} ${o.side}.`} Order ${m.orderId}.`)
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
      if (o.state === 'failed') {
        asked.set(o.id, { next: o.at + (t - o.at < ONCE_MORE_SEC ? 1 : 2) * ONCE_MORE_SEC, n: 0 })
        continue
      }
      if (t - o.at >= SAY_SEC) {
        if (o.reduce_only && o.who === 'agent') {
          const did = await whatBecame(o, t)
          if (did === 'went') {
            asked.delete(o.id)
            db().prepare("UPDATE live_orders SET state = 'sent', error = NULL WHERE id = ? AND state IN ('unknown', 'sending')").run(o.id)
            continue
          }
          if (!did) {
            askLater(o.id, t)
            continue
          }
        }
        // Filled, with its history running late, its position is there, and the one a close was for is gone or smaller: it
        // isn't put down as failed while that may be so. A position you opened yourself meanwhile looks the same, until the
        // history shows the fill that opened it.
        else if (!o.reduce_only || t - o.at < GIVE_UP_SEC) {
          const held = await watchDeps.positions(o.wallet)
          const its = held.find(p => openedBy(o, p))
          const yours = its != null && fills.some(f => f.side === `open_${o.side}` && Math.abs(f.at - its.created_at) <= 1_000)
          const was = held.find(p => p.symbol === o.symbol && (p.side === 'bid') === (o.side === 'long') && p.created_at < (o.at + 1) * 1000)
          const went = (o.rest != null && o.rest < Number(o.amount)) || !was || Number(was.amount) < Number(o.held)
          if (o.reduce_only ? went : its && !yours) {
            askLater(o.id, t)
            continue
          }
        }
        asked.delete(o.id)
        db().prepare("UPDATE live_orders SET state = 'failed', error = ? WHERE id = ? AND order_id IS NULL AND state IN ('unknown', 'sending')").run(NO_FILL, o.id)
        if (o.proposal_id != null) db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ? AND status = 'placing'").run(o.proposal_id)
      }
    } catch (e) {
      // The history didn't answer: the next pass looks again.
      console.error('reconcile', e instanceof Error ? e.message : e)
    }
  }
  return found
}
