import type { Candle } from '@/lib/markets/types'
import { fillPrice, grossPnl, liquidationPrice, PERP_SLIPPAGE, stopProblem, TAKER_FEE, type Side } from '@/lib/practice/math'
import { linesFor } from './chartstop'
import { decide } from './decide'
import type { Strategy } from './learn'
import { readCandles } from './market-read'
import type { YourLevel } from './marks'
import type { Times } from './often'
import { leftWords, onlyStops } from './own'
import { ownAt, readerOf, type OwnFrames, type OwnReader } from './ownread'
import type { PastResult } from './readiness'

/**
 * Past prices: your agent's rules on the last days of its markets, traded the way it trades them live.
 *
 * - One look per 15-minute candle. The engine looks every minute, but a setup is read on the last closed
 *   15-minute candle, so a look at each candle's open sees the same moments.
 * - The same read (readCandles: 119 closed candles and the one forming; 160 closed hours and the one forming,
 *   built from the 15-minute candles so far, never the finished hour) and the same decision (decide). Your own
 *   conditions are read on the candles that had closed by then, with the older ones they need.
 * - Entry at that candle's open with the practice book's slippage; the strategy's stop and take profit from that
 *   price; in a candle that touches both, the stop counts first; the taker fee both ways.
 * - With a way out of your own ("sell when RSI is over 70", "after 4 hours"), it closes at the open of the first candle
 *   after that came true, unless its stop or its take profit came before; live it's the first look of that candle.
 * - One trade per market at a time, its trades-a-day limit and its wait after a loss, as live.
 * - Your marks count from the moment you drew them until you moved or removed them, never before: a mark drawn
 *   today can't trade last week's bounce.
 *
 * What it leaves out, and every screen says so: Claude's yes or no, which every live setup also needs, and funding.
 * Pure (no database, no network), so the server, the example and the tests run the same arithmetic.
 */

export const PAST_DAYS = 30
const M15 = 900_000
const H1 = 3_600_000
const DAY = 86_400_000

export type PastMarket = { id: string; symbol: string; maxLeverage: number; m15: Candle[]; h1: Candle[]; /** Longer candles from before these, for conditions that read further back. */ older?: Partial<OwnFrames> }

/** One trade its rules took on past prices. Times in seconds; `exit`, `how` and `pnl` stay null while it's open at the end. */
export type PastTrade = {
  symbol: string
  side: Side
  at: number
  entry: number
  stop: number
  target: number
  exitAt: number | null
  exit: number | null
  how: 'stop' | 'target' | 'rule' | null
  pnl: number | null
  why: string
  /** What closed it, when a rule of yours did (./own.ts, leftWords). */
  left?: string
  /** As it went, in units of what it risked (./path.ts): only in a run someone looks at. */
  path?: number[]
}

export type PastRun = PastResult & {
  /** Every trade, newest first. */
  list: PastTrade[]
  /** Trades still open at the end of the window: not counted. */
  open: number
  /** The size each trade was: its starting real size. */
  marginUsd: number
  leverage: number
  /** What its closed trades made, added up in the order they closed, from 0. */
  curve: number[]
  /** It found no trade: which part of it held it back, in a sentence (./without.ts). */
  held?: string
  /** How often it came up, taken or not: only in a run of words you're looking at. */
  times?: Times
}

export type PastIn = {
  s: Strategy
  markets: PastMarket[]
  /** The end of the window, in milliseconds. */
  to: number
  days?: number
  /** Where the window starts instead of `days` before its end: a visitor's agent goes on from their trade (lib/course/first.ts). */
  from?: number
  marginUsd: number
  leverage: number
  fee?: number
  slip?: number
  /** Your marks on a market as places it trades, as they stood at a moment (seconds). */
  yours?: (symbol: string, price: number, sec: number) => YourLevel[]
  /** Your zones' half-width, when zones are how you analyse: the read's touch, as live. */
  zoneHalf?: number | null
}

/** `seen`: how far its way out has been looked at (ms). A candle the exchange never had is looked past with the next one, as live. */
type Open = { t: PastTrade; k: number; qty: number; fill: number; fee0: number; seen: number }

const round2 = (n: number) => Math.round(n * 100) / 100

/** A pair as it's walked through: where each candle is, how many of its hours have closed, and its reader for your own conditions. */
export type Walk = Omit<PastMarket, 'id' | 'maxLeverage'> & { at: Map<number, number>; hours: number; own: OwnReader | null }
export const placesOf = (m15: Candle[]) => new Map(m15.map((c, i) => [c.ts, i]))
/** The hours that have closed by `T`. Only ever forward. */
export function walkTo(m: Walk, T: number) {
  while (m.hours < m.h1.length && m.h1[m.hours].ts + H1 <= T) m.hours++
}
/**
 * What these rules go in on as the candle at `T` opens, and its lines; null when they don't. `i`: where that candle is among
 * the pair's own, or will be. One look, for a test on past prices and for an alert on a strategy (./read.ts).
 */
