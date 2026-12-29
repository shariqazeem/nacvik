import { money } from '@/lib/agent/steps'
import { px } from '@/lib/client/format'
import type { RealAtPrice } from '@/lib/client/real'
import { db, event, keeps, now } from '@/lib/db'
import { priceWords, WAIT_DAYS } from './limits'
import type { PacOrderEvent, PacPosition } from './pacifica'

/**
 * Orders of yours that wait at a price. The exchange holds each one, with its stop and take profit attached, and it's
 * remembered here in a table of its own until it fills: a row among your orders (live_orders, ./store.ts) is an order that
 * went out to open a trade now, and everything that reads those takes it for one. What fills becomes such a row, exactly
 * once (takeOver). For as long as one waits, what it could lose counts in the day's sum, and its market takes no other order.
 *
 * This file is that table, what the exchange's events say became of one, and the words for it. ./real.ts places them
 * (placeAtPrice), and ./atpricewatch.ts follows them, takes them back and sees to the stop of what has filled.
 */

/**
 * Why one is taken back: you cancelled it, or closed what had filled; the day stopped; it no longer fits under the day's
 * stop; you lowered a limit; you took the key back; a position opened there from somewhere else; its market is gone; they
 * were closed on this server (lib/open.ts); or only part of it filled.
 */
export type Back = 'you' | 'close' | 'day' | 'sum' | 'limits' | 'key' | 'held' | 'gone' | 'off' | 'rest'
/** What became of it. 'failed': the exchange said no, or it never got there. */
export type How = 'filled' | 'part' | 'cancelled' | 'expired' | 'failed'

