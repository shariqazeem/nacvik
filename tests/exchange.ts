import assert from 'node:assert/strict'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { messageFor } from '../lib/live/sign'

/**
 * An exchange for one account, made up, on a clock of its own: orders that wait at a price with their stop and take profit
 * attached, positions, fills in one piece or in parts, the live stream, and what goes wrong with all of that. Nothing
 * waits for real, and nothing leaves this process.
 *
 * What it does with an order at a price is what public accounts of the real one show (26 Dec 2026): what's attached is
 * listed from the first moment and names its order; it works once ALL of that order has filled, and not before; with an
 * order that's cancelled whole it goes too. What becomes of it when an order is cancelled that had filled in part, nobody
 * has seen: `cancelled` has each way there could be.
 */

// ---- time ----

let clock = Date.UTC(2027, 1, 1, 9)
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
const really = globalThis.setImmediate
const turns = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise<void>(r => really(r))
}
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
/** From here on nothing in this process waits for real. Returns what puts the real clock back. */
export function ownClock(): () => void {
  const was = { now: Date.now, setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval }
  Date.now = () => clock
  Object.assign(globalThis, {
    setTimeout: (fn: () => void, ms?: number, ...a: unknown[]) => start(fn, ms, false, a),
    setInterval: (fn: () => void, ms?: number, ...a: unknown[]) => start(fn, ms, true, a),
    clearTimeout: stop,
    clearInterval: stop,
  })
  return () => {
    const { now, ...rest } = was
    Date.now = now
    Object.assign(globalThis, rest)
  }
}
export const at = () => clock
export const sleep = (ms: number) => new Promise<void>(r => void start(r as () => void, ms, false, []))
/** Lets time go by. */
export async function pass(ms: number) {
  const until = clock + ms
  await turns(3)
  while (next(until)) await turns(3)
  clock = until
}
/** On to nine in the morning of the next day. What was due meanwhile happens once, now. */
export async function nextDay() {
  clock = Math.floor(clock / 86_400_000) * 86_400_000 + 33 * 3_600_000
  await pass(5_000)
}
/** Lets time go by until it's done. */
export async function settle<T>(p: Promise<T>): Promise<T> {
  const from = clock
  let done = false
  const q = p.finally(() => (done = true))
  q.catch(() => {})
  while (!done) {
    await turns(4)
    if (done) break
    if (clock - from > 20 * 60_000) throw new Error('it never ended')
    next(clock + 3_600_000)
  }
  return q
}

// ---- the exchange ----

export const PAIRS = {
  SOL: { tick: '0.01', lot: 0.01, max: 20, mark: 70.84 },
  BTC: { tick: '1', lot: 0.00001, max: 50, mark: 100_000 },
  HYPE: { tick: '0.001', lot: 0.01, max: 10, mark: 30 },
} as const
export type Sym = keyof typeof PAIRS
type Side = 'long' | 'short'
const FEE = 0.0004

type Event = { history_id: number; order_id: number; event_type: string; order_status: string; price: string; initial_amount: string; filled_amount: string; cancelled_amount: string; created_at: number }
/** An order that waits, or waited: `on` while it does. */
export type Limit = { id: number; client: string; symbol: Sym; side: Side; price: number; amount: number; filled: number; at: number; expires: number; on: boolean; events: Event[]; body: Record<string, unknown> }
/** A stop or a take profit. `parent`: the order it's attached to, for as long as it does nothing. */
export type Line = { id: number; symbol: Sym; closing: 'bid' | 'ask'; kind: 'stop' | 'take'; price: number; parent: number | null; at: number }
export type Held = { symbol: Sym; side: Side; amount: number; entry: number; at: number }
/** How a request goes. 'lost': it never got there, and there's no answer; 'unheard': it did what it was sent to do, and there's no answer; the same two with a gateway's answer; turned away by a full window; or a no, with its words, and `ms` later than usual. */
export type Goes = 'ok' | 'lost' | 'unheard' | 'gateway-lost' | 'gateway-done' | 'limited' | { status: number; reason: string; ms?: number }
type State = { orders: Limit[]; lines: Line[]; held: Held[] }

const TYPES: Record<string, string> = {
  '/orders/create': 'create_order',
  '/orders/cancel': 'cancel_order',
  '/orders/create_market': 'create_market_order',
  '/orders/stop/cancel': 'cancel_stop_order',
  '/positions/tpsl': 'set_position_tpsl',
  '/account/leverage': 'update_leverage',
}
const digits = (s: Sym) => (s === 'BTC' ? 5 : 2)
const even = (x: number) => Math.round(x * 1e8) / 1e8

