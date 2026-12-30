import { db, now } from '@/lib/db'
import { BusyError, withPriority } from '@/lib/markets/pacbudget'
import { pacMarkets, pacPrices } from '@/lib/markets/pacifica'
import { onStreamFills, streamAccount, type StreamFill } from '@/lib/markets/pacstream'
import { atPriceOpen, justLooking } from '@/lib/open'
import { notify, orderNotice } from '@/lib/push/notify'
import { AFTER_ALL, atPriceById, atPriceByOrder, bareOf, becameOf, endAtPrice, endingOf, handOver, isAll, isSafe, itHas, named, NEVER_THERE, nobodySaid, putRight, shareLeft, takeItBack, takeOver, tellOf, toFollow, waitingFor, waitingOn, type AtPriceRow, type Back, type Became } from './atprice'
import { builderRefused } from './builder'
import { builderOf, forgetBuilder } from './builderof'
import { leftWords, myLimitsNow, priceWords, riskCapUsd, utcDay } from './limits'
import { isWhole, lineAhead, linesOf } from './move'
import { cancelOrder, pacAccount, pacOpenOrders, pacOrderEvents, pacOrdersPage, pacPositions, PacificaError, setPositionLines, type PacOrder, type PacPosition } from './pacifica'
import { allPositions, closePosition, forgetReads, moving, NoPositionError, NotItsError, pastToday, quietAgent, takeKeyBack, timedOut, turnedAway, withSigner } from './real'
import { accountRow, isBound, lastMove, type AccountRow } from './store'
import { followAccount } from './streamfills'

/**
 * Follows the orders that wait at a price (./atprice.ts) for as long as they wait, and what filled of one until a stop that
 * works was seen on it. The engine does it, every three seconds, and the moment the live stream tells of a fill.
 *
 * - The stop comes first. The one attached to such an order works once ALL of it has filled, and not before (public
 *   accounts, 26 Dec). So the first part that fills gets a stop and a take profit of its own at once, at the same prices;
 *   the rest then has a minute, and is cancelled. Nothing else about an order is done before what filled of it has its stop.
 * - What the exchange's list of open orders shows is what still waits. One that isn't there any more has filled, was
 *   cancelled or ran out: its own events say which, and nothing is concluded without them.
 * - It's taken back when the account reaches your day stop, when everything together no longer fits under it (the newest
 *   first), when you lower a limit it's over, when a position opens there from somewhere else, and with the key.
 *
 * The web app does the same work for one order when you cancel it, close what filled of it or take the key back, and says how
 * it ended. Both may be at it at once: every step here can be done twice.
 */

/** How long it waits for what, in ms: the rest of a burst of fills, the looks for a line just set, and for one the exchange frees by itself; and the time the rest of an order gets once part of it has filled. */
export const PACE = { burst: 250, seen: [250, 700, 1_500], whole: [150, 500, 1_000], refused: [300, 1_000], silent: [0, 300], rest: 60_000 }
/** Whoever sends one is at it for this long at most (seconds), and this long after it went out the exchange has it or never will. */
const SENDING_SEC = 60
const ANSWER_SEC = 15
const SHOWS_SEC = 10
/** What's signed is good for five seconds. Without an answer by then, the exchange's lists say whether it was taken. */
const SIGNED_MS = 5_000
/** A stop waits for less: an answer that takes longer than this, or a list, isn't waited for before it's sent again. Sent twice it's still one stop, at one price. */
const STOP_MS = 2_500
/** It's sent this many times one after another, and then every ten seconds for two minutes. */
const AT_ONCE = 5
/** A position without a stop for this long: you hear of it. */
const WARN_MS = 30_000
/** One that's off the list of open orders, and whose own events say nothing, is looked for among the ones that are over after this long. */
const LOST_MS = 120_000
/** A close nobody answered can still arrive for this long (seconds). */
const ARRIVES_SEC = 10
const PIN_MS = 10 * 60_000

/** What this process has in mind about an order, beside its row. It's gone with a restart, and then everything is looked at again. */
type Mem = {
  run: Promise<void> | null
  again: boolean
  /** Its stop is being seen to, on a way of its own: a read that hangs somewhere else doesn't hold it up. */
  guard: Promise<void> | null
  /** Somebody waits for it on the page: this process cancels it at once, and says what became of it. */
  asked: number
  /** When it was last looked for among the open orders (ms). Where that left something open, when it's looked for again, and how long that waits. */
  looked: number
  due: number
  wait: number
  /** Its cancel has been sent from here. */
  back: boolean
  /** When one nobody has confirmed is looked for next (ms), and how often it has been since the live stream told of a fill on its market that can be this one's; 0 when it hasn't. */
  seek: number
  told: number
  /** Since when it's off the list of open orders with nobody saying what became of it (ms). */
  lost: number
  /** Its fills as the live stream told of them, by their number there, and when the last of what has filled did, or was seen to when nobody said (ms). */
  fills: Map<number, { amount: number; price: number }>
  grew: number
  /** Since when what has filled is known to have no stop, how often it was sent one, and when it's sent the next. */
  bare: number
  tries: number
  next: number
  /** When the exchange last said that it took its stop (ms), and whether that was without the take profit it should have. */
  given: number
  plain: boolean
  /** Nothing of what filled is open any more. */
  flat: boolean
  /** When its position was first known to have closed again (ms): one that opened since is another trade of yours. */
  none: number
  /** When a stop that works was last seen on it (ms): it's for the whole position, so it covers what fills after it too. */
  kept: number
  /** Looks that didn't find one nobody has confirmed. */
  missed: number
  /** The looks one that seemed never to have got there had while a position stood that it can have opened, and whether it had got there after all: you were told it hadn't. */
  ghosts: number
  after: boolean
  /** Since when a position that isn't its own has been seen on its market, and when the positions were last read for that. */
  held: number
  placed: number
}
/** The day of an account that has one waiting: when it was last looked at, how the account was when everything fitted and nothing on it was open, the day's result when that was last seen not to fit any more, and the exchange's last list of markets, with the ones of its orders that weren't on it. */
/** `over`: what the last look found past the day stop: the day's result, and by how much what's at risk is more than the stop, without that result. */
type Day = { at: number; run: Promise<void> | null; fits: string; over: { pnl: number; risk: number } | null; markets: unknown; missing: string[] }
type State = { mems: Map<number, Mem>; days: Map<string, Day>; accounts: number; near: number; listening: boolean; marks: Map<string, { mark: number }> | null }
/** `accounts`: how many have one waiting, and `near`: how many have one whose market is at its price. */
const st = ((globalThis as unknown as { __atPrice?: State }).__atPrice ??= { mems: new Map(), days: new Map(), accounts: 0, near: 0, listening: false, marks: null })
const lists = new Map<string, { at: number; p: Promise<PacOrder[]> }>()

