import { behind, closedCandles, formingAt, hoursOf, KEEP_DAYS, liveCandles, olderNow } from '@/lib/markets/history'
import { priorityNow } from '@/lib/markets/pacbudget'
import { candlesFor } from '@/lib/markets/universe'
import type { Candle } from '@/lib/markets/types'
import { goesInAt, placesOf, walkTo } from './backtest'
import type { Strategy } from './learn'
import type { YourLevel } from './marks'
import { NO_MOMENT, readCandles, type MarketRead } from './market-read'
import { dueAt, leftWords, type Own, type OwnLeft, type WentWith } from './own'
import { olderFor, ownAt, readerOf, type OwnReader } from './ownread'

export * from './market-read'

/**
 * Reads a market now, at your zones' width when you draw zones (lib/agent/style.ts). Null when its candles can't be
 * had. A Pacifica pair is read from its kept candles (lib/markets/history.ts): the closed ones, asked for once each
 * time a 15-minute candle closes, and the one forming, drawn from the live price. `own`: the strategy's own conditions,
 * read on the closed ones.
 */
export async function readMarket(id: string, price: number, yours: YourLevel[] = [], zoneHalf: number | null = null, own?: Own): Promise<MarketRead | null> {
  try {
    const now = Date.now()
    if (!id.startsWith('pac-')) {
      const [m15, h1] = await Promise.all([candlesFor(id, '15m', 120), candlesFor(id, '1h', 160)])
      if (!m15.length || !h1.length) return null
      const read = readCandles(m15, h1, price, 15, yours, zoneHalf)
      return stale(m15, now) ? { ...read, ...NO_MOMENT } : read
    }
    const closed = await closedCandles(id.slice(4), { now, kind: priorityNow() })
    if (!closed.length) return null
    const { m15, h1 } = liveCandles(closed, price, now)
    const read = readCandles(m15, h1, price, 15, yours, zoneHalf)
    // Candles that stop early (a gap, a lagging feed) would let an old moment decide now: the read keeps its trend
    // and levels for the screens, and has no moment to act on.
    if (behind(closed, now)) return { ...read, ...NO_MOMENT }
    return own ? { ...read, own: ownNow(id.slice(4), closed, own, now) } : read
  } catch {
    return null
  }
}

/** How a strategy's own conditions stand on a Pacifica pair now, for the screen you set an order up on. Null when its candles can't be had. */
export async function ownOn(id: string, own: Own, now = Date.now()): Promise<MarketRead['own'] | null> {
  if (!id.startsWith('pac-')) return null
  const closed = await closedCandles(id.slice(4), { now, kind: priorityNow() })
  return !closed.length || behind(closed, now) ? null : (ownNow(id.slice(4), closed, own, now) ?? null)
}

const M15 = 900_000
/** When a setup came up, by its candle's close (ms), which way, and the price it closed at. */
export type CameUp = { at: number; side: 'long' | 'short'; price: number }
/**
 * When a setup came up on a pair after one candle's close and up to the newest, the oldest first: for somebody who only
 * wants to hear of it (lib/setupalerts.ts), by the same candles and the same reading an agent trades by. Null while they
 * can't be had, or the newest isn't here yet: so it is for every setup on that pair. While only what this one reads from
 * further back is on its way, it has read up to nowhere new.
 */
export async function cameUp(symbol: string, own: Own, after: number, now = Date.now()): Promise<{ upto: number; came: CameUp[] } | null> {
  const closed = await closedCandles(symbol, { now, kind: priorityNow() })
  const upto = formingAt(now)
  if (!closed.length || behind(closed, now)) return null
  const read = ownReads(symbol, closed, own, now)
  if (!read) return { upto: after, came: [] }
  const came: CameUp[] = []
  for (let at = after + M15; at <= upto; at += M15)
    for (const side of ['long', 'short'] as const) if (read.now(own, side, at).began) came.push({ at, side, price: closed.findLast(c => c.ts < at)!.c })
  return { upto, came }
}

/** A whole strategy that came up: with the lines it goes in with, and what it saw. */
export type WentUp = CameUp & { stop: number; target: number; why: string }
/**
 * The same for a strategy, by the look a test on past prices takes (./backtest.ts): one it would pass on, its stop too far or
 * its take profit too near, didn't come up. It did when it goes in as a candle closes, and wouldn't have that way as the one
 * before did.
 */