export class Exchange {
  readonly keys = nacl.sign.keyPair()
  readonly wallet = bs58.encode(this.keys.publicKey)
  /** The money, without what open positions are up or down. */
  cash = 100
  marks: Record<Sym, number> = { SOL: PAIRS.SOL.mark, BTC: PAIRS.BTC.mark, HYPE: PAIRS.HYPE.mark }
  orders: Limit[] = []
  lines: Line[] = []
  held: Held[] = []
  fills: Record<string, unknown>[] = []
  leverage = new Map<Sym, number>()
  flows: Record<string, unknown>[] = [{ amount: '100', balance: '100', event_type: 'deposit', created_at: clock - 30 * 86_400_000 }]
  /** Every request to change something, as it came in. */
  sent: { path: string; body: Record<string, unknown>; at: number; went: string }[] = []
  /** Every read, and what they cost of the 100 credits a minute there are. */
  reads: { path: string; at: number }[] = []

  /** How the next requests to a path go, one after another; then they go well. */
  private plan = new Map<string, Goes[]>()
  goes(path: string, ...how: Goes[]) {
    this.plan.set(path, [...(this.plan.get(path) ?? []), ...how])
    return this
  }
  /** Something that happens as a request gets there, before it does anything: once. */
  private before = new Map<string, (() => void)[]>()
  as(path: string, f: () => void) {
    this.before.set(path, [...(this.before.get(path) ?? []), f])
    return this
  }
  /** Reads that answer with an error for now, and reads that never answer. */
  down = new Set<string>()
  hangs = new Set<string>()
  /** How far each list runs behind (ms). */
  late = { orders: 0, positions: 0, events: 0, history: 0 }
  /** How long a request takes to get there, and its answer to get back (ms). */
  takes = 60
  /** Seconds until its window of requests is a new one. */
  window = 30
  /** The live stream says what happens; or it says nothing at all; or (`deaf`) it's there, answers every ping, and has stopped saying what changes. */
  stream = true
  deaf = false
  /** Fills it hasn't told of yet: they come in one message (`tellsAll`). */
  together: Record<string, unknown>[] | null = null
  /** Other accounts, each with one order that waits far from its price, by its number there. */
  others = new Map<string, number>()
  /** What becomes of what's attached when an order is cancelled that had filled in part: gone with it, still there and naming it, or free and working. */
  cancelled: 'gone' | 'stays' | 'frees' = 'gone'
  /** What its list of prices says instead of the one it goes by. */
  says: Partial<Record<Sym, number>> = {}
  /** It says nothing any more of what happened to one order; the list of those that are over still has it. */
  forgets = false
  /** The side it names a position's lines by. */
  names: 'closing' | 'own' = 'closing'
  /** Its markets. */
  listed: Sym[] = ['SOL', 'BTC', 'HYPE']
  /** How orders fill when the price comes to them: all at once, or these shares of them, so long apart (ms). */
  parts: { shares: number[]; every: number } | null = null

  /** Another one answers now. */
  over = false

  private ids = 1_000
  li = 1
  private past: { at: number; is: State }[] = []
  private points: { account_equity: string; pnl: string; timestamp: number }[] = []
  /** How long positions have stood without a stop that works (ms), the longest of each, and the ones that do now. */
  bare = new Map<Sym, number>()
  private since = new Map<Sym, number>()

  constructor() {
    this.changed()
    const point = () => {
      if (this.over) return
      this.points.push({ account_equity: String(this.equity()), pnl: String(even(this.equity() - 100)), timestamp: Math.floor(clock / 900_000) * 900_000 })
      start(point, 900_000 - (clock % 900_000), false, [])
    }
    for (let n = 8; n > 0; n--) this.points.push({ account_equity: '100', pnl: '0', timestamp: (Math.floor(clock / 900_000) - n) * 900_000 })
    point()
  }

  // ---- how it stands ----