export function goesInAt(s: Strategy, m: Walk, i: number, T: number, price: number, yours: YourLevel[] = [], zoneHalf: number | null = null): { side: Side; why: string; stop: number; target: number } | null {
  if (i < 40 || m.hours < 50) return null
  const own = m.own && s.own ? ownAt(m.own, s.own, T) : undefined
  // Your own conditions as its way in are a moment: on every other candle there's nothing more to read.
  if (s.entry === 'own' && !s.sides.some(side => own?.[side]?.began)) return null
  const m15 = [...m.m15.slice(Math.max(0, i - 119), i), { ts: T, o: price, h: price, l: price, c: price, v: 0 }]
  const read = readCandles(m15, hourly(m, T, price), price, 15, yours, zoneHalf)
  const seen = own ? { ...read, own } : read
  const call = decide(s, seen)
  if (!call) return null
  const lines = linesFor(s, seen, call.side, price)
  return 'no' in lines ? null : { side: call.side, why: call.why, stop: lines.stop, target: lines.target }
}

/** So many looks at most: a way in that isn't a condition of yours is a read of the whole chart each time. On eight pairs that's the last ten days. */
const LOOKS = 8_000
/** The longest it works on that before it lets everyone else in, in milliseconds. */
const SLICE = 8
/**
 * On how many candles it came up, on one of its pairs or several, whether or not a trade was open or the day's last one had
 * been taken: how often an alert on it would have rung (lib/agent/read.ts, strategyUp, which looks the same way, and knows
 * nothing of lines you drew either).
 */
export async function timesUp({ s, markets, to }: Pick<PastIn, 's' | 'markets' | 'to'>, looks = LOOKS): Promise<Times | null> {
  const all = markets.filter(m => m.m15.length && m.h1.length)
  if (!all.length) return null
  const end = Math.floor(to / M15) * M15
  const most = s.entry === 'own' ? PAST_DAYS : Math.max(1, Math.min(PAST_DAYS, Math.floor(looks / (96 * all.length))))
  // A pair listed two weeks ago has only those days, less the two a first look reads.
  const first = Math.min(...all.map(m => Math.max(m.m15[0].ts + 40 * M15, m.h1[0].ts + 50 * H1)))
  const days = Math.max(1, Math.min(most, Math.round((end - first) / DAY)))
  const came = new Set<number>()
  let since = Date.now()
  for (const x of all) {
    const m: Walk = { ...x, at: placesOf(x.m15), hours: 0, own: s.own ? readerOf(x.m15, x.older) : null }
    let was: Side | null = null
    for (let T = end - days * DAY; T <= end; T += M15) {
      walkTo(m, T)
      const i = m.at.get(T) ?? (x.m15[x.m15.length - 1].ts + M15 === T ? x.m15.length : 0)
      const side: Side | null = i ? (goesInAt(s, m, i, T, x.m15[i - 1].c)?.side ?? null) : null
      // The first look only says what the second one is held against.
      if (side && side !== was && T > end - days * DAY) came.add(T)
      was = side
      if (Date.now() - since < SLICE) continue
      await new Promise(r => setImmediate(r))
      since = Date.now()
    }
  }
  return { n: came.size, days }
}