export async function strategyUp(symbol: string, s: Strategy, after: number, now = Date.now()): Promise<{ upto: number; came: WentUp[] } | null> {
  const closed = await closedCandles(symbol, { now, kind: priorityNow() })
  const upto = formingAt(now)
  if (!closed.length || behind(closed, now)) return null
  const own = s.own ? ownReads(symbol, closed, s.own, now) : null
  if (own === undefined) return { upto: after, came: [] }
  const m = { symbol, m15: closed, h1: hoursOf(closed), at: placesOf(closed), hours: 0, own }
  const goes = (T: number) => {
    walkTo(m, T)
    // The newest candle has only just opened: it isn't among the closed ones yet.
    const i = m.at.get(T) ?? (closed[closed.length - 1].ts + M15 === T ? closed.length : 0)
    const its = i ? goesInAt(s, m, i, T, closed[i - 1].c) : null
    return its && { at: T, price: closed[i - 1].c, ...its }
  }
  const came: WentUp[] = []
  let was = goes(after)
  for (let at = after + M15; at <= upto; at += M15) {
    const is = goes(at)
    if (is && is.side !== was?.side) came.push(is)
    was = is
  }
  return { upto, came }
}

/** Days of kept candles before the first look of a 30-day test: what reads further back asks for older ones. */
export const BEFORE_DAYS = KEEP_DAYS - 30

/** A pair's candles as far back as these conditions read them. Undefined until the older ones are here: they're on their way, and a look after that has them. */
function ownReads(symbol: string, closed: Candle[], own: Own, now: number): OwnReader | undefined {
  const far = olderFor(own, BEFORE_DAYS)
  const older = far.length ? olderNow(symbol, far, now) : {}
  return older && readerOf(closed, older)
}

/** Its own conditions on a pair now, or undefined while they can't be read. */
function ownNow(symbol: string, closed: Candle[], own: Own, now: number): MarketRead['own'] {
  const read = ownReads(symbol, closed, own, now)
  return read && ownAt(read, own, formingAt(now))
}

/** The way out a trade goes in with: counted from the candle its setup was read on, as a test on past prices counts it. */
export const goesWith = (own: Own | undefined, read: MarketRead, now = Date.now()): WentWith | undefined => own?.leave && { ...own.leave, from: read.own?.at ?? formingAt(now) }

/**
 * Whether a trade is to be closed now by the way out it went in with, and by what. `went` is when it was filled (ms), or now
 * for one that hasn't gone yet: what would close it has come true since its setup then, so it doesn't go. Every candle closed
 * since that setup counts, so one that went by while nobody looked is never missed; its time counts too while the pair's
 * candles can't be had. Null while nothing of it has come true.
 */
export async function leavesNow(symbol: string, leave: WentWith, side: 'long' | 'short', went: number, now = Date.now()): Promise<OwnLeft | null> {
  const from = leave.from ?? went
  if (leave[side]?.length) {
    const closed = await closedCandles(symbol, { now, kind: priorityNow() }).catch(() => [])
    const upto = Math.min(formingAt(now), (closed[closed.length - 1]?.ts ?? 0) + 15 * 60_000)
    const left = upto > from ? ownReads(symbol, closed, { leave }, now)?.leaves(leave, side, from, upto, from, went) : null
    if (left) return left
  }
  const due = dueAt(leave, from, went)
  return now >= due ? { at: due, rows: [] } : null
}

/** What of its way out has come true since its setup, for a trade that's about to go in: it would only close again, so it doesn't go. Null when nothing has. */
export async function overAlready(symbol: string, leave: WentWith | null | undefined, side: 'long' | 'short'): Promise<string | null> {
  const t = Date.now()
  const left = leave && (await leavesNow(symbol, leave, side, t, t))
  return left ? leftWords({ leave }, left) : null
}

/** The newest 15-minute candle is more than two frames old: the feed is behind. Candle times in ms (or seconds). */
export function stale(m15: { ts: number }[], nowMs: number, frameMs = 15 * 60_000): boolean {
  const last = m15[m15.length - 1]
  if (!last) return true
  const ts = last.ts < 1e12 ? last.ts * 1000 : last.ts
  return nowMs - ts > 2 * frameMs
}