  up(p: Held) {
    return (p.side === 'long' ? 1 : -1) * (this.marks[p.symbol] - p.entry) * p.amount
  }
  equity() {
    return even(this.cash + this.held.reduce((s, p) => s + this.up(p), 0))
  }
  /** What's left to trade with: a position holds its margin, and so does an order that waits. */
  free() {
    const lev = (s: Sym) => this.leverage.get(s) ?? PAIRS[s].max
    return even(this.equity() - this.held.reduce((s, p) => s + (p.amount * p.entry) / lev(p.symbol), 0) - this.orders.filter(o => o.on).reduce((s, o) => s + ((o.amount - o.filled) * o.price) / lev(o.symbol), 0))
  }
  position = (symbol: Sym) => this.held.find(p => p.symbol === symbol)
  /** The lines that work on a position. */
  working = (symbol: Sym, kind: 'stop' | 'take') => this.lines.filter(x => x.symbol === symbol && x.kind === kind && x.parent == null && x.closing === (this.position(symbol)?.side === 'long' ? 'ask' : 'bid'))
  /** The longest one of its positions has stood without a stop that works. */
  longestBare = () => Math.max(0, ...this.bare.values(), ...[...this.since.values()].map(t => clock - t))
  posts = (path: string) => this.sent.filter(x => x.path === path)

  /** Something about it is different now: the lists show it once they're there, and the stream says so. */
  private changed() {
    this.past.push(structuredClone({ at: clock, is: { orders: this.orders.map(({ body: _, ...o }) => ({ ...o, body: {} })), lines: this.lines, held: this.held } }))
    if (this.past.length > 400) this.past.splice(0, 200)
    for (const s of Object.keys(PAIRS) as Sym[]) {
      const bare = this.position(s) != null && !this.working(s, 'stop').length
      const from = this.since.get(s)
      if (bare && from == null) this.since.set(s, clock)
      if (!bare && from != null) {
        this.bare.set(s, Math.max(this.bare.get(s) ?? 0, clock - from))
        this.since.delete(s)
      }
    }
    this.li++
    for (const x of sockets) x.tells(this)
  }
  private asOf(late: number): State {
    return [...this.past].reverse().find(x => x.at <= clock - late)?.is ?? this.past[0].is
  }

  // ---- what happens on it ----