const memOf = (id: number): Mem => {
  let m = st.mems.get(id)
  if (!m) st.mems.set(id, (m = { run: null, again: false, guard: null, asked: 0, looked: 0, due: 0, wait: 0, back: false, seek: 0, told: 0, lost: 0, fills: new Map(), grew: 0, bare: 0, tries: 0, next: 0, given: 0, plain: false, flat: false, none: 0, kept: 0, missed: 0, ghosts: 0, after: false, held: 0, placed: 0 }))
  return m
}
/** As after a restart, for the tests. */
export function forgetWatch() {
  st.mems.clear()
  st.days.clear()
  lists.clear()
}

const sleep = (ms: number) => (ms > 0 ? new Promise<void>(r => setTimeout(r, ms)) : Promise.resolve())
/** What it says if it says so in time, else null. */
const soon = <T>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p.catch(() => null), sleep(ms).then(() => null)])
const openSide = (o: Pick<AtPriceRow, 'side'>) => (o.side === 'long' ? ('bid' as const) : ('ask' as const))
const isBare = (o: AtPriceRow) => o.filled > 0 && o.safe_at == null
const keyOf = (wallet: string) => {
  const r = accountRow(wallet)
  return isBound(r) ? r : null
}

/** The account's open orders, read once for everything that's looked at within `maxAgeMs`. */
function listOf(wallet: string, maxAgeMs = 0): Promise<PacOrder[]> {
  const had = lists.get(wallet)
  if (had && Date.now() - had.at < maxAgeMs) return had.p
  const p = pacOpenOrders(wallet)
  lists.set(wallet, { at: Date.now(), p })
  p.catch(() => {
    if (lists.get(wallet)?.p === p) lists.delete(wallet)
  })
  if (lists.size > 1_000) for (const [k, v] of lists) if (Date.now() - v.at > 60_000) lists.delete(k)
  return p
}

// ---- what has filled ----

/** The live stream tells of each fill as it happens. */
function listen() {
  if (st.listening) return
  st.listening = true
  onStreamFills((wallet, fills) => {
    const opens = fills.filter(f => f.order_id != null && f.side.startsWith('open'))
    for (const orderId of new Set(opens.map(f => f.order_id!))) {
      const o = atPriceByOrder(wallet, orderId)
      if (o) {
        heard(o, opens.filter(f => f.order_id === orderId))
        continue
      }
      // One nobody has confirmed yet can be what filled here: it's looked for now.
      const its = waitingOn(wallet, opens.find(f => f.order_id === orderId)!.symbol)
      if (its && its.order_id == null) {
        Object.assign(memOf(its.id), { seek: 0, told: 1 })
        void work(its.id)
      }
    }
  })
}

function heard(o: AtPriceRow, fills: StreamFill[]) {
  const m = memOf(o.id)
  for (const f of fills) m.fills.set(f.history_id, { amount: Number(f.amount), price: Number(f.price) })
  const parts = [...m.fills.values()]
  const filled = parts.reduce((s, x) => s + x.amount, 0)
  const last = fills.reduce((a, b) => (b.created_at >= a.created_at ? b : a))
  // What its own parts cost. That's the position's average, as the exchange rounds it, unless you had something there before.
  const own = Number((parts.reduce((s, x) => s + x.amount * x.price, 0) / filled).toPrecision(12))
  const all = Number(last.entry_price)
  const price = Math.abs(all - own) <= own * 1e-5 ? all : own
  if (takeOver(o.id, { filled, price, firstMs: Math.min(...fills.map(f => f.created_at)) })) grew(m, last.created_at)
  // Its stop first, whatever else is being read about it right now.
  if (isBare(atPriceById(o.id)!)) void guarding(o.id, m)
  // Some of it may have filled before anybody listened: the exchange's list says how much there is.
  m.looked = 0
  void work(o.id)
}

/** It has filled further, `at` then: what was known of its position and its stop is from before that. */
const grew = (m: Mem, at: number) => Object.assign(m, { grew: at, flat: false, none: 0, next: 0 })
/** What's open on its side of its market, whoever opened it. */
const openThere = (o: AtPriceRow, positions: PacPosition[]) => positions.find(p => p.symbol === o.symbol && p.side === openSide(o))
/**
 * Its position: the one its fills opened, or were added to. One that opened after the last of it filled, or since nothing
 * of it was there any more, is another trade of yours, and nothing of this order's goes onto that. The exchange gives a fill
 * and the position it opens the same moment; one of exactly what has filled can be some seconds later all the same. After a
 * restart nobody knows when the last of it filled, only the second it was over.
 */
function itsPosition(o: AtPriceRow, m: Mem, positions: PacPosition[]): PacPosition | undefined {
  const p = openThere(o, positions)
  const last = m.grew || (o.done_at ? o.done_at * 1000 + 1_000 : Infinity)
  const its = p && p.created_at <= Math.min(last + (Number(p.amount) === o.filled ? 10_000 : 1_000), m.none || Infinity)
  return its ? p : undefined
}
/**
 * What a list without its position means: what has filled has closed again. Another one opened there since says so for
 * certain, since an account has one position on a market. With nothing there, the list can be from before it filled, for
 * some seconds after that.
 */
const isGone = (o: AtPriceRow, m: Mem, positions: PacPosition[]) => openThere(o, positions) != null || Date.now() - (m.grew || o.first_ms || 0) > 5_000
/**
 * The exchange's own list, asked for its position. `gone`: it has closed again for certain, and from then on nothing of
 * this order's goes onto what opens there. `refused`: the exchange has just said itself that nothing is there. `other`: one
 * the other way round is open. Null when it doesn't answer.
 */