export type AtPriceRow = {
  id: number
  wallet: string
  symbol: string
  side: 'long' | 'short'
  price: string
  amount: string
  notional: number
  margin_usd: number
  leverage: number
  stop: string
  target: string | null
  /** What it could lose at its stop, as it was checked, on an account worth `equity` then. */
  worst_usd: number
  equity: number
  why: string | null
  log: string | null
  /** The id it was last sent with, and when that was (seconds); null while nothing has been sent. */
  client_id: string
  sent_at: number | null
  order_id: number | null
  /** 'sending': no answer yet. 'waiting': the exchange has it. 'unknown': it didn't answer, so it may have it. */
  state: 'sending' | 'waiting' | 'unknown'
  /** 1: the exchange took it without its take profit, so that goes on what has filled. 2: it didn't go on there either. */
  no_target: number
  /** How much of `amount` has filled, at what price on average, and when the first of it did (ms). */
  filled: number
  fill: number | null
  first_ms: number | null
  /** When a stop that works was last seen on what has filled, or none of it was open any more. */
  safe_at: number | null
  /** The price of that stop: this order's, or one you set there yourself. */
  stands: string | null
  /** What has filled, among your orders (live_orders). */
  order_row: number | null
  back: Back | null
  back_at: number | null
  how: How | null
  said: string | null
  at: number
  expires_at: number
  done_at: number | null
}

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS live_at_price (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      price TEXT NOT NULL,
      amount TEXT NOT NULL,
      notional REAL NOT NULL,
      margin_usd REAL NOT NULL,
      leverage INTEGER NOT NULL,
      stop TEXT NOT NULL,
      target TEXT,
      worst_usd REAL NOT NULL,
      equity REAL NOT NULL,
      why TEXT,
      log TEXT,
      client_id TEXT NOT NULL,
      sent_at INTEGER,
      order_id INTEGER,
      state TEXT NOT NULL,
      no_target INTEGER NOT NULL DEFAULT 0,
      filled REAL NOT NULL DEFAULT 0,
      fill REAL,
      first_ms INTEGER,
      safe_at INTEGER,
      stands TEXT,
      order_row INTEGER,
      back TEXT,
      back_at INTEGER,
      how TEXT,
      said TEXT,
      at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      done_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS live_at_price_one ON live_at_price (wallet, symbol) WHERE done_at IS NULL;
    CREATE INDEX IF NOT EXISTS live_at_price_by_wallet ON live_at_price (wallet, done_at);
    CREATE INDEX IF NOT EXISTS live_at_price_by_order ON live_at_price (order_id);
  `)
  ready = keeps()
}

const one = (sql: string, ...args: unknown[]) => {
  table()
  return db().prepare(sql).get(...args) as AtPriceRow | undefined
}
const all = (sql: string, ...args: unknown[]) => {
  table()
  return db().prepare(sql).all(...args) as AtPriceRow[]
}
const write = (sql: string, ...args: unknown[]) => {
  table()
  return db().prepare(sql).run(...args).changes
}

// ---- which ones there are ----

export const atPriceById = (id: number) => one('SELECT * FROM live_at_price WHERE id = ?', id)
/** The one that waits on a market, if there is one: a market takes no other order meanwhile. */
export const waitingOn = (wallet: string, symbol: string) => one('SELECT * FROM live_at_price WHERE wallet = ? AND symbol = ? AND done_at IS NULL', wallet, symbol)
/** All that wait on an account, the newest first. */
export const waitingFor = (wallet: string) => all('SELECT * FROM live_at_price WHERE wallet = ? AND done_at IS NULL ORDER BY id DESC', wallet)
/** The one of ours the exchange has under a number of its own, over or not. */
/** All of it has filled. */
export const isAll = (o: Pick<AtPriceRow, 'filled' | 'amount'>) => o.filled >= Number(o.amount) * (1 - 1e-9)
export const atPriceByOrder = (wallet: string, orderId: number) => one('SELECT * FROM live_at_price WHERE order_id = ? AND wallet = ?', orderId, wallet)

/** What has filled is followed this long for a stop that works, when the exchange won't have one. */
const FOLLOW_SEC = 86_400
/** One put down as never having got there is looked for this long, twice. */
export const GHOST_SEC = 2_700
/** The ones somebody has to look after now: those that wait, what filled of one until its stop was seen, and one that seemed never to have got there, or had after all. */
export function toFollow(t = now()): AtPriceRow[] {
  return all(
    `SELECT * FROM live_at_price WHERE done_at IS NULL OR (filled > 0 AND safe_at IS NULL AND done_at > ?) OR (how = 'failed' AND (order_id IS NOT NULL OR (state != 'sending' AND sent_at > ?))) ORDER BY id`,
    t - FOLLOW_SEC,
    t - GHOST_SEC,
  )
}

/** What has filled on an account in the last seconds (all of a day's, by default) and has no stop yet that was seen to work, whether the rest still waits or not. */
export const bareOf = (wallet: string, sec = FOLLOW_SEC) => all('SELECT * FROM live_at_price WHERE wallet = ? AND filled > 0 AND safe_at IS NULL AND first_ms > ? ORDER BY id', wallet, (now() - sec) * 1000)

/** Why a new order on this market can't go now, or null: one of yours waits there. */
export function waitsThere(wallet: string, symbol: string, who: 'you' | 'agent'): string | null {
  const o = waitingOn(wallet, symbol)
  if (!o) return null
  if (who === 'agent') return `You have an order waiting on ${symbol}, so your agent leaves it alone.`
  if (o.order_id == null) return o.state === 'sending' ? `An order on ${symbol} is already on its way.` : `${named(o)} may still be going through. Try again in a moment.`
  if (o.back) return `${named(o)} is just being cancelled. Try again in a moment.`
  if (o.filled > 0) return `${named(o)} is filling right now. Try again in a minute.`
  return `${named(o)} is still waiting. Cancel it first.`
}

/** What orders that wait could still lose at their stops, and on which markets. */
export type Waits = { usd: number; symbols: string[] }

/**
 * What the orders that wait on an account could still lose, as if each filled now and went to its stop. The part of one
 * that has filled is a position by now, or an order on its way to one, and counts as that (./limits.ts, openRisk).
 */
export function waitingRisk(wallet: string, positions: Pick<PacPosition, 'symbol' | 'side' | 'amount'>[]): Waits {
  let usd = 0
  const symbols: string[] = []
  for (const o of waitingFor(wallet)) {
    const left = shareLeft(o, positions)
    if (!(left > 0)) continue
    usd += o.worst_usd * left
    symbols.push(o.symbol)
  }
  return { usd: Math.ceil(usd * 100 - 1e-6) / 100, symbols }
}

/** How much of one still waits, from 0 to 1. A position on its market and side is what filled of it, also before anybody has written that down. */
export function shareLeft(o: AtPriceRow, positions: Pick<PacPosition, 'symbol' | 'side' | 'amount'>[]): number {
  const whole = Number(o.amount)
  const there = Number(positions.find(p => p.symbol === o.symbol && (p.side === 'bid') === (o.side === 'long'))?.amount ?? 0)
  const left = 1 - Math.max(o.filled, there) / whole
  return left > 1e-9 ? left : 0
}

// ---- its life ----

/** A new one, on its row before it's sent. Call it inside the write that checks everything once more: two at once on a market can't both have one. */
export function addAtPrice(o: Pick<AtPriceRow, 'wallet' | 'symbol' | 'side' | 'price' | 'amount' | 'notional' | 'margin_usd' | 'leverage' | 'stop' | 'target' | 'worst_usd' | 'equity' | 'why' | 'log' | 'client_id' | 'expires_at'>): number {
  table()
  return Number(
    db()
      .prepare(
        `INSERT INTO live_at_price (wallet, symbol, side, price, amount, notional, margin_usd, leverage, stop, target, worst_usd, equity, why, log, client_id, state, at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?)`,
      )
      .run(o.wallet, o.symbol, o.side, o.price, o.amount, o.notional, o.margin_usd, o.leverage, o.stop, o.target, o.worst_usd, o.equity, o.why, o.log, o.client_id, now(), o.expires_at).lastInsertRowid,
  )
}

/** It goes out now, under this id: written first, so one that gets no answer is found by it. */
export const sentAs = (id: number, clientId: string) => write('UPDATE live_at_price SET client_id = ?, sent_at = ? WHERE id = ?', clientId, now(), id)
/** The exchange didn't take its take profit: it goes without. */
export const withoutTarget = (id: number) => write('UPDATE live_at_price SET no_target = 1 WHERE id = ?', id)
/** Nobody knows whether the exchange has it. */
export const nobodySaid = (id: number) => write("UPDATE live_at_price SET state = 'unknown' WHERE id = ? AND order_id IS NULL AND done_at IS NULL", id)
/** The exchange has it, under this number: it said so, or it was found there. One already put down as never having got there gets its number too. */
export const itHas = (id: number, orderId: number) => write("UPDATE live_at_price SET order_id = ?, state = 'waiting' WHERE id = ? AND order_id IS NULL", orderId, id)
/** It's to go. The first reason stays. */
export const takeItBack = (id: number, why: Back) => write('UPDATE live_at_price SET back = ?, back_at = ? WHERE id = ? AND back IS NULL AND done_at IS NULL', why, now(), id) === 1
/** You're closing what has filled, and its rest couldn't be cancelled in time: that's for whoever follows it now, and what comes of it is told. */
export const handOver = (id: number) => write("UPDATE live_at_price SET back = 'rest' WHERE id = ? AND back = 'close' AND done_at IS NULL", id) === 1
/** A stop that works was seen on what has filled, at `stands`, or nothing of it is open. Only for as much as had filled then: more of it since has to be looked at again. `noTarget`: its take profit isn't there, and won't be. */
export const isSafe = (o: Pick<AtPriceRow, 'id' | 'filled' | 'done_at'>, stands: string | null = null, noTarget = false) =>
  write('UPDATE live_at_price SET safe_at = ?, stands = ?, no_target = CASE WHEN ? THEN 2 ELSE no_target END WHERE id = ? AND filled <= ? AND done_at IS ?', now(), stands, noTarget ? 1 : 0, o.id, o.filled, o.done_at) === 1

/** An amount as the order's own is written: to the same step. */
const likeIts = (o: Pick<AtPriceRow, 'amount'>, x: number) => x.toFixed((o.amount.split('.')[1] ?? '').length)

/**
 * What has filled of one becomes a trade of yours, like an order that went out at the market: one row among your orders,
 * made with its first part and grown with each later one, whichever process sees it first. It opened when its first part
 * filled, so the position that part opened is known for its own (./own.ts, openedBy). True when it had filled further.
 */
export function takeOver(id: number, its: { filled: number; price: number; firstMs: number }): boolean {
  table()
  return db()
    .transaction(() => {
      const o = atPriceById(id)
      if (!o) return false
      const amount = likeIts(o, Math.min(its.filled, Number(o.amount)))
      const filled = Number(amount)
      if (!(filled > 0) || (o.order_row != null && !(filled > o.filled))) return false
      const price = its.price > 0 ? its.price : Number(o.price)
      const row =
        o.order_row ??
        Number(
          db()
            .prepare(
              `INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, log, state, order_id, client_id, pos_ms, at)
               VALUES (?, 'you', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`,
            )
            .run(o.wallet, o.symbol, o.side, amount, filled * price, o.leverage, o.stop, o.target, o.why, o.log, o.order_id, o.client_id, its.firstMs, Math.floor(its.firstMs / 1000)).lastInsertRowid,
        )
      db().prepare('UPDATE live_orders SET amount = ?, notional = ?, fill = ? WHERE id = ?').run(amount, filled * price, price, row)
      write('UPDATE live_at_price SET filled = ?, fill = ?, first_ms = COALESCE(first_ms, ?), order_row = ?, safe_at = NULL WHERE id = ?', filled, price, its.firstMs, row, id)
      if (o.order_row == null) event(o.wallet, 'live_order_you', `You went ${o.side} ${o.symbol} with real USDC: ${named(o).replace(/^Your/, 'your')} filled.`)
      return true
    })
    .immediate()
}

/**
 * It's over. True for whoever writes it first; the others leave it as it was put down. What filled of it is looked at once
 * more: nobody knows what the exchange does with an attached stop when it cancels the rest, and what you hear about it then
 * is how it stands.
 */
export function endAtPrice(id: number, how: How, said: string): boolean {
  const o = atPriceById(id)
  if (!o || write('UPDATE live_at_price SET how = ?, said = ?, done_at = ?, safe_at = NULL WHERE id = ? AND done_at IS NULL', how, said, now(), id) !== 1) return false
  event(o.wallet, 'live_at_price', said)
  return true
}
/** One that was put down as over, and wasn't as it was put down: what became of it after all. */
export const putRight = (id: number, how: How, said: string) => write('UPDATE live_at_price SET how = ?, said = ? WHERE id = ? AND done_at IS NOT NULL', how, said, id) === 1

// ---- what became of it, as the exchange tells it ----

export type Became = {
  /** All that has filled of it, and when the first and the last of that did (ms). */
  filled: number
  firstMs: number | null
  lastMs: number | null
  /** How it ended, or null while it still waits. */
  over: 'filled' | 'expired' | 'cancelled' | null
  /** The exchange cancelled it itself. Without that, one Nacvik didn't cancel was cancelled there by somebody with this wallet. */
  forced: boolean
}

/** What the events of an order say became of it, or null when there are none: that's a read that says nothing. */
export function becameOf(events: PacOrderEvent[]): Became | null {
  if (!events.length) return null
  const filled = events.reduce((n, e) => (e.filled > n ? e.filled : n), 0)
  const firstMs = events.find(e => e.filled > 0)?.at ?? null
  const lastMs = events.find(e => e.filled >= filled && filled > 0)?.at ?? null
  const over = events.some(e => e.status === 'filled')
    ? ('filled' as const)
    : events.some(e => e.type === 'expired' || e.status === 'expired')
      ? ('expired' as const)
      : events.some(e => e.status === 'cancelled' || e.status === 'rejected')
        ? ('cancelled' as const)
        : null
  return { filled, firstMs, lastMs, over, forced: events.some(e => e.type === 'force_cancel' || e.status === 'rejected') }
}

// ---- the words ----

/** "Your SOL order at $58.90". */
export const named = (o: Pick<AtPriceRow, 'symbol' | 'price'>) => `Your ${o.symbol} order at ${priceWords(o.price)}`
const its = (o: AtPriceRow) => named(o).replace(/^Your/, 'your')
/** What it filled at: its own price, to the digit, or what that came to on average. */
const filledAt = (o: AtPriceRow) => (o.fill == null || Math.abs(o.fill / Number(o.price) - 1) < 1e-6 ? priceWords(o.price) : px(o.fill))
/** "$8 of your $20 filled at $58.90." */
const someOf = (o: AtPriceRow) => `${money((o.margin_usd * o.filled) / Number(o.amount))} of your ${money(o.margin_usd)} filled at ${filledAt(o)}.`

/** How an order that got to the exchange ended, from what the exchange says and why it was taken back, if it was. */
export function endingOf(o: AtPriceRow, over: NonNullable<Became['over']>, forced = false): { how: How; said: string } {
  if (over === 'filled' || o.filled >= Number(o.amount) * (1 - 1e-9)) return { how: 'filled', said: `${named(o)} filled: ${money(o.margin_usd)} at ${o.leverage}×.` }
  if (o.filled > 0) {
    const rest =
      over === 'expired'
        ? 'The rest ran out.'
        : o.back === 'you'
          ? 'You cancelled the rest.'
          : o.back === 'day'
            ? 'The rest was taken back, because the account reached your day stop.'
            : o.back === 'limits'
              ? 'The rest was taken back, because you lowered your limits.'
              : o.back
                ? 'The rest was taken back.'
                : forced
                  ? 'The exchange cancelled the rest.'
                  : 'The rest was cancelled on the exchange.'
    return { how: 'part', said: `${someOf(o)} ${rest}` }
  }
  if (over === 'expired') return { how: 'expired', said: `${named(o)} waited ${WAIT_DAYS} days and ran out.` }
  const said = {
    you: `You cancelled ${its(o)}.`,
    close: `You cancelled ${its(o)}.`,
    key: `You took the key back, so ${its(o)} was cancelled.`,
    day: `The account reached your day stop, so ${its(o)} was taken back.`,
    sum: `With today’s result and what’s open, ${its(o)} no longer fit under your day stop, so it was taken back.`,
    limits: `You lowered your limits, so ${its(o)} was taken back.`,
    held: `You have a ${o.symbol} position open now, so ${its(o)} was taken back.`,
    gone: `${o.symbol} isn’t traded on the exchange any more, so ${its(o)} was taken back.`,
    off: `Orders at a price are paused right now, so ${its(o)} was taken back.`,
    rest: `${named(o)} was taken back.`,
  }
  return { how: 'cancelled', said: o.back ? said[o.back] : forced ? `The exchange cancelled ${its(o)}.` : `${named(o)} was cancelled on the exchange.` }
}

/** It never got there: nothing on the exchange has the id it went out with. */
export const NEVER_THERE = 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.'

/** Where its stop is: the one that was seen there. */
const stopAt = (o: AtPriceRow) => priceWords(o.stands ?? o.stop)
/** What you hear about one, once it's over and what filled has its stop (`open`), or has closed again: a title and a line, or null when you did it yourself and know. */
export function tellOf(o: AtPriceRow, open: boolean): { title: string; body: string } | null {
  if (o.how === 'filled' || o.how === 'part') {
    const at = `It filled at ${filledAt(o)}`
    // You're closing it right now.
    if (o.back === 'close') return null
    const without = o.target != null && o.no_target === 2 ? ' It has no take profit: the exchange didn’t take it.' : ''
    if (!open) return { title: `Your ${o.symbol} order filled`, body: o.how === 'part' ? `${o.said} What filled has closed again.` : `${at}, and the trade has closed again.` }
    if (o.how === 'part') return { title: `Part of your ${o.symbol} order filled`, body: `${o.said} Your stop is at ${stopAt(o)}.${without}` }
    return { title: `Your ${o.symbol} ${o.side} is open`, body: `${at}: ${money(o.margin_usd)} at ${o.leverage}×, stop ${stopAt(o)}.${without}` }
  }
  if (o.back === 'you' || o.back === 'close' || o.back === 'key' || o.said == null) return null
  if (o.how === 'failed') return o.state === 'unknown' ? { title: `Your ${o.symbol} order isn’t there`, body: o.said } : null
  return { title: `Your ${o.symbol} order ${o.how === 'expired' ? 'ran out' : o.back == null ? 'was cancelled' : 'was taken back'}`, body: o.said }
}

/** One that was put down as never having got there, and waited there all the same until it was found. */
export const AFTER_ALL = (o: AtPriceRow) => `${named(o)} had got to the exchange after all, so it was cancelled now.`

/** What it's doing, in a line, while it isn't over. `bound`: Nacvik has a key to cancel it with. */
function doing(o: AtPriceRow, bound: boolean): Pick<RealAtPrice, 'is' | 'words'> {
  const some = o.filled > 0 ? `${someOf(o)} ` : ''
  if (!bound && o.order_id != null) return { is: o.filled > 0 ? 'filling' : 'waiting', words: `${some}${o.filled > 0 ? 'The rest' : 'It'} can still fill, and Nacvik has no key to cancel it with now. Cancel it on pacifica.fi with this wallet.` }
  if (o.back) return { is: 'leaving', words: o.filled > 0 ? `${some}The rest is being cancelled.` : 'It’s being cancelled.' }
  if (o.order_id == null) return o.state === 'sending' ? { is: 'sending', words: 'On its way to the exchange.' } : { is: 'unsure', words: 'The exchange hasn’t confirmed it yet. Nacvik is looking it up.' }
  if (o.filled > 0) return { is: 'filling', words: `${some}${o.safe_at != null ? `Its stop is at ${stopAt(o)}.` : 'Its stop is being set.'}` }
  return { is: 'waiting', words: `It waits until ${o.symbol} ${o.side === 'long' ? 'falls' : 'rises'} to ${priceWords(o.price)}.` }
}

/** For this long after it's over, the page still has it, with what became of it. */
const SHOWN_SEC = 600

/** The orders that wait on an account, the newest first, and the ones that ended in the last ten minutes, as the page shows them. */
export function atPriceView(wallet: string, bound: boolean, t = now()): RealAtPrice[] {
  return all('SELECT * FROM live_at_price WHERE wallet = ? AND (done_at IS NULL OR done_at > ?) ORDER BY done_at IS NOT NULL, id DESC LIMIT 60', wallet, t - SHOWN_SEC).map(o => ({
    id: o.id,
    symbol: o.symbol,
    side: o.side,
    price: Number(o.price),
    marginUsd: o.margin_usd,
    leverage: o.leverage,
    notional: o.notional,
    stop: Number(o.stop),
    target: o.target == null ? null : Number(o.target),
    worstUsd: o.worst_usd,
    at: o.at,
    expiresAt: o.expires_at,
    filled: Math.min(1, o.filled / Number(o.amount)),
    ...(o.how && o.said != null ? { is: o.how, words: o.said } : doing(o, bound)),
    endedAt: o.done_at,
  }))
}