  private event(o: Limit, type: string, status: string) {
    o.events.push({ history_id: ++this.ids, order_id: o.id, event_type: type, order_status: status, price: String(o.price), initial_amount: String(o.amount), filled_amount: String(even(o.filled)), cancelled_amount: o.on ? '0' : String(even(o.amount - o.filled)), created_at: clock })
  }
  private fill(side: string, symbol: Sym, amount: number, price: number, entry: number, orderId: number, client: string | null, pnl: number) {
    const row = { history_id: ++this.ids, order_id: orderId, client_order_id: client, symbol, side, amount: amount.toFixed(digits(symbol)), price: String(price), entry_price: String(entry), fee: String(even(amount * price * FEE)), pnl: String(even(pnl)), cause: 'normal', created_at: clock }
    this.fills.push(row)
    return row
  }
  /** More of a position, or a new one; or less of it when it's on the other side. */
  private trades(symbol: Sym, side: Side, amount: number, price: number, orderId: number, client: string | null) {
    const p = this.position(symbol)
    const fee = amount * price * FEE
    this.cash -= fee
    let row
    if (p && p.side !== side) {
      const n = Math.min(amount, p.amount)
      const pnl = (p.side === 'long' ? 1 : -1) * (price - p.entry) * n
      this.cash += pnl
      p.amount = even(p.amount - n)
      row = this.fill(`close_${p.side}`, symbol, n, price, p.entry, orderId, client, pnl - fee)
      if (p.amount < PAIRS[symbol].lot / 2) {
        this.held = this.held.filter(x => x !== p)
        this.lines = this.lines.filter(x => x.symbol !== symbol || x.parent != null)
      }
    } else {
      if (p) {
        p.entry = even((p.entry * p.amount + price * amount) / (p.amount + amount))
        p.amount = even(p.amount + amount)
      } else this.held.push({ symbol, side, amount, entry: price, at: clock })
      row = this.fill(`open_${side}`, symbol, amount, price, this.position(symbol)!.entry, orderId, client, -fee)
    }
    return row
  }
  /** Some of an order that waits fills, or all that's left of it, at its own price or at `price`. */
  fillIt(o: Limit, amount = o.amount - o.filled, price = o.price) {
    if (!o.on) return
    const n = Number(Math.min(amount, o.amount - o.filled).toFixed(digits(o.symbol)))
    if (!(n > 0)) return
    o.filled = even(o.filled + n)
    const whole = o.filled >= o.amount - PAIRS[o.symbol].lot / 2
    if (whole) {
      o.on = false
      // What was attached works from this very millisecond.
      for (const x of this.lines) if (x.parent === o.id) x.parent = null
    }
    this.event(o, 'fulfill_limit', whole ? 'filled' : 'partially_filled')
    const row = this.trades(o.symbol, o.side, n, price, o.id, o.client)
    this.changed()
    if (this.together) this.together.push(row)
    else for (const x of sockets) x.fills(this, [row])
  }
  tellsAll(newestFirst = false) {
    const rows = newestFirst ? [...(this.together ?? [])].reverse() : (this.together ?? [])
    this.together = null
    for (const x of sockets) x.fills(this, rows)
  }
  /** An order that waits is over: cancelled, by whoever it was, or it ran out. */
  ends(o: Limit, type: 'cancel' | 'force_cancel' | 'expired' = 'cancel') {
    if (!o.on) return
    o.on = false
    this.event(o, type, 'cancelled')
    const mine = this.lines.filter(x => x.parent === o.id)
    if (!(o.filled > 0) || this.cancelled === 'gone') this.lines = this.lines.filter(x => !mine.includes(x))
    else if (this.cancelled === 'frees') for (const x of mine) x.parent = null
    this.changed()
  }
  /** The market's price goes there: what waited for it fills, and a stop or take profit it has come to closes its position. */
  to(symbol: Sym, mark: number) {
    this.marks[symbol] = mark
    const reached = (o: Limit) => o.on && o.symbol === symbol && (o.side === 'long' ? this.marks[symbol] <= o.price : this.marks[symbol] >= o.price)
    for (const o of this.orders.filter(reached)) {
      const parts = this.parts
      if (!parts) {
        this.fillIt(o)
        continue
      }
      parts.shares.forEach((share, i) => {
        const go = () => reached(o) && this.fillIt(o, o.amount * share)
        if (i === 0) go()
        else start(go, i * parts.every, false, [])
      })
    }
    this.triggers(symbol)
    this.changed()
  }
  private triggers(symbol: Sym) {
    const p = this.position(symbol)
    if (!p) return
    const mark = this.marks[symbol]
    const hit = [...this.working(symbol, 'stop').filter(x => (p.side === 'long' ? mark <= x.price : mark >= x.price)), ...this.working(symbol, 'take').filter(x => (p.side === 'long' ? mark >= x.price : mark <= x.price))][0]
    if (!hit) return
    const row = this.trades(symbol, p.side === 'long' ? 'short' : 'long', p.amount, hit.kind === 'stop' && Math.abs(mark - hit.price) > 0 ? mark : hit.price, hit.id, null)
    this.changed()
    for (const x of sockets) x.fills(this, [row])
  }
  /** You trade there yourself, on its own app, at the market. */
  byHand(symbol: Sym, side: Side, usd: number, stopAt: number | null = null) {
    const row = this.trades(symbol, side, Number((usd / this.marks[symbol]).toFixed(digits(symbol))), this.marks[symbol], ++this.ids, null)
    if (stopAt != null) this.line(symbol, side, 'stop', stopAt, null)
    this.changed()
    for (const x of sockets) x.fills(this, [row])
  }
  /** Won or lost somewhere the app doesn't look. */
  earns(usd: number) {
    this.cash = even(this.cash + usd)
    this.changed()
  }
  private line(symbol: Sym, side: Side, kind: 'stop' | 'take', price: number, parent: number | null) {
    this.lines.push({ id: ++this.ids, symbol, closing: side === 'long' ? 'ask' : 'bid', kind, price, parent, at: clock })
  }
  /** An order that waits, as the exchange's own app puts one there. */
  waits(symbol: Sym, side: Side, price: number, usd: number) {
    const o = this.puts({ client_order_id: crypto.randomUUID(), symbol, side: side === 'long' ? 'bid' : 'ask', price: String(price), amount: (usd / price).toFixed(digits(symbol)), order_expiry: clock + 86_400_000 })
    this.changed()
    return o
  }
  private puts(body: Record<string, unknown>): Limit {
    const symbol = body.symbol as Sym
    const o: Limit = { id: ++this.ids, client: String(body.client_order_id), symbol, side: body.side === 'bid' ? 'long' : 'short', price: Number(body.price), amount: Number(body.amount), filled: 0, at: clock, expires: Number(body.order_expiry), on: true, events: [], body }
    this.orders.push(o)
    this.event(o, 'make', 'open')
    for (const [kind, key] of [['stop', 'stop_loss'], ['take', 'take_profit']] as const) {
      const x = body[key] as { stop_price: string } | undefined
      if (x) this.line(symbol, o.side, kind, Number(x.stop_price), o.id)
    }
    start(() => this.ends(o, 'expired'), o.expires - clock, false, [])
    return o
  }