async function ownPosition(o: AtPriceRow, m: Mem, refused = false): Promise<{ p?: PacPosition; gone: boolean; other: boolean } | null> {
  const asked = Date.now()
  const open = await soon(allPositions(o.wallet), STOP_MS)
  if (!open) return null
  const p = itsPosition(o, m, open)
  const gone = !p && (refused || isGone(o, m, open))
  if (gone) m.none ||= asked
  return { p, gone, other: open.some(x => x.symbol === o.symbol && x.side !== openSide(o)) }
}

/** It has filled further, by the exchange's list or by its events, which say when. False while nobody says when it first did: its trade is known by that. */
async function grow(o: AtPriceRow, filled: number, positions: PacPosition[], when: Pick<Became, 'firstMs' | 'lastMs'> | null = null): Promise<boolean> {
  const mine = (ps: PacPosition[] | null) => {
    const p = openThere(o, ps ?? [])
    return p && p.created_at >= o.at * 1000 - 10_000 ? p : null
  }
  let its = mine(positions)
  let from = o.first_ms ?? when?.firstMs ?? (its?.created_at || null)
  if (from == null) {
    // The stream doesn't show what it opened, so it has gone quiet. The exchange's own list does, or else the order's events.
    its = mine(await soon(pacPositions(o.wallet, { fresh: true }), STOP_MS))
    from = (its?.created_at || null) ?? becameOf(await pacOrderEvents(o.order_id!))?.firstMs ?? null
  }
  if (from == null) return false
  // The position's average is this order's when all of the position is.
  const price = its && Math.abs(Number(its.amount) - filled) <= filled * 1e-6 ? Number(its.entry_price) : (o.fill ?? Number(o.price))
  // When nobody says when the last of it filled, it had by the time the list that shows it was there.
  if (takeOver(o.id, { filled, price, firstMs: from })) grew(memOf(o.id), when?.lastMs ?? (memOf(o.id).looked || Date.now()))
  return true
}

// ---- its stop ----

/** Its stop and its take profit, as they went out from here last: once an order is over, its trade's are yours to move. */
function linesNow(o: AtPriceRow): { stop: string; target: string | null } {
  const last = (part: 'stop' | 'target') => lastMove(o.wallet, o.symbol, part, Math.floor((o.first_ms ?? 0) / 1000))?.price
  return { stop: last('stop') ?? o.stop, target: last('target') ?? o.target }
}

/**
 * What stands on what has filled. `stop`: 'yes', one that works; 'none' on a position that's open; 'flat' when nothing of it
 * is open any more; null when the exchange didn't say. `other`: a position the other way round is open there, so what filled
 * took that much from one of yours, and nothing of this order's goes onto it.
 */
type Standing = { stop: 'yes' | 'none' | 'flat' | null; /** The price of the stop that works, the first one to fill. */ at?: string; target: boolean; p?: PacPosition; other?: boolean }

/** Reads it. A line attached to an order doesn't work yet while it still names it. `held`: whether the position itself is looked for too when the list has no stop, which is two reads more. */
async function standing(o: AtPriceRow, m: Mem, held: boolean): Promise<Standing> {
  const orders = await soon(listOf(o.wallet), STOP_MS)
  if (!orders) return { stop: null, target: false }
  const its = { symbol: o.symbol, side: openSide(o), amount: String(o.filled) }
  const work = (part: 'stop' | 'target') => linesOf(orders, its, part).filter(x => x.stop_parent_order_id == null && isWhole(x, its))
  const works = (part: 'stop' | 'target') => work(part).length > 0
  const [first] = work('stop').sort((a, b) => (Number(b.stop_price) - Number(a.stop_price)) * (o.side === 'long' ? 1 : -1))
  if (first) return { stop: 'yes', at: first.stop_price ?? undefined, target: works('target') }
  const own = held ? await ownPosition(o, m) : null
  if (!own) return { stop: null, target: false }
  if (own.p) return { stop: 'none', target: works('target'), p: own.p }
  return { stop: own.gone ? 'flat' : null, target: false, other: own.other }
}

/** Waits for the answer to something signed for as long as it's good. */
const answered = (p: Promise<unknown>) => soon(p, SIGNED_MS)

/** Its stop and its take profit, on the position itself: whether the exchange took them ('plain': the stop alone, it wouldn't have the other), didn't, or didn't say. */
async function giveLines(o: AtPriceRow, m: Mem, r: AccountRow, lines: { stop: string; target: string | null }): Promise<'taken' | 'plain' | 'refused' | 'silent'> {
  const builder = builderOf(o.wallet, r)
  let given = false
  const sent = withSigner<'taken' | 'plain' | 'refused' | 'silent'>(o.wallet, r.agent_wallet, async s => {
    let code = builder?.code ?? null
    let closing: 'bid' | 'ask' = o.side === 'long' ? 'ask' : 'bid'
    let target = lines.target
    // Nobody waits for it any more, and the next try goes its own way: a late second one could put a stop back that you've moved since.
    for (let i = 0; i < 4 && !given; i++) {
      try {
        await setPositionLines(s, { symbol: o.symbol, side: closing, stopLoss: lines.stop, takeProfit: target, builderCode: code })
        if (builder && !code) forgetBuilder(o.wallet)
        return target === lines.target ? 'taken' : 'plain'
      } catch (e) {
        if (timedOut(e)) return 'silent'
        if (turnedAway(e)) return 'refused'
        const no = e as PacificaError
        if (code && builderRefused(no.status, no.reason)) code = null
        // Which side it names a position by isn't said the same way everywhere (./real.ts, moveLine). The other name is the
        // one of a position the other way round, too: it's only used when this order's own is there. If it isn't, it has closed.
        else if (/position/i.test(no.reason) && closing !== openSide(o)) {
          if (!(await ownPosition(o, m, true))?.p) break
          closing = openSide(o)
        }
        // The stop doesn't wait for a take profit the exchange won't have.
        else if (target) target = null
        else break
      }
    }
    return 'refused'
  })
  const said = await soon(sent, STOP_MS)
  given = true
  return said ?? 'silent'
}

/**
 * What filled is past its stop, and none stands: it's closed, as its stop would have. First what still waits goes, or more
 * of it could fill after that. Once: when the position is still there after a close that went through, the rest of it is yours.
 * True when what filled of this order has closed for certain.
 */
