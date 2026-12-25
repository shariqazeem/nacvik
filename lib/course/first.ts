import { pastRun, type PastTrade } from '@/lib/agent/backtest'
import { AGENT_LIMITS } from '@/lib/agent/limits'
import { FRAME_MS, type Candle, type Frame, type Tf } from '@/lib/markets/types'
import { grossPnl, hitLiquidation, hitStop, hitTarget, liquidationPrice, stopProblem, TAKER_FEE, type Side } from '@/lib/practice/math'
import { cleanAnswers, hasLessons, lessonsStrategy, type StartAnswers } from './start'

/**
 * A first trade with practice money and no wallet: the last day of real prices, played back faster than it happened.
 *
 * - The prices are the exchange's own candles, never made up. Between a candle's open and its close we only know its
 *   high and its low, so price goes open, the near end, the far end, close, and what you see on the chart is what
 *   your stop and take profit are checked against. When one step touches both, the stop counts first.
 * - Fees are the exchange's, on the way in and on the way out. Every trade has a stop.
 * - What your trades say is kept as the same answers Start here keeps (./start.ts), so a wallet connected later starts
 *   with an agent that already practises your way. It never counts toward ready: only its practice on live prices does.
 *
 * Pure: no network, no database, no clock of its own. The browser runs it, and so do the tests.
 */

/** Practice money a visitor starts with. */
export const FIRST_ACCOUNT = 1_000

// ---- the prices ------------------------------------------------------------------------------------------------------

/** The way price goes inside a candle: one that closed up touches its low first, one that closed down its high. */
const way = (c: Candle): [number, number, number, number] => (c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c])

/** Where it is after a share of that way (0 at the open, 1 at the close), and which of its three legs that's on. */
function along(p: [number, number, number, number], share: number): { at: number; leg: number } {
  const d = [Math.abs(p[1] - p[0]), Math.abs(p[2] - p[1]), Math.abs(p[3] - p[2])]
  const all = d[0] + d[1] + d[2]
  let left = Math.min(1, Math.max(0, share)) * all
  for (let i = 0; i < 3; i++) {
    if (left <= d[i] || i === 2) return { at: d[i] > 0 ? p[i] + ((p[i + 1] - p[i]) * Math.min(left, d[i])) / d[i] : p[i], leg: i }
    left -= d[i]
  }
  return { at: p[3], leg: 2 }
}

export type Playback = {
  tf: Frame
  /** The first and the last moment there are prices for (ms). */
  from: number
  to: number
  priceAt(ms: number): number
  /** The highest and the lowest price between two moments, both ends included. */
  between(a: number, b: number): { hi: number; lo: number }
  /**
   * A chart of another timeframe as it stood at a moment: how many of its candles had closed, and the one still
   * forming, built from the fine ones. `candles` is that timeframe's own list, oldest first.
   */
  asOf(candles: Candle[], tf: Tf, ms: number): { closed: number; forming: Candle | null }
}

/** Plays fine candles back (oldest first). Null when there are too few to trade on. */
export function playback(fine: Candle[], tf: Frame): Playback | null {
  const cs = fine.filter(c => c.o > 0 && c.h >= c.l && c.l > 0)
  if (cs.length < 12) return null
  const bar = FRAME_MS[tf]
  const from = cs[0].ts
  const to = cs[cs.length - 1].ts + bar
  /** The candle a moment falls in; in a gap (a minute nobody traded), the last one before it. */
  const find = (ms: number) => {
    let a = 0
    let b = cs.length - 1
    while (a < b) {
      const m = (a + b + 1) >> 1
      if (cs[m].ts <= ms) a = m
      else b = m - 1
    }
    return a
  }
  const share = (i: number, ms: number) => Math.min(1, Math.max(0, (ms - cs[i].ts) / bar))
  const priceAt = (ms: number) => {
    const i = find(ms)
    return along(way(cs[i]), share(i, ms)).at
  }
  /** The ends of one stretch of one candle, and every corner of its way in between. */
  const stretch = (i: number, a: number, b: number) => {
    const p = way(cs[i])
    const s = along(p, a)
    const e = along(p, b)
    const seen = [s.at, e.at]
    for (let k = s.leg + 1; k <= e.leg; k++) seen.push(p[k])
    return { hi: Math.max(...seen), lo: Math.min(...seen) }
  }
  const between = (a: number, b: number) => {
    const [x, y] = a <= b ? [a, b] : [b, a]
    const i = find(x)
    const j = find(y)
    if (i === j) return stretch(i, share(i, x), share(i, y))
    const first = stretch(i, share(i, x), 1)
    const last = stretch(j, 0, share(j, y))
    let hi = Math.max(first.hi, last.hi)
    let lo = Math.min(first.lo, last.lo)
    for (let k = i + 1; k < j; k++) {
      hi = Math.max(hi, cs[k].h)
      lo = Math.min(lo, cs[k].l)
    }
    return { hi, lo }
  }
  const asOf: Playback['asOf'] = (candles, frame, ms) => {
    const step = FRAME_MS[frame]
    let closed = 0
    while (closed < candles.length && candles[closed].ts + step <= ms) closed++
    const start = Math.floor(ms / step) * step
    // Before the fine candles begin there's nothing to build it from: the candle as it closed.
    if (start < from) return { closed, forming: candles[closed]?.ts === start ? candles[closed] : null }
    const i = find(start)
    if (cs[i].ts + bar <= start) return { closed, forming: null }
    const { hi, lo } = between(Math.max(start, cs[i].ts), ms)
    return { closed, forming: { ts: start, o: cs[i].o, h: hi, l: lo, c: priceAt(ms), v: 0 } }
  }
  return { tf, from, to, priceAt, between, asOf }
}

