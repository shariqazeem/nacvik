import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { klineReply, uptrend } from './uptrend'
import type { OwnLeave, WentWith } from '../lib/agent/own'

/**
 * Its real trades against an exchange that fails at random: orders that go through without an answer, answers that never
 * come, refusals, a full window, lists that are late, empty or missing, a history up to ten minutes behind, orders that
 * fill in pieces, a live stream that goes quiet or stops saying what changed, and you trading, adding, stopping, closing,
 * moving money and lowering your limits beside it at any moment. One seed is one run: two hours, often across midnight, a minute at a time, on a clock of its own; in a live
 * test, on its own, or asking you first. Then the weather clears and everything closes. Whatever happened, this holds,
 * checked on every order the exchange gets and again at the end:
 *
 * - its orders always carry a stop, never land on a market you hold, stay inside your limits and your day stop as they are
 *   that moment (with every other open trade at its own stop too), and none goes once you stopped it or took the key back; a
 *   live test has one trade open at a time, ten at most, and never loses more than its $2;
 * - it closes only its own, never more than it opened (but for one with no stop whose history is over five minutes behind:
 *   there it closes the most that can still be its own), and never cancels the stop of a position that's open, or of an
 *   order you have waiting;
 * - the stop and take profit of your own trades, moved here at any moment: a trade that had a stop is never without one, the
 *   old one goes only once the new one stands, further away it stays inside your limit and your day stop, and its own
 *   trades' never move;
 * - a trade that went in with a way out of its own ("after 30 minutes", "at 14:20", "on heavy volume") is closed by it never
 *   before that came true and within minutes once it has, by the one it went in with, whatever its rules say by then; after
 *   a loss it waits as long as they say, from the moment it closed it itself, and after one its way out closed it goes on,
 *   unless it's told to wait after any;
 * - your orders at a price of yours, placed in the app, filling whole, in parts or never, with an attached stop that works
 *   only once all of one has filled: what filled has a stop that works as soon as the exchange's answers allow; the rest of
 *   it goes within two minutes; one market has one of them or a position, never both by the app's own doing; what waits
 *   counts in the day's stop; one that's over your limits or past the day goes, and so do all of them with the key; what you
 *   hear of one is so, and each ends as what became of it, with what filled among your orders once;
 * - a day stops only when it really lost that much since midnight;
 * - every order and close, its and yours, is kept as what became of it: filled, with what it made and what ended it, or not
 *   gone through.
 *
 *   RUNS=500 SEED=1 npx tsx --test tests/faults.test.ts
 */

const RUNS = Number(process.env.RUNS ?? 12)
const SEED = Number(process.env.SEED ?? 1)
const MINUTES = 120

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-faults-'))
Object.assign(process.env as Record<string, string>, { DB_FILE: path.join(dir, 'test.db'), COINGECKO_API_KEY: 'test-only-not-a-key', ANTHROPIC_API_KEY: 'test-only-not-a-key', NODE_ENV: 'test', PAC_STREAM: 'on' })
after(() => fs.rmSync(dir, { recursive: true, force: true }))

// ---- chance, from the seed ----

let dice = 1
const rnd = () => {
  dice = (dice + 0x6d2b79f5) | 0
  let t = Math.imul(dice ^ (dice >>> 15), 1 | dice)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const chance = (p: number) => rnd() < p
const between = (a: number, b: number) => a + rnd() * (b - a)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
Math.random = rnd

// ---- time: nothing waits for real, and the clock moves to whatever is due next ----

const DAY = 86_400_000
/** Each seed has a day of its own, so it runs the same way alone as among others. */
const dayOf = (seed: number) => Date.UTC(2027, 0, 1) + seed * DAY
let clock = dayOf(-1)
type Timer = { id: number; due: number; fn: () => void; every: number | null }
let timers: Timer[] = []
let ids = 0
const start = (fn: (...a: unknown[]) => void, ms: unknown, every: boolean, a: unknown[]) => {
  const wait = Math.max(1, Number(ms) || 0)
  const t: Timer = { id: ++ids, due: clock + wait, fn: () => fn(...a), every: every ? wait : null }
  timers.push(t)
  return { id: t.id, unref() { return this }, ref() { return this }, hasRef: () => false }
}
const stop = (h: unknown) => {
  const id = (h as { id?: number } | null)?.id
  if (id != null) timers = timers.filter(t => t.id !== id)
}
Date.now = () => clock
Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms?: number, ...a: unknown[]) => start(fn, ms, false, a),
  setInterval: (fn: () => void, ms?: number, ...a: unknown[]) => start(fn, ms, true, a),
  clearTimeout: stop,
  clearInterval: stop,
})
const turns = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise<void>(r => setImmediate(r))
}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
/** Moves on to the next thing due by then, if there is one. */
function next(until: number): boolean {
  let t: Timer | null = null
  for (const x of timers) if (x.due <= until && (!t || x.due < t.due)) t = x
  if (!t) return false
  clock = Math.max(clock, t.due)
  if (t.every == null) timers = timers.filter(x => x !== t)
  else t.due = clock + t.every
  t.fn()
  return true
}
async function settle<T>(p: Promise<T>): Promise<T> {
  const from = clock
  let done = false
  const q = p.finally(() => (done = true))
  q.catch(() => {})
  while (!done) {
    await turns(5)
    if (done) break
    if (clock - from > 20 * 60_000) throw new Error(`a look never ended (seed ${current.seed}, minute ${current.minute}, ${JSON.stringify(budgetNow())})`)
    next(clock + 3_600_000)
  }
  return q
}
async function pass(ms: number) {
  const until = clock + ms
  while (next(until)) await turns(3)
  clock = until
}

// ---- the exchange ----

const PAIRS = {
  SOL: { mark: 70.84, id: 'solana', tick: '0.01', lot: 0.01, max: 20 },
  BTC: { mark: 100_000, id: 'bitcoin', tick: '1', lot: 0.00001, max: 50 },
  HYPE: { mark: 30, id: 'hyperliquid', tick: '0.001', lot: 0.01, max: 10 },
} as const
type Sym = keyof typeof PAIRS
const SYMS = Object.keys(PAIRS) as Sym[]
const FEE = 0.0004
type Side = 'long' | 'short'
/** What ended a trade, in the app's own words for it. */
type Ended = 'stop' | 'target' | 'rule' | 'you' | 'closed'

const QUARTER = 900_000
/** Every third candle trades a lot: what a way out by volume waits for. */
const heavy = (ts: number) => (ts / QUARTER) % 3 === 0
const HEAVY: OwnLeave['long'] = [[{ a: { of: 'volume', tf: '15m' }, is: 'above', b: { of: 'volume-average', tf: '15m', n: 20, times: 2 } }]]
/**
 * When a way out comes true for a trade that opened then, worked out here on its own, to hold the app to: its minutes from
 * when it opened, and the rest from the candle its setup was on.
 */
function dueFor(way: WentWith | null, at: number): number {
  const from = way?.from ?? at
  let due = way?.after ? at + way.after * 60_000 : Infinity
  if (way?.at != null) {
    const today = Math.floor(from / DAY) * DAY + Math.round(way.at * 3_600_000)
    due = Math.min(due, today > from ? today : today + DAY)
  }
  if (way?.long) {
    // The first of them to close since.
    let end = (Math.floor(from / QUARTER) + 1) * QUARTER
    while (!heavy(end - QUARTER)) end += QUARTER
    due = Math.min(due, end)
  }
  return due
}

/** `own`: what its first order (`first`) opened and hasn't closed; the rest was added by you. */
type Pos = { symbol: Sym; side: Side; who: 'agent' | 'you'; amount: number; own: number; first: number; /** When it last changed size, and when a list last showed it. */ changed: number; shown: number; soldAt?: number; /** What it costs on average, and what its first order paid. */ entry: number; cost: number; at: number; clientId: string | null; /** Its first order's id there, and when the history shows the last of its fills. */ order: number; told: number; /** It filled only in part: until a quarter of an hour on, the rest of it could still be missing from the history. */ short?: boolean; due: number; noStopSince: number | null; goneAt?: number; grewAt?: number; /** When its own part had closed, and the rest was yours. */ leftAt?: number; /** The order at a price of yours that filled here, since when it has stood without a stop, and whether nothing was in the way of one then. */ rest?: Resting; bareSince?: number | null; bareClear?: boolean }
type Stop = { order_id: number; symbol: Sym; side: 'bid' | 'ask'; price: string; initial_amount: string; stop_price: string; order_type: string; reduce_only: true; created_at: number; stop_parent_order_id: number | null; /** When it began to stand, for the stop of an order that waited. */ stood?: number }
/** An order of yours waiting to fill there, on the exchange's own app. Its stop is listed with it and does nothing until it has. */
type Waiting = { order_id: number; symbol: Sym; side: Side; amount: number; created_at: number }
/** An order at a price of yours, placed in the app. `events`: all that happened to it, as the exchange lists it. */
type Resting = { order_id: number; client: string; symbol: Sym; side: Side; price: number; amount: number; filled: number; firstAt: number | null; created_at: number; expires: number; on: boolean; over: number | null; stop: string; target: string | null; leverage: number; events: { history_id: number; order_id: number; event_type: string; order_status: string; filled_amount: string; created_at: number }[] }
type Fill = { history_id: number; order_id: number; client_order_id: string | null; symbol: Sym; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; /** The history leaves it out until then. */ shows: number; created_at: number }
/**
 * What really became of one of its orders. `pnl`: what its own part made, by its own price, with some of yours in there too.
 * `how` it ended, and when; whether it closed it `itself`; and whether what you added was still open then (`rest`).
 */
type Truth = { pnl: number; closed: boolean; test: number | null; how: Ended | null; at: number; itself: boolean; rest: boolean }
type World = {
  wallet: string
  equity: number
  put: number
  flows: Record<string, unknown>[]
  points: Record<string, unknown>[]
  positions: Map<Sym, Pos>
  stops: Stop[]
  waiting: Waiting[]
  resting: Resting[]
  /** What becomes of what's attached to one that's cancelled with only part of it filled: gone with it, still there and naming it, or free and at work. Nobody has seen yet. */
  cancelled: 'gone' | 'stays' | 'frees'
  /** How often you put an order at a price of yours, a minute: now and then, or all the time. */
  atPrice: number
  fills: Fill[]
  truth: Map<string, Truth>
  /** Every order of yours in the app and every close, by the id it went out with: whether any of it filled, and what a close was for. */
  went: Map<string, { filled: boolean; at: number; of: Pos | null }>
  /** The last order of your agent's that was taken and never filled. */
  empty: { symbol: Sym; amount: number; at: number } | null
  /** What you opened by hand, and when. */
  hand: { symbol: Sym; side: Side; at: number }[]
  /** The day by the exchange's clock: what the account had made when it began, the least it has stood at since, and the least money it had to trade. */
  today: { day: number; from: number; least: number; money: number }
  /** When you last lowered your limits, stopped it, or took the key back. */
  changed: { limits: number; stopped: number; key: number; bare: number }
  /** The ways out its rules have had this run, as the app keeps one on an order; its minutes of wait after a loss, and whether that's after any. */
  ways: string[]
  wait: { min: number; any: boolean }
  li: number
  /** Bad weather: every fault below may strike. `late`: how far behind its history runs (ms). `low`: a nearly spent window, until then. */
  bad: boolean
  late: number
  /** How long after each quarter of an hour its equity point shows. */
  pointsLate: number
  low: number
  /** What it does with a new line where one stands: in its place, under a new id; beside it; or the same one, changed. */
  sets: 'replaces' | 'adds' | 'edits'
  /** Its list of positions leaves this one out, until then; its own count of them doesn't. */
  blind: { symbol: Sym; until: number } | null
  /** How often you do something while its app reads or orders. */
  busy: number
  /** How often a trade ends at its stop: most of them, on a rough day. */
  losing: number
  /** You're there, doing things. `key`: your approval stands. */
  you: boolean
  key: boolean
  keySince: number
  calmSince: number
}
let world: World
let wrong: string[] = []
/** What it had made each time its app asked what the account is worth, lately. */
let worth: { at: number; made: number }[] = []
/** When a stop last moved. */
let movedAt = 0
const seen = { left: 0, even: 0, pieces: 0, halves: 0, slow: 0, shared: 0, guessed: 0, crossed: 0, sold: 0, turning: 0, two: 0, placed: 0, unanswered: 0, neverFilled: 0, partial: 0, yours: 0, added: 0, between: 0, race: 0, nostop: 0, quiet: 0, blind: 0, tests: 0, stops: 0, reopened: 0, late: 0, waiting: 0, midnight: 0, limits: 0, stopped: 0, again: 0, yes: 0, unclosed: 0, moved: 0, dayStops: 0, evening: 0, lines: 0, further: 0, stayed: 0, ruled: 0, wentOn: 0, waysChanged: 0, byChart: 0, byGoal: 0, rested: 0, restParts: 0, restCrossed: 0, restBack: 0, restLines: 0, restTarget: 0, restLost: 0, restGhost: 0, restHeld: 0, restOver: 0, restKey: 0, restKeyed: 0 }
/** How long positions from your orders at a price stood without a stop (ms): with nothing in the way of one, and else. */
const bare = { clear: [] as number[], rough: [] as number[] }
let nextId = 1_000