async function closePast(o: AtPriceRow, m: Mem, p: PacPosition): Promise<boolean> {
  if (o.done_at == null && o.order_id != null) {
    takeItBack(o.id, 'rest')
    // Whether that shows yet or not: what filled is closed now.
    await cancel(atPriceById(o.id)!, m).catch(() => {})
  }
  const is = atPriceById(o.id)!
  const last = db().prepare("SELECT state, at, amount, held, rest FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 1 AND state IN ('sent', 'unknown') AND at >= ? ORDER BY id DESC LIMIT 1").get(is.wallet, is.symbol, Math.floor(p.created_at / 1000)) as { state: string; at: number; amount: string; held: string; rest: number | null } | undefined
  if (last?.state === 'sent' || last?.rest === 0) return true
  if (last) {
    // One nobody answered can still arrive: a second one beside it would close some of yours.
    if (now() - last.at < ARRIVES_SEC) return false
    // After that the position's size says whether it did. Changed by anything else, nobody can say how much of it is still this order's.
    const went = Number(last.held) - Number(p.amount)
    if (last.rest == null && went !== 0) return Math.abs(went - Number(last.amount)) < 1e-9
  }
  const amount = is.filled.toFixed((is.amount.split('.')[1] ?? '').length)
  const words = `${is.symbol} was past the stop of your order at ${priceWords(is.price)} before the exchange had one, so Nacvik closed what had filled.`
  try {
    await closePosition(is.wallet, is.symbol, 'you', { symbol: is.symbol, side: is.side, amount, at: Math.floor(p.created_at / 1000), pos_ms: p.created_at }, { words })
    return true
  } catch (e) {
    if (e instanceof NoPositionError && !(e instanceof NotItsError)) return true
    console.error('at a price: not closed', is.id, (e as Error).message)
    return false
  }
}

/** The first part filled this long ago at most (ms): nothing can stand on it yet, so nothing is read before its stop goes. */
const JUST_MS = 10_000
/** This often it's given the take profit the exchange didn't take with the order, before the stop alone will do. */
const TARGET_TRIES = 3

/**
 * Sees to a stop that works for what has filled. With all of it filled, what was attached to it works from that moment, and
 * the list shows it. With only part, that does nothing yet: the position gets its own before anything is read.
 */
async function guard(id: number, m: Mem): Promise<void> {
  m.bare ||= Date.now()
  const first = m.tries++ === 0
  let o = atPriceById(id)!
  const r = keyOf(o.wallet)
  /** It filled onto a position you had there, or took from one the other way round, or what's there opened after it: what you set on that is looked for first. */
  const onto = () => streamAccount(o.wallet)?.positions.some(p => p.symbol === o.symbol && (p.side !== openSide(o) || (p.created_at > 0 && p.created_at < o.first_ms! - 1_000) || !itsPosition(o, m, [p])))
  /** Nothing can stand yet that would do: not on a part, and no take profit where the exchange didn't take it with the order. Only when the live stream told of it: that one shows what else is there. */
  const blind = () => first && !m.kept && m.fills.size > 0 && r != null && (!isAll(o) || o.no_target === 1) && Date.now() - o.first_ms! < JUST_MS && !onto()
  if (blind() && !isAll(o)) {
    await sleep(PACE.burst)
    o = atPriceById(id)!
  }
  const lines = linesNow(o)
  const owed = o.no_target === 1 && lines.target != null && r != null && m.tries <= TARGET_TRIES
  let is: Standing = { stop: null, target: false }
  /** Looks for it, some moments apart, until it's there: then that's written down. `held`: the last look asks whether the position is still open, too. */
  let asked = 0
  const seen = async (after: readonly number[], held: boolean) => {
    for (const [i, ms] of after.entries()) {
      await sleep(ms)
      asked = Date.now()
      const has = await standing(o, m, held && i === after.length - 1)
      is = has.stop == null && is.stop === 'none' ? is : has
      const flat = is.stop === 'flat'
      if (!flat && !(is.stop === 'yes' && (is.target || !owed))) continue
      settled(flat)
      return true
    }
    return false
  }
  /** Written down. More of it filled meanwhile, or it's over since: then it's looked at again right after. */
  const settled = (flat: boolean) => {
    if (isSafe(o, flat ? null : (is.at ?? null), !flat && !is.target && lines.target != null && (m.plain || o.no_target === 1))) Object.assign(m, { flat, kept: flat ? 0 : asked, bare: 0, tries: 0, next: 0 })
    else m.next = 0
  }
  // What's attached to it takes a moment to show as working once all of it has filled. On a part nothing comes by itself.
  if (!blind() && (await seen(first && isAll(o) ? PACE.whole : [0], true))) return
  if (is.other) return void (m.next = Date.now() + 1_000)
  // The exchange doesn't say, and its position had closed when that was last known, or got its stop after the last of it
  // filled. What stands there by now can be another trade of yours, or have a stop you've moved: nothing is sent.
  const has = Math.max(m.kept, m.given)
  const rests = is.stop == null && (m.none > 0 || (has > 0 && has >= m.grew))
  // A stop is there, and it's still owed its take profit: whose position that is hasn't been asked for that.
  if (is.stop === 'yes') {
    const own = await ownPosition(o, m)
    if (!own?.p) return own?.gone ? settled(true) : void (m.next = Date.now() + 1_000)
  }
  // A line of yours on its way is newer than these.
  if (moving(o.wallet, o.symbol)) return void (m.next = Date.now() + 1_000)
  if (r && !rests) {
    // The stream has the price. Without it, that's a read the stop doesn't wait for.
    const mark = (await soon(pacPrices(3_000), 500))?.get(o.symbol)?.mark
    // A price of nothing is no price.
    const priced = mark != null && mark > 0
    /** Some of what stands there is yours, and this order's own part of it is past its stop and may not have closed: that stop would close yours too. */
    let yours = false
    if (priced && !lineAhead(o.side, 'stop', Number(lines.stop), mark)) {
      if (is.stop == null && (await seen([0], true))) return
      if (is.stop === 'none' && is.p) {
        yours = Number(is.p.amount) > o.filled * (1 + 1e-6)
        const closed = await closePast(o, m, is.p)
        if (await seen(PACE.seen, true)) return
        // What filled of it has closed. What still stands there is yours, and nothing of this order's goes onto it.
        if (closed) return settled(true)
      }
    }
    if (!yours) {
      // One the price has already been past isn't a take profit any more.
      const target = lines.target != null && (!priced || lineAhead(o.side, 'target', Number(lines.target), mark)) ? lines.target : null
      const said = await giveLines(o, m, r, { stop: lines.stop, target })
      if (said === 'taken' || said === 'plain') Object.assign(m, { given: Date.now(), plain: lines.target != null && (said === 'plain' || target == null) })
      // Whatever it said: the exchange's own list says whether it stands.
      if (await seen(said === 'taken' || said === 'plain' ? PACE.seen : PACE[said], false)) return
    }
  }
  // Some times one after another, then every ten seconds for two minutes, then each minute.
  m.next = Date.now() + (r && m.tries < AT_ONCE ? (rests ? 1_000 : 0) : r && m.tries < AT_ONCE + 12 ? 10_000 : 60_000)
  const long = Date.now() - m.bare > WARN_MS
  // Its lists don't answer, and nobody has seen a stop on that part.
  if (is.stop == null && long && !m.kept && !m.none && !isAll(o))
    notify(o.wallet, orderNotice({ id, symbol: o.symbol, bare: true, title: `Your ${o.symbol} ${o.side} may have no stop yet`, body: `Part of ${named(o).replace(/^Your/, 'your')} filled, and the exchange doesn’t say whether it has a stop. Nacvik keeps asking, and you can close the trade any time.` }))
  if (is.stop === 'none' && (!r || long)) {
    notify(o.wallet, orderNotice({ id, symbol: o.symbol, bare: true, title: `Your ${o.symbol} ${o.side} has no stop yet`, body: `${named(o)} filled, and ${r ? 'the exchange hasn’t taken a stop for it. Nacvik keeps trying, and you can close the trade any time.' : 'Nacvik has no key to set its stop with. Set one on pacifica.fi with this wallet, or close the trade there.'}` }))
  }
}