// ---- the trade -------------------------------------------------------------------------------------------------------

/** How it ended: at your stop, at your take profit, by your own hand, or because the day's prices ran out. */
export type FirstEnd = 'stop' | 'target' | 'hand' | 'liquidated' | 'now'

export type FirstTrade = {
  symbol: string
  side: Side
  margin: number
  lev: number
  entry: number
  /** When it opened, on the clock of the prices it was made on (ms). */
  at: number
  stop: number
  target: number | null
  /** The stop as you opened it: moving it is something your agent notices. */
  firstStop: number
  liq: number
  /** The highest and the lowest price while it was open. */
  hi: number
  lo: number
  /** The level the stop sits just past, and how many times price had turned there. */
  level: { price: number; turns: number } | null
  exit: number | null
  closedAt: number | null
  how: FirstEnd | null
  pnl: number | null
}

const dir = (side: Side) => (side === 'long' ? 1 : -1)
const cents = (n: number) => Math.round(n * 100) / 100

/** What it makes if it closes at a price, after the fee on the way in and on the way out. */
export function gainAt(t: Pick<FirstTrade, 'side' | 'margin' | 'lev' | 'entry'>, price: number): number {
  const size = t.margin * t.lev
  const qty = size / t.entry
  return grossPnl(t.side, qty, t.entry, price) - (size + qty * price) * TAKER_FEE
}

/** What it loses at its stop, as a share of the account (0.02 = 2%): what a trade risks. */
export const riskOf = (t: Pick<FirstTrade, 'side' | 'margin' | 'lev' | 'entry' | 'firstStop'>, account = FIRST_ACCOUNT) => Math.max(0, -gainAt(t, t.firstStop)) / account

export type FirstOrder = {
  symbol: string
  maxLeverage: number
  side: Side
  margin: number
  lev: number
  price: number
  stop: number
  target: number | null
  level?: FirstTrade['level']
  at: number
}

/** Opens it at the price on the chart, or says what's wrong with the order in a sentence. */
export function openFirst(o: FirstOrder): { trade: FirstTrade } | { problem: string } {
  if (!(o.margin > 0)) return { problem: 'Put in more than $0.' }
  const lev = Math.min(AGENT_LIMITS.maxLeverage, o.maxLeverage, Math.max(1, Math.round(o.lev)))
  const liq = liquidationPrice(o.price, o.side, lev, o.maxLeverage)
  const problem = stopProblem(o.side, o.price, liq, o.stop, o.target)
  if (problem) return { problem }
  return {
    trade: {
      symbol: o.symbol,
      side: o.side,
      margin: o.margin,
      lev,
      entry: o.price,
      at: o.at,
      stop: o.stop,
      target: o.target,
      firstStop: o.stop,
      liq,
      hi: o.price,
      lo: o.price,
      level: o.level ?? null,
      exit: null,
      closedAt: null,
      how: null,
      pnl: null,
    },
  }
}