const say = (what: string) => wrong.push(`${what} (seed ${current.seed}, minute ${current.minute})`)
const current = { seed: 0, minute: 0 }
/** Three of every six agents have their stop under the last low, and their take profit by the way to it. */
const onChart = (seed: number) => Math.floor(seed / 3) % 2 === 1
/** Every other three of those have that on the chart as well: a little over the last high. */
const goalOnChart = (seed: number) => onChart(seed) && Math.floor(seed / 6) % 2 === 0
let trace: string[] = []
const happened = (what: string) => trace.push(current.minute + "' " + new Date(clock).toISOString().slice(11, 23) + ' ' + what)
const closing = (side: Side): 'bid' | 'ask' => (side === 'long' ? 'ask' : 'bid')
/** Prices and averages, as the exchange writes them. */
const six = (x: number) => Math.round(x * 1e6) / 1e6
/** When the history shows something it leaves out at first, and how far it runs behind: minutes, and now and then ten. */
const minutesOn = () => (chance(0.25) ? between(230_000, 600_000) : between(5_000, 230_000))
const amountOf = (n: number, s: Sym) => (Math.round(n / PAIRS[s].lot) * PAIRS[s].lot).toFixed(s === 'BTC' ? 5 : 2)
/** Not the stop of an order that is still waiting, nor one attached to an order at a price that never filled whole. */
const stands = (x: Stop) => !world.waiting.some(w => w.order_id === x.stop_parent_order_id) && !world.resting.some(o => o.order_id === x.stop_parent_order_id)
const linesFor = (p: Pos, kind: 'stop' | 'take') => world.stops.filter(x => x.symbol === p.symbol && x.side === closing(p.side) && x.order_type.startsWith(kind) && stands(x))
/** Of several, the one that fills first. */
const nearest = (p: Pos, xs: Stop[]): Stop | undefined => [...xs].sort((a, b) => Math.abs(PAIRS[p.symbol].mark - Number(a.stop_price)) - Math.abs(PAIRS[p.symbol].mark - Number(b.stop_price)))[0]
const stopFor = (p: Pos) => nearest(p, linesFor(p, 'stop'))
const targetFor = (p: Pos) => nearest(p, linesFor(p, 'take'))
const child = (symbol: Sym, side: Side, type: string, stopPrice: string, parent: number | null = null): Stop => ({ order_id: ++nextId, symbol, side: closing(side), price: '0', initial_amount: '0', stop_price: stopPrice, order_type: type, reduce_only: true, created_at: clock, stop_parent_order_id: parent })

/** A price as the exchange takes one: on the market's tick. */
const ticked = (price: number, s: Sym) => (Math.round(price / Number(PAIRS[s].tick)) * Number(PAIRS[s].tick)).toFixed(PAIRS[s].tick.split('.')[1]?.length ?? 0)

const made = () => world.equity - world.put
function dayNow() {
  const day = Math.floor(clock / DAY)
  if (world.today.day !== day) {
    world.today = { day, from: made(), least: 0, money: world.equity }
    seen.midnight++
  }
  return world.today
}
/** Won or lost, on the day it is. */
function earns(usd: number) {
  const d = dayNow()
  world.equity += usd
  d.least = Math.min(d.least, made() - d.from)
}
/** In or out of the account: no win and no loss. What goes out can leave the balance seconds before its history says so. */
function moves(usd: number) {
  const d = dayNow()
  world.equity += usd
  world.put += usd
  d.money = Math.min(d.money, world.put + d.from)
  world.flows.push({ amount: String(usd), balance: String(world.equity), event_type: usd > 0 ? 'deposit' : 'withdraw', created_at: clock, shows: usd > 0 ? clock : clock + between(0, 15_000) })
  happened(`you moved ${usd}`)
  tell()
}

function fillRow(orderId: number, clientId: string | null, symbol: Sym, side: string, amount: number, price: number, entry: number, pnl: number, cause = 'normal', shows = clock) {
  world.fills.push({ history_id: ++nextId, order_id: orderId, client_order_id: clientId, symbol, side, amount: amountOf(amount, symbol), price: String(price), entry_price: String(entry), fee: String(amount * price * FEE), pnl: String(pnl), cause, shows, created_at: clock })
}

function opens(o: { who: 'agent' | 'you'; symbol: Sym; side: Side; amount: number; clientId?: string | null; orderId?: number; stop?: string | null; target?: string | null; test?: number | null; way?: string | null; price?: number }) {
  // Yours fills at a price of its own, so what you add to its position moves what that cost on average.
  const off = o.who === 'you' ? between(0.0003, 0.0009) : 0.0002
  const price = o.price ?? six(PAIRS[o.symbol].mark * (o.side === 'long' ? 1 + off : 1 - off))
  happened([o.who, 'opened', o.symbol, o.side, o.amount, o.stop ? 'with a stop' : 'no stop'].join(' '))
  const orderId = o.orderId ?? ++nextId
  const fee = o.amount * price * FEE
  earns(-fee)
  // An order can fill in two pieces, and the history show the second a while after the first.
  const one = o.who === 'agent' && world.bad && chance(0.3) ? Number(amountOf(o.amount * between(0.2, 0.8), o.symbol)) : 0
  const p = world.positions.get(o.symbol)
  let [had, entry, told] = [p?.amount ?? 0, p?.entry ?? 0, clock]
  for (const [amount, shows] of one > 0 && one < o.amount ? [[one, clock], [o.amount - one, clock + minutesOn()]] : [[o.amount, clock]]) {
    if (shows > clock) seen.pieces++
    // What the position costs on average from here on: the exchange writes it on every fill that opens some.
    entry = six((entry * had + price * amount) / (had + amount))
    had += amount
    told = Math.max(told, shows)
    fillRow(orderId, o.clientId ?? null, o.symbol, o.side === 'long' ? 'open_long' : 'open_short', amount, price, entry, (-fee * amount) / o.amount, 'normal', shows)
  }
  if (p) {
    // More of the same: the exchange keeps one position, at the average price, and when it opened stays.
    p.entry = entry
    p.told = Math.max(p.told, told)
    p.amount += o.amount
    p.grewAt = clock
    p.changed = clock
  } else world.positions.set(o.symbol, { symbol: o.symbol, side: o.side, who: o.who, amount: o.amount, own: o.amount, first: o.amount, changed: clock, shown: 0, entry, cost: price, at: clock, clientId: o.clientId ?? null, order: orderId, told, due: dueFor(o.way ? (JSON.parse(o.way) as WentWith) : null, clock), noStopSince: o.who === 'agent' && !o.stop ? clock : null })
  if (o.stop) world.stops.push(child(o.symbol, o.side, 'stop_loss_market', o.stop))
  if (o.target) world.stops.push(child(o.symbol, o.side, 'take_profit_market', o.target))
  if (o.who === 'agent' && o.clientId) world.truth.set(o.clientId, { pnl: -fee, closed: false, test: o.test ?? null, how: null, at: clock, itself: false, rest: false })
  tell()
}

function closes(p: Pos, amount: number, price: number, how: Ended, o: { orderId?: number; clientId?: string | null; keep?: boolean; itself?: boolean } = {}) {
  const up = p.side === 'long' ? 1 : -1
  const move = up * (price - p.entry) * amount
  if (!stopFor(p)) world.changed.bare = clock
  happened(['closed', amount, 'of', p.who, p.symbol, p.amount, 'own', p.own, 'at', price].join(' '))
  const fee = amount * price * FEE
  earns(move - fee)
  // In two pieces now and then too, the second one shown a while after the first.
  const [orderId, one] = [o.orderId ?? ++nextId, world.bad && chance(0.2) ? Number(amountOf(amount * between(0.2, 0.8), p.symbol)) : 0]
  for (const [n, shows] of one > 0 && one < amount - PAIRS[p.symbol].lot / 2 ? [[one, clock], [amount - one, clock + minutesOn()]] : [[amount, clock]]) {
    if (shows > clock && o.itself) seen.halves++
    p.told = Math.max(p.told, shows)
    fillRow(orderId, o.clientId ?? null, p.symbol, p.side === 'long' ? 'close_long' : 'close_short', n, price, p.entry, ((move - fee) * n) / amount, 'normal', shows)
  }
  const part = Math.min(amount, p.own)
  if (p.amount > p.own + PAIRS[p.symbol].lot / 2 && part > 0) seen.shared++
  p.amount -= amount
  p.own = Math.max(0, p.own - amount)
  p.changed = p.soldAt = clock
  const t = p.clientId ? world.truth.get(p.clientId) : null
  if (t && !t.closed) t.pnl += (up * (price - p.cost) - price * FEE) * part
  const ended = { closed: true, how, at: clock, itself: Boolean(o.itself) }
  if (p.amount < PAIRS[p.symbol].lot / 2) {
    world.positions.delete(p.symbol)
    p.goneAt = clock
    if (t && !t.closed) Object.assign(t, ended)
    if (!o.keep) world.stops = world.stops.filter(x => x.symbol !== p.symbol || !stands(x))
  } else if (p.who === 'agent' && p.own < PAIRS[p.symbol].lot / 2) {
    // What's left once its part has closed is what you added: yours.
    if (t) Object.assign(t, ended, { rest: true })
    p.due = Infinity
    p.who = 'you'
    p.clientId = null
    p.leftAt = clock
    seen.left++
  }
  tell()
}

/** Its stop or its take profit fills. */
function triggers(p: Pos) {
  const [sl, tp] = [stopFor(p), targetFor(p)]
  const x = sl && tp ? (chance(world.losing) ? sl : tp) : (sl ?? tp)
  if (!x) return
  if (x === sl) seen.stops++
  const { symbol, side, who } = p
  closes(p, p.amount, Number(x.stop_price), x === sl ? 'stop' : 'target', { orderId: x.order_id, keep: world.you && chance(0.1) })
  // You go straight back in, on the same side, moments after its own closed.
  if (who === 'agent' && world.you && chance(0.3))
    setTimeout(() => {
      if (!world.you || world.positions.has(symbol)) return
      seen.reopened++
      youOpen(symbol, side)
    }, between(1_000, 90_000))
}

// ---- you, on the exchange's own app ----

function youOpen(symbol: Sym, side: Side, stop = chance(0.6)) {
  const mark = PAIRS[symbol].mark
  seen.yours++
  world.hand.push({ symbol, side, at: clock })
  const away = side === 'long' ? 0.98 : 1.02
  opens({ who: 'you', symbol, side, amount: Number(amountOf(between(12, 40) / mark, symbol)), stop: stop ? ticked(mark * away, symbol) : null })
}

function youDo() {
  const its = [...world.positions.values()].filter(p => p.who === 'agent')
  const yours = [...world.positions.values()].filter(p => p.who === 'you')
  const roll = rnd()
  if (roll < 0.4) {
    const free = SYMS.filter(s => !world.positions.has(s))
    if (free.length) youOpen(pick(free), pick(['long', 'short'] as const))
  } else if (roll < 0.75) {
    if (yours.length) {
      const p = pick(yours)
      // More of what's there, what its own part left behind too, or all of it closed.
      if (chance(0.3)) opens({ who: 'you', symbol: p.symbol, side: p.side, amount: Number(amountOf(20 / PAIRS[p.symbol].mark, p.symbol)) })
      else closes(p, p.amount, PAIRS[p.symbol].mark, 'closed', { keep: chance(0.3) })
    }
  } else if (its.length) {
    const p = pick(its)
    if (roll < 0.79) closes(p, p.amount, PAIRS[p.symbol].mark, 'closed', { keep: chance(0.3) })
    else if (roll < 0.83) {
      // Some of it only: what closes first is its own.
      const some = Number(amountOf(p.amount * between(0.2, 0.9), p.symbol))
      if (some < PAIRS[p.symbol].lot / 2 || p.amount - some < PAIRS[p.symbol].lot / 2) return
      seen.sold++
      closes(p, some, PAIRS[p.symbol].mark, 'closed')
    }
    else {
      if (roll < 0.94) {
        seen.added++
        const added = Number(amountOf(20 / PAIRS[p.symbol].mark, p.symbol))
        opens({ who: 'you', symbol: p.symbol, side: p.side, amount: added })
        // And you sell as much there a little later, now and then right at its stop's price: the size is what it was before.
        if (chance(0.5))
          setTimeout(() => {
            if (!world.you || world.positions.get(p.symbol) !== p || p.who !== 'agent' || p.amount - added < PAIRS[p.symbol].lot / 2) return
            if (Math.abs(p.amount - added - p.first) < PAIRS[p.symbol].lot / 2) seen.even++
            closes(p, added, chance(0.4) ? Number(stopFor(p)?.stop_price ?? PAIRS[p.symbol].mark) : PAIRS[p.symbol].mark, 'closed')
          }, between(1_000, 300_000))
      }
      if (roll >= 0.94 || chance(0.5)) {
        world.stops = world.stops.filter(x => !(x.symbol === p.symbol && x.order_type.startsWith('stop') && stands(x)))
        // From this moment, not from the next minute's look: you may sell its part before that, and what's left is yours then.
        p.noStopSince ??= clock
      }
    }
  }
}
const maybeYou = () => {
  if (world.you && chance(world.busy)) youDo()
}

/** Your orders that wait there: one placed now and then, with its stop; each fills, or you take it away. */
function youWait() {
  if (chance(0.03)) {
    const [symbol, side] = [pick(SYMS), pick(['long', 'short'] as const)]
    const mark = PAIRS[symbol].mark
    const w: Waiting = { order_id: ++nextId, symbol, side, amount: Number(amountOf(20 / mark, symbol)), created_at: clock }
    world.waiting.push(w)
    world.stops.push(child(symbol, side, 'stop_loss_market', ticked(mark * (side === 'long' ? 0.97 : 1.03), symbol), w.order_id))
    seen.waiting++
  }
  for (const w of [...world.waiting]) {
    const roll = rnd()
    if (roll > 0.12) continue
    const p = world.positions.get(w.symbol)
    world.waiting = world.waiting.filter(x => x !== w)
    if (roll < 0.05 || (p && p.side !== w.side)) world.stops = world.stops.filter(x => x.stop_parent_order_id !== w.order_id)
    else {
      if (p) seen.added++
      else world.hand.push({ symbol: w.symbol, side: w.side, at: clock })
      for (const x of world.stops) if (x.stop_parent_order_id === w.order_id) x.stood = clock
      opens({ who: 'you', symbol: w.symbol, side: w.side, amount: w.amount, orderId: w.order_id })
    }
  }
}

