import { db, keeps } from '@/lib/db'
import type { Priority } from './pacbudget'
import { pacCandlesBetween } from './pacifica'
import type { Candle } from './types'

/**
 * Every pair's closed 15-minute candles, kept: the one price history its looks, its test on past prices and a strategy
 * you type all read. Pacifica charges a page of candles the same whether it holds 3 or 3,000 (12 credits, measured
 * 22 Dec), and a setup is read on the last closed 15-minute candle. So a pair is asked for once after each candle
 * closes, only for what's new, and the engine and the web app share what either of them read. That is what lets it
 * practise on any pair: before, each look asked for two pages a pair. Hours are built from these candles; they match
 * Pacifica's own hourly candles exactly.
 */

const M15 = 900_000
const H1 = 3_600_000
/** The 30 days a test runs over, and the 160 hours its first look reads. */
export const KEEP_DAYS = 38
const KEEP = KEEP_DAYS * 86_400_000
/** A candle is read this long after it closes, once the exchange has finished writing it. */
const SETTLE = 8_000
/** A closed candle the exchange doesn't show yet is asked for again until this long after it closed, and this often. */
const LATE = 180_000
const AGAIN = 20_000

/** Where the candles come from; a test answers for it without the network. */
export const historyDeps = { candles: (symbol: string, start: number, end: number, kind?: Priority) => pacCandlesBetween(symbol, '15m', start, end, kind) }

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS pac_m15 (symbol TEXT NOT NULL, ts INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, PRIMARY KEY (symbol, ts)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pac_m15_upto (symbol TEXT PRIMARY KEY, upto INTEGER NOT NULL);
  `)
  ready = keeps()
}

/** When the candle forming now opened. In a candle's first seconds, the one before still counts as forming. */
export const formingAt = (nowMs: number) => Math.floor((nowMs - SETTLE) / M15) * M15

const mem = new Map<string, { upto: number; rows: Candle[] }>()
/** Read a moment ago without the newest candle: the next to ask gets the same, instead of paying for another page. */
const late = new Map<string, { open: number; until: number; rows: Candle[] }>()
const loading = new Map<string, Promise<Candle[]>>()

/** A pair's closed 15-minute candles, oldest first, up to the last one closed. Throws when they can't be had. */
export async function closedCandles(symbol: string, o: { now?: number; kind?: Priority } = {}): Promise<Candle[]> {
  const open = formingAt(o.now ?? Date.now())
  const hit = mem.get(symbol)
  if (hit && hit.upto >= open) return hit.rows
  const soon = late.get(symbol)
  if (soon && soon.open === open && (o.now ?? Date.now()) < soon.until) return soon.rows
  // A read that may wait for room (practice) is never the one your own tap joins.
  const key = `${o.kind ?? '-'}:${symbol}`
  const going = loading.get(key)
  if (going) return going
  const p = load(symbol, open, o).finally(() => loading.delete(key))
  loading.set(key, p)
  return p
}

async function load(symbol: string, open: number, o: { now?: number; kind?: Priority }): Promise<Candle[]> {
  table()
  const from = open - KEEP
  const kept = () => db().prepare('SELECT ts, o, h, l, c, v FROM pac_m15 WHERE symbol = ? AND ts >= ? AND ts < ? ORDER BY ts').all(symbol, from, open) as Candle[]
  const upto = (db().prepare('SELECT upto FROM pac_m15_upto WHERE symbol = ?').get(symbol) as { upto: number } | undefined)?.upto ?? 0
  let rows = kept()
  if (upto < open) {
    // Only what's new, with the last two again in case the exchange corrected them; all of it the first time.
    const last = rows[rows.length - 1]?.ts
    const got = (await historyDeps.candles(symbol, last != null ? last - 2 * M15 : from, open, o.kind)).filter(c => c.ts >= from && c.ts < open && c.ts % M15 === 0)
    const there = got.some(c => c.ts === open - M15) || (o.now ?? Date.now()) - open > LATE
    db()
      .transaction(() => {
        const put = db().prepare('INSERT OR REPLACE INTO pac_m15 (symbol, ts, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?)')
        for (const c of got) put.run(symbol, c.ts, c.o, c.h, c.l, c.c, c.v ?? 0)
        db().prepare('DELETE FROM pac_m15 WHERE symbol = ? AND ts < ?').run(symbol, from - 86_400_000)
        if (there) db().prepare('INSERT INTO pac_m15_upto (symbol, upto) VALUES (?, ?) ON CONFLICT(symbol) DO UPDATE SET upto = excluded.upto').run(symbol, open)
      })
      .immediate()
    rows = kept()
    if (!there) {
      late.set(symbol, { open, until: (o.now ?? Date.now()) + AGAIN, rows })
      return rows
    }
  }
  late.delete(symbol)
  mem.set(symbol, { upto: open, rows })
  return rows
}

/** What is kept of a pair already, without asking the exchange: for a test over 30 days, when it can't be asked just now. */
export function keptCandles(symbol: string, now = Date.now()): Candle[] {
  table()
  const open = formingAt(now)
  return db().prepare('SELECT ts, o, h, l, c, v FROM pac_m15 WHERE symbol = ? AND ts >= ? AND ts < ? ORDER BY ts').all(symbol, open - KEEP, open) as Candle[]
}

/** Hours from 15-minute candles: first open, highest high, lowest low, last close. */
export function hoursOf(m15: Candle[]): Candle[] {
  const out: Candle[] = []
  for (const c of m15) {
    const ts = Math.floor(c.ts / H1) * H1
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

/** The candles a look reads now: the closed ones, and the one forming drawn from the live price. */
export function liveCandles(closed: Candle[], price: number, nowMs: number): { m15: Candle[]; h1: Candle[] } {
  const ts = formingAt(nowMs)
  const o = closed[closed.length - 1]?.c ?? price
  const forming: Candle = { ts, o, h: Math.max(o, price), l: Math.min(o, price), c: price, v: 0 }
  return { m15: [...closed.slice(-119), forming], h1: hoursOf([...closed.slice(-645), forming]).slice(-160) }
}

/** The last closed candle isn't the one just before now: the feed is behind, so an old moment could decide now. */
export const behind = (closed: Candle[], nowMs: number) => (closed[closed.length - 1]?.ts ?? 0) < formingAt(nowMs) - M15

/** Forgets what this process holds (tests). */
export function forgetHistory() {
  mem.clear()
  late.clear()
  loading.clear()
}