  // ---- its answers ----

  async answers(input: string | URL | Request, init?: RequestInit): Promise<unknown> {
    const url = new URL(String(input instanceof Request ? input.url : input))
    // The second price, for orders that go out at the market.
    if (url.hostname.endsWith('coingecko.com')) return new Response(JSON.stringify({ solana: { usd: this.marks.SOL }, bitcoin: { usd: this.marks.BTC }, hyperliquid: { usd: this.marks.HYPE } }))
    if (!url.href.includes('pacifica')) throw new Error(`blocked ${url}`)
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const post = (init?.method ?? 'GET').toUpperCase() !== 'GET'
    await sleep(this.takes)
    const back = async (data: unknown, status = 200) => {
      await sleep(this.takes)
      const body = JSON.stringify(status === 200 ? { success: true, data, error: null, code: null, has_more: false, next_cursor: null } : { success: false, data: null, error: data, code: status })
      return { ok: status === 200, status, headers: { get: (k: string) => (k === 'ratelimit' ? `"credits";r=900;t=${this.window}` : null) }, text: async () => body, json: async () => JSON.parse(body) }
    }
    const never = async () => {
      await sleep(12_000)
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    }
    this.before.get(path)?.splice(0).forEach(f => f())
    if (!post) {
      this.reads.push({ path: path + url.search, at: clock })
      if (this.down.has(path)) return back('Internal error', 503)
      if (this.hangs.has(path)) return never()
      return back(this.reading(path, url.searchParams))
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    const how = this.plan.get(path)?.shift() ?? 'ok'
    const says = typeof how === 'string' ? how : how.reason
    this.sent.push({ path, body, at: clock, went: says })
    if (path === '/agent/bind') return back({})
    this.signedRight(path, body)
    if (typeof how === 'object') {
      await sleep(how.ms ?? 0)
      return back(how.reason, how.status)
    }
    if (how === 'limited') return back('Rate limit exceeded', 429)
    if (how === 'lost') return never()
    if (how === 'gateway-lost') return back('Bad gateway', 502)
    const [data, status] = this.does(path, body)
    if (how === 'unheard') return never()
    if (how === 'gateway-done') return back('Bad gateway', 502)
    return back(data, status)
  }
  /** Every request is signed with the trading key, as the exchange wants it, and still fresh. */
  private signedRight(path: string, body: Record<string, unknown>) {
    const { account, agent_wallet, signature, timestamp, expiry_window, ...data } = body
    assert.equal(account, this.wallet)
    assert.ok(TYPES[path], `not expected: ${path}`)
    const message = messageFor(TYPES[path], data, Number(timestamp), Number(expiry_window))
    assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(String(signature)), bs58.decode(String(agent_wallet))), `${path} isn’t signed as ${TYPES[path]}`)
    assert.ok(Number(timestamp) + Number(expiry_window) >= clock, `${path} came too late`)
  }
  private does(path: string, body: Record<string, unknown>): [unknown, number] {
    const symbol = body.symbol as Sym
    const p = this.position(symbol)
    if (path === '/account/leverage') {
      this.leverage.set(symbol, Number(body.leverage))
      return [{}, 200]
    }
    if (path === '/orders/stop/cancel') {
      if (!this.lines.some(x => x.id === body.order_id)) return ['Order not found', 400]
      this.lines = this.lines.filter(x => x.id !== body.order_id)
      this.changed()
      return [{}, 200]
    }
    if (path === '/orders/create') {
      assert.equal(body.tif, 'GTC')
      assert.equal(body.reduce_only, false)
      const expires = Number(body.order_expiry)
      if (!(expires >= clock + 5 * 60_000 && expires <= clock + 30 * 86_400_000)) return ['Invalid order expiry', 400]
      if (this.orders.some(o => o.client === body.client_order_id)) return ['Duplicate client order id', 400]
      const o = this.puts(body)
      this.changed()
      // There already: it fills at once.
      if (o.side === 'long' ? this.marks[symbol] <= o.price : this.marks[symbol] >= o.price) this.to(symbol, this.marks[symbol])
      return [{ order_id: o.id }, 200]
    }
    if (path === '/orders/cancel') {
      const o = this.orders.find(x => x.id === body.order_id)
      if (!o?.on) return ['Order not found', 400]
      this.ends(o)
      return [{}, 200]
    }
    if (path === '/orders/create_market') {
      const side = body.side === 'bid' ? 'long' : 'short'
      if (body.reduce_only && (!p || p.side === side)) return ['No position to reduce', 400]
      const id = ++this.ids
      const row = this.trades(symbol, side, body.reduce_only ? Math.min(Number(body.amount), p!.amount) : Number(body.amount), this.marks[symbol], id, String(body.client_order_id))
      for (const [kind, key] of [['stop', 'stop_loss'], ['take', 'take_profit']] as const) {
        const x = body[key] as { stop_price: string } | undefined
        if (x) this.line(symbol, side, kind, Number(x.stop_price), null)
      }
      this.changed()
      for (const x of sockets) x.fills(this, [row])
      return [{ order_id: id }, 200]
    }
    // A stop or a take profit for a whole position, in the place of the one that stands.
    if (!p || (this.names === 'closing') === (body.side === (p.side === 'long' ? 'bid' : 'ask'))) return ['Position not found', 400]
    for (const [kind, key] of [['stop', 'stop_loss'], ['take', 'take_profit']] as const) {
      const x = body[key] as { stop_price: string } | undefined
      if (!x) continue
      this.lines = this.lines.filter(l => !this.working(symbol, kind).includes(l))
      this.line(symbol, p.side, kind, Number(x.stop_price), null)
    }
    this.changed()
    start(() => this.triggers(symbol), 50, false, [])
    return [{}, 200]
  }
  private reading(path: string, q: URLSearchParams): unknown {
    if (path === '/info/prices') return this.listed.map(s => ({ symbol: s, mark: String(this.says[s] ?? this.marks[s]), mid: String(this.marks[s]), oracle: String(this.marks[s]), funding: '0', open_interest: '1', volume_24h: '5000000', yesterday_price: String(this.marks[s]), timestamp: clock }))
    if (path === '/info') return this.listed.map(s => ({ symbol: s, instrument_type: 'perpetual', max_leverage: PAIRS[s].max, min_order_size: '10', tick_size: PAIRS[s].tick, lot_size: String(PAIRS[s].lot), funding_rate: '0' }))
    const event = (o: Limit) => o.events.filter(e => e.created_at <= clock - this.late.events)
    if (path === '/orders/history_by_id' && this.forgets) return []
    if (path === '/orders/history_by_id') return this.orders.filter(o => o.id === Number(q.get('order_id'))).flatMap(event).reverse()
    const other = this.others.get(q.get('account') ?? '')
    if (other != null) {
      if (path === '/account') return { balance: '100', account_equity: '100', available_to_spend: '80', available_to_withdraw: '80', taker_fee: String(FEE), positions_count: 0 }
      return path === '/orders' ? [{ order_id: other, client_order_id: null, symbol: 'SOL', side: 'bid', price: '60', initial_amount: '0.5', filled_amount: '0', cancelled_amount: '0', stop_price: null, order_type: 'limit', reduce_only: false, created_at: 0, stop_parent_order_id: null }] : []
    }
    assert.equal(q.get('account'), this.wallet, `${path} of another account`)
    if (path === '/account/settings') return { margin_settings: [...this.leverage].map(([symbol, leverage]) => ({ symbol, leverage, isolated: false })) }
    if (path === '/account/balance/history') return [...this.flows].reverse()
    if (path === '/account') return { balance: String(this.cash), account_equity: String(this.equity()), available_to_spend: String(this.free()), available_to_withdraw: String(this.free()), taker_fee: String(FEE), positions_count: this.asOf(this.late.positions).held.length }
    if (path === '/portfolio') return this.points.filter(x => x.timestamp >= Number(q.get('start_time') ?? 0))
    if (path === '/positions') return this.asOf(this.late.positions).held.map(p => ({ symbol: p.symbol, side: p.side === 'long' ? 'bid' : 'ask', amount: p.amount.toFixed(digits(p.symbol)), entry_price: String(p.entry), margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: p.at }))
    if (path === '/orders') {
      const { orders, lines } = this.asOf(this.late.orders)
      return [
        ...orders.filter(o => o.on).map(o => ({ order_id: o.id, client_order_id: o.client, symbol: o.symbol, side: o.side === 'long' ? 'bid' : 'ask', price: String(o.price), initial_amount: String(o.amount), filled_amount: String(o.filled), cancelled_amount: '0', stop_price: null, order_type: 'limit', reduce_only: false, created_at: o.at, stop_parent_order_id: null, order_expiry: o.expires })),
        ...lines.map(x => ({ order_id: x.id, client_order_id: null, symbol: x.symbol, side: x.closing, price: '0', initial_amount: '0', filled_amount: '0', cancelled_amount: '0', stop_price: String(x.price), order_type: x.kind === 'stop' ? 'stop_loss_market' : 'take_profit_market', reduce_only: true, created_at: x.at, stop_parent_order_id: x.parent })),
      ]
    }
    if (path === '/orders/history') {
      return this.orders.filter(o => o.at <= clock - this.late.history).reverse().map(o => {
        const last = event(o).at(-1)
        return { order_id: o.id, client_order_id: o.client, symbol: o.symbol, side: o.side === 'long' ? 'bid' : 'ask', initial_price: String(o.price), average_filled_price: o.filled ? String(o.price) : null, amount: String(o.amount), filled_amount: last?.filled_amount ?? '0', order_status: last?.order_status ?? 'open', order_type: 'limit', stop_price: null, stop_parent_order_id: null, reduce_only: false, created_at: o.at, updated_at: last?.created_at ?? o.at }
      })
    }
    if (path === '/trades/history') return this.fills.filter(x => x.symbol === q.get('symbol') && Number(x.created_at) >= Number(q.get('start_time') ?? 0) && Number(x.created_at) < Number(q.get('end_time') ?? Infinity) && Number(x.created_at) <= clock - this.late.history).reverse()
    throw new Error(`not expected: ${path}`)
  }
}