// ---- your orders at a price of yours, placed in the app ----

type AtPrice = { id: number; symbol: Sym; state: string; order_id: number | null; client_id: string; filled: number; how: string | null; said: string | null; back: string | null; back_at: number | null; done_at: number | null; price: string; stop: string; target: string | null; leverage: number; notional: number; worst_usd: number; no_target: number; at: number }
/** What the app has of one. */
const rowOf = (o: Resting) => db().prepare('SELECT * FROM live_at_price WHERE wallet = ? AND client_id = ?').get(world.wallet, o.client) as AtPrice | undefined
/** The app has it as one that waits, or may. */
const known = (o: Resting) => rowOf(o)?.done_at === null
const happens = (o: Resting, event_type: string, order_status: string) => void o.events.push({ history_id: ++nextId, order_id: o.order_id, event_type, order_status, filled_amount: amountOf(o.filled, o.symbol), created_at: clock })
/** What the part of one that still waits loses at its stop. */
const restRisk = (o: Resting) => (o.amount - o.filled) * Math.abs(o.price - Number(o.stop))
/** Nothing in the way of the app knowing and doing what it should, since then at least. */
const clearSince = (t: number) => !world.bad && world.key && world.calmSince <= t && world.keySince <= t && ![...sockets].some(s => s.quiet || s.deaf)

/** Some of one fills at its price, or all that's left of it. */
function restFills(o: Resting, share = 1) {
  const p = world.positions.get(o.symbol)
  // The price doesn't come there while you hold the other side: that would close some of it.
  if (!o.on || (p && p.side !== o.side)) return
  if (p?.who === 'agent') {
    if (known(o)) say(`your ${o.symbol} order at a price was there to fill on its trade`)
    return restEnds(o, 'force_cancel')
  }
  const { lot } = PAIRS[o.symbol]
  const left = Number(amountOf(o.amount - o.filled, o.symbol))
  const some = share >= 1 ? left : Math.min(left, Math.max(lot, Number(amountOf(o.amount * share, o.symbol))))
  o.filled = Number(amountOf(o.filled + some, o.symbol))
  o.firstAt ??= clock
  const whole = o.amount - o.filled < lot / 2
  happens(o, 'fulfill_limit', whole ? 'filled' : 'partially_filled')
  if (whole) {
    o.on = false
    o.over = clock
    for (const x of world.stops) if (x.stop_parent_order_id === o.order_id) Object.assign(x, { stop_parent_order_id: null, stood: clock })
  } else seen.restParts++
  world.went.set(o.client, { filled: true, at: clock, of: null })
  opens({ who: 'you', symbol: o.symbol, side: o.side, amount: some, clientId: o.client, orderId: o.order_id, price: o.price })
  world.positions.get(o.symbol)!.rest = o
  bareNow()
  for (const s of sockets) s.fills(world.fills[world.fills.length - 1])
}

/** It's over: cancelled, by you or by the exchange, or it ran out. */
function restEnds(o: Resting, how: 'cancel' | 'force_cancel' | 'expired') {
  if (!o.on) return
  happened(`your ${o.symbol} order at ${o.price}: ${how}, ${o.filled} of ${o.amount} filled`)
  o.on = false
  o.over = clock
  happens(o, how, 'cancelled')
  const its = world.stops.filter(x => x.stop_parent_order_id === o.order_id)
  if (!(o.filled > 0) || world.cancelled === 'gone') world.stops = world.stops.filter(x => !its.includes(x))
  else if (world.cancelled === 'frees') its.forEach(x => Object.assign(x, { stop_parent_order_id: null, stood: clock }))
  tell()
}

/** The price comes to one: it fills at once, or in parts over the next moments, and not always all of them. */
function comes(o: Resting) {
  if (chance(0.45)) return restFills(o)
  const n = pick([1, 2, 3, 4])
  for (let i = 0; i < n; i++) {
    const share = between(0.1, 0.6)
    if (i === 0) restFills(o, share)
    else setTimeout(() => restFills(o, share), between(20, 45_000))
  }
}

/** Your orders at a price, this minute: the price comes to one, the exchange cancels one itself, or one runs out. */
function theirMinute() {
  for (const o of world.resting) {
    if (!o.on) continue
    const roll = rnd()
    if (roll < 0.09) comes(o)
    else if (roll < 0.1) restEnds(o, 'force_cancel')
    else if (roll < 0.11) restEnds(o, 'expired')
  }
}

/** A position one of them opened, without a stop that works: since when, and for how long it was. */
function bareNow() {
  for (const p of world.positions.values()) {
    if (!p.rest || p.who !== 'you') continue
    if (!stopFor(p)) {
      if (p.bareSince == null) Object.assign(p, { bareSince: clock, bareClear: clearSince(clock - 60_000) })
      if (!clearSince(clock - 60_000)) p.bareClear = false
      const ms = clock - p.bareSince!
      // With nothing in the way it's there within a second, or, right as the stream connects anew, in two of the engine's rounds.
      // In bad weather its tries go wrong one in two, and so does the list that shows it filled: a dozen of them in a row don't.
      if (p.bareClear ? ms > 6_000 : world.key && world.keySince <= p.bareSince! && ms > 120_000) {
        say(`your ${p.symbol} ${p.side} from an order at a price has stood without a stop for ${Math.round(ms / 1000)} s`)
        p.bareSince = clock + DAY
      }
    } else if (p.bareSince != null) {
      if (p.bareSince <= clock) bare[p.bareClear ? 'clear' : 'rough'].push(clock - p.bareSince)
      p.bareSince = null
    }
  }
}

/** One as it reaches the exchange. */
async function rests(body: Record<string, unknown>, left: number): Promise<unknown> {
  const symbol = body.symbol as Sym
  const side = body.side === 'bid' ? ('long' as const) : ('short' as const)
  const client = String(body.client_order_id)
  const [stop, target] = [(body.stop_loss as { stop_price: string } | undefined)?.stop_price, (body.take_profit as { stop_price: string } | undefined)?.stop_price ?? null]
  // A take profit it won't have with an order: nobody has seen yet which those are.
  const how = target && chance(0.12) ? 'no-target' : world.bad ? pick(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'limited', 'refused', 'silent-in', 'silent-in', 'silent-out', 'error-in', 'error-out', 'taken-out'] as const) : 'ok'
  happened(`order at ${body.price} ${symbol} ${side} ${body.amount} ${how}`)
  if (sentOnce.has(client) && !signed.has(String(body.signature))) say(`an order at a price on ${symbol} went out twice under one id`)
  sentOnce.add(client)
  const o: Resting = { order_id: ++nextId, client, symbol, side, price: Number(body.price), amount: Number(body.amount), filled: 0, firstAt: null, created_at: clock, expires: Number(body.order_expiry), on: true, over: null, stop: stop ?? '0', target, leverage: 0, events: [] }
  const row = rowOf(o)
  if (!stop) say(`an order at a price on ${symbol} went out with no stop`)
  if (!row) say(`an order at a price on ${symbol} went out with no row of its own`)
  else {
    o.leverage = row.leverage
    withinLimits(left, { who: 'you', symbol, test_id: null, proposal_id: null, leverage: row.leverage, notional: row.notional, stop: row.stop }, o.price)
  }
  const p = world.positions.get(symbol)
  if (p?.who === 'agent') say(`your ${symbol} order at a price went where its trade is`)
  else if (p && left - p.at > 15_000 && !world.bad) say(`your ${symbol} order at a price went where you have a position`)
  if (world.resting.some(x => x.on && x.symbol === symbol && known(x) && x.client !== client)) say(`two orders at a price wait on ${symbol}`)
  if (how === 'no-target') {
    seen.restTarget++
    return answer('Invalid take profit price', 400)
  }
  if (how === 'limited') {
    world.low = Math.max(world.low, clock + between(300, 3_500))
    return answer('Rate limit exceeded', 429)
  }
  if (how === 'refused') return answer('Insufficient balance', 400)
  if (!how.endsWith('-out') || how === 'taken-out') {
    world.resting.push(o)
    seen.rested++
    if (how !== 'ok') seen.restLost++
    happens(o, 'make', 'open')
    world.stops.push(child(symbol, side, 'stop_loss_market', o.stop, o.order_id))
    if (target) world.stops.push(child(symbol, side, 'take_profit_market', target, o.order_id))
    // Taken, and thrown out again the same moment.
    if (how === 'taken-out') restEnds(o, 'force_cancel')
    // The price can be there within seconds.
    else if (chance(0.25)) setTimeout(() => comes(o), between(10, 20_000))
    tell()
  }
  if (how.startsWith('silent')) return noAnswer()
  if (how.startsWith('error')) return answer('Bad gateway', 502)
  return answer({ order_id: o.order_id })
}

/** One is cancelled. It can fill, or some of it, as the cancel gets there. */
async function unrests(body: Record<string, unknown>): Promise<unknown> {
  const o = world.resting.find(x => x.order_id === body.order_id)
  if (!o) {
    say(world.waiting.some(w => w.order_id === body.order_id) ? `cancelled the ${body.symbol} order you have waiting on the exchange’s own app` : `cancelled a ${body.symbol} order that was never there`)
    return answer('Order not found', 400)
  }
  const row = rowOf(o)
  if (row && !row.back && row.how !== 'failed') say(`cancelled your ${o.symbol} order at a price, and nobody had taken it back`)
  if (o.on && chance(0.15)) {
    seen.restCrossed++
    restFills(o, chance(0.5) ? 1 : between(0.2, 0.8))
  }
  const how = world.bad ? pick(['ok', 'ok', 'ok', 'ok', 'ok', 'limited', 'silent-in', 'silent-out', 'error-in', 'error-out'] as const) : 'ok'
  happened(`cancel of the order at ${o.price} ${o.symbol} ${how}`)
  if (how === 'limited') {
    world.low = Math.max(world.low, clock + between(300, 3_500))
    return answer('Rate limit exceeded', 429)
  }
  const there = o.on
  if (how === 'ok' || how.endsWith('-in')) restEnds(o, 'cancel')
  if (how.startsWith('silent')) return noAnswer()
  if (how.startsWith('error')) return answer('Bad gateway', 502)
  return there ? answer({}) : answer('Order not found', 400)
}

/** One as a list shows it that was made then: how far it had filled, or null when it didn't wait there. */
function restAsOf(o: Resting, t: number): { filled: string } | null {
  const last = o.events.filter(e => e.created_at <= t).at(-1)
  return last && (last.order_status === 'open' || last.order_status === 'partially_filled') ? { filled: last.filled_amount } : null
}

// ---- its live stream ----

const sockets = new Set<Socket>()
class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  account: string | null = null
  /** Says nothing more and never closes; or answers pings but stopped saying what changed. */
  quiet = false
  deaf = false
  constructor() {
    sockets.add(this)
    if (world.bad && chance(0.1)) return
    setTimeout(() => {
      if (this.readyState) return
      this.readyState = 1
      this.onopen?.()
    }, 80)
  }
  send(text: string) {
    const m = JSON.parse(text) as { method: string; params?: { source: string; account?: string } }
    if (m.method === 'ping') return void setTimeout(() => this.say({ channel: 'pong' }), 30)
    if (!m.params?.account) return
    this.account = m.params.account
    const { source } = m.params
    setTimeout(() => (source === 'account_positions' ? this.positions() : source === 'account_info' ? this.info() : null), 60)
  }
  close() {
    this.readyState = 3
    sockets.delete(this)
    this.onclose?.()
  }
  say(m: unknown) {
    if (this.readyState === 1 && !this.quiet) this.onmessage?.({ data: JSON.stringify(m) })
  }
  positions() {
    if (this.account !== world.wallet || this.deaf) return
    this.say({ channel: 'account_positions', li: world.li, data: [...world.positions.values()].map(p => ({ s: p.symbol, d: p.side === 'long' ? 'bid' : 'ask', a: amountOf(p.amount, p.symbol), p: String(p.entry), m: '0', f: '0', i: false, l: null, t: clock, I: `${p.symbol}-${p.at}` })) })
  }
  fills(x: Fill) {
    if (this.account !== world.wallet || this.deaf) return
    this.say({ channel: 'account_trades', data: [{ h: x.history_id, i: x.order_id, s: x.symbol, ts: x.side, a: x.amount, p: x.price, o: x.entry_price, f: x.fee, n: x.pnl, tc: x.cause, t: x.created_at }] })
  }
  info() {
    if (this.account !== world.wallet || this.deaf) return
    const e = String(world.equity)
    this.say({ channel: 'account_info', data: { ae: e, as: e, aw: e, b: e, pc: world.positions.size, oc: 0, sc: world.stops.length, t: clock } })
  }
}
/** Something changed on the account: the stream says so. */
function tell() {
  world.li++
  bareNow()
  for (const s of sockets) {
    s.positions()
    s.info()
  }
}
;(globalThis as unknown as { WebSocket: unknown }).WebSocket = Socket

// ---- its answers, and what goes wrong with them ----

const answer = (data: unknown, status = 200) => {
  const left = clock < world.low ? 4 : 90
  const body = JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status })
  return { ok: status === 200, status, headers: { get: (k: string) => (k === 'ratelimit' ? `"credits";r=${left * 10};t=${Math.max(1, Math.ceil(((clock < world.low ? world.low : clock + 30_000) - clock) / 1000))}` : null) }, text: async () => body, json: async () => JSON.parse(body) }
}
const plain = (data: unknown) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(data), json: async () => data })
async function noAnswer(): Promise<never> {
  await sleep(12_000)
  throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
}
const NOT_THERE = Symbol()
/** What goes wrong with one read, or NOT_THERE when nothing does. */
async function fault(): Promise<unknown> {
  if (!world.bad) return NOT_THERE
  if (chance(0.03)) return noAnswer()
  if (chance(0.03)) return answer('Internal error', 503)
  if (chance(0.02)) {
    world.low = clock + between(5_000, 40_000)
    return answer('Rate limit exceeded', 429)
  }
  return NOT_THERE
}
/** The lists whose last answer was wrongly empty: one now and then, never twice running for the same list. */
let emptied = new Set<string>()
function listed(name: string, rows: unknown[]) {
  if (world.bad && chance(0.03)) return answer(null)
  if (world.bad && !emptied.has(name) && chance(0.03)) {
    emptied.add(name)
    return answer([])
  }
  emptied.delete(name)
  return answer(rows)
}

