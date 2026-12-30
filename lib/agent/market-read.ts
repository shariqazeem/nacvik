import { atr, ema } from '@/lib/ta/indicators'
import type { YourLevel } from './marks'
import type { OwnNow, PlaceNow, WentWith } from './own'
import { RANGES } from './ways'
import { levels } from '@/lib/ta/structure'
import { levelWas, type LevelWas } from '@/lib/levels'
import type { Candle } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'

/*
 * The market read and a trade's context, as pure functions: no fetching, so the browser runs the same code as
 * the server (an example trade's lessons are read exactly as a real one's). `read.ts` re-exports all of it.
 */

/**
 * What the market looked like at a moment: trend, how far price just moved, RSI, the nearest
 * support and resistance, and how much it usually moves. The agent reads this at every trade you
 * make, so it can tell which setups you win with and which ones cost you.
 */

export type MarketRead = {
  price: number
  /** The 1-hour trend: EMA 20 against EMA 50. */
  trend: 'up' | 'down' | 'flat' | null
  /** Price change over the last hour and day, as fractions. */
  move1h: number | null
  move24h: number | null
  rsi15m: number | null
  rsi1h: number | null
  /** Nearest support below and resistance above, from levels price respected at least twice (1h). */
  support: number | null
  resistance: number | null
  /** What price did at each of them before: held, turned down, or both (lib/levels.ts). */
  supportWas?: LevelWas | null
  resistanceWas?: LevelWas | null
  /**
   * When the level is one of your marks (a level, a zone's edge, a line where it runs now), how its reason names
   * it: "to your mark at $57.62". Your marks come before its own levels.
   */
  supportYours?: string | null
  resistanceYours?: string | null
  /** A normal hour's range (ATR 14 on 1h), as a fraction of price. */
  atr1h: number | null
  /** Events on the last closed 15-minute candle, the moments the agent acts on: */
  /** it wicked into support and closed back above it, */
  bouncedSupport?: boolean
  /** it wicked into resistance and closed back below it, */
  rejectedResistance?: boolean
  /** or it pulled back to the 15-minute EMA 20 in the trend's direction and held. */
  heldPullbackUp?: boolean
  heldPullbackDown?: boolean
  /** That candle: its close, whether it closed up, and RSI at it and at the one before (an RSI turn). */
  last?: { c: number; up: boolean; rsi: number | null; rsiWas: number | null }
  /** The highest and lowest price of the 4, 12 and 24 hours before that candle (a breakout). */
  range?: { h: number; hi: number; lo: number }[]
  /** Your strategy's own conditions at that candle's close (`at`, in ms), a side each (./ownread.ts). */
  own?: { at: number; long?: OwnNow; short?: OwnNow; /** Where its stop goes for each, and its take profit, when that's a place on the chart. */ stop?: { long: PlaceNow | null; short: PlaceNow | null }; target?: { long: PlaceNow | null; short: PlaceNow | null } }
}

/** A read whose candles are behind keeps its trend and levels, and has no moment to act on. */
export const NO_MOMENT = { bouncedSupport: false, rejectedResistance: false, heldPullbackUp: false, heldPullbackDown: false, last: undefined, range: undefined, own: undefined } satisfies Partial<MarketRead>

/** Wilder's RSI on closes. */
export function rsi(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) return null
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const d = candles[i].c - candles[i - 1].c
    if (d >= 0) gain += d
    else loss -= d
  }
  gain /= period
  loss /= period
  for (let i = period + 1; i < candles.length; i++) {
    const d = candles[i].c - candles[i - 1].c
    gain = (gain * (period - 1) + Math.max(d, 0)) / period
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period
  }
  if (loss === 0) return 100
  return 100 - 100 / (1 + gain / loss)
}

/**
 * The highest and the lowest price of the `h` hours before the last closed candle, and when each was: what a breakout has
 * to pass. Null without that many candles.
 */
export function edgesOf(m15: Candle[], h: number, fineMin = 15): { hi: number; lo: number; hiAt: number; loAt: number } | null {
  const n = Math.round((h * 60) / fineMin)
  if (m15.length < n + 2) return null
  const over = m15.slice(-n - 2, -2)
  let [top, low] = [over[0], over[0]]
  for (const c of over) {
    if (c.h > top.h) top = c
    if (c.l < low.l) low = c
  }
  return { hi: top.h, lo: low.l, hiAt: top.ts, loAt: low.ts }
}

/**
 * `m15` is the fine timeframe with the forming candle last: 15-minute candles live, and on an hourly Hard
 * Day the hourly candles themselves (`fineMin` 60), so "the last hour" stays an hour either way.
 */
