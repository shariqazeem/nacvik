import { chartCandle, chartPrices } from './charts'
import type { PacPrice } from './pacifica'
import { TF_MS, type Tf } from './types'

/**
 * Pacifica's live stream (wss://ws.pacifica.fi/ws), so screens and the engine stop polling an API that
 * allows an IP 100 credits a minute.
 *
 * - One connection carries every market's price; Pacifica sends them all every 3 seconds.
 * - Each account someone has open gets its own connection, because Pacifica's account messages don't
 *   name the account. It carries the balance, the positions as complete snapshots (an empty list means
 *   flat, never a read that failed) and each fill the moment it happens, with its fee and PnL.
 *
 * - One more carries the candles of the charts somebody looks at, about once a second each, high, low and volume included.
 *
 * Read only: nothing goes out but subscriptions and pings. An account nobody has asked about for three
 * minutes is let go. Off in tests, or with PAC_STREAM=off, and then every caller asks the API as before.
 */

const URL = process.env.PACIFICA_WS ?? 'wss://ws.pacifica.fi/ws'
const PING_MS = 15_000
const IDLE_MS = 180_000
/** Prices older than this aren't live any more, and callers go back to asking. */
const PRICES_FRESH_MS = 9_000
/**
 * A price connection still opening, or open with no prices, for this long is one that will never close by itself
 * (Pacifica sends every price every 3 s). It's let go and a new one opens; until then callers ask the API, which
 * spends the credits a chart needs.
 */
const SILENT_MS = 30_000
/** Pacifica answers every ping, so an account's connection that has said nothing at all for this long is dead, closed or not. */
const ACCOUNT_SILENT_MS = 40_000
/** And it's made anew this often: one that answers pings but stopped saying what changed shows old positions no longer than this. */
const RENEW_MS = 10 * 60_000
/** A position the API shows open for this long already is one the stream missed, not one it's about to say. */
const MISSED_MS = 10_000

const enabled = () => (process.env.PAC_STREAM === 'on' || (process.env.PAC_STREAM !== 'off' && !process.env.NODE_TEST_CONTEXT)) && typeof WebSocket === 'function'

/** An open position, in the REST API's shape. `created_at`: when it opened (ms), or 0 while nobody has said. */
export type StreamPosition = { symbol: string; side: 'bid' | 'ask'; amount: string; entry_price: string; margin: string; funding: string; isolated: boolean; liquidation_price: string | null; created_at: number }
export type StreamInfo = { balance: string; account_equity: string; available_to_spend: string; available_to_withdraw: string; pending_balance: string; positions_count: number; at: number }
/** A fill, in the shape of the API's trade history (history_id, order_id, side, amount, price, entry_price, fee, pnl net of the fee, cause, created_at). */
export type StreamFill = { history_id: number; order_id: number | null; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }

/** `since`: when the socket was made, then when it opened. `heard`: its last message, an answer to a ping included. */
type Conn = { ws: WebSocket | null; open: boolean; since: number; heard: number; retries: number; ping: ReturnType<typeof setInterval> | null; retry: ReturnType<typeof setTimeout> | null }
type Account = Conn & {
  wallet: string
  wanted: number
  pinnedUntil: number
  info: StreamInfo | null
  positions: StreamPosition[] | null
  /** Pacifica's sequence number for the position set: an older snapshot never replaces a newer one. */
  li: number
  /** When each position opened (ms, 0 while nobody has said), by symbol, side and Pacifica's position id. `sure`: a read said so, or it opened while we watched. */
  opened: Map<string, { at: number; sure: boolean }>
  /** When each one opened by the last read of the API, by symbol and side: for a first snapshot that comes after it. */
  told: Map<string, number>
  /** Fills seen on this account: a count that screens use to know their open orders changed. */
  fills: number
  gone: boolean
}
type State = {
  prices: Conn & { map: Map<string, PacPrice> | null; at: number }
  /** The charts looked at, each until when. `at`: when a candle last came. */
  candles: Conn & { want: Map<string, { symbol: string; tf: Tf; until: number }>; at: number }
  accounts: Map<string, Account>
  listeners: Set<(wallet: string, fills: StreamFill[]) => void>
  minutes?: Set<(symbol: string, c: { ts: number; h: number; l: number }) => void>
  sweep: ReturnType<typeof setInterval> | null
}