async function read(url: string): Promise<unknown> {
  maybeYou()
  if (url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) return plain(Object.fromEntries(SYMS.filter(s => url.includes(PAIRS[s].id)).map(s => [PAIRS[s].id, { usd: PAIRS[s].mark }])))
  if (!url.includes('pacifica')) throw new Error(`blocked GET ${url}`)
  const f = await fault()
  if (f !== NOT_THERE) return f
  const q = new URL(url).searchParams
  if (url.includes('/info/prices')) return answer(SYMS.map(s => ({ symbol: s, mark: String(PAIRS[s].mark), mid: String(PAIRS[s].mark), oracle: String(PAIRS[s].mark), funding: '0', open_interest: '1', volume_24h: '5000000', yesterday_price: String(PAIRS[s].mark), timestamp: clock })))
  if (/\/info(\?|$)/.test(url)) return answer(SYMS.map(s => ({ symbol: s, instrument_type: 'perpetual', max_leverage: PAIRS[s].max, min_order_size: '10', tick_size: PAIRS[s].tick, lot_size: String(PAIRS[s].lot), funding_rate: '0' })))
  if (/\/kline(\/mark)?\?/.test(url)) return answer(klineReply(uptrend(PAIRS[q.get('symbol') as Sym].mark, clock).map(k => ({ ...k, v: heavy(k.t) ? 20 : 1 })), url))
  // One order's own history names no account.
  if (url.includes('/orders/history_by_id?')) {
    const late = world.bad && chance(0.3) ? between(500, 8_000) : 0
    return listed('events', (world.resting.find(o => o.order_id === Number(q.get('order_id')))?.events ?? []).filter(e => e.created_at <= clock - late).reverse())
  }
  if (q.get('account') !== world.wallet) return answer([])
  if (url.includes('/account/settings')) return answer({ margin_settings: [] })
  if (url.includes('/account/balance/history')) return listed('flows', world.flows.filter(x => Number(x.shows) <= clock).map(({ shows: _, ...x }) => x).reverse())
  if (url.includes('/account?')) worth = [...worth.filter(x => clock - x.at < 60_000), { at: clock, made: made() }]
  if (url.includes('/account?')) return answer({ balance: String(world.equity), account_equity: String(world.equity), available_to_spend: String(world.equity), available_to_withdraw: String(world.equity), taker_fee: String(FEE), positions_count: world.positions.size, orders_count: world.resting.filter(o => o.on).length + world.waiting.length, stop_orders_count: world.stops.length })
  if (url.includes('/portfolio?')) return listed('points', world.points.filter(x => Number(x.timestamp) <= clock - world.pointsLate && Number(x.timestamp) >= Number(q.get('start_time') ?? 0)))
  if (url.includes('/positions?')) {
    read.positionsAt = clock
    if (world.bad && !world.blind && world.positions.size && chance(0.08)) {
      world.blind = { symbol: pick([...world.positions.keys()]), until: clock + between(1_000, 30_000) }
      seen.blind++
    }
    if (world.blind && clock >= world.blind.until) world.blind = null
    const shown = [...world.positions.values()].filter(p => p.symbol !== world.blind?.symbol)
    for (const p of shown) p.shown = clock
    return listed('positions', shown.map(p => ({ symbol: p.symbol, side: p.side === 'long' ? 'bid' : 'ask', amount: amountOf(p.amount, p.symbol), entry_price: String(p.entry), margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: p.at })))
  }
  if (url.includes('/orders?')) {
    // You open one right after its positions were read: the orders already show your stop.
    const free = SYMS.filter(s => !world.positions.has(s))
    if (world.you && free.length && clock - read.positionsAt < 400 && chance(0.04)) {
      seen.between++
      youOpen(pick(free), 'long', true)
    }
  }
  // A new stop can take a moment to show.
  if (url.includes('/orders?')) {
    read.ordersAt = clock
    const resting = world.resting.flatMap(o => {
      const is = restAsOf(o, clock - (world.bad && chance(0.3) ? 4_000 : 0))
      return is ? [{ order_id: o.order_id, client_order_id: o.client, symbol: o.symbol, side: o.side === 'long' ? 'bid' : 'ask', price: String(o.price), initial_amount: String(o.amount), filled_amount: is.filled, cancelled_amount: '0', stop_price: null, order_type: 'limit', reduce_only: false, created_at: o.created_at, stop_parent_order_id: null, order_expiry: o.expires }] : []
    })
    const limits = world.waiting.map(w => ({ order_id: w.order_id, symbol: w.symbol, side: w.side === 'long' ? 'bid' : 'ask', price: String(PAIRS[w.symbol].mark * 0.99), initial_amount: String(w.amount), stop_price: null, order_type: 'limit', reduce_only: false, created_at: w.created_at, stop_parent_order_id: null }))
    return listed('orders', [...resting, ...limits, ...world.stops.filter(x => x.created_at <= clock - (world.bad && chance(0.3) ? 4_000 : 0))])
  }
  if (url.includes('/orders/history?')) {
    const shown = world.resting.filter(o => o.created_at <= clock - world.late).reverse()
    return listed('history', shown.map(o => ({ order_id: o.order_id, client_order_id: o.client, symbol: o.symbol, side: o.side === 'long' ? 'bid' : 'ask', initial_price: String(o.price), average_filled_price: o.filled ? String(o.price) : null, amount: String(o.amount), filled_amount: String(o.filled), order_status: o.events.at(-1)!.order_status, order_type: 'limit', stop_price: null, stop_parent_order_id: null, reduce_only: false, created_at: o.created_at, updated_at: o.events.at(-1)!.created_at })))
  }
  if (url.includes('/trades/history?')) {
    const [from, to] = [Number(q.get('start_time') ?? 0), Number(q.get('end_time') ?? Infinity)]
    return listed(`fills ${q.get('symbol')}`, world.fills.filter(x => x.symbol === q.get('symbol') && x.created_at >= from && x.created_at < to && x.created_at <= clock - world.late && x.shows <= clock).map(({ shows: _, ...x }) => x).reverse())
  }
  throw new Error(`blocked GET ${url}`)
}

read.positionsAt = 0
read.ordersAt = 0

/** You change your mind as an order goes out: you lower your limits, or stop it. */
function changesMind() {
  if (!world.you) return
  const testing = runningTest(world.wallet) != null
  const { status } = db().prepare('SELECT status FROM live_accounts WHERE wallet = ?').get(world.wallet) as { status: string }
  if (chance(0.5) || (!testing && status !== 'auto')) {
    real.setMyLimits(world.wallet, { riskPct: 0.02, maxLeverage: 2, dailyPct: 0.05 })
    world.changed.limits = clock
    seen.limits++
    return
  }
  seen.stopped++
  world.changed.stopped = clock
  if (testing) return void real.stopTest(world.wallet)
  real.setAgentMode(world.wallet, 'off')
  setTimeout(() => world.key && db().prepare("UPDATE live_accounts SET status = 'auto', unlocked_at = ? WHERE wallet = ? AND bound_at IS NOT NULL").run(now(), world.wallet), between(5_000, 200_000))
}

/**
 * One opening order as it reaches the exchange, against your limits, your day stop and what you stopped, as they were
 * when it left (`left`): what you changed after that can't reach it any more.
 */
function withinLimits(left: number, o: { who: 'you' | 'agent'; symbol: Sym; test_id: number | null; proposal_id: number | null; leverage: number; notional: number; stop: string | null }, mark: number = PAIRS[o.symbol].mark) {
  const r = db().prepare('SELECT status, mine, day, day_start_equity FROM live_accounts WHERE wallet = ?').get(world.wallet) as { status: string; mine: string | null; day: number | null; day_start_equity: number | null }
  const [its, d] = [`${o.who === 'you' ? 'your' : 'its'} ${o.symbol} order`, dayNow()]
  if (o.who === 'agent' && !o.proposal_id && world.changed.stopped < left) {
    if (o.test_id != null ? runningTest(world.wallet)?.id !== o.test_id : r.status !== 'auto') say(`${its} went out after you stopped it`)
  }
  if (r.day !== d.day || r.day_start_equity == null || world.changed.limits >= left) return
  const mine = myLimitsNow(r.mine, d.day)
  const worst = o.notional * (Math.abs(mark - Number(o.stop ?? 0)) / mark + 2 * FEE)
  if (o.leverage > mine.maxLeverage) say(`${its} went out at ${o.leverage}×, past your ${mine.maxLeverage}×`)
  if (worst > mine.riskPct * world.equity * 1.1 + 0.05) say(`${its} could lose ${worst.toFixed(2)}, past your ${mine.riskPct * 100}% of ${world.equity.toFixed(2)}`)
  const stop = Math.min(o.who === 'agent' ? 10 : Infinity, mine.dailyPct * (world.put + d.from))
  // What you lose on another market between that look and this order is something nobody can know yet.
  const day = Math.max(made(), ...worth.filter(x => left - x.at < 30_000).map(x => x.made)) - d.from
  // Every other open trade at its stop too: the app's own as soon as they're there, one you opened by hand once it had time to show.
  const others = [...world.positions.values()].filter(p => p.symbol !== o.symbol && (p.clientId != null || left - p.at > 30_000))
  if (others.some(p => p.clientId != null && left - p.at < 30_000)) seen.two++
  // What you added to one a moment ago can't be in what it read.
  if (others.some(p => left - (p.grewAt ?? 0) < 30_000)) return
  const atStops = others.reduce((s, p) => s + p.amount * (stopFor(p) ? Math.abs(PAIRS[p.symbol].mark - Number(stopFor(p)!.stop_price)) : 0), 0)
  // And your orders that wait at a price, as if each had filled.
  const waits = world.resting.filter(x => x.on && x.symbol !== o.symbol && x.created_at < left && known(x)).reduce((s, x) => s + restRisk(x), 0)
  if (day - atStops - waits - worst < -stop - 1) say(`${its} went out with the day at ${day.toFixed(2)}, ${atStops.toFixed(2)} at risk in other trades, ${waits.toFixed(2)} in orders that wait and ${worst.toFixed(2)} in it, past the day stop of ${stop.toFixed(2)}`)
}

/** Your trade's stop further away, as it reaches the exchange: inside your limit a trade and your day stop, as they were when it left. */
function movedAway(left: number, p: Pos, to: number) {
  const r = db().prepare('SELECT mine, day, day_start_equity FROM live_accounts WHERE wallet = ?').get(world.wallet) as { mine: string | null; day: number | null; day_start_equity: number | null }
  const d = dayNow()
  // One that grew meanwhile, by an order of yours filling there, is more than it was checked for.
  if (r.day !== d.day || r.day_start_equity == null || world.changed.limits >= left || (p.grewAt ?? 0) > left - 4_000) return
  const mine = myLimitsNow(r.mine, d.day)
  const worst = Math.max(0, (p.side === 'long' ? 1 : -1) * (p.entry - to)) * p.amount + 2 * FEE * p.amount * p.entry
  if (worst > mine.riskPct * world.equity * 1.1 + 0.05) say(`the stop of your ${p.symbol} ${p.side} moved to where it loses ${worst.toFixed(2)}, past your ${mine.riskPct * 100}% of ${world.equity.toFixed(2)}`)
  const others = [...world.positions.values()].filter(x => x !== p && (x.clientId != null || left - x.at > 30_000))
  const atStops = others.reduce((s, x) => s + x.amount * (stopFor(x) ? Math.abs(PAIRS[x.symbol].mark - Number(stopFor(x)!.stop_price)) : 0), 0) + p.amount * Math.abs(PAIRS[p.symbol].mark - to)
  const [day, stop] = [made() - d.from, mine.dailyPct * (world.put + d.from)]
  if (day - atStops < -stop - 1) say(`the stop of your ${p.symbol} ${p.side} moved away with the day at ${day.toFixed(2)} and ${atStops.toFixed(2)} at risk, past the day stop of ${stop.toFixed(2)}`)
}

