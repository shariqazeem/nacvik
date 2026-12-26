import { withPriority } from './pacbudget'
import { TF_MS, type Candle, type Tf } from './types'

/**
 * A chart's candles, read once and kept running. A page of candles is the dearest thing a screen asks of Pacifica (12 of
 * the 100 credits a minute, however long the page is), and only the newest candle ever changes: the closed ones are over,
 * and the one forming moves with the price Pacifica's stream already sends for every market. So a market's candles are
 * read when somebody opens its chart, and again once a candle has closed: behind what's shown, one after the other, and
 * after everybody else's reads. One read serves every length, every screen and everybody.
 *
 * A chart somebody looks at has more than that: Pacifica's own candle of it, about once a second (./pacstream.ts), with
 * its true high and low and what was traded. The last word on a candle comes just after its end and is what a read of it
 * would bring (measured 26 Dec), so a chart that's followed is read once.
 *
 * What happened while no prices came in isn't known, so after a hole in them the candles are read again, as they are
 * with no live prices at all: every 20 seconds at most for short candles, every minute for the others.
 */

/** What one read brings at least: all that a chart you can move back in time starts with. */
export const PAGE = 500
/** A candle is read this long after it closed, once Pacifica has finished writing it. */
const SETTLE = 8_000
/** Not there yet: asked for again this often, until it's this late. After that once a candle, as with a market that stopped. */
const AGAIN = 20_000
const LATE = 180_000
/** This long without a price is a hole. The stream sends one every 3 seconds. */
const HOLE = 15_000
/** When Pacifica won't answer after a hole, what's here still draws the chart for this long. */
const STILL_GOOD = 5 * 60_000
/** Nobody has looked at it for this long: let go. */
const IDLE = 3_600_000
/** How long a read is good for when no prices keep it running. */
const alone = (tf: Tf) => (tf === '1m' || tf === '5m' || tf === '15m' ? 20_000 : 60_000)
/** A chart Pacifica sends the candle of hears of it every second. This long without a word, and the prices move it again. */
const FED = 6_000

/** Reads the last `n` candles of a market, oldest first, the one forming last. */
export type ReadCandles = (symbol: string, tf: Tf, n: number) => Promise<Candle[]>

type Chart = {
  symbol: string
  tf: Tf
  /** Oldest first. The last one is forming; it's replaced, never changed, so what was handed out stays as it was. */
  rows: Candle[]
  /** How many were asked for. */
  asked: number
  readAt: number
  /** When the candle that was forming at that read opened: once it's over, the next read is due. */
  open: number
  /** The next read behind, not before this. */
  notBefore: number
  /** The last price it had, and whether they came without a hole since the read. */
  price: number | null
  pricedAt: number
  whole: boolean
  usedAt: number
  /** When Pacifica last sent its candle of this chart. */
  fedAt: number
}
/** Whoever wants to hear of a chart's newest candle as it moves. */
type Ear = (c: Candle) => void

type Shared = { charts: Map<string, Chart>; loading: Map<string, Promise<Chart>>; behind: Set<string>; queue: Promise<unknown>; ears: Map<string, Set<Ear>> }
// One set per process: Next compiles the start-up warm-up apart from the routes, so this module can load more than once.
const g = globalThis as typeof globalThis & { __nacvikCharts?: Shared }
const st: Shared = (g.__nacvikCharts ??= { charts: new Map(), loading: new Map(), behind: new Set(), queue: Promise.resolve(), ears: new Map() })

const keyOf = (symbol: string, tf: Tf) => `${symbol}:${tf}`

/** The price moves the candle forming at `at`, and opens the next one when that one is over. */
function move(rows: Candle[], price: number, at: number, ms: number) {
  const last = rows[rows.length - 1]
  if (!last || at < last.ts) return
  if (at < last.ts + ms) rows[rows.length - 1] = { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price }
  else rows.push({ ts: last.ts + Math.floor((at - last.ts) / ms) * ms, o: price, h: price, l: price, c: price, v: 0 })
}

/** Every market's price, as it comes in: each chart that's open moves with its own. */
export function chartPrices(prices: Map<string, { mark: number; at?: number }>) {
  const now = Date.now()
  for (const [key, c] of st.charts) {
    if (now - c.usedAt > IDLE) {
      st.charts.delete(key)
      continue
    }
    const p = prices.get(c.symbol)
    if (!p || !(p.mark > 0)) continue
    if (now - c.pricedAt > HOLE) c.whole = false
    c.price = p.mark
    c.pricedAt = now
    if (now - c.fedAt < FED) continue
    // The price's own time says which candle it's in, unless that clock is off.
    move(c.rows, p.mark, p.at != null && Math.abs(now - p.at) < HOLE ? p.at : now, TF_MS[c.tf])
    trim(c)
    const last = c.rows[c.rows.length - 1]
    if (last) tell(key, last)
  }
}
const trim = (c: Chart) => void (c.rows.length > c.asked + 60 && c.rows.splice(0, c.rows.length - c.asked))

/** Pacifica's own candle of a chart, whole, as it stands now. */
export function chartCandle(symbol: string, tf: Tf, x: Candle) {
  const key = keyOf(symbol, tf)
  const c = st.charts.get(key)
  if (c) feed(c, x)
  tell(key, x)
}
function feed(c: Chart, x: Candle) {
  const now = Date.now()
  const ms = TF_MS[c.tf]
  let i = c.rows.length - 1
  while (i >= 0 && c.rows[i].ts > x.ts) i--
  const last = c.rows[i]
  const newest = i === c.rows.length - 1
  if (last?.ts === x.ts) c.rows[i] = x
  else if (last && newest) {
    // Of one in between, nobody has heard a word.
    if (x.ts > last.ts + ms) c.whole = false
    c.rows.push(x)
    trim(c)
  }
  if (c.open === x.ts && now >= x.ts + ms) c.open = x.ts + ms
  c.fedAt = c.pricedAt = now
  if (newest) c.price = x.c
}