// ---- what became of it ----

/** It's over, as the exchange tells it. */
function finish(id: number, over: Parameters<typeof endingOf>[1], forced = false) {
  const o = atPriceById(id)!
  const { how, said } = endingOf(o, over, forced)
  if (!endAtPrice(id, how, said)) return
  forgetReads(o.wallet)
  console.log(`${new Date().toISOString()} at a price: order ${id} ${how}${o.back ? ` (${o.back})` : ''}`)
}

/** Reads the exchange's list for it, and, once it isn't there any more, what its events say became of it. */
async function look(o: AtPriceRow, m: Mem): Promise<void> {
  const hot = o.back != null || o.filled > 0
  // The positions first: one that isn't its own is known by the list of orders, read after it, showing none of it filled.
  // The live stream has them. Without it they're a read of their own, and with nothing filled one every twenty seconds will do.
  const all = streamAccount(o.wallet) != null || hot || m.held > 0 || Date.now() - m.placed >= 19_500
  if (all) m.placed = Date.now()
  const positions = all ? await pacPositions(o.wallet) : null
  const orders = await listOf(o.wallet, hot ? 0 : 1_000)
  m.looked = Date.now()
  m.due = 0
  /** Unless what follows settles it, it's looked at again this soon, and then more and more seldom. */
  const later = (from: number, most: number) => {
    m.wait = Math.min(most, Math.max(from, m.wait * 2))
    m.due = Date.now() + m.wait
  }
  const it = orders.find(x => x.order_id === o.order_id)
  if (it) {
    m.lost = 0
    const filled = Number(it.filled_amount ?? 0)
    const more = filled > o.filled
    if (more) {
      // Some of it filled, and maybe nobody says yet when it began to.
      later(1_000, 30_000)
      if (!(await grow(o, filled, positions ?? []))) return
    }
    // It was cancelled, and it's still there: the list is from before that, or the exchange didn't do it.
    if (o.back) later(500, 30_000)
    else Object.assign(m, { due: 0, wait: 0 })
    // These positions are the live stream's, which can have stopped saying what changes. What takes the rest back is only
    // believed when the exchange's own list says it too.
    // What filled has closed again: at its take profit, or by you somewhere else. The rest would open one again.
    if (!positions) return
    if (!more && o.filled > 0 && !m.flat && !itsPosition(o, m, positions) && isGone(o, m, positions) && (await ownPosition(o, m))?.gone) Object.assign(m, { flat: true, kept: 0 })
    const other = !(filled > 0) && !(atPriceById(o.id)!.filled > 0) && positions.some(p => p.symbol === o.symbol)
    m.held = other ? m.held || Date.now() : 0
    if (other && Date.now() - m.held >= 5_000) {
      // One that stood when it was first seen: this order had filled nothing by then.
      const since = m.held + 2_000
      m.held = Date.now() + 25_000
      if ((await allPositions(o.wallet)).some(p => p.symbol === o.symbol && p.created_at <= since)) takeItBack(o.id, 'held')
    }
    return
  }
  if (isAll(o)) return finish(o.id, 'filled')
  later(1_000, 60_000)
  m.lost ||= Date.now()
  const lost = Date.now() - m.lost >= LOST_MS
  const was =
    becameOf(
      await pacOrderEvents(o.order_id!).catch((e: unknown) => {
        if (lost) return []
        throw e
      }),
    ) ?? (lost ? await amongTheEnded(o) : null)
  if (was && was.filled > o.filled && !(await grow(o, was.filled, positions ?? [], was)) && was.lastMs != null) await grow(o, was.filled, positions ?? [], { firstMs: was.lastMs, lastMs: was.lastMs })
  // An order the list leaves out and whose events don't end: one of the two is late, and nothing is concluded from it.
  if (was?.over && atPriceById(o.id)!.filled >= was.filled * (1 - 1e-9)) finish(o.id, was.over, was.forced)
}

/** The same from the list of an account's orders that are over, for one whose own events nobody gives any more. It says when it ended, not when it began to fill. */
async function amongTheEnded(o: AtPriceRow): Promise<Became | null> {
  const it = (await pacOrdersPage(o.wallet)).rows.find(x => x.order_id === o.order_id)
  const was = it ? becameOf([{ id: 0, type: '', status: it.order_status, filled: Number(it.filled_amount), at: Number(it.updated_at ?? it.created_at) }]) : null
  return was && { ...was, firstMs: null }
}

/** The market has come to its price, or is a tenth of a percent away: from now on it can fill any moment. */
function isNear(o: AtPriceRow): boolean {
  const mark = st.marks?.get(o.symbol)?.mark
  return mark != null && (o.side === 'long' ? mark <= Number(o.price) * 1.001 : mark >= Number(o.price) * 0.999)
}