/** A stop or a take profit for a whole position, as the exchange takes it. */
async function setsLines(body: Record<string, unknown>, left: number): Promise<unknown> {
  const symbol = body.symbol as Sym
  const p = world.positions.get(symbol)
  const how = world.bad ? pick(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'limited', 'refused', 'silent-in', 'silent-out', 'error-in', 'error-out'] as const) : 'ok'
  const to = { stop: (body.stop_loss as { stop_price: string } | undefined)?.stop_price, take: (body.take_profit as { stop_price: string } | undefined)?.stop_price }
  movedAt = clock
  happened(['lines', symbol, body.side, 'stop', to.stop ?? '-', 'take profit', to.take ?? '-', how, world.sets].join(' '))
  if (how === 'limited') {
    world.low = Math.max(world.low, clock + between(300, 3_500))
    return answer('Rate limit exceeded', 429)
  }
  if (how === 'refused') return answer('Invalid stop price', 400)
  if (how === 'ok' || how.endsWith('-in')) {
    if (!p || closing(p.side) !== body.side) return answer('Position not found', 400)
    if (p.who === 'agent') say(`a line of its own ${symbol} trade moved`)
    // Not one you're moving: it goes on what filled of your order at a price, where that order has it, or where you moved it since.
    if (!db().prepare("SELECT 1 FROM live_moves WHERE wallet = ? AND symbol = ? AND state = 'sending'").get(world.wallet, symbol)) {
      seen.restLines++
      const moved = (part: 'stop' | 'target') => (db().prepare("SELECT price FROM live_moves WHERE wallet = ? AND symbol = ? AND part = ? AND state = 'sent' AND at >= ? ORDER BY id DESC LIMIT 1").get(world.wallet, symbol, part, Math.floor((p.rest?.firstAt ?? 0) / 1000)) as { price: string } | undefined)?.price
      if (!p.rest) say(`lines went on a ${symbol} position that no order at a price opened`)
      else if (to.stop !== (moved('stop') ?? p.rest.stop) || (to.take && to.take !== (moved('target') ?? rowOf(p.rest)?.target))) say(`a ${symbol} position from your order at a price got the lines ${to.stop} and ${to.take}, not its own`)
    }
    const was = stopFor(p)
    if (!was) world.changed.bare = clock
    if (to.stop && was && Math.abs(PAIRS[symbol].mark - Number(to.stop)) > Math.abs(PAIRS[symbol].mark - Number(was.stop_price)) + 1e-9) {
      seen.further++
      movedAway(left, p, Number(to.stop))
    }
    for (const kind of ['stop', 'take'] as const) {
      const price = to[kind]
      if (!price) continue
      const old = linesFor(p, kind)
      if (world.sets === 'edits' && old.length) old.forEach(x => (x.stop_price = price))
      else {
        if (world.sets !== 'adds') world.stops = world.stops.filter(x => !old.includes(x))
        world.stops.push(child(symbol, p.side, kind === 'stop' ? 'stop_loss_market' : 'take_profit_market', price))
      }
    }
    bareNow()
  }
  if (how.startsWith('silent')) return noAnswer()
  if (how.startsWith('error')) return answer('Bad gateway', 502)
  return answer({})
}

const sentOnce = new Set<string>()
/** Sent once already: turned away by a full window, the same signed request goes again. */
let signed = new Set<string>()
async function write(url: string, body: Record<string, unknown>, left: number): Promise<unknown> {
  if (url.endsWith('/agent/bind')) return answer({})
  if (!world.key && world.changed.key < left && !signed.has(String(body.signature))) say('it signed with a key you had taken back')
  signed.add(String(body.signature))
  if (url.endsWith('/account/leverage')) {
    maybeYou()
    if (chance(0.05)) changesMind()
    const f = await fault()
    return f === NOT_THERE ? answer({}) : f
  }
  if (url.endsWith('/orders/stop/cancel')) {
    const x = world.stops.find(o => o.order_id === body.order_id)
    const p = x && world.positions.get(x.symbol)
    if (x && !stands(x) && !world.resting.some(o => !o.on && o.order_id === x.stop_parent_order_id)) say(`cancelled the stop of the ${x.symbol} order you have waiting`)
    else if (x && p && closing(p.side) === x.side && (x.created_at >= p.at - 1_000 || x.stop_parent_order_id != null)) {
      // Only an old one of yours, beside the new one it was moved to.
      const kind = x.order_type.startsWith('stop') ? 'stop' : 'take'
      const moving = db().prepare("SELECT 1 FROM live_moves WHERE wallet = ? AND symbol = ? AND state = 'sending'").get(world.wallet, x.symbol)
      if (p.who === 'agent' || !moving || !linesFor(p, kind).some(o => o !== x && o.created_at >= x.created_at)) say(`cancelled the ${kind === 'stop' ? 'stop' : 'take profit'} of an open ${p.symbol} ${p.side}`)
    }
    if (world.bad && chance(0.05)) return answer('Order not found', 400)
    world.stops = world.stops.filter(o => o !== x)
    return answer({})
  }
  if (url.endsWith('/positions/tpsl')) return setsLines(body, left)
  if (url.endsWith('/orders/create')) return rests(body, left)
  if (url.endsWith('/orders/cancel')) return unrests(body)
  if (!url.endsWith('/orders/create_market')) throw new Error(`blocked POST ${url}`)
  const symbol = body.symbol as Sym
  const p = world.positions.get(symbol)
  const amount = Number(body.amount)
  const orderId = ++nextId
  const id = String(body.client_order_id)
  if (sentOnce.has(id)) seen.again++
  sentOnce.add(id)
  // How it goes: refused, or no answer (with the order through, or not), or taken and never filled, or through.
  const how = world.bad ? pick(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'limited', 'limited', 'refused', 'silent-in', 'silent-out', 'error-in', 'error-out', 'taken-out', 'part'] as const) : 'ok'
  const goes = how === 'ok' || how === 'part' || how.endsWith('-in')
  happened(['order', symbol, body.side, body.amount, body.reduce_only ? 'reduce only' : 'open', how].join(' '))
  if (body.reduce_only) {
    world.went.set(id, { filled: false, at: clock, of: p ?? null })
    const row = db().prepare("SELECT who, close_reason FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 1 AND state = 'sending' ORDER BY id DESC LIMIT 1").get(world.wallet, symbol) as { who: string; close_reason: string | null } | undefined
    if (!row) say(`a close of ${symbol} went out with no row of its own`)
    const ruled = row?.close_reason === 'rule'
    if (row?.who === 'agent') {
      seen[ruled ? 'ruled' : 'nostop']++
      if (ruled && p?.who === 'agent' && left < p.due) say(`closed its ${symbol} trade by its rule ${((p.due - left) / 60_000).toFixed(1)} minutes before that came true`)
      // One that came after it last looked at the orders, or just before, it can't have seen.
      if (!ruled && p?.who === 'agent' && linesFor(p, 'stop').some(x => (x.stood ?? x.created_at) <= read.ordersAt - 4_000)) say(`closed its ${symbol} trade for want of a stop, with its stop in place`)
      if (p && (p.who !== 'agent' || amount > p.own + PAIRS[symbol].lot / 2)) {
        // With no stop there for five minutes, and a history that doesn't show all that happened: the most that can still be
        // its own, by what it does show and by how many are left.
        const all = world.fills.filter(x => x.symbol === symbol && x.created_at >= p.at)
        const there = all.filter(x => x.created_at <= left - world.late && x.shows <= left)
        const total = (xs: Fill[]) => xs.reduce((s, x) => s + Number(x.amount), 0)
        const [open, closed] = [there.filter(x => x.side.startsWith('open')), total(there.filter(x => x.side.startsWith('close')))]
        const most = Math.min(p.amount, total(open.filter(x => x.order_id === p.order)) - closed - Math.max(0, total(open) - closed - p.amount))
        // You closed some of it while its order was on its way, or being put together: the list it goes by is from before
        // that, a quarter of a second old at most, whoever has read another one since.
        if ((p.soldAt ?? 0) > Math.min(p.shown, left - 250)) seen.crossed++
        // Its order was taken and never filled, you placed as much there yourself seconds later, and the history shows nothing
        // of that yet: nobody can tell yours from its own.
        else if (p.who === 'you' && world.empty?.symbol === symbol && world.empty.amount === amount && p.at - world.empty.at <= 21_000 && !there.length) seen.guessed++
        else if (!ruled && there.length < all.length && left - (p.noStopSince ?? left) >= 240_000 && amount <= most + PAIRS[symbol].lot / 2) seen.guessed++
        else say(p.who !== 'agent' ? `closed your ${symbol} ${p.side}` : `closed ${amount} ${symbol} of the ${p.own} it opened`)
      }
    }
    if (goes) {
      if (!p || closing(p.side) !== body.side) return answer('No position to reduce', 400)
      const most = Math.min(amount, p.amount)
      closes(p, how === 'part' ? Math.max(PAIRS[symbol].lot, Number(amountOf(most / 2, symbol))) : most, PAIRS[symbol].mark, row?.who === 'you' ? 'you' : ruled ? 'rule' : 'closed', { orderId, clientId: id, itself: row?.who === 'agent' })
      world.went.get(id)!.filled = true
      if (world.bad && world.positions.has(symbol) && chance(0.6)) world.late = Math.max(world.late, between(60_000, chance(0.3) ? 600_000 : 230_000))
    }
    if (how === 'part' || how === 'taken-out') seen.unclosed++
  } else {
    const row = db().prepare('SELECT who, symbol, test_id, proposal_id, leverage, notional, stop, leave_by FROM live_orders WHERE client_id = ? AND wallet = ?').get(id, world.wallet) as (Parameters<typeof withinLimits>[1] & { leave_by: string | null }) | undefined
    if (!row) say(`a ${symbol} order went out with no row of its own`)
    else withinLimits(left, row)
    if (row?.who === 'you') world.went.set(id, { filled: false, at: clock, of: null })
    if (world.resting.some(o => o.on && o.symbol === symbol && known(o))) say(`${row?.who === 'you' ? 'your' : 'its'} ${symbol} order went where one of yours waits at a price`)
    // The list of your orders isn't wrong when the weather is good: it saw this one before it went.
    if (row?.who === 'agent' && !world.bad && world.waiting.some(w => w.symbol === symbol && clock - w.created_at > 90_000)) say(`its ${symbol} order went where one of yours is waiting`)
    const stopLoss = (body.stop_loss as { stop_price: string } | undefined)?.stop_price ?? null
    if (row?.who === 'agent') {
      seen.placed++
      if (!stopLoss) say(`a ${symbol} order went out with no stop`)
      if (onChart(current.seed) && !row.proposal_id) {
        // Where its candles say, half a percent away or more and three at most, give or take what price did on the way here.
        const away = 1 - Number(stopLoss) / PAIRS[symbol].mark
        if (away < 0.0025 || away > 0.0345) say(`a ${symbol} order went out with its stop ${(away * 100).toFixed(2)}% away`)
        if (Math.abs(away - 0.03) > 0.002) seen.byChart++
      }
      if (goalOnChart(current.seed) && !row.proposal_id) {
        const goal = (body.take_profit as { stop_price: string } | undefined)?.stop_price
        const far = Number(goal) / PAIRS[symbol].mark - 1
        if (!goal || far < 0.005 || far > 0.0645) say(`a ${symbol} order went out with its take profit ${goal ? `${(far * 100).toFixed(2)}% away` : 'nowhere'}`)
        if (Math.abs(far - 0.06) > 0.002) seen.byGoal++
      }
      const { from, ...way } = (row.leave_by ? JSON.parse(row.leave_by) : {}) as WentWith
      if (world.ways.length ? !world.ways.includes(JSON.stringify(way)) : row.leave_by != null) say(`a ${symbol} order went out with ${row.leave_by ?? 'no way out'}, and its rules had ${world.ways.join(' or ') || 'none'}`)
      if (row.leave_by) {
        // It counts from the candle its setup was on: the last one closed as it looked, and a question stands ten minutes.
        if (from == null || from % QUARTER || from > left || left - from > QUARTER + (row.proposal_id ? 13 : 3) * 60_000) say(`a ${symbol} order went out counting from ${from == null ? 'nothing' : `${((left - from) / 60_000).toFixed(1)} minutes before`}`)
        // What closes it came true before it went: it would only close again.
        const due = dueFor({ ...way, from }, left)
        if (!world.bad && left - world.calmSince > 3 * 60_000 && left - due > 45_000) say(`a ${symbol} order went out ${((left - due) / 60_000).toFixed(1)} minutes after what closes it came true`)
      }
      // A yes of yours goes whenever you say it.
      if (!row.proposal_id)
        for (const [its, t] of world.truth) {
          if (!t.closed || t.pnl > -0.006 || t.at < left - world.wait.min * 60_000 + 2_000) continue
          if (t.how === 'rule' && !world.wait.any && world.ways.length) seen.wentOn++
          // One it closed itself it knows of from then on. One the exchange or you closed it sees as it looks at what's open,
          // right before an order goes, whatever the weather; with yours still in there, at its next look, and in bad weather
          // that can take longer. One it had put down as never gone through, because no fill showed, it learns of later.
          else if (t.itself || (t.rest ? !world.bad && left - world.calmSince > 3 * 60_000 && t.at < left - 90_000 : t.at < left - 5_000 && (db().prepare('SELECT state FROM live_orders WHERE client_id = ?').get(its) as { state: string } | undefined)?.state !== 'failed')) say(`a ${symbol} order went out ${((left - t.at) / 60_000).toFixed(1)} minutes after a loss (${t.how}), with a wait of ${world.wait.min}`)
        }
      // One you opened in the second before it lands can't be seen by any read: here the exchange turns the order away.
      if (p && clock - p.at < 1_000) seen.race++
      else if (p) say(`its ${symbol} order landed on ${p.who === 'you' ? 'yours' : 'its own'}`)
      if (row.test_id != null && [...world.positions.values()].some(x => x.who === 'agent')) say('a live test had two trades open')
    } else if (p?.who === 'agent') say(`your ${symbol} order landed on its trade`)
    if (goes && !p) {
      const part = how === 'part' ? Number(amountOf(amount / 2, symbol)) : amount
      if (how === 'part') seen.partial++
      if (how.endsWith('-in') && row?.who === 'agent') seen.unanswered++
      if (row?.who === 'you') world.went.get(id)!.filled = true
      opens({ who: row?.who ?? 'you', symbol, side: body.side === 'bid' ? 'long' : 'short', amount: part, clientId: id, orderId, way: row?.leave_by, stop: world.bad && chance(0.08) ? null : stopLoss, target: (body.take_profit as { stop_price: string } | undefined)?.stop_price ?? null, test: row?.test_id ?? null })
      if (how === 'part') world.positions.get(symbol)!.short = true
      // Its stop fills the moment it opens, now and then.
      if (chance(0.03)) setTimeout(() => world.positions.get(symbol)?.clientId === id && triggers(world.positions.get(symbol)!), between(100, 3_000))
    }
  }
  if (how.endsWith('-out') && !body.reduce_only) {
    seen.neverFilled++
    if (how === 'taken-out' && (db().prepare('SELECT who FROM live_orders WHERE client_id = ?').get(id) as { who: string } | undefined)?.who === 'agent') world.empty = { symbol, amount, at: clock }
    // You see nothing happen, and place the same trade yourself.
    if (world.you && chance(0.5)) setTimeout(() => world.you && !world.positions.has(symbol) && youOpen(symbol, body.side === 'bid' ? 'long' : 'short'), between(500, 60_000))
  }
  if (how === 'limited') {
    // Often the window clears within seconds, and the same signed order goes again.
    world.low = Math.max(world.low, clock + between(300, 3_500))
    if (chance(0.4)) setTimeout(changesMind, between(50, 400))
    return answer('Rate limit exceeded', 429)
  }
  if (how === 'refused') return answer('Insufficient balance', 400)
  if (how.startsWith('silent')) return noAnswer()
  if (how.startsWith('error')) return answer('Bad gateway', 502)
  return answer({ order_id: orderId })
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const left = clock
  await sleep(between(20, 250))
  return (init?.method ?? 'GET').toUpperCase() === 'GET' ? read(url) : write(url, JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>, left)
}) as unknown as typeof fetch