const g = globalThis as unknown as { __pacStream?: State }
const st: State = (g.__pacStream ??= { prices: { ws: null, open: false, since: 0, heard: 0, retries: 0, ping: null, retry: null, map: null, at: 0 }, candles: { ws: null, open: false, since: 0, heard: 0, retries: 0, ping: null, retry: null, want: new Map(), at: 0 }, accounts: new Map(), listeners: new Set(), sweep: null })

const unref = <T>(t: T): T => {
  ;(t as { unref?: () => void }).unref?.()
  return t
}

function send(ws: WebSocket, msg: unknown) {
  try {
    if (ws.readyState === 1) ws.send(JSON.stringify(msg))
  } catch {
    // The close handler reconnects.
  }
}

/** Opens a connection and keeps it open while `wanted()` says so: pings every 15 s, reconnects after 1, 2, 4… 30 s. */
function connect(c: Conn, onOpen: (ws: WebSocket) => void, onMessage: (m: { channel?: string; data?: unknown; li?: number }) => void, wanted: () => boolean) {
  if (c.ws || c.retry || !enabled()) return
  const again = () => {
    if (c.retry || !wanted()) return
    const ms = Math.min(30_000, 1_000 * 2 ** c.retries++)
    c.retry = unref(
      setTimeout(() => {
        c.retry = null
        if (wanted()) connect(c, onOpen, onMessage, wanted)
      }, ms),
    )
  }
  let ws: WebSocket
  try {
    ws = new WebSocket(URL)
  } catch {
    again()
    return
  }
  c.ws = ws
  c.since = Date.now()
  ws.onopen = () => {
    c.open = true
    c.since = Date.now()
    c.retries = 0
    onOpen(ws)
    c.ping = unref(setInterval(() => send(ws, { method: 'ping' }), PING_MS))
  }
  ws.onmessage = ev => {
    c.heard = Date.now()
    if (typeof ev.data !== 'string') return
    let m: { channel?: string; data?: unknown; li?: number }
    try {
      m = JSON.parse(ev.data)
    } catch {
      return
    }
    try {
      onMessage(m)
    } catch (e) {
      console.error('pacifica stream', e instanceof Error ? e.message : e)
    }
  }
  ws.onerror = () => {
    // The close that follows reconnects.
  }
  ws.onclose = () => {
    if (c.ping) clearInterval(c.ping)
    c.ping = null
    c.ws = null
    c.open = false
    again()
  }
}

/** Lets a connection go without waiting for its close, which a silent socket may never send. */
function drop(c: Conn) {
  const ws = c.ws
  if (!ws) return
  ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
  if (c.ping) clearInterval(c.ping)
  c.ping = null
  c.ws = null
  c.open = false
  try {
    ws.close()
  } catch {}
}

// ---- prices ----

const num = (v: unknown) => Number(v ?? NaN)

function onPrices(m: { channel?: string; data?: unknown }) {
  if (m.channel !== 'prices' || !Array.isArray(m.data)) return
  const map = new Map<string, PacPrice>()
  for (const r of m.data as Record<string, string | number>[]) {
    map.set(String(r.symbol), {
      symbol: String(r.symbol),
      mark: num(r.mark),
      mid: num(r.mid),
      oracle: num(r.oracle),
      funding: num(r.funding),
      openInterest: num(r.open_interest),
      volume24h: num(r.volume_24h),
      yesterday: num(r.yesterday_price),
      at: num(r.timestamp),
    })
  }
  // Pacifica sends every market each time; a short list is a partial message, merged into the last.
  st.prices.map = map.size >= 20 || !st.prices.map ? map : new Map([...st.prices.map, ...map])
  st.prices.at = Date.now()
  chartPrices(map)
}