/**
 * Whether it's worth looking for it now. At once when it's being cancelled, and when the live stream shows a position there
 * that isn't accounted for, or none where some of it filled. Else as the net under that stream, which can go quiet, or stop
 * saying what changed, for most of a minute before anybody notices: often while the market is at its price, since then a
 * part of it can stand there without a stop, and every twenty seconds while it's away.
 */
function isDue(o: AtPriceRow, m: Mem): boolean {
  if (m.looked === 0) return o.sent_at == null || now() - o.sent_at >= 2
  if (m.due) return Date.now() >= m.due
  const ago = Date.now() - m.looked
  // The exchange counts every read, and everybody's charts come out of the same window. So the more accounts have one
  // waiting, the less often each is looked at: about ten looks a minute for all whose market is away from their price, and
  // twenty for all where it's there. (Half a second less than a round: a look is written down a little after its own began.)
  const most = isNear(o) ? st.near * 3_000 - 500 : st.accounts * 6_000 - 500
  // Without a key there's nothing to do about what it shows.
  if (!keyOf(o.wallet)) return ago >= Math.max(60_000, most)
  if (o.back) return true
  const live = streamAccount(o.wallet)
  const p = live?.positions.find(x => x.symbol === o.symbol)
  if (p ? Number(p.amount) > o.filled * (1 + 1e-6) : live && o.filled > 0 && !m.flat) return ago >= 2_500
  if (o.filled > 0) return ago >= (live ? 10_000 : 5_000)
  return ago >= Math.max(isNear(o) ? (live ? 5_000 : 2_500) : 20_000, most)
}

/** Cancels what still waits of it, and finds out how that ended: all or some of it can have filled first. */
async function cancel(o: AtPriceRow, m: Mem): Promise<void> {
  const r = keyOf(o.wallet)
  if (r) {
    await answered(
      withSigner(o.wallet, r.agent_wallet, s => cancelOrder(s, o.symbol, o.order_id!)).catch((e: unknown) => {
        // "Order not found": it isn't waiting there any more. No answer: it may have gone. Either way the list says, below.
        if (!timedOut(e) && !turnedAway(e) && !/not found/i.test((e as PacificaError).reason ?? '')) console.error('at a price: not cancelled', o.id, (e as Error).message)
      }),
    )
  }
  await look(o, m)
}

/** One nobody has confirmed: looked for by the id it went out with. Put down as never having got there once two looks, long enough after it went, don't find it. */
async function find(o: AtPriceRow, m: Mem): Promise<void> {
  const t = now()
  if (o.state === 'sending') {
    if (o.sent_at == null ? t - o.at <= SENDING_SEC : t - o.sent_at <= ANSWER_SEC) {
      // Its answer is still to come. When the stream has told of a fill there it's looked for all the same: what filled has no stop until it's known for this one's.
      if (!m.told || o.sent_at == null || Date.now() < m.seek) return
      m.seek = Date.now() + 1_000 * 2 ** (m.told++ - 1)
      const orderId = await idOf(o, true)
      if (orderId != null) itHas(o.id, orderId)
      return
    }
    if (o.sent_at == null) return void endAtPrice(o.id, 'failed', NEVER_THERE)
    nobodySaid(o.id)
  }
  if (Date.now() < m.seek) return
  const age = t - o.sent_at!
  m.seek = Date.now() + 2_500
  const orderId = await idOf(o, age >= 3)
  if (orderId != null) {
    m.seek = 0
    itHas(o.id, orderId)
    return
  }
  if (age < SHOWS_SEC) return
  m.seek = Date.now() + 5_000
  if (++m.missed < 2) return
  // A position there since then can be what it opened: then its history is late, and says so soon.
  const p = openThere(o, await allPositions(o.wallet))
  if (p && p.created_at >= o.sent_at! * 1000 - 5_000 && age < 900) return void (m.seek = Date.now() + 15_000)
  if (endAtPrice(o.id, 'failed', NEVER_THERE)) console.log(`${new Date().toISOString()} at a price: order ${o.id} never got there`)
}

/** The number the exchange has it under, by the id it went out with: among the open orders, or (`all`) the ones that are over. */
async function idOf(o: AtPriceRow, all: boolean): Promise<number | null> {
  const open = (await listOf(o.wallet)).find(x => x.client_order_id === o.client_id)
  if (open || !all) return open?.order_id ?? null
  return (await pacOrdersPage(o.wallet)).rows.find(x => x.client_order_id === o.client_id)?.order_id ?? null
}

/** So long after it went out (seconds) one that seemed never to have got there is looked for again. */
const GHOSTS = [900, 1_800]

/**
 * The exchange's lists can run late, and one that seemed never to have got there would wait with nobody knowing. So it's
 * looked for again after a quarter and after half an hour; and while a position stands that it can have opened, more and
 * more seldom until it's found.
 */
async function ghost(o: AtPriceRow, m: Mem): Promise<void> {
  if (Date.now() < m.seek) return
  const live = streamAccount(o.wallet)?.positions.some(p => p.symbol === o.symbol && p.side === openSide(o) && p.created_at >= o.sent_at! * 1000 - 5_000)
  const due = GHOSTS.some(sec => Date.now() >= (o.sent_at! + sec) * 1000 && m.looked < (o.sent_at! + sec) * 1000)
  if (o.order_id == null && !due && !(live && m.ghosts < 8)) return
  m.seek = Date.now() + (live ? Math.min(240_000, 10_000 * 2 ** m.ghosts++) : 15_000)
  const orderId = o.order_id ?? (await idOf(o, true))
  m.looked = Date.now()
  if (orderId == null) return
  m.after = true
  itHas(o.id, orderId)
  let was = becameOf(await pacOrderEvents(orderId))
  const r = keyOf(o.wallet)
  if (was && !was.over && r) {
    await answered(withSigner(o.wallet, r.agent_wallet, s => cancelOrder(s, o.symbol, orderId)))
    was = becameOf(await pacOrderEvents(orderId))
  }
  if (was && was.filled > 0) await grow(atPriceById(o.id)!, was.filled, await pacPositions(o.wallet), was)
  if (!was?.over) return void (m.seek = Date.now() + (r ? 5_000 : 60_000))
  m.seek = 0
  const is = atPriceById(o.id)!
  const { how, said } = is.filled > 0 ? endingOf(is, was.over) : { how: 'cancelled' as const, said: AFTER_ALL(is) }
  putRight(o.id, how, said)
}

