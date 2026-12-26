import { db, keeps } from '@/lib/db'
import { hoursOf } from './charts'
import { daysOf, stretch, type Day } from './days'
import { costOf, mayCall, waitTurn, type Priority } from './pacbudget'
import { MarketDataError, pacCandlesBetween } from './pacifica'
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
export const historyDeps = {
  candles: (symbol: string, start: number, end: number, kind?: Priority) => pacCandlesBetween(symbol, '15m', start, end, kind),
  older: (symbol: string, tf: OlderTf, start: number, end: number) => pacCandlesBetween(symbol, tf, start, end, 'background'),
}

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS pac_m15 (symbol TEXT NOT NULL, ts INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, PRIMARY KEY (symbol, ts)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pac_m15_upto (symbol TEXT PRIMARY KEY, upto INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pac_older (symbol TEXT NOT NULL, tf TEXT NOT NULL, ts INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, PRIMARY KEY (symbol, tf, ts)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pac_older_upto (symbol TEXT NOT NULL, tf TEXT NOT NULL, upto INTEGER NOT NULL, PRIMARY KEY (symbol, tf));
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

export { hoursOf }

/** The last thirty whole days of a pair, held until the next one is over. */
const month = new Map<string, { to: number; days: Day[] }>()
/** Them, out of what's kept here. Null when that doesn't reach today yet: then somebody has to read it first. */
export function daysHere(symbol: string, now = Date.now()): Day[] | null {
  const [from, to] = stretch(now)
  const hit = month.get(symbol)
  if (hit?.to === to) return hit.days
  table()
  const upto = (db().prepare('SELECT upto FROM pac_m15_upto WHERE symbol = ?').get(symbol) as { upto: number } | undefined)?.upto ?? 0
  if (upto < to) return null
  const rows = db().prepare('SELECT ts, o, h, l, c, v FROM pac_m15 WHERE symbol = ? AND ts >= ? AND ts < ? ORDER BY ts').all(symbol, from, to) as Candle[]
  const days = daysOf(hoursOf(rows), now)
  month.set(symbol, { to, days })
  return days
}
/** The same, read from the exchange when it has to be: one page at most, which the pair's practice and its tests then have too. */
export async function lastDays(symbol: string, o: { now?: number; kind?: Priority } = {}): Promise<Day[]> {
  const now = o.now ?? Date.now()
  const here = daysHere(symbol, now)
  if (here) return here
  const rows = await closedCandles(symbol, o)
  // Right after midnight its last candle can still be on its way: the day is whole enough without it, and it's read again.
  return daysHere(symbol, now) ?? daysOf(hoursOf(rows), now)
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

// ---- further back, for a strategy whose own conditions read it (lib/agent/own.ts) ---------------------------------

/**
 * The days a page of longer candles goes back: enough for a 200-candle average to have settled before the 30 days a test
 * runs over, or all there is. A page costs the same whatever it holds, so a pair's is asked for once a month: what lies
 * before the 15-minute candles kept here doesn't change, and from there on the longer ones are built from those.
 */
export const OLDER = { '1h': 120, '4h': 500, '1d': 1_500 } as const
export type OlderTf = keyof typeof OLDER
const OLDER_MS: Record<OlderTf, number> = { '1h': H1, '4h': 4 * H1, '1d': 24 * H1 }
const OLDER_TFS = Object.keys(OLDER) as OlderTf[]
const MONTH = 30 * 86_400_000
/** How long a page waits for room before it's given up, to be asked for again. */
const TURN = 90_000
/** The exchange had none: a pair a few days old, or a bad moment. Asked again after an hour. */
const none = new Map<string, number>()
/** Held by this process, as the closed ones are: they're looked at every minute. */
const olderMem = new Map<string, { upto: number; rows: Candle[] }>()

/** Up to where a pair's page is kept, by either process. */
function olderUpto(symbol: string, tf: OlderTf): number {
  table()
  return (db().prepare('SELECT upto FROM pac_older_upto WHERE symbol = ? AND tf = ?').get(symbol, tf) as { upto: number } | undefined)?.upto ?? 0
}
/** A page is asked for: it isn't here, or it's a month old. */
const olderDue = (symbol: string, tf: OlderTf, upto: number, at: number) => formingAt(at) - upto >= MONTH && (none.get(`${symbol}:${tf}`) ?? 0) <= at

function olderHere(symbol: string, tf: OlderTf, at: number): { upto: number; rows: Candle[] } {
  const key = `${symbol}:${tf}`
  const hit = olderMem.get(key)
  if (hit && formingAt(at) - hit.upto < MONTH) return hit
  const upto = olderUpto(symbol, tf)
  if (hit?.upto === upto) return hit
  const got = { upto, rows: db().prepare('SELECT ts, o, h, l, c, v FROM pac_older WHERE symbol = ? AND tf = ? ORDER BY ts').all(symbol, tf) as Candle[] }
  if (upto) olderMem.set(key, got)
  return got
}
/** What's here will do: it reaches the 15-minute candles kept, a week longer than it's new, or there is no more to be had. */
const reaches = (symbol: string, tf: OlderTf, upto: number, at: number) => formingAt(at) - upto < KEEP || (none.get(`${symbol}:${tf}`) ?? 0) > at

/**
 * A pair's longer candles from before the ones kept, oldest first, if they are here. Undefined when one of them isn't:
 * it's asked for then, and nobody waits for it here.
 */
export function olderNow(symbol: string, tfs: readonly OlderTf[], at = Date.now()): Partial<Record<OlderTf, Candle[]>> | undefined {
  const out: Partial<Record<OlderTf, Candle[]>> = {}
  let all = true
  for (const tf of tfs) {
    const { upto, rows } = olderHere(symbol, tf, at)
    if (olderDue(symbol, tf, upto, at)) olderRead(symbol, tf, at).catch(() => {})
    if (reaches(symbol, tf, upto, at)) out[tf] = rows
    else all = false
  }
  return all ? out : undefined
}

/** The same, waiting for them: for a test nobody is watching. Throws when they can't be had just now. */
export async function olderCandles(symbol: string, tfs: readonly OlderTf[], at = Date.now()): Promise<Partial<Record<OlderTf, Candle[]>>> {
  const out: Partial<Record<OlderTf, Candle[]>> = {}
  for (const tf of tfs) {
    let here = olderHere(symbol, tf, at)
    if (olderDue(symbol, tf, here.upto, at)) {
      const e = await olderRead(symbol, tf, at).then(() => null, (e: unknown) => e ?? new Error('no older candles'))
      if (e && !reaches(symbol, tf, here.upto, at)) throw e
      here = olderHere(symbol, tf, at)
    }
    out[tf] = here.rows
  }
  return out
}

/**
 * Pages are read one after another, and only while there's plenty of room: one costs an eighth of the exchange's minute,
 * which orders, accounts and the charts people open come out of too.
 */
const asked = new Map<string, Promise<void>>()
let queue: Promise<unknown> = Promise.resolve()
function olderRead(symbol: string, tf: OlderTf, at: number): Promise<void> {
  const key = `${symbol}:${tf}`
  const going = asked.get(key)
  if (going) return going
  const p = queue.then(() => readOlder(symbol, tf, at)).finally(() => asked.delete(key))
  asked.set(key, p)
  queue = p.catch(() => {})
  return p
}

/** The next page of these pairs that isn't here yet, read ahead: a strategy that looks far back is then tested at once. Null with none left, or no room. */
export async function olderAhead(symbols: readonly string[], at = Date.now()): Promise<string | null> {
  if (asked.size) return null
  for (const symbol of symbols)
    for (const tf of OLDER_TFS) {
      if (!olderDue(symbol, tf, olderUpto(symbol, tf), at)) continue
      if (!mayCall('background', costOf('/kline/'))) return null
      await olderRead(symbol, tf, at)
      return `${symbol} ${tf}`
    }
  return null
}

async function readOlder(symbol: string, tf: OlderTf, at: number): Promise<void> {
  const open = formingAt(at)
  // The other process may have read it while this one waited.
  if (!olderDue(symbol, tf, olderUpto(symbol, tf), at)) return
  if (!(await waitTurn('background', TURN, costOf('/kline/')))) throw new MarketDataError('Pacifica is busy; read later')
  const from = open - OLDER[tf] * 86_400_000
  const got = (await historyDeps.older(symbol, tf, from, open)).filter(c => c.ts >= from && c.ts + OLDER_MS[tf] <= open && c.ts % OLDER_MS[tf] === 0)
  if (!got.length) return void none.set(`${symbol}:${tf}`, at + 3_600_000)
  db()
    .transaction(() => {
      db().prepare('DELETE FROM pac_older WHERE symbol = ? AND tf = ?').run(symbol, tf)
      const put = db().prepare('INSERT OR REPLACE INTO pac_older (symbol, tf, ts, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      for (const c of got) put.run(symbol, tf, c.ts, c.o, c.h, c.l, c.c, c.v ?? 0)
      db().prepare('INSERT INTO pac_older_upto (symbol, tf, upto) VALUES (?, ?, ?) ON CONFLICT(symbol, tf) DO UPDATE SET upto = excluded.upto').run(symbol, tf, open)
    })
    .immediate()
}

/** Forgets what this process holds (tests). */
export function forgetHistory() {
  mem.clear()
  late.clear()
  loading.clear()
  none.clear()
  olderMem.clear()
  asked.clear()
  month.clear()
}