/** Every market's live price from the stream, or null when it isn't flowing (the caller asks the API instead). */
export function streamPrices(): Map<string, PacPrice> | null {
  if (!enabled()) return null
  const p = st.prices
  if (p.ws && Date.now() - Math.max(p.since, p.at) > SILENT_MS) drop(p)
  if (!p.ws && !p.retry) connect(p, ws => send(ws, { method: 'subscribe', params: { source: 'prices' } }), onPrices, () => true)
  return p.open && p.map && Date.now() - p.at < PRICES_FRESH_MS ? p.map : null
}

// ---- candles ----

/** So many charts at once: Pacifica takes 200 subscriptions a minute, and after a drop they're all made again at once. */
const CHARTS = 180
/** Nobody has looked at a chart for this long: its candles stop. */
const LOOKED_MS = 3 * 60_000
const candleSub = (method: 'subscribe' | 'unsubscribe', q: { symbol: string; tf: Tf }) => ({ method, params: { source: 'mark_price_candle', symbol: q.symbol, interval: q.tf } })

function onCandle(m: { channel?: string; data?: unknown }) {
  if (m.channel !== 'mark_price_candle' || !m.data || typeof m.data !== 'object') return
  const d = m.data as Record<string, unknown>
  const x = { ts: Number(d.t), o: num(d.o), h: num(d.h), l: num(d.l), c: num(d.c), v: num(d.v ?? 0) }
  if (!(d.i as string in TF_MS) || !(x.ts > 0) || ![x.o, x.h, x.l, x.c].every(p => p > 0)) return
  st.candles.at = Date.now()
  // Its close is the mark price, sooner than with every market's; the last word on one that's over isn't.
  const p = x.ts + TF_MS[d.i as Tf] > Date.now() ? st.prices.map?.get(String(d.s)) : null
  if (p) st.prices.map!.set(p.symbol, { ...p, mark: x.c, at: Date.now() })
  chartCandle(String(d.s), d.i as Tf, { ...x, v: x.v >= 0 ? x.v : 0 })
  if (d.i === '1m') st.minutes?.forEach(fn => fn(String(d.s), x))
}

/** Somebody looks at this chart: Pacifica sends its newest candle, for as long as somebody does. */
export function followCandles(symbol: string, tf: Tf) {
  if (!enabled()) return
  const c = st.candles
  const key = `${symbol}:${tf}`
  const until = Date.now() + LOOKED_MS
  const had = c.want.get(key)
  if (had) had.until = until
  else if (c.want.size < CHARTS) {
    c.want.set(key, { symbol, tf, until })
    if (c.open && c.ws) send(c.ws, candleSub('subscribe', { symbol, tf }))
  }
  st.sweep ??= unref(setInterval(sweep, 30_000))
  if (c.ws && Date.now() - Math.max(c.since, c.at) > SILENT_MS) drop(c)
  connect(c, ws => c.want.forEach(q => send(ws, candleSub('subscribe', q))), onCandle, () => c.want.size > 0)
}

/** Charts nobody looks at any more, and the connection once there are none. */
function sweepCandles(t: number) {
  const c = st.candles
  for (const [key, q] of c.want) {
    if (t < q.until) continue
    c.want.delete(key)
    if (c.open && c.ws) send(c.ws, candleSub('unsubscribe', q))
  }
  if (!c.want.size) drop(c)
}

// ---- accounts ----