// ---- one order, one thing at a time, and its stop beside that ----

/** Sees to its stop until one that works stands, or a try has to wait. More of it can fill meanwhile, or it ends: then it's looked at again. */
function guarding(id: number, m: Mem): Promise<void> {
  return (m.guard ??= withPriority('user', async () => {
    for (let o = atPriceById(id); o && isBare(o) && Date.now() >= m.next; o = atPriceById(id)) await guard(id, m)
  })
    .catch((e: unknown) => console.error('at a price: its stop', id, e instanceof Error ? e.message : e))
    .finally(() => {
      m.guard = null
    }))
}

async function turn(id: number, m: Mem): Promise<void> {
  let o = atPriceById(id)
  if (!o) return
  const again = () => (o = atPriceById(id)!)
  if (o.done_at != null && o.how === 'failed') await ghost(o, m)
  else if (o.order_id == null) await find(o, m)
  // What has filled comes before everything else about it.
  const guarded = async () => {
    if (isBare(again())) {
      const stands = guarding(id, m).then(() => true)
      // What's being cancelled doesn't wait for long: the less can still fill, the better.
      while (!(await soon(stands, 1_000))) if (again().back) break
    }
    return again()
  }
  if ((await guarded()).order_id != null && o.done_at == null) {
    if (isAll(o)) finish(id, 'filled')
    else {
      if (o.filled > 0 && o.back == null && (m.flat || (o.safe_at != null && Date.now() - o.first_ms! >= PACE.rest))) takeItBack(id, 'rest')
      // What you cancel, close or take the key back for, the web app is cancelling right now.
      const its = again().back != null && keyOf(o.wallet) != null
      if (its && (m.asked > 0 || !['you', 'close', 'key'].includes(o.back!) || now() - o.back_at! >= 8)) {
        // What a look before that left open doesn't hold up the first try.
        if (!m.back) Object.assign(m, { back: true, due: 0, wait: 0 })
        if (Date.now() >= m.due) await cancel(o, m)
      } else if (isDue(o, m)) await look(o, m)
    }
    await guarded()
  }
  again()
  // Filled after it had been put down as over: that isn't how it ended, then.
  if (o.done_at != null && o.filled > 0 && (o.how === 'cancelled' || o.how === 'expired')) {
    const { how, said } = endingOf(o, 'cancelled')
    putRight(id, how, said)
    m.after = true
    again()
  }
  if (o.done_at == null || isBare(o)) return
  const t = m.after && o.how === 'cancelled' ? { title: `Your ${o.symbol} order was cancelled`, body: o.said! } : tellOf(o, !m.flat)
  if (t) notify(o.wallet, orderNotice({ id, symbol: o.symbol, ...t, after: m.after }))
}

/** One turn for an order. What comes in while it's at it is looked at right after. */
function work(id: number): Promise<void> {
  const m = memOf(id)
  if (m.run) {
    m.again = true
    return m.run
  }
  const o = atPriceById(id)
  // What you just did, what has no stop yet and what nobody has confirmed goes first; a look each minute waits its turn.
  const hot = o != null && (m.asked > 0 || o.back != null || o.filled > 0 || o.order_id == null)
  m.run = withPriority(hot ? 'user' : 'view', async () => {
    do {
      m.again = false
      await turn(id, m)
    } while (m.again)
  })
    .catch((e: unknown) => {
      // A read that didn't come: the next turn asks again.
      if (!(e instanceof PacificaError || e instanceof BusyError)) console.error('at a price', id, e instanceof Error ? e.message : e)
    })
    .finally(() => {
      m.run = null
    })
  return m.run
}

// ---- what takes one back ----

/** What we know ourselves takes one back: they're closed on this server, the day has stopped, or a limit you lowered since. */
function calledOff(o: AtPriceRow, r: AccountRow): Back | null {
  if (!atPriceOpen()) return 'off'
  const day = utcDay(now())
  if (r.mine_stopped_day === day) return 'day'
  const mine = myLimitsNow(r.mine, day)
  return o.leverage > mine.maxLeverage || o.worst_usd > riskCapUsd(o.equity, mine) + 0.005 ? 'limits' : null
}

/** A few cents of fees and funding take nothing back: this share of your day stop, or five of them. */
const SLACK = 0.01

/** Each minute: whether everything that waits on an account still fits under its day stop, and its markets are still there. The newest go first. */
async function dayLook(wallet: string, d: Day): Promise<void> {
  const markets = await pacMarkets().catch(() => null)
  // Two lists in a row that leave it out: one alone can have a hole in it. (Each is kept for ten minutes, and says the same until then.)
  const gone = (o: AtPriceRow) => !markets!.some(x => x.symbol === o.symbol)
  if (markets?.length && markets !== d.markets) {
    d.markets = markets
    for (const o of waitingFor(wallet)) if (gone(o) && d.missing.includes(o.symbol)) takeItBack(o.id, 'gone')
    d.missing = waitingFor(wallet).filter(gone).map(o => o.symbol)
  }
  // What filled a moment ago and has no stop yet would count all the way to its liquidation.
  if (bareOf(wallet, 60).length || !waitingFor(wallet).some(o => o.back == null)) return
  const r = accountRow(wallet)
  const day = utcDay(now())
  // With nothing open and the money as it was, today is as it was.
  const [account, held] = await Promise.all([pacAccount(wallet), pacPositions(wallet)])
  const as = held.length ? '' : [day, r?.mine, Number(account?.account_equity).toFixed(2), ...waitingFor(wallet).map(o => o.id)].join()
  if (as && as === d.fits) return
  const slack = Math.max(0.05, SLACK * (r?.day_start_equity ?? 0) * myLimitsNow(r?.mine ?? null, day).dailyPct)
  const first = await pastToday(wallet, await listOf(wallet, 10_000))
  if (first == null) return
  if (first.past <= slack) return void Object.assign(d, { fits: as, over: null })
  // Money on its way out leaves the balance before the exchange's own history says so, and looks like a loss until then. So
  // one look past it is only noted. The next one, a minute on and on fresh answers, counts what both of them saw: what the
  // day has fallen by since, or what has come at risk since, is new, and only noted too.
  const note = (x: { past: number; pnl: number }) => ({ pnl: x.pnl, risk: x.past + x.pnl })
  const was = d.over
  if (was == null) return void (d.over = note(first))
  const is = await withPriority('user', () => pastToday(wallet, null, true))
  if (is == null || bareOf(wallet, 60).length) return
  d.over = is.past > slack ? note(is) : null
  let past = Math.min(was.risk, is.past + is.pnl) - Math.max(was.pnl, is.pnl)
  if (past <= slack) return
  const positions = await pacPositions(wallet)
  const rows = waitingFor(wallet)
  const could = (o: AtPriceRow) => o.worst_usd * shareLeft(o, positions)
  for (const o of rows) if (o.back) past -= could(o)
  for (const o of rows) {
    if (past <= slack) break
    if (!o.back && takeItBack(o.id, 'sum')) past -= could(o)
  }
}