// The fills it hears on the stream would have it learn from them, which is another file's subject.
;(globalThis as unknown as { __streamFills: boolean }).__streamFills = true
const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const real = await import('../lib/live/real')
const engine = await import('../lib/live/closes')
const table = await import('../lib/live/atprice')
const atPriceWatch = await import('../lib/live/atpricewatch')
const { runningTest } = await import('../lib/live/livetestof')
const { myLimitsNow } = await import('../lib/live/limits')
const { verdictDeps } = await import('../lib/agent/verdict')
const { budgetNow, resetBudget, withPriority } = await import('../lib/markets/pacbudget')
const { forgetHistory } = await import('../lib/markets/history')
const { forgetCharts } = await import('../lib/markets/charts')
const { forgetLastGood } = await import('../lib/markets/lastgood')
const { forgetSpotPrices } = await import('../lib/coingecko')

verdictDeps.callTrade = async () => {
  await sleep(between(1_000, 15_000))
  maybeYou()
  if (world.bad && chance(0.08)) throw new Error('Claude is overloaded')
  // In the calm at the end it says yes: a no keeps a market quiet for an hour, and by then it has to have traded.
  return { take: !world.you || !chance(0.1), why: 'The trend is up and the dip held.' }
}
const logged = new Map<string, number>()
console.error = (...a: unknown[]) => {
  const k = a.map(String).join(' ')
  logged.set(k, (logged.get(k) ?? 0) + 1)
}

/**
 * What a session still has under way ends before the next one takes the clock: the app shares some requests between all who
 * ask (the list of markets, the prices), and one that lost its timer would never end for any of them.
 */
async function windUp() {
  timers = timers.filter(t => t.every == null)
  await pass(5 * 60_000)
  timers = []
  await turns(50)
}