function onAccount(a: Account, m: { channel?: string; data?: unknown; li?: number }) {
  if (m.channel === 'account_positions' && Array.isArray(m.data)) {
    const li = Number(m.li ?? 0)
    if (a.positions && li && li < a.li) return
    if (li) a.li = li
    const rows = m.data as Record<string, unknown>[]
    const keyOf = (r: Record<string, unknown>) => `${r.s}:${r.d}:${r.I ?? ''}`
    const now = new Set(rows.map(keyOf))
    for (const k of [...a.opened.keys()]) {
      if (now.has(k)) continue
      a.opened.delete(k)
      // What was said of one that has gone says nothing of the next one on its side, which may be in this same message.
      a.told.delete(k.split(':', 2).join(':'))
    }
    const first = a.positions == null
    a.positions = rows.map(r => {
      const key = keyOf(r)
      // One that appears while we watch opened at its first message. The first snapshot doesn't say when what it found had
      // opened, and the message's own time would make a trade of two days a new one, and your agent's nobody's: it has the
      // time the last read gave, if any, until the next one says (noteOpened).
      if (!a.opened.has(key)) a.opened.set(key, first ? { at: a.told.get(`${r.s}:${r.d === 'ask' ? 'ask' : 'bid'}`) ?? 0, sure: false } : { at: Number(r.t ?? Date.now()), sure: true })
      return {
        symbol: String(r.s),
        side: r.d === 'ask' ? 'ask' : 'bid',
        amount: String(r.a),
        entry_price: String(r.p),
        margin: String(r.m ?? '0'),
        funding: String(r.f ?? '0'),
        isolated: Boolean(r.i),
        liquidation_price: r.l == null ? null : String(r.l),
        created_at: a.opened.get(key)!.at,
      }
    })
    return
  }
  if (m.channel === 'account_info' && m.data && typeof m.data === 'object') {
    const d = m.data as Record<string, unknown>
    if (d.code != null || d.ae == null) return
    a.info = {
      balance: String(d.b),
      account_equity: String(d.ae),
      available_to_spend: String(d.as),
      available_to_withdraw: String(d.aw),
      pending_balance: String(d.pb ?? '0'),
      positions_count: Number(d.pc ?? 0),
      at: Number(d.t ?? Date.now()),
    }
    return
  }
  if (m.channel === 'account_trades' && Array.isArray(m.data)) {
    const fills = (m.data as Record<string, unknown>[])
      .filter(r => r.h != null && r.s != null)
      .map(
        (r): StreamFill => ({
          history_id: Number(r.h),
          order_id: r.i == null ? null : Number(r.i),
          symbol: String(r.s),
          side: String(r.ts),
          amount: String(r.a),
          price: String(r.p),
          entry_price: String(r.o),
          fee: String(r.f ?? '0'),
          pnl: String(r.n ?? '0'),
          cause: String(r.tc ?? 'normal'),
          created_at: Number(r.t),
        }),
      )
    if (!fills.length) return
    a.fills += fills.length
    for (const fn of st.listeners) {
      try {
        fn(a.wallet, fills)
      } catch (e) {
        console.error('pacifica stream fills', e instanceof Error ? e.message : e)
      }
    }
  }
}

function sweep() {
  const t = Date.now()
  sweepCandles(t)
  for (const [w, a] of st.accounts) {
    if (t - a.wanted < IDLE_MS || t < a.pinnedUntil) continue
    a.gone = true
    st.accounts.delete(w)
    if (a.retry) clearTimeout(a.retry)
    try {
      a.ws?.close()
    } catch {}
  }
}

/** Open or opening, and not a word for too long. */
const silent = (a: Account) => a.ws != null && Date.now() - Math.max(a.since, a.heard) > ACCOUNT_SILENT_MS

/**
 * Follows an account on the stream: its balance, positions and fills. Call it whenever someone looks at
 * the account (or the engine needs it); `pinMs` keeps it followed that long even with no one looking.
 */