export function pastRun(o: PastIn): PastRun {
  const { s } = o
  const asked = o.from != null ? Math.max(1, Math.round((o.to - o.from) / DAY)) : (o.days ?? PAST_DAYS)
  const fee = o.fee ?? TAKER_FEE
  const slip = o.slip ?? PERP_SLIPPAGE
  const to = Math.floor(o.to / M15) * M15
  const from = o.from != null ? Math.ceil(o.from / M15) * M15 : to - asked * DAY
  const notional = o.marginUsd * o.leverage
  const markets = o.markets
    .filter(m => m.m15.length && m.h1.length)
    .map(m => ({ ...m, at: placesOf(m.m15), hours: 0, own: s.own ? readerOf(m.m15, m.older) : null }))
  // The days it really covers: a pair listed two weeks ago has only those, less the two days a first look reads.
  const first = Math.min(...markets.map(m => Math.max(m.m15[0].ts + 40 * M15, m.h1[0].ts + 50 * H1)))
  const days = markets.length && first > from ? Math.max(1, Math.min(asked, Math.round((to - first) / DAY))) : asked
  const open = new Map<string, Open>()
  const list: PastTrade[] = []
  const opened = new Map<number, number>()
  let lastLoss = -Infinity

  const leave = s.own?.leave
  /** Out at a price, `ms` being when: in the middle of the candle that took its stop or its take profit, or as one opened. */
  const close = (p: Open, how: 'stop' | 'target' | 'rule', price: number, ms: number) => {
    const side = p.t.side
    const exit = fillPrice(price, side, slip, false)
    // To the cent, as it's shown: what the run made is what its listed trades add up to.
    const pnl = round2(grossPnl(side, p.qty, p.fill, exit) - p.fee0 - p.qty * exit * fee)
    p.t.exitAt = Math.floor(ms / 1000)
    p.t.exit = exit
    p.t.how = how
    p.t.pnl = pnl
    if (pnl < 0 && !(how === 'rule' && onlyStops(s))) lastLoss = Math.max(lastLoss, ms)
  }

  for (let T = from; T < to; T += M15) {
    // What closed in the candles before this look: the stop first in a candle that touches both.
    for (const m of markets) {
      const p = open.get(m.symbol)
      if (!p) continue
      while (p.k < m.m15.length && m.m15[p.k].ts + M15 <= T) {
        const c = m.m15[p.k++]
        const long = p.t.side === 'long'
        const [mid, end] = [c.ts + M15 / 2, c.ts + M15]
        if (long ? c.l <= p.t.stop : c.h >= p.t.stop) close(p, 'stop', p.t.stop, mid)
        else if (long ? c.h >= p.t.target : c.l <= p.t.target) close(p, 'target', p.t.target, mid)
        else if (leave && m.own) {
          const left = m.own.leaves(leave, p.t.side, p.t.at * 1000, end, p.seen)
          p.seen = end
          if (left) {
            const next = m.m15[p.k]
            p.t.left = leftWords({ leave }, left)
            close(p, 'rule', next?.ts === end ? next.o : c.c, end)
          }
        }
        if (p.t.how) {
          open.delete(m.symbol)
          break
        }
      }
    }
    const day = Math.floor(T / DAY)
    if ((opened.get(day) ?? 0) >= s.maxPerDay || T - lastLoss < s.cooldownMin * 60_000) continue
    for (const m of markets) {
      if (open.has(m.symbol) || (opened.get(day) ?? 0) >= s.maxPerDay) continue
      walkTo(m, T)
      const i = m.at.get(T)
      if (i == null || i < 40 || m.hours < 50) continue
      const price = m.m15[i].o
      const goes = goesInAt(s, m, i, T, price, o.yours?.(m.symbol, price, Math.floor(T / 1000)), o.zoneHalf)
      if (!goes) continue
      const { side, stop, target } = goes
      const fill = fillPrice(price, side, slip, true)
      if (stopProblem(side, fill, liquidationPrice(fill, side, o.leverage, m.maxLeverage), stop, target)) continue
      const t: PastTrade = { symbol: m.symbol, side, at: Math.floor(T / 1000), entry: fill, stop, target, exitAt: null, exit: null, how: null, pnl: null, why: goes.why }
      list.push(t)
      open.set(m.symbol, { t, k: i, qty: notional / fill, fill, fee0: notional * fee, seen: T })
      opened.set(day, (opened.get(day) ?? 0) + 1)
    }
  }

  const closed = list.filter(t => t.pnl != null).sort((a, b) => (a.exitAt ?? 0) - (b.exitAt ?? 0))
  const byDay = new Map<number, number>()
  let run = 0
  const curve = [0]
  for (const t of closed) {
    const d = Math.floor((t.exitAt ?? 0) / 86_400)
    byDay.set(d, (byDay.get(d) ?? 0) + (t.pnl ?? 0))
    run += t.pnl ?? 0
    curve.push(round2(run))
  }
  return {
    days,
    trades: closed.length,
    wins: closed.filter(t => (t.pnl ?? 0) > 0).length,
    pnl: round2(run),
    worstDay: byDay.size ? round2(Math.min(...byDay.values())) : null,
    markets: markets.map(m => m.symbol),
    from: Math.floor((to - days * DAY) / 1000),
    to: Math.floor(to / 1000),
    list: list.reverse(),
    open: open.size,
    marginUsd: o.marginUsd,
    leverage: o.leverage,
    curve,
  }
}

/** The hours as they stood at a look: the last 160 closed, then the one forming, built from its 15-minute candles so far. */
function hourly(m: Pick<Walk, 'm15' | 'h1' | 'at' | 'hours'>, T: number, price: number): Candle[] {
  const closed = m.h1.slice(Math.max(0, m.hours - 160), m.hours)
  const start = Math.floor(T / H1) * H1
  let o = price
  let h = price
  let l = price
  for (let ts = start; ts < T; ts += M15) {
    const c = m.m15[m.at.get(ts) ?? -1]
    if (!c) continue
    if (ts === start) o = c.o
    h = Math.max(h, c.h)
    l = Math.min(l, c.l)
  }
  return [...closed, { ts: start, o, h, l, c: price, v: 0 }]
}