// ---- its live stream ----

const sockets = new Set<Socket>()
let there: Exchange | null = null
class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  account: string | null = null
  constructor() {
    if (!there?.stream) return
    sockets.add(this)
    start(() => {
      this.readyState = 1
      this.onopen?.()
    }, 80, false, [])
  }
  send(text: string) {
    const m = JSON.parse(text) as { method: string; params?: { account?: string } }
    if (m.method === 'ping') return void start(() => this.say({ channel: 'pong' }), 30, false, [])
    if (!m.params?.account) return
    this.account = m.params.account
    start(() => there && this.tells(there), 60, false, [])
  }
  close() {
    this.readyState = 3
    sockets.delete(this)
    this.onclose?.()
  }
  private say(m: unknown) {
    if (this.readyState === 1 && there?.stream) this.onmessage?.({ data: JSON.stringify(m) })
  }
  tells(ex: Exchange) {
    if (this.account !== ex.wallet || ex.deaf) return
    this.say({ channel: 'account_positions', li: ex.li, data: ex.held.map(p => ({ s: p.symbol, d: p.side === 'long' ? 'bid' : 'ask', a: p.amount.toFixed(digits(p.symbol)), p: String(p.entry), m: '0', f: '0', i: false, l: null, t: clock, I: `${p.symbol}-${p.at}` })) })
    const e = String(ex.equity())
    this.say({ channel: 'account_info', data: { ae: e, as: String(ex.free()), aw: String(ex.free()), b: String(ex.cash), pc: ex.held.length, oc: ex.orders.filter(o => o.on).length, sc: ex.lines.length, t: clock } })
  }
  fills(ex: Exchange, rows: Record<string, unknown>[]) {
    if (this.account !== ex.wallet || ex.deaf) return
    this.say({ channel: 'account_trades', data: rows.map(r => ({ h: r.history_id, i: r.order_id, s: r.symbol, ts: r.side, a: r.amount, p: r.price, o: r.entry_price, f: r.fee, n: r.pnl, tc: r.cause, t: r.created_at })) })
  }
}

/** This exchange answers from here on, and no other. */
export function opened(ex: Exchange) {
  if (there) there.over = true
  there = ex
  for (const s of [...sockets]) s.close()
  Object.assign(globalThis, { WebSocket: Socket, fetch: ((i: string | URL | Request, o?: RequestInit) => ex.answers(i, o)) as typeof fetch })
  return ex
}