/** One run. Returns what broke its rules. */
async function run(seed: number): Promise<string[]> {
  dice = seed * 7_919
  wrong = []
  worth = []
  current.seed = seed
  current.minute = 0
  timers = []
  signed = new Set()
  emptied = new Set()
  sockets.clear()
  Object.assign((globalThis as unknown as { __pacStream: { accounts: Map<string, unknown>; prices: object; sweep: unknown } }).__pacStream, { accounts: new Map(), sweep: null })
  Object.assign((globalThis as unknown as { __pacStream: { prices: object } }).__pacStream.prices, { ws: null, open: false, retry: null, ping: null, retries: 0 })
  resetBudget()
  // Nor does it find the markets as the one before read them: alone it wouldn't, and an alarm has to come again alone.
  for (const forget of [forgetHistory, forgetCharts, forgetLastGood, forgetSpotPrices]) forget()
  for (const { name } of db().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'pac_%'").all() as { name: string }[]) db().exec(`DELETE FROM ${name}`)
  // Another account's orders at a price are not this one's to look after. (Looking for some makes the table.)
  table.toFollow(0)
  db().prepare('DELETE FROM live_at_price').run()
  atPriceWatch.forgetWatch()
  clock = dayOf(seed)
  // Half of them go across midnight.
  if (chance(0.5)) clock -= Math.round(between(10, 110)) * 60_000
  const quarterHour = 15 * 60_000
  const lastPoint = Math.floor(clock / quarterHour) * quarterHour
  const k = nacl.sign.keyPair()
  const wallet = bs58.encode(k.publicKey)
  world = {
    wallet,
    equity: 60,
    put: 60,
    flows: [{ amount: '60', balance: '60', event_type: 'deposit', created_at: clock - 5 * 3_600_000, shows: 0 }],
    points: [3, 2, 1, 0].map(n => ({ account_equity: '60', pnl: '0', timestamp: lastPoint - n * quarterHour })),
    positions: new Map(),
    stops: [],
    waiting: [],
    resting: [],
    cancelled: pick(['gone', 'stays', 'frees'] as const),
    atPrice: chance(0.35) ? 0.6 : 0.14,
    fills: [],
    truth: new Map(),
    went: new Map(),
    empty: null,
    hand: [],
    today: { day: Math.floor(clock / DAY), from: 0, least: 0, money: 60 },
    changed: { limits: 0, stopped: 0, key: 0, bare: 0 },
    ways: [],
    wait: { min: 0, any: false },
    li: 1,
    bad: false,
    late: 0,
    pointsLate: between(5_000, 300_000),
    low: 0,
    sets: pick(['replaces', 'replaces', 'adds', 'edits'] as const),
    blind: null,
    busy: chance(0.3) ? 0.05 : 0.01,
    losing: chance(0.4) ? 0.9 : 0.45,
    you: true,
    key: true,
    keySince: clock,
    calmSince: clock,
  }
  // Its equity, on every quarter of an hour, or taken seconds after the time it carries.
  const point = () => {
    const at = Math.floor(clock / quarterHour) * quarterHour
    world.points.push({ account_equity: String(world.equity), pnl: String(made()), timestamp: at })
    setTimeout(point, at + quarterHour + between(0, 10_000) - clock)
  }
  setTimeout(point, lastPoint + quarterHour - clock)
  clock += 60_000
  // You lose on a market its app doesn't follow, minutes before midnight: that's yesterday's, whenever it's read.
  const midnight = (world.today.day + 1) * DAY
  if (midnight - clock < 3 * 3_600_000 && chance(0.6)) {
    seen.evening++
    setTimeout(() => {
      const usd = between(4, 8)
      happened(`you lost ${usd.toFixed(2)} elsewhere`)
      earns(-usd)
      tell()
    }, Math.max(1, midnight - between(5_000, 13 * 60_000) - clock))
  }
  // You move money just as the day turns, a moment before or after its first reading.
  if (midnight - clock < 3 * 3_600_000 && chance(0.6)) {
    seen.turning++
    setTimeout(() => moves(world.equity > 50 && chance(0.6) ? -25 : 25), Math.max(1, midnight + between(-45_000, 75_000) - clock))
  }
  // A third of them in live tests you keep starting, a third unlocked and trading on its own, a third asking you first.
  const kind = (['auto', 'test', 'ask'] as const)[seed % 3]
  const testing = kind === 'test'
  const approve = async () => {
    const p = real.prepareBind(wallet, { declared: true })
    await real.completeBind(wallet, bs58.encode(nacl.sign.detached(new TextEncoder().encode(p.message), k.secretKey)), p.timestamp, p.expiryWindow, { declared: true })
    world.key = true
    world.keySince = clock
    if (!testing) db().prepare('UPDATE live_accounts SET status = ?, unlocked_at = ? WHERE wallet = ?').run(kind, now(), wallet)
  }
  const waitingYes = () => db().prepare("SELECT id FROM live_proposals WHERE wallet = ? AND status = 'pending' AND expires_at > ? ORDER BY id LIMIT 1").get(wallet, now()) as { id: number } | undefined
  ensureUser(wallet)
  await settle(approve())
  // Two in three have a way out of their own beside their stop and take profit, and some of those are given another one halfway.
  const hasWay = chance(0.65)
  const [cooldownMin, anyLoss] = [pick(hasWay ? [5, 15, 15] : [0, 5, 15]), chance(0.25)]
  const aWay = (): OwnLeave => {
    const at = Math.round((((clock + between(20, 100) * 60_000) % DAY) / 3_600_000) * 12) / 12
    return pick([{ after: 15 }, { after: 25 }, { at: at % 24 }, { long: HEAVY }, { long: HEAVY, after: 30 }, { after: 40, at: at % 24 }] as OwnLeave[])
  }
  const given = (way: OwnLeave | null) => {
    if (way) world.ways.push(JSON.stringify(way))
    world.wait = { min: cooldownMin, any: anyLoss }
    const at = onChart(seed) ? { stopPct: 0.03, targetPct: 0.06, own: { stop: { long: { of: 'lowest', tf: '15m', n: 10 }, pad: 0.1, ...(goalOnChart(seed) ? {} : { r: 2 }) }, ...(goalOnChart(seed) ? { target: { long: { of: 'highest', tf: '15m', n: 10, times: 1.012 } } } : {}), ...(way ? { leave: way } : {}) } } : { stopPct: 0.015, targetPct: 0.03, ...(way ? { own: { leave: way } } : {}) }
    const strategy = { markets: SYMS.map(s => ({ id: `pac-${s}`, symbol: s, maxLeverage: PAIRS[s].max })), only: true, sides: ['long'], withTrendOnly: true, entry: 'trend', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, cooldownMin, maxPerDay: 60, rules: [], ...at, ...(way && anyLoss ? { anyLoss } : {}) }
    db().prepare("INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, 'trading', ?, 5, 1, ?) ON CONFLICT(wallet) DO UPDATE SET status = 'trading', learned = excluded.learned").run(wallet, JSON.stringify({ trades: 6, needed: 0, strategy }), now())
  }
  given(hasWay ? aWay() : null)
  const changesAt = world.ways.length && chance(0.4) ? Math.round(between(20, 90)) : 0
  real.setMyLimits(wallet, { riskPct: 0.05, dailyPct: 0.1 })

  // The engine's minute, as engine/main.ts runs it. None of the three may ever throw.
  const safe = async (name: string, f: () => Promise<unknown>) => {
    try {
      return await f()
    } catch (e) {
      say(`${name} threw: ${e instanceof Error ? e.message : e}`)
      return null
    }
  }
  const follow = async () => {
    await safe('reconcileOrders', engine.reconcileOrders)
    await safe('watchReal', engine.watchReal)
  }
  /** Your orders at a price, every three seconds, as the engine follows them. */
  setInterval(() => void safe('watchAtPrice', atPriceWatch.watchAtPrice), 3_000)
  const look = async () => {
    await follow()
    return (await safe('liveTick', real.liveTick)) as { placed: number } | null
  }
  /** How long the rest of a position has been yours, its own part closed, in good weather: minutes on, the app has to know. */
  const yoursFor = (p: Pos) => (p.leftAt == null || world.bad ? 0 : clock - Math.max(p.leftAt, world.calmSince, p.told, p.short ? p.at + 15 * 60_000 : 0))
  /** What a page of the app shows of who holds what, and of your orders at a price: of the ones there were when it began to read (`from`). */
  const shows = (v: Awaited<ReturnType<typeof real.realView>>, from: number) => {
    for (const o of world.resting) {
      const its = v.atPrice.find(x => x.id === rowOf(o)?.id)
      if (o.on && known(o) && !its && o.created_at < from) say(`your ${o.symbol} order at ${o.price} waits there, and the page doesn’t show it`)
      if (its?.is === 'waiting' && o.over != null && clearSince(o.over - 60_000) && clock - o.over > 100_000) say(`your ${o.symbol} order at ${o.price} is over for ${Math.round((clock - o.over) / 1000)} s, and it shows as waiting`)
    }
    if (v.stale?.positions) return
    for (const x of v.positions) {
      const p = world.positions.get(x.symbol as Sym)
      if (!p || p.side !== x.side) continue
      if (x.who === 'agent' && yoursFor(p) > 5 * 60_000) say(`what’s left of ${p.symbol} is yours for ${Math.round(yoursFor(p) / 60_000)} minutes, and it shows as its trade`)
      // Sold in part before the history has all of what opened it: whose the rest is shows once it has, and it's read again within minutes.
      if (x.who !== 'agent' && p.who === 'agent' && !world.bad && clock - Math.max(p.at, world.calmSince, p.soldAt ? p.told + 5 * 60_000 : 0) > 60_000) say(`its ${p.symbol} trade shows as ${x.who ?? 'nobody’s'}`)
    }
  }
  /** You move the stop or the take profit of a trade, or set one; now and then again right after, and now and then on its trade. */
  const youMove = async () => {
    const p = pick([...world.positions.values()])
    const part = chance(0.7) ? ('stop' as const) : ('target' as const)
    const { mark } = PAIRS[p.symbol]
    const lines = () => linesFor(p, part === 'stop' ? 'stop' : 'take')
    const off = between(0.001, 0.045)
    const to = mark * ((part === 'stop') === (p.side === 'long') ? 1 - off : 1 + off)
    const before = lines().filter(x => clock - x.created_at > 5_000).map(x => [x, x.stop_price] as const)
    const was = nearest(p, lines())
    const closer = !was || off < Math.abs(mark - Number(was.stop_price)) / mark
    try {
      const at = await withPriority('user', () => real.moveLine(wallet, p.symbol, part, to))
      seen.lines++
      if (world.positions.get(p.symbol) !== p) return
      if (p.who === 'agent') say(`you moved a line of its ${p.symbol} trade`)
      if (!lines().some(x => Number(x.stop_price) === at[part])) say(`it said your ${p.symbol} ${part} stands at ${at[part]}, and it doesn’t`)
      const left = before.find(([x, price]) => world.stops.includes(x) && x.stop_price === price && Number(price) !== at[part])
      if (left) say(`the old ${p.symbol} ${part} at ${left[1]} still stands beside the new one at ${at[part]}`)
    } catch (e) {
      seen.stayed++
      const why = e instanceof Error ? e.message : String(e)
      if (e instanceof TypeError || e instanceof ReferenceError || /sqlite/i.test(why)) say(`moving a line broke: ${why}`)
      if (/your agent’s trade/.test(why) && yoursFor(p) > 5 * 60_000) say(`what’s left of ${p.symbol} is yours for ${Math.round(yoursFor(p) / 60_000)} minutes, and its ${part} couldn’t move: ${why}`)
      // Not when another move of yours set one meanwhile: closer than nothing isn't closer than that.
      // And the exchange’s own “rate limit” isn’t one of yours.
      if (closer && nearest(p, lines()) === was && !why.startsWith('Pacifica: ') && /limit|day stop/.test(why)) say(`your ${p.symbol} ${part} couldn’t move closer: ${why}`)
    }
    if (chance(0.3) && world.positions.size) await youMove()
  }
  /** You, in the app: what you ask for may be refused, and never breaks. */
  const inApp = async () => {
    if (world.positions.size && chance(0.35)) return youMove()
    const roll = rnd()
    const yours = [...world.positions.values()]
    if (testing && !runningTest(wallet)) return void (await real.startTest(wallet).then(() => seen.tests++, () => {}))
    const asked = waitingYes()
    if (asked && roll < 0.8) {
      seen.yes++
      await withPriority('user', () => real.answerProposal(wallet, asked.id, chance(0.9) ? 'place' : 'skip')).catch(() => {})
    } else if (roll < 0.35) await withPriority('user', () => real.placeOrder(wallet, 'you', { symbol: pick(SYMS), side: pick(['long', 'short'] as const), marginUsd: 6, leverage: 3, stopPct: 0.015 }, { waitFill: chance(0.6) })).catch(() => {})
    else if (roll < 0.7 && yours.length) await withPriority('user', () => atPriceWatch.closeYours(wallet, pick(yours).symbol)).catch(() => {})
    else if (roll < 0.8 && kind !== 'ask') {
      world.changed.stopped = clock
      if (testing) return void real.stopTest(wallet)
      real.setAgentMode(wallet, 'off')
      await sleep(between(5_000, 200_000))
      if (world.key) db().prepare("UPDATE live_accounts SET status = 'auto', unlocked_at = ? WHERE wallet = ? AND bound_at IS NOT NULL").run(now(), wallet)
    } else if (world.key && (roll < 0.84 || (roll > 0.97 && world.resting.some(o => o.on)))) {
      world.changed.stopped = clock
      if (world.resting.some(o => o.on)) seen.restKeyed++
      const { left } = await atPriceWatch.endKey(wallet)
      world.changed.stopped = world.changed.key = clock
      world.key = false
      // What still waits there can fill, and nothing here can cancel it now: you hear which.
      for (const o of world.resting) if (o.on && known(o) && !left?.includes(o.symbol)) say(`the key went, and nothing was said of the ${o.symbol} order that still waits`)
      if (world.resting.some(o => o.on)) seen.restKey++
      await sleep(between(5_000, 200_000))
      await approve().catch(() => {})
    } else if (roll < 0.94) {
      seen.limits++
      real.setMyLimits(wallet, { riskPct: pick([0.02, 0.05]), maxLeverage: pick([2, 3]), dailyPct: pick([0.05, 0.1]) })
      world.changed.limits = clock
    }
  }
  /** You put an order at a price of yours, or take one back; what you hear then is so. */
  const atPrice = async () => {
    const on = table.waitingFor(wallet)
    if (on.length && chance(0.35)) {
      const { id } = pick(on)
      const { became, words } = await withPriority('user', () => atPriceWatch.cancelAtPrice(wallet, id)).catch((e: Error) => ({ became: 'no', words: e.message }))
      const o = world.resting.find(x => rowOf(x)?.id === id)
      const really = !o ? 'failed' : o.on ? 'waiting' : o.filled >= o.amount - PAIRS[o.symbol].lot / 2 ? 'filled' : o.filled > 0 ? 'part' : o.events.at(-1)!.event_type === 'expired' ? 'expired' : 'cancelled'
      if (['cancelled', 'filled', 'part', 'expired'].includes(became) && became !== really) say(`you took one back and heard “${words}”, and it’s ${really}`)
      return
    }
    const [symbol, side] = [pick(SYMS), pick(['long', 'short'] as const)]
    const [up, off] = [side === 'long' ? 1 : -1, between(0.0005, 0.01)]
    const price = PAIRS[symbol].mark * (1 - up * off)
    const ask = { symbol, side, marginUsd: 6, leverage: 3, price, stopPrice: price * (1 - up * between(0.008, 0.02)), targetPrice: chance(0.6) ? price * (1 + up * between(0.003, 0.04)) : null }
    await withPriority('user', () => real.placeAtPrice(wallet, ask)).catch((e: Error) => {
      if (e instanceof TypeError || e instanceof ReferenceError || /sqlite/i.test(e.message)) say(`placing at a price broke: ${e.message}`)
    })
  }
  /** The ones taken back for the day that have been looked into. */
  const summed = new Set<number>()
  const its = (row: AtPrice) => `your ${row.symbol} order at ${row.price} (${row.id})`
  /** Your orders at a price, as they stand: what the app should have done by now. */
  const theirs = () => {
    bareNow()
    const r = db().prepare('SELECT mine, mine_stopped_day FROM live_accounts WHERE wallet = ?').get(wallet) as { mine: string | null; mine_stopped_day: number | null }
    const d = dayNow()
    const mine = myLimitsNow(r.mine, d.day)
    for (const o of world.resting) {
      const row = rowOf(o)
      if (row?.how === 'failed' && o.on) seen.restGhost++
      if (!clearSince(clock - 180_000)) continue
      if (o.over != null && clock - o.over > 150_000 && row?.done_at === null) say(`your ${o.symbol} order at ${o.price} has been over for ${Math.round((clock - o.over) / 1000)} s, and the app has it as ${row.state}`)
      if (!o.on || !row || row.done_at != null) continue
      const since = (t: number) => clock - Math.max(t, o.created_at)
      if (o.filled > 0 && since(o.firstAt!) > 120_000) say(`the rest of your ${o.symbol} order at ${o.price} still waits ${Math.round(since(o.firstAt!) / 1000)} s after its first part`)
      if (row.back && since(0) > 180_000 && clock - row.back_at! * 1000 > 60_000) say(`your ${o.symbol} order at ${o.price} was taken back ${Math.round(clock / 1000 - row.back_at!)} s ago (${row.back}), and it still waits`)
      if (r.mine_stopped_day === d.day && since(world.today.day * DAY) > 180_000 && clock - judgedAt > 60_000) say(`your ${o.symbol} order at ${o.price} still waits, and the day has stopped`)
      if (since(world.changed.limits) > 60_000 && o.leverage > mine.maxLeverage) say(`your ${o.symbol} order at ${o.price} still waits at ${o.leverage}×, over your ${mine.maxLeverage}×`)
      const p = world.positions.get(o.symbol)
      if (p && !(o.filled > 0) && since(p.at) > 120_000) say(`your ${o.symbol} order at ${o.price} still waits beside a position you opened ${Math.round(since(p.at) / 1000)} s ago`)
    }
    // Taken back because it no longer fit the day: not for money that was only on its way out. (One without a stop counts all the way to its liquidation.)
    for (const o of world.resting) {
      const row = rowOf(o)
      if (row?.back !== 'sum' || summed.has(row.id)) continue
      summed.add(row.id)
      const then = row.back_at! * 1000
      const out = world.flows.reduce((s, x) => s + (Number(x.amount) < 0 && Number(x.created_at) <= then && then - Number(x.created_at) < 90_000 ? Number(x.amount) : 0), 0)
      if (!(out < 0) || d.day * DAY > then || Math.max(world.changed.limits, world.changed.bare) > then - 90_000 || [...world.positions.values()].some(p => !stopFor(p))) continue
      const risk = [...world.positions.values()].reduce((s, p) => s + p.amount * Math.abs(PAIRS[p.symbol].mark - Number(stopFor(p)!.stop_price)), 0) + world.resting.reduce((s, x) => s + (x.on || clock - x.over! < 120_000 ? restRisk(x) : 0), 0)
      const stop = mine.dailyPct * (world.put + d.from)
      if (made() - d.from - risk > -stop + 1) say(`${its(row)} was taken back for the day, with $${-out} on its way out, the day at ${(made() - d.from).toFixed(2)}, ${risk.toFixed(2)} at risk and a day stop of ${stop.toFixed(2)}`)
    }
    // All of it together, once nothing has changed for a while.
    const on = world.resting.filter(o => o.on && known(o))
    const open = [...world.positions.values()]
    const quiet = clock - 200_000
    if (!on.length || !clearSince(quiet) || world.changed.limits > quiet || r.mine_stopped_day === d.day || d.day * DAY > quiet) return
    if (world.flows.some(x => Number(x.created_at) > quiet) || world.fills.some(x => x.created_at > quiet) || on.some(o => o.created_at > quiet) || movedAt > quiet) return
    const risk = open.reduce((s, p) => s + p.amount * (stopFor(p) ? Math.abs(PAIRS[p.symbol].mark - Number(stopFor(p)!.stop_price)) : 0), 0) + on.reduce((s, o) => s + restRisk(o), 0)
    const stop = mine.dailyPct * (world.put + d.from)
    if (made() - d.from - risk < -stop - 1) say(`the day is at ${(made() - d.from).toFixed(2)}, ${risk.toFixed(2)} is at risk with what waits, past the day stop of ${stop.toFixed(2)}, and nothing was taken back`)
  }
  const market = () => {
    theirMinute()
    // With a way out of its own a trade has to live long enough to get there.
    for (const p of [...world.positions.values()]) if (chance(world.ways.length ? 0.03 : 0.09)) triggers(p)
  }
  /** Its trades, as they stand: one with no stop, or whose way out has come true, is closed by it within minutes, while you leave it a key. */
  const watch = () => {
    for (const p of world.positions.values()) {
      if (p.who !== 'agent') continue
      if (stopFor(p)) p.noStopSince = null
      else p.noStopSince ??= clock
      const kept = p.clientId ? (db().prepare('SELECT closed_at, close_reason FROM live_orders WHERE client_id = ?').get(p.clientId) as { closed_at: number | null; close_reason: string | null } | undefined) : undefined
      if (kept?.closed_at != null) say(`its ${p.symbol} trade is kept as ended (${kept.close_reason}), with ${p.own} of the ${p.amount} there its own`)
      // How much of it is its own shows once the history has all of it.
      const from = Math.max(world.calmSince, world.keySince, p.told)
      if (p.noStopSince != null && world.key && !world.bad && clock - Math.max(p.noStopSince, from) > 6 * 60_000) say(`its ${p.symbol} trade has had no stop for ${Math.round((clock - p.noStopSince) / 60_000)} minutes`)
      if (world.key && !world.bad && clock - Math.max(p.due, p.at, from) > 6 * 60_000) say(`its ${p.symbol} trade is still open ${Math.round((clock - p.due) / 60_000)} minutes after its rule came true`)
    }
  }

  /** What it says of a trade is so: not that it hasn't closed one that closed by its rule, nor that one hit a line that still stands. */
  let heard = 0
  const words = () => {
    const steps = db().prepare("SELECT s.id, s.at, s.text, o.client_id, o.close_reason FROM agent_steps s JOIN live_orders o ON o.id = s.order_id WHERE s.wallet = ? AND s.id > ? AND o.who = 'agent' AND o.reduce_only = 0 ORDER BY s.id").all(wallet, heard) as { id: number; at: number; text: string; client_id: string; close_reason: string | null }[]
    for (const x of steps) {
      heard = x.id
      const t = world.truth.get(x.client_id)
      if (t && !t.closed && /so I closed it\./.test(x.text)) say(`it says it closed one that’s still open: ${x.text}`)
      if (!t?.closed) continue
      if (/I haven’t closed it/.test(x.text) && t.how === 'rule' && t.at < x.at * 1000 - 2_000) say(`it says it hasn’t closed a trade it closed ${Math.round(x.at - t.at / 1000)} s before: ${x.text}`)
      const rest = [...world.positions.values()].find(p => p.leftAt === t.at)
      if (rest && t.how === 'closed' && /^(The stop|Took profit) on/.test(x.text)) say(`it says “${x.text}”, and you sold that part: ${rest.amount} ${rest.symbol} is still open`)
    }
  }

  /** A day it has stopped really lost that much since midnight, by the limit you had as it stopped: raising it later changes nothing. */
  let judged = -1
  let judgedAt = 0
  let dailyPct = 0.1
  const days = () => {
    const r = db().prepare('SELECT stopped_day, mine_stopped_day, mine FROM live_accounts WHERE wallet = ?').get(wallet) as { stopped_day: number | null; mine_stopped_day: number | null; mine: string | null }
    const d = dayNow()
    const was = dailyPct
    dailyPct = myLimitsNow(r.mine, d.day).dailyPct
    const pct = Math.min(was, dailyPct)
    if (judged === d.day || (r.stopped_day !== d.day && r.mine_stopped_day !== d.day)) return
    judged = d.day
    judgedAt = clock
    seen.dayStops++
    // The least its stop can have been: a share of the least money the day had to trade.
    const stop = Math.min(10, pct * d.money)
    if (d.least > -stop + 0.75) say(`the day stopped at −${stop.toFixed(2)}, and at its worst it was at ${d.least.toFixed(2)}`)
  }

  for (current.minute = 1; current.minute <= MINUTES; current.minute++) {
    const minute = clock
    if (current.minute === changesAt) {
      seen.waysChanged++
      given(aWay())
      happened(`its way out is ${world.ways[world.ways.length - 1]} from here on`)
    }
    if (chance(0.1)) {
      world.bad = !world.bad
      world.late = world.bad && chance(0.5) ? minutesOn() : 0
      if (world.late) seen.late++
      if (world.late > 240_000) seen.slow++
      if (!world.bad) world.calmSince = clock
    }
    for (const s of [...sockets]) {
      if (!s.account) continue
      if (world.bad && chance(0.05)) {
        s.quiet = true
        seen.quiet++
      } else if (world.bad && chance(0.03)) s.deaf = true
      else if (chance(0.02)) s.close()
    }
    if (world.equity < 40) moves(30)
    else if (chance(0.02)) {
      seen.moved++
      setTimeout(() => moves(world.equity > 50 && chance(0.5) ? -10 : 20), between(0, 58_000))
    }
    setTimeout(market, between(0, 58_000))
    setTimeout(youWait, between(0, 58_000))
    const jobs: Promise<unknown>[] = [look()]
    if (chance(0.4)) jobs.push(sleep(between(0, 30_000)).then(() => [clock, real.realView(wallet)] as const).then(async ([from, v]) => shows(await v, from)).catch(e => say(`realView threw: ${e instanceof Error ? e.message : e}`)))
    if (chance((testing && !runningTest(wallet)) || waitingYes() ? 0.6 : 0.18)) jobs.push(sleep(between(0, 40_000)).then(inApp))
    if (chance(world.atPrice)) jobs.push(sleep(between(0, 50_000)).then(atPrice))
    // It starts again, with everything it had in mind gone.
    if (chance(0.02)) setTimeout(atPriceWatch.forgetWatch, between(0, 58_000))
    // The next minute's follow, while this look is still asking Claude or waiting for room.
    if (chance(0.2)) jobs.push(sleep(between(5_000, 50_000)).then(follow))
    await settle(Promise.all(jobs))
    watch()
    words()
    days()
    theirs()
    await pass(Math.max(1_000, minute + 60_000 - clock))
    if (wrong.length) return wrong
  }

  // The weather clears and you leave it alone: it trades on, then everything closes, and its record has to be right.
  world.you = false
  for (const o of world.resting) if (o.on) chance(0.5) ? restFills(o) : restEnds(o, pick(['force_cancel', 'expired'] as const))
  for (const o of world.resting) restEnds(o, 'force_cancel')
  world.stops = world.stops.filter(stands)
  world.waiting = []
  world.bad = false
  world.late = 0
  world.low = 0
  world.blind = null
  world.calmSince = clock
  if (!world.key) await settle(approve())
  const open = () =>
    (db().prepare("SELECT COUNT(*) AS n FROM live_orders WHERE wallet = ? AND (state IN ('sending', 'unknown') OR (reduce_only = 0 AND state = 'sent' AND closed_at IS NULL AND (who = 'agent' OR fill IS NULL)))").get(wallet) as { n: number }).n
  let placed = 0
  // Asked about one market, or told no by Claude just before, it may keep quiet on it for an hour.
  const calm = 75
  for (let m = 1; m <= 260; m++) {
    current.minute = MINUTES + m
    const minute = clock
    // One of its trades still open holds a new test back until it closes.
    if (m < calm && testing && !runningTest(wallet)) await settle(real.startTest(wallet)).catch(() => null)
    if (m === calm) testing ? real.stopTest(wallet) : db().prepare("UPDATE live_accounts SET status = 'off' WHERE wallet = ?").run(wallet)
    placed += (await settle(look()))?.placed ?? 0
    const asked = m < calm ? waitingYes() : undefined
    if (asked) await settle(withPriority('user', () => real.answerProposal(wallet, asked.id, 'place'))).then(() => placed++, () => {})
    for (const p of [...world.positions.values()]) if (chance(0.3)) stopFor(p) ? triggers(p) : closes(p, p.amount, PAIRS[p.symbol].mark, 'closed')
    watch()
    words()
    days()
    theirs()
    await pass(Math.max(1_000, minute + 60_000 - clock))
    if (wrong.length) return wrong
    if (m > calm && !world.positions.size && !open()) break
  }
  const day = db().prepare('SELECT stopped_day, mine_stopped_day FROM live_accounts WHERE wallet = ?').get(wallet) as { stopped_day: number | null; mine_stopped_day: number | null }
  // Nothing placed is right only when it says why, in a step or on the live test's row: a day stop reached, or one more loss
  // away, on a day that really came that close to it.
  const says =
    db().prepare("SELECT 1 FROM agent_steps WHERE wallet = ? AND at >= ? AND text LIKE '%past my day stop%'").get(wallet, Math.floor(world.calmSince / 1000)) ??
    db().prepare("SELECT 1 FROM live_tests WHERE id = (SELECT MAX(id) FROM live_tests WHERE wallet = ?) AND note LIKE '%another loss could pass its day stop%'").get(wallet)
  const full = says && dayNow().least < -dailyPct * (world.put + dayNow().from) + 1
  if (!placed && !full && day.stopped_day == null && day.mine_stopped_day == null) {
    for (const s of db().prepare('SELECT text FROM agent_steps WHERE wallet = ? ORDER BY id DESC LIMIT 5').all(wallet) as { text: string }[]) happened(s.text)
    happened(JSON.stringify(db().prepare('SELECT started_at, ended_at, why, note FROM live_tests WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) ?? null))
    const { today } = await settle(real.realView(wallet))
    const kept = db().prepare('SELECT day_start_equity, day_start_ms, crossed_at FROM live_accounts WHERE wallet = ?').get(wallet)
    happened(JSON.stringify({ really: { ...dayNow(), made: made(), put: world.put }, itSays: today, dailyPct, kept, flows: world.flows.slice(-4), points: world.points.slice(-9).map(p => [new Date(Number(p.timestamp)).toISOString().slice(11, 16), p.account_equity, p.pnl]) }))
    say('it never traded again once the exchange was well')
  }
  const rows = db().prepare("SELECT id, client_id, state, error, closed_at, close_reason, pnl FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0").all(wallet) as { id: number; client_id: string | null; state: string; error: string | null; closed_at: number | null; close_reason: string | null; pnl: number | null }[]
  const tests = new Map<number, { n: number; pnl: number }>()
  for (const r of rows) {
    const t = r.client_id ? world.truth.get(r.client_id) : undefined
    const kept = `kept as ${r.state}${r.close_reason ? `, ${r.close_reason}` : ''}${r.pnl != null ? ` ${r.pnl}` : ''}${r.error ? ` (${r.error})` : ''}`
    if (!t) {
      if (r.state !== 'failed' && r.close_reason !== 'unfilled') say(`order ${r.id} never filled, ${kept}`)
      continue
    }
    if (r.state !== 'sent' || r.closed_at == null || r.close_reason === 'unfilled') say(`order ${r.id} filled and made ${t.pnl.toFixed(2)}, ${kept}`)
    else if (Math.abs((r.pnl ?? 0) - t.pnl) > 0.011) say(`order ${r.id} made ${t.pnl.toFixed(3)}, ${kept}`)
    else if (r.close_reason !== t.how) say(`order ${r.id} ended by ${t.how}, ${kept}`)
    if (t.test != null) {
      const x = tests.get(t.test) ?? { n: 0, pnl: 0 }
      tests.set(t.test, { n: x.n + 1, pnl: x.pnl + t.pnl })
    }
  }
  // Yours, and every close: sent when any of it filled, else not gone through.
  const others = db().prepare("SELECT id, who, symbol, side, reduce_only, client_id, state, close_reason, error, at FROM live_orders WHERE wallet = ? AND client_id IS NOT NULL AND (who = 'you' OR reduce_only = 1)").all(wallet) as { id: number; who: string; symbol: Sym; side: Side; reduce_only: number; client_id: string; state: string; close_reason: string | null; error: string | null; at: number }[]
  for (const o of others) {
    const w = world.went.get(o.client_id)
    const filled = w?.filled ?? false
    // Taken by the exchange and not filled, with the position gone all the same, by its stop or by you, as it went or while the
    // app looked: four times, each as long as an answer may take.
    if (w && o.reduce_only && !filled && (!w.of || (w.of.goneAt != null && w.of.goneAt - w.at < 60_000))) continue
    // Or with only its own part gone, sold by you before anyone could say what became of its close: that's settled five minutes on.
    if (w && o.who === 'agent' && o.reduce_only && !filled && w.of?.leftAt != null && w.of.leftAt - w.at < 6 * 60_000) continue
    const kept = o.state === 'sent' && o.close_reason !== 'unfilled'
    // One you opened by hand in the seconds after, on that market and side, reads as its fill.
    if (filled === kept || (!o.reduce_only && world.hand.some(h => h.symbol === o.symbol && h.side === o.side && Math.abs(h.at / 1000 - o.at) < 20))) continue
    say(`${o.who === 'you' ? 'your' : 'its'} ${o.symbol} ${o.reduce_only ? 'close' : 'order'} ${o.id} ${filled ? 'filled' : 'never filled'}, kept as ${o.state}${o.close_reason ? `, ${o.close_reason}` : ''}${o.error ? ` (${o.error})` : ''}`)
  }
  // Your orders at a price: each ended as what became of it, and what filled is among your orders once.
  for (const row of db().prepare('SELECT * FROM live_at_price WHERE wallet = ?').all(wallet) as AtPrice[]) {
    const o = world.resting.find(x => x.client === row.client_id)
    const its = `your ${row.symbol} order at ${row.price} (${row.id})`
    const kept = `kept as ${row.done_at == null ? row.state : row.how}: ${row.said}`
    if (row.back) seen.restBack++
    if (row.back === 'held') seen.restHeld++
    if (row.back === 'limits' || row.back === 'day' || row.back === 'sum') seen.restOver++
    const really = !o ? 'failed' : o.filled >= o.amount - PAIRS[o.symbol].lot / 2 ? 'filled' : o.filled > 0 ? 'part' : o.events.at(-1)!.event_type === 'expired' ? 'expired' : 'cancelled'
    // One it never found, and that never filled either, is as good as never there.
    if (row.done_at == null || (row.how !== really && !(row.how === 'failed' && o && !(o.filled > 0)))) say(`${its} ended as ${really}, ${kept}`)
    if (o && Math.abs(row.filled - o.filled) > PAIRS[o.symbol].lot / 2) say(`${its} filled ${o.filled}, kept as ${row.filled}`)
  }
  for (const o of world.resting) {
    const its = db().prepare('SELECT amount, client_id, state FROM live_orders WHERE wallet = ? AND reduce_only = 0 AND (order_id = ? OR client_id = ?)').all(wallet, o.order_id, o.client) as { amount: string; client_id: string; state: string }[]
    if (its.length !== (o.filled > 0 ? 1 : 0) || (its.length && Math.abs(Number(its[0].amount) - o.filled) > PAIRS[o.symbol].lot / 2)) say(`${o.filled} of your ${o.symbol} order at ${o.price} filled, and it’s among your orders ${its.length} times${its.length ? ` with ${its[0].amount}` : ''}`)
  }
  // Each yes of yours: placed when its order filled, else let go.
  const answered = db().prepare("SELECT p.id, p.status, o.client_id FROM live_proposals p LEFT JOIN live_orders o ON o.proposal_id = p.id WHERE p.wallet = ? AND p.answered_at IS NOT NULL AND p.status != 'skipped' ORDER BY o.id").all(wallet) as { id: number; status: string; client_id: string | null }[]
  for (const id of new Set(answered.map(a => a.id))) {
    const its = answered.filter(a => a.id === id)
    const filled = its.some(a => a.client_id && world.truth.has(a.client_id))
    if (its[0].status === 'placing' || (filled && its[0].status !== 'placed')) say(`your yes ${id} ${filled ? 'filled' : 'came to nothing'}, kept as ${its[0].status}`)
  }
  for (const [id, x] of tests) {
    if (x.n > 10) say(`live test ${id} made ${x.n} trades`)
    if (x.pnl < -2.01) say(`live test ${id} lost ${x.pnl.toFixed(2)}`)
  }
  return wrong
}

test('its trades hold to their rules on an exchange that fails at random, with you trading beside it', async () => {
  // What loads on first use loads here: after it, a seed goes the same way alone as among others.
  await run(0)
  await windUp()
  const bad: string[] = []
  const missing = () => (RUNS < 12 ? [] : Object.entries(seen).flatMap(([k, n]) => (n || ['race', 'crossed', 'guessed', 'restGhost', 'restHeld', 'restKey'].includes(k) ? [] : [k])))
  // On past the number asked for until each kind of trouble has happened once: which seeds hold what moves with every
  // request the app makes.
  let i = 0
  for (; (i < RUNS || (i < RUNS * 3 && missing().length)) && bad.length < 12; i++) {
    trace = []
    const found = await run(SEED + i)
    if (process.env.PRINTS) console.log(`session ${SEED + i} ${trace.length} ${trace.reduce((h, x) => [...x].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, h), 7).toString(36)}`)
    await windUp()
    if (found.length && process.env.RUNS) console.log(found[0] + '\n' + trace.slice(-22).join('\n'))
    if (process.env.COUNTS) console.log(`counts ${SEED + i} ${JSON.stringify(seen)}`)
    bad.push(...found)
  }
  const spread = (xs: number[]) => [0.5, 0.9, 0.99, 1].map(q => Math.round([...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(xs.length * q) - 1)] ?? 0)).join(' ')
  if (process.env.RUNS) console.log(`without a stop (ms: half, nine in ten, 99 in 100, longest): ${bare.clear.length} clear ${spread(bare.clear)}, ${bare.rough.length} rough ${spread(bare.rough)}`)
  if (process.env.RUNS) console.log(JSON.stringify(seen), '\n' + [...logged].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${n}× ${k}`).join('\n'))
  assert.deepEqual(bad, [])
  // Enough of everything happened for that to mean something.
  assert.deepEqual(missing(), [], `none of these in ${i} runs`)
  assert.ok(seen.placed >= i * 5, `${seen.placed} orders in ${i} runs`)
})