/** The engine's round, every three seconds. Everything it starts goes on beside the engine's other work, and says for itself what went wrong. */
export async function watchAtPrice(): Promise<void> {
  if (justLooking()) return
  listen()
  const rows = toFollow()
  for (const [id, m] of st.mems) if (!m.run && !m.guard && !rows.some(o => o.id === id)) st.mems.delete(id)
  const wallets = [...new Set(rows.map(o => o.wallet))]
  st.accounts = wallets.length
  st.marks = wallets.length ? await soon(pacPrices(15_000), 500) : null
  st.near = new Set(rows.filter(isNear).map(o => o.wallet)).size
  for (const w of st.days.keys()) if (!wallets.includes(w)) st.days.delete(w)
  await Promise.all(
    wallets.map(async wallet => {
      followAccount(wallet, PIN_MS)
      const r = keyOf(wallet)
      const waiting = rows.filter(o => o.wallet === wallet && o.done_at == null)
      if (r) {
        for (const o of waiting) {
          const why = o.back == null ? calledOff(o, r) : null
          if (why) takeItBack(o.id, why)
        }
      }
      const d = st.days.get(wallet) ?? { at: Date.now() - 45_000, run: null, fits: '', over: null, markets: null, missing: [] }
      st.days.set(wallet, d)
      if (r && waiting.length && !d.run && Date.now() - d.at >= Math.max(60_000, st.accounts * 3_000)) {
        d.at = Date.now()
        d.run = withPriority('view', () => dayLook(wallet, d))
          .catch(() => {})
          .finally(() => (d.run = null))
      }
      await Promise.all([d.run, ...rows.filter(o => o.wallet === wallet).map(o => work(o.id))])
    }),
  )
}

// ---- what you do with one, for the page ----

/** Works at one until it's over, or for as long as whoever asked can wait. What's left to do by then goes on by itself. */
async function until(id: number, ms: number, done: (o: AtPriceRow) => boolean = o => o.done_at != null): Promise<AtPriceRow> {
  const last = Date.now() + ms
  const m = memOf(id)
  m.asked++
  try {
    for (let i = 0; ; i++) {
      let turned = false
      void work(id).finally(() => (turned = true))
      do {
        await sleep(100)
        const o = atPriceById(id)!
        if (done(o) || Date.now() >= last) return o
      } while (!turned)
      await sleep([100, 300, 700][i] ?? 1_100)
    }
  } finally {
    m.asked--
    // The web app keeps nothing in mind about it.
    if (!m.run && !m.guard && !st.listening) st.mems.delete(id)
  }
}

/** Cancels an order of yours that waits at a price, and says what became of it: it can have filled first, all of it or some. */
export async function cancelAtPrice(wallet: string, id: number): Promise<{ became: 'cancelled' | 'filled' | 'part' | 'expired' | 'failed' | 'leaving'; words: string }> {
  const o = atPriceById(id)
  if (!o || o.wallet !== wallet) throw new Error('That order isn’t here any more.')
  if (o.done_at != null) return { became: o.how!, words: o.said! }
  if (!keyOf(wallet)) throw new Error('Approve trading again to cancel it here, or cancel it on pacifica.fi with this wallet.')
  takeItBack(id, 'you')
  const is = await until(id, 6_000)
  if (is.how === 'filled') return { became: 'filled', words: `${named(is)} had already filled, so there was nothing left to cancel.` }
  if (is.done_at != null) return { became: is.how!, words: is.said! }
  return { became: 'leaving', words: is.order_id == null ? 'The exchange hasn’t confirmed this order yet. Nacvik cancels it as soon as it shows.' : 'The exchange hasn’t confirmed that it’s cancelled yet. Nacvik keeps at it, and until then it can still fill.' }
}

/** Closes a position of yours. What still waits of the order that opened it is taken back first, or it would open one again. */
export async function closeYours(wallet: string, symbolIn: string): ReturnType<typeof closePosition> {
  const symbol = typeof symbolIn === 'string' ? symbolIn.replace(/^pac-/, '') : ''
  const o = waitingOn(wallet, symbol)
  if (o && keyOf(wallet) && (o.filled > 0 || (await pacPositions(wallet, { fresh: true }).catch(() => [])).some(p => p.symbol === symbol))) {
    takeItBack(o.id, 'close')
    // Not cancelled in that time: whatever still fills of it is a trade you don't expect, so the engine goes on with it now and you hear what became of it.
    if ((await until(o.id, 5_000)).done_at == null) handOver(o.id)
  }
  return closePosition(wallet, symbolIn)
}

/**
 * Takes the key back. Your agent stops at once; then the orders that wait are cancelled while there's still a key to do it
 * with, and what has just filled gets its stop. That gets eight seconds, and then the key goes whatever came of it.
 * `left`: the ones it couldn't cancel in that time, in a sentence, or null.
 */
export async function endKey(wallet: string): Promise<{ took: boolean; left: string | null }> {
  const waiting = waitingFor(wallet)
  if (keyOf(wallet) && (waiting.length || bareOf(wallet).length)) {
    quietAgent(wallet)
    for (const o of waiting) takeItBack(o.id, 'key')
    await Promise.all([...waiting, ...bareOf(wallet).filter(o => o.done_at != null)].map(o => until(o.id, 8_000, x => x.done_at != null && !isBare(x))))
  }
  const { took } = takeKeyBack(wallet)
  return { took, left: leftWords(waitingFor(wallet).filter(o => o.state !== 'sending' || o.sent_at != null)) }
}