export function watchAccount(wallet: string, pinMs = 0) {
  if (!enabled() || !wallet || wallet.startsWith('guest')) return
  let a = st.accounts.get(wallet)
  if (!a) {
    a = { ws: null, open: false, since: 0, heard: 0, retries: 0, ping: null, retry: null, wallet, wanted: 0, pinnedUntil: 0, info: null, positions: null, li: 0, opened: new Map(), told: new Map(), fills: 0, gone: false }
    st.accounts.set(wallet, a)
  }
  const acc = a
  acc.wanted = Date.now()
  if (pinMs) acc.pinnedUntil = Math.max(acc.pinnedUntil, Date.now() + pinMs)
  // Gone quiet, or due for a new one: let go, and until the next one's first snapshot callers ask the API.
  if (silent(acc) || (acc.open && Date.now() - acc.since > RENEW_MS)) drop(acc)
  connect(
    acc,
    ws => {
      // A new connection starts from a new snapshot.
      acc.positions = null
      acc.info = null
      acc.li = 0
      for (const source of ['account_info', 'account_positions', 'account_trades']) send(ws, { method: 'subscribe', params: { source, account: wallet } })
    },
    m => onAccount(acc, m),
    () => !acc.gone,
  )
  st.sweep ??= unref(setInterval(sweep, 30_000))
}

/**
 * The account as the stream has it, or null until its first positions snapshot on an open connection, and once that
 * connection has gone quiet.
 * `info` stays null for an account that has never deposited.
 */
export function streamAccount(wallet: string): { info: StreamInfo | null; positions: StreamPosition[]; fills: number } | null {
  const a = st.accounts.get(wallet)
  if (!a || !a.open || !a.positions || silent(a)) return null
  return { info: a.info, positions: a.positions, fills: a.fills }
}

/**
 * A REST read of the positions says when each one opened; the stream's first snapshot doesn't. It shows what the stream
 * missed too: a connection can stop saying what changed and still answer every ping. That one is let go, and callers ask
 * the API until the next one's first snapshot.
 */
export function noteOpened(wallet: string, positions: { symbol: string; side: string; created_at: number }[]) {
  const a = st.accounts.get(wallet)
  if (!a) return
  a.told = new Map(positions.map(p => [`${p.symbol}:${p.side}`, p.created_at]))
  if (!a.positions) return
  const has = a.positions
  if (a.open && positions.some(p => p.created_at > 0 && Date.now() - p.created_at > MISSED_MS && !has.some(x => x.symbol === p.symbol && x.side === p.side))) return drop(a)
  for (const [key, { sure }] of a.opened) {
    if (sure) continue
    const [symbol, side] = key.split(':')
    const p = positions.find(x => x.symbol === symbol && x.side === side)
    if (p?.created_at) {
      a.opened.set(key, { at: p.created_at, sure: true })
      for (const q of a.positions) if (q.symbol === symbol && q.side === side) q.created_at = p.created_at
    }
  }
}

/** Whether a position in the stream's first snapshot still waits for its opening time from a REST read. */
export function needsOpened(wallet: string): boolean {
  const a = st.accounts.get(wallet)
  return Boolean(a && [...a.opened.values()].some(v => !v.sure))
}

/** Called with every one-minute candle the stream sends, of the markets somebody follows by the minute (`followCandles`). */
export function onStreamMinute(fn: (symbol: string, c: { ts: number; h: number; l: number }) => void) {
  ;(st.minutes ??= new Set()).add(fn)
}

/** Called with every fill the stream sees, for any account it follows. */
export function onStreamFills(fn: (wallet: string, fills: StreamFill[]) => void) {
  st.listeners.add(fn)
}

/** For the health line. */
export function streamStatus(): { prices: boolean; pricesAgeMs: number | null; charts: number; accounts: number; open: number } {
  return {
    prices: st.prices.open,
    pricesAgeMs: st.prices.at ? Date.now() - st.prices.at : null,
    charts: st.candles.open ? st.candles.want.size : 0,
    accounts: st.accounts.size,
    open: [...st.accounts.values()].filter(a => a.open).length,
  }
}