const tell = (key: string, x: Candle) => st.ears.get(key)?.forEach(fn => fn(x))
/** Calls `fn` with a chart's newest candle each time it moves, until what it gives back is called. */
export function hearChart(symbol: string, tf: Tf, fn: Ear): () => void {
  const key = keyOf(symbol, tf)
  const all = st.ears.get(key) ?? new Set<Ear>()
  st.ears.set(key, all.add(fn))
  return () => {
    all.delete(fn)
    if (!all.size && st.ears.get(key) === all) st.ears.delete(key)
  }
}

/** Asks Pacifica, and keeps the answer with what the prices have said since. */
async function load(symbol: string, tf: Tf, n: number, read: ReadCandles): Promise<Chart> {
  const key = keyOf(symbol, tf)
  const asked = Math.max(n, PAGE)
  const rows = [...(await read(symbol, tf, asked))]
  const now = Date.now()
  const ms = TF_MS[tf]
  const had = st.charts.get(key)
  const last = rows[rows.length - 1]
  // Closed by now, and not in the answer yet.
  const late = last ? now - (last.ts + ms) - SETTLE : 0
  if (last && had) {
    const live = now - had.pricedAt <= HOLE
    if (live) rows.push(...had.rows.filter(c => c.ts > last.ts))
    if (live && had.price != null) move(rows, had.price, had.pricedAt, ms)
  }
  const live = had && now - had.pricedAt <= HOLE
  const chart: Chart = {
    symbol,
    tf,
    rows,
    asked,
    readAt: now,
    open: last?.ts ?? now,
    notBefore: late < 0 ? 0 : now + (late > LATE ? ms : AGAIN),
    price: live ? had.price : null,
    pricedAt: live ? had.pricedAt : now,
    whole: true,
    usedAt: now,
    fedAt: had?.fedAt ?? 0,
  }
  st.charts.set(key, chart)
  return chart
}

/** One at a time for each chart. A read that waits for room behind a screen is never the one somebody waits for. */
function reading(symbol: string, tf: Tf, n: number, read: ReadCandles, lane: 'now' | 'behind'): Promise<Chart> {
  const key = `${lane}:${keyOf(symbol, tf)}:${Math.max(n, PAGE)}`
  const going = st.loading.get(key)
  if (going) return going
  const p = load(symbol, tf, n, read).finally(() => st.loading.delete(key))
  st.loading.set(key, p)
  return p
}

/** Reads it again behind what's shown, after the ones already waiting. It isn't urgent: what's shown is right but for a wick. */
function readBehind(c: Chart, read: ReadCandles) {
  const key = keyOf(c.symbol, c.tf)
  if (st.behind.has(key)) return
  st.behind.add(key)
  st.queue = st.queue
    .then(() => withPriority('background', () => reading(c.symbol, c.tf, c.asked, read, 'behind')))
    .catch(() => {
      const now = st.charts.get(key)
      if (now) now.notBefore = Date.now() + AGAIN
    })
    .finally(() => st.behind.delete(key))
}

/**
 * The last `n` candles as they stand now, asking nobody; null when they have to be read first. When a candle has closed
 * since they were read, the read that brings it as Pacifica wrote it starts behind.
 */
export function chartNow(symbol: string, tf: Tf, n: number, read: ReadCandles): Candle[] | null {
  const c = st.charts.get(keyOf(symbol, tf))
  if (!c || c.asked < n) return null
  const now = Date.now()
  if (!c.rows.length || !c.whole || now - c.pricedAt > HOLE) {
    if (now - c.readAt >= alone(tf)) return null
  } else if (now >= c.open + TF_MS[tf] + SETTLE && now >= c.notBefore) readBehind(c, read)
  c.usedAt = now
  return c.rows.slice(-n)
}

/** Whether somebody has had this chart open within the hour, so it's kept already. */
export const chartOpen = (symbol: string, tf: Tf) => st.charts.has(keyOf(symbol, tf))

/** The last `n` candles of a market, oldest first: as they stand, or read now. Throws when they can't be had. */
export async function chartCandles(symbol: string, tf: Tf, n: number, read: ReadCandles): Promise<Candle[]> {
  const has = chartNow(symbol, tf, n, read)
  if (has) return has
  try {
    return (await reading(symbol, tf, n, read, 'now')).rows.slice(-n)
  } catch (e) {
    const c = st.charts.get(keyOf(symbol, tf))
    if (c && c.asked >= n && c.rows.length && Date.now() - c.pricedAt < STILL_GOOD) return c.rows.slice(-n)
    throw e
  }
}

/** Hours from 15-minute candles: first open, highest high, lowest low, last close. */
export function hoursOf(m15: Candle[]): Candle[] {
  const out: Candle[] = []
  for (const c of m15) {
    const ts = Math.floor(c.ts / TF_MS['1h']) * TF_MS['1h']
    const h = out[out.length - 1]
    if (h && h.ts === ts) {
      h.h = Math.max(h.h, c.h)
      h.l = Math.min(h.l, c.l)
      h.c = c.c
      h.v = (h.v ?? 0) + (c.v ?? 0)
    } else out.push({ ts, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v ?? 0 })
  }
  return out
}

/** Forgets every chart (tests), and waits for nothing. */
export function forgetCharts() {
  st.charts.clear()
  st.loading.clear()
  st.behind.clear()
  st.queue = Promise.resolve()
}