/** A stop or a take profit moved while it runs: the stop keeps to its side of the price, the take profit to the other. */
export function moveFirst(t: FirstTrade, which: 'stop' | 'target', price: number, now: number): FirstTrade {
  const gap = now * 0.001
  const d = dir(t.side)
  if (which === 'target') return { ...t, target: d > 0 ? Math.max(price, now + gap) : Math.min(price, now - gap) }
  const held = d > 0 ? Math.min(price, now - gap) : Math.max(price, now + gap)
  // A stop past the liquidation price would never be the one to close it.
  return { ...t, stop: d > 0 ? Math.max(held, t.liq + gap) : Math.min(held, t.liq - gap) }
}

/** Closes it at a price. */
export function closeFirst(t: FirstTrade, how: FirstEnd, price: number, at: number): FirstTrade {
  return { ...t, hi: Math.max(t.hi, price), lo: Math.min(t.lo, price), exit: price, closedAt: at, how, pnl: cents(Math.max(-t.margin, gainAt(t, price))) }
}

/** The trade after price went from one moment to the next: still running with its best and worst price, or closed. */
export function runFirst(t: FirstTrade, play: Playback, from: number, to: number): FirstTrade {
  if (t.how) return t
  const end = Math.max(Math.min(to, play.to), t.at)
  const { hi, lo } = play.between(Math.max(from, t.at), end)
  const long = t.side === 'long'
  const [worst, best] = long ? [lo, hi] : [hi, lo]
  const how = hitStop(t.side, t.stop, worst) ? 'stop' : hitLiquidation(t.side, t.liq, worst) ? 'liquidated' : hitTarget(t.side, t.target, best) ? 'target' : null
  if (!how) {
    const seen = { ...t, hi: Math.max(t.hi, hi), lo: Math.min(t.lo, lo) }
    return end >= play.to ? closeFirst(seen, 'now', play.priceAt(play.to), play.to) : seen
  }
  const exit = how === 'stop' ? t.stop : how === 'liquidated' ? t.liq : t.target!
  // How far it went the other way first. When the step touched both, nobody can say: only what was seen before it.
  const other = how === 'target' ? worst : hitTarget(t.side, t.target, best) ? t.entry : best
  return closeFirst({ ...t, hi: Math.max(t.hi, other), lo: Math.min(t.lo, other) }, how, exit, end)
}

// ---- what your agent takes from it -----------------------------------------------------------------------------------

const middle = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** How far the stop it had when it opened sat from the entry, as a share of the price. */
export const stopAway = (t: Pick<FirstTrade, 'entry' | 'firstStop'>) => Math.abs(t.firstStop / t.entry - 1)

/**
 * What your closed practice trades say, as the answers Start here keeps: which way, the leverage, how far your stop
 * sits, the most you risked, and that you trade at levels once a stop sat just past one. One trade is enough for a
 * strategy; more of them move it to the middle of what you do.
 */
export function answersFrom(trades: FirstTrade[], account = FIRST_ACCOUNT): StartAnswers {
  const done = trades.filter(t => t.how != null)
  if (!done.length) return {}
  return cleanAnswers({
    sides: [...new Set(done.map(t => t.side))],
    lev: middle(done.map(t => t.lev)),
    stopPct: middle(done.map(stopAway)),
    risk: middle(done.map(t => riskOf(t, account))),
    ...(done.some(t => t.level) ? { tool: 'level' } : {}),
  })
}

/** Its first practice trades are this size, whatever yours was: its starting real size. */
const ITS_MARGIN = 25

/**
 * What your agent does with it on the rest of the same day, from the moment your trade closed: the rules, the size and
 * the arithmetic it practises with on live prices (lib/agent/backtest.ts). It decides on closed candles only, so the
 * trades that come before a moment are the same whether or not the prices after it are known: work them out once and
 * show each one when the clock gets there. Oldest first; the last may still be open.
 */
export function practiseAfter(o: { answers: StartAnswers; market: { id: string; symbol: string; maxLeverage: number }; m15: Candle[]; h1: Candle[]; from: number; to: number }): PastTrade[] {
  if (!hasLessons(o.answers)) return []
  const s = lessonsStrategy(o.answers, [o.market])
  return pastRun({ s, markets: [{ ...o.market, m15: o.m15, h1: o.h1 }], from: o.from, to: o.to, marginUsd: ITS_MARGIN, leverage: s.leverage }).list.reverse()
}