export function readCandles(m15: Candle[], h1: Candle[], price: number, fineMin = 15, yours: YourLevel[] = [], zoneHalf: number | null = null): MarketRead {
  const e20 = h1.length >= 50 ? ema(h1, 20) : null
  const e50 = h1.length >= 50 ? ema(h1, 50) : null
  const trend = e20 != null && e50 != null ? (e20 > e50 * 1.002 ? 'up' : e20 < e50 * 0.998 ? 'down' : 'flat') : null
  const back = Math.max(1, Math.round(60 / fineMin) - 1)
  const hourAgo = m15.length >= back + 2 ? m15[m15.length - 1 - back].o : null
  const dayAgo = h1.length >= 25 ? h1[h1.length - 24].o : null
  const found = h1.length >= 30 ? levels(h1.slice(-130)).filter(l => l.touches >= 2) : []
  const below = found.filter(l => l.price < price).sort((a, b) => b.price - a.price)[0]
  const above = found.filter(l => l.price > price).sort((a, b) => a.price - b.price)[0]
  // Your marks come first: the nearest of yours below and above price stand in for its own.
  const yb = yours.filter(l => l.price > 0 && l.price < price).sort((a, b) => b.price - a.price)[0]
  const ya = yours.filter(l => l.price > price).sort((a, b) => a.price - b.price)[0]
  const support = yb?.price ?? below?.price ?? null
  const resistance = ya?.price ?? above?.price ?? null
  const a = h1.length >= 15 ? atr(h1, 14) : null
  // The last closed candle (the one still forming would change under the agent's feet).
  const k = m15.length >= 2 ? m15[m15.length - 2] : null
  // How close price must come to count as a touch: from its volatility, or your zone's half-width when you draw zones.
  const tol = Math.max(0.0025, (a != null && price > 0 ? a / price : 0.01) * 0.3, zoneHalf ?? 0)
  const ema15 = m15.length >= 40 ? ema(m15.slice(0, -1), 20) : null
  // A real test of a level: price came to it from a distance in the last hour, not chop sitting on it.
  const before = m15.slice(-6, -2)
  const cameDown = support != null && before.some(c => c.c >= support * (1 + 2.5 * tol))
  const cameUp = resistance != null && before.some(c => c.c <= resistance * (1 - 2.5 * tol))
  const events = k
    ? {
        bouncedSupport: support != null && cameDown && k.l <= support * (1 + tol) && k.c > support,
        rejectedResistance: resistance != null && cameUp && k.h >= resistance * (1 - tol) && k.c < resistance,
        heldPullbackUp: trend === 'up' && ema15 != null && k.l <= ema15 && k.c > ema15 && k.c >= k.o,
        heldPullbackDown: trend === 'down' && ema15 != null && k.h >= ema15 && k.c < ema15 && k.c <= k.o,
        last: { c: k.c, up: k.c > k.o, rsi: rsi(m15.slice(-101, -1)), rsiWas: rsi(m15.slice(-102, -2)) },
        range: RANGES.flatMap(h => {
          const e = edgesOf(m15, h, fineMin)
          return e ? [{ h, hi: e.hi, lo: e.lo }] : []
        }),
      }
    : {}
  return {
    ...events,
    price,
    trend,
    move1h: hourAgo ? price / hourAgo - 1 : null,
    move24h: dayAgo ? price / dayAgo - 1 : null,
    rsi15m: rsi(m15.slice(-100)),
    rsi1h: rsi(h1.slice(-100)),
    support,
    resistance,
    supportWas: yb ? null : below ? levelWas(below) : null,
    resistanceWas: ya ? null : above ? levelWas(above) : null,
    supportYours: yb?.to ?? null,
    resistanceYours: ya?.to ?? null,
    atr1h: a != null && price > 0 ? a / price : null,
  }
}

/** A trade's own facts next to the market read: what the agent compares across your trades. */
export type TradeContext = Partial<MarketRead> & {
  side: Side
  leverage: number
  /** The margin as a share of everything in the account at the time. */
  riskPct: number
  stopPct: number | null
  targetPct: number | null
  /** Minutes since your previous trade closed, and how it ended. */
  sinceLastMin: number | null
  lastResult: 'win' | 'loss' | null
  /** This trade's margin against the previous one's. */
  sizeVsLast: number | null
  withTrend: boolean | null
  /** Bought after a big run up, or shorted after a big drop. */
  chased: boolean | null
  /** Bought near support, or shorted near resistance. */
  atLevel: boolean | null
  hourUtc: number
  /** A practice trade on the basics, before it had your strategy: never counted toward ready. */
  basics?: boolean
  /** Practice on the strategy your Start here lessons wrote (also `basics`: it never counts toward ready). */
  lessons?: boolean
  /** The way out it went in with (./own.ts): it closes by that one, whatever its rules are by then. */
  leave?: WentWith
  /** What of it came true and closed it, in words. */
  left?: string
}

export function tradeContext(
  read: MarketRead | null,
  t: { side: Side; leverage: number; margin: number; equity: number; entry: number; stop: number | null; target: number | null },
  prev: { closedAt: number; pnl: number; margin: number } | null,
  nowSec: number,
): TradeContext {
  const room = read?.atr1h != null ? Math.max(0.03, 2 * read.atr1h) : 0.03
  const near = read?.atr1h != null ? Math.max(0.015, read.atr1h) : 0.015
  const toSupport = read?.support ? (t.entry - read.support) / t.entry : null
  const toResistance = read?.resistance ? (read.resistance - t.entry) / t.entry : null
  return {
    ...(read ?? {}),
    // Why it went in says it already, in words.
    own: undefined,
    side: t.side,
    leverage: t.leverage,
    riskPct: t.equity > 0 ? t.margin / t.equity : 0,
    stopPct: t.stop != null ? Math.abs(t.entry - t.stop) / t.entry : null,
    targetPct: t.target != null ? Math.abs(t.target - t.entry) / t.entry : null,
    sinceLastMin: prev ? Math.round((nowSec - prev.closedAt) / 60) : null,
    lastResult: prev ? (prev.pnl < -0.0005 ? 'loss' : 'win') : null,
    sizeVsLast: prev && prev.margin > 0 ? t.margin / prev.margin : null,
    withTrend: read?.trend == null || read.trend === 'flat' ? null : (t.side === 'long') === (read.trend === 'up'),
    chased: read?.move1h == null ? null : t.side === 'long' ? read.move1h > room : read.move1h < -room,
    atLevel: t.side === 'long' ? (toSupport != null ? toSupport >= 0 && toSupport <= near : null) : toResistance != null ? toResistance >= 0 && toResistance <= near : null,
    hourUtc: new Date(nowSec * 1000).getUTCHours(),
  }
}
