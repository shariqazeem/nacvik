/**
 * What the example agent is made in: ten markets of real 15-minute candles, a made-up trader, and an agent practising
 * the rules the app learns from their trades. Nothing is drawn by hand: a seed decides when and where the trader
 * trades, the candles decide how each trade ends, and lib/agent decides everything the agent does.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { decide } from '../../lib/agent/decide'
import type { Strategy } from '../../lib/agent/learn'
import { readCandles, tradeContext, type MarketRead } from '../../lib/agent/market-read'
import { PRACTICE_PER_DAY, PRACTICE_PER_PAIR } from '../../lib/agent/pairrecord'
import { luckOf, riskAtEntry } from '../../lib/agent/readiness'
import type { Candle } from '../../lib/markets/types'
import type { Position } from '../../lib/practice/book'
import { fillPrice, grossPnl, liquidationPrice, PERP_SLIPPAGE, stopProblem, TAKER_FEE, type Side } from '../../lib/practice/math'

export const M15 = 900_000
export const H1 = 3_600_000
export const DAY = 86_400_000
/** Each market's highest leverage on Pacifica, and the order an agent looks at them: by the day's volume. */
const LEV: Record<string, number> = { BTC: 50, ETH: 50, SOL: 20, HYPE: 20, ZEC: 10, NEAR: 10, PUMP: 10, XRP: 20, DOGE: 20, LINK: 10 }
const ORDER = ['BTC', 'ETH', 'SOL', 'ZEC', 'HYPE', 'NEAR', 'PUMP', 'XRP', 'LINK', 'DOGE']

export type Mk = { id: string; symbol: string; max: number; c: Candle[]; h1: Candle[]; read: (MarketRead | null)[] }
export type Trade = { m: Mk; side: Side; g: number; entry: number; stop: number; target: number; margin: number; lev: number; liq: number; end: number; exit: number; how: 'stop' | 'target' | 'manual'; pnl: number; risk: number; size: number; feeOpen: number; hi: number; lo: number; why: string }
export type World = { markets: Mk[]; n: number; at: (g: number) => number; mk: (symbol: string) => Mk }

/** The markets in a folder of SYMBOL-15m.json files ([ms, open, high, low, close]), on one grid, with what an agent would read at the open of every quarter of an hour. */
export function world(dir: string): World {
  const raw = readdirSync(dir)
    .filter(f => f.endsWith('-15m.json'))
    .map(f => ({ symbol: f.replace('-15m.json', ''), rows: JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as number[][] }))
  const t0 = Math.max(...raw.map(r => r.rows[0][0]))
  const t1 = Math.min(...raw.map(r => r.rows[r.rows.length - 1][0]))
  const n = Math.round((t1 - t0) / M15) + 1
  const at = (g: number) => t0 + g * M15
  const markets: Mk[] = raw
    .map(({ symbol, rows }) => {
      const by = new Map(rows.map(r => [r[0], r]))
      let last = rows[0]
      const c: Candle[] = Array.from({ length: n }, (_, g) => {
        const r = by.get(at(g))
        if (r) last = r
        return r ? { ts: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: 0 } : { ts: at(g), o: last[4], h: last[4], l: last[4], c: last[4], v: 0 }
      })
      const h1: Candle[] = []
      const read: (MarketRead | null)[] = new Array(n).fill(null)
      for (let g = 0; g < n; g++) {
        const T = at(g)
        if (g && T % H1 === 0) {
          const four = c.slice(Math.max(0, g - 4), g).filter(x => x.ts >= T - H1)
          h1.push({ ts: T - H1, o: four[0].o, h: Math.max(...four.map(x => x.h)), l: Math.min(...four.map(x => x.l)), c: four[four.length - 1].c, v: 0 })
        }
        if (g < 160 * 4) continue
        const price = c[g].o
        const start = Math.floor(T / H1) * H1
        const inHour = c.slice(Math.max(0, g - 4), g).filter(x => x.ts >= start)
        const hour: Candle = { ts: start, o: inHour[0]?.o ?? price, h: Math.max(price, ...inHour.map(x => x.h)), l: Math.min(price, ...inHour.map(x => x.l)), c: price, v: 0 }
        read[g] = readCandles([...c.slice(g - 119, g), { ts: T, o: price, h: price, l: price, c: price, v: 0 }], [...h1.slice(-160), hour], price, 15, [], null)
      }
      return { id: `pac-${symbol}`, symbol, max: LEV[symbol] ?? 10, c, h1, read }
    })
    .sort((a, b) => ORDER.indexOf(a.symbol) - ORDER.indexOf(b.symbol))
  return { markets, n, at, mk: s => markets.find(m => m.symbol === s)! }
}

/** The same draw for the same seed. */
export function rng(seed: number) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type End = { k: number; how: 'stop' | 'target'; hi: number; lo: number } | null
const ends = new Map<string, End>()

/** A trade from the open of candle `g` until a candle reaches its stop or its target, or until it's closed by hand. In a candle that touches both, the stop counts first. */
export function play(w: World, m: Mk, side: Side, g: number, stopPct: number, targetPct: number, margin: number, lev: number, hand: number | null, why = ''): Trade | null {
  const price = m.c[g].o
  const long = side === 'long'
  const entry = fillPrice(price, side, PERP_SLIPPAGE, true)
  const stop = long ? price * (1 - stopPct) : price * (1 + stopPct)
  const target = long ? price * (1 + targetPct) : price * (1 - targetPct)
  const liq = liquidationPrice(entry, side, lev, m.max)
  if (stopProblem(side, entry, liq, stop, target)) return null
  const key = `${m.symbol}${side}${g}/${stopPct}/${targetPct}`
  let e = ends.get(key)
  if (e === undefined) {
    let hi = entry
    let lo = entry
    e = null
    for (let k = g; k < w.n; k++) {
      const c = m.c[k]
      const how = (long ? c.l <= stop : c.h >= stop) ? 'stop' : (long ? c.h >= target : c.l <= target) ? 'target' : null
      if (how) {
        e = { k, how, hi, lo }
        break
      }
      hi = Math.max(hi, c.h)
      lo = Math.min(lo, c.l)
    }
    if (ends.size > 400_000) ends.clear()
    ends.set(key, e)
  }
  const byHand = hand != null && g + hand < (e?.k ?? w.n)
  if (!byHand && !e) return null
  const end = byHand ? g + hand! : e!.k
  const how: Trade['how'] = byHand ? 'manual' : e!.how
  const seen = byHand ? m.c.slice(g, end) : null
  const exit = fillPrice(byHand ? m.c[end].o : how === 'stop' ? stop : target, side, PERP_SLIPPAGE, false)
  const size = margin * lev
  const qty = size / entry
  const feeOpen = size * TAKER_FEE
  const pnl = grossPnl(side, qty, entry, exit) - feeOpen - qty * exit * TAKER_FEE
  return {
    m, side, g, entry, stop, target, margin, lev, liq, end, exit, how, pnl, risk: riskAtEntry(size, stopPct, feeOpen), size, feeOpen, why,
    hi: seen ? Math.max(entry, ...seen.map(c => c.h)) : e!.hi,
    lo: seen ? Math.min(entry, ...seen.map(c => c.l)) : e!.lo,
  }
}

/** The seconds a trade opened or closed: one that hit its stop or its target did it somewhere inside that candle. */
export const openedAt = (w: World, t: Trade) => Math.floor(w.at(t.g) / 1000)
/**
 * When a trade closed: the middle of the 15 minutes its line was touched in. For twelve of the example's trades 1- and
 * 5-minute candles say it was elsewhere in them, so a page that draws finer candles would end them beside their line.
 * By symbol and when it opened.
 */
const FINER: Record<string, number> = {
  'SOL 1793803500': 1793804670,
  'HYPE 1794859200': 1794865350,
  'PUMP 1794961800': 1794965550,
  'PUMP 1794981600': 1794989550,
  'HYPE 1795024800': 1795027350,
  'PUMP 1795051800': 1795054350,
  'ZEC 1795051800': 1795060650,
  'PUMP 1795091400': 1795093110,
  'ZEC 1795221000': 1795228350,
  'ZEC 1795501800': 1795509150,
  'PUMP 1795525200': 1795533450,
  'NEAR 1795531500': 1795533450,
}
export const closedAt = (w: World, t: Trade) => {
  const from = Math.floor(w.at(t.end) / 1000)
  if (t.how === 'manual') return from
  const finer = FINER[`${t.m.symbol} ${openedAt(w, t)}`]
  return finer >= from && finer < from + 900 ? finer : from + 450
}

/**
 * The trader: fourteen trades one after another, over two or three weeks. A habit that works: going in where price
 * turned before. Two that don't: straight back in after a loss, bigger, and any trade that isn't at a level.
 */
export function trader(w: World, r: () => number, from: number): Trade[] {
  const list: Trade[] = []
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const home = pick(['SOL', 'SOL', 'SOL', 'SOL', 'HYPE', 'ETH'])
  const also = [pick(['BTC', 'ETH']), pick(['HYPE', 'ZEC', 'NEAR', 'PUMP'])].filter(x => x !== home)
  const stop = pick([0.01, 0.012, 0.015, 0.02])
  const reach = pick([1.5, 2, 2])
  const shorts = pick([0.3, 0.6, 0.8])
  const margin = () => pick([15, 20, 20, 25])
  let g = from
  let last: Trade | null = null
  while (list.length < 14 && g < w.n - 200) {
    if (last && last.pnl < 0 && r() < 0.4) {
      const t = play(w, last.m, r() < 0.75 ? last.side : last.side === 'long' ? 'short' : 'long', last.end + 1, stop, stop * reach, Math.min(40, Math.round((last.margin * 1.6) / 5) * 5), last.lev, null)
      if (t) {
        list.push(t)
        last = t
        g = t.end + 4 + Math.floor(r() * 24)
        continue
      }
      last = null
    }
    const m = w.mk(r() < 0.7 ? home : pick(also))
    const read = m.read[g]
    const hour = new Date(w.at(g)).getUTCHours()
    if (read && hour >= 7 && hour <= 22) {
      const dip = read.bouncedSupport && (read.rsi15m ?? 50) < 48
      const pop = read.rejectedResistance && (read.rsi15m ?? 50) > 52
      let side: Side | null = null
      if (dip && r() < 0.8) side = 'long'
      else if (pop && r() < shorts) side = 'short'
      else if (r() < 0.003) side = r() < 0.65 ? 'long' : 'short'
      if (side) {
        const t = play(w, m, side, g, stop, stop * reach, margin(), pick([2, 3, 3, 3, 5]), r() < 0.12 ? 6 + Math.floor(r() * 20) : null)
        if (t) {
          list.push(t)
          last = t
          g = t.end + 4 + Math.floor(r() * 60)
          continue
        }
      }
    }
    g++
  }
  return list
}

/** The same trades as the app keeps them, with what it reads at each entry. */
export function positions(w: World, list: Trade[]): Position[] {
  let equity = 200
  return list.map((t, i) => {
    const prev = i ? list[i - 1] : null
    const at = openedAt(w, t)
    const ctx = {
      ...tradeContext(t.m.read[t.g], { side: t.side, leverage: t.lev, margin: t.margin, equity, entry: t.entry, stop: t.stop, target: t.target }, prev ? { closedAt: closedAt(w, prev), pnl: prev.pnl, margin: prev.margin } : null, at),
      ran: true,
    }
    equity += t.pnl
    return {
      id: i + 1, wallet: 'example', who: 'you', market_id: t.m.id, symbol: t.m.symbol, kind: 'perp', side: t.side, leverage: t.lev, max_leverage: t.m.max,
      margin: t.margin, size: t.size, qty: t.size / t.entry, entry: t.entry, liq: t.liq, stop: t.stop, target: t.target, fee_open: t.feeOpen, funding: 0, funded_at: at, liquidity: null,
      status: 'closed', opened_at: at, closed_at: closedAt(w, t), exit: t.exit, fee_close: 0, pnl: t.pnl, reason: t.how, hi: t.hi, lo: t.lo, context: JSON.stringify(ctx), note: null,
    } as Position
  })
}

type Call = { g: number; m: Mk; side: Side; why: string }
const heard = new Map<string, Call[]>()
/** Every moment a strategy's rules would have gone in, on every market, oldest first. */
function callsOf(w: World, s: Strategy): Call[] {
  const key = JSON.stringify([s.entry, s.sides, s.withTrendOnly, s.maxMove1h, s.rsi, s.rangeH])
  let list = heard.get(key)
  if (!list) {
    list = []
    for (const m of w.markets)
      for (let g = 0; g < w.n; g++) {
        const read = m.read[g]
        const call = read && decide(s, read)
        if (call) list.push({ g, m, side: call.side, why: call.why })
      }
    list.sort((a, b) => a.g - b.g)
    heard.set(key, list)
  }
  return list
}

/** Its practice from one moment to another: its own pairs first, then the busiest; one trade a pair at a time, six a day, two on one pair, and its wait after a loss. $25 a trade, 3× at most. */
export function practise(w: World, s: Strategy, from: number, until: number): Trade[] {
  const own = s.markets.map(m => m.symbol)
  const rank = (m: Mk) => (own.includes(m.symbol) ? own.indexOf(m.symbol) : own.length + w.markets.indexOf(m))
  const lev = Math.min(3, s.leverage)
  const list: Trade[] = []
  const open = new Map<string, Trade>()
  const day = new Map<string, number>()
  const add = (k: string) => day.set(k, (day.get(k) ?? 0) + 1)
  let wait = -Infinity
  const all = callsOf(w, s)
  for (let i = 0; i < all.length; ) {
    const g = all[i].g
    let j = i
    while (j < all.length && all[j].g === g) j++
    const now = all.slice(i, j)
    i = j
    if (g < from) continue
    if (g >= until) break
    for (const [k, t] of open)
      if (t.end < g) {
        open.delete(k)
        if (t.pnl < 0) wait = Math.max(wait, w.at(t.end) + M15 / 2 + s.cooldownMin * 60_000)
      }
    if (w.at(g) < wait) continue
    const d = Math.floor(w.at(g) / DAY)
    for (const { m, side, why } of now.sort((a, b) => rank(a.m) - rank(b.m))) {
      if (open.has(m.symbol) || (day.get(`${d}`) ?? 0) >= PRACTICE_PER_DAY || (day.get(`${d}${m.symbol}`) ?? 0) >= PRACTICE_PER_PAIR) continue
      const t = play(w, m, side, g, s.stopPct, s.targetPct, 25, Math.min(lev, m.max), null, why)
      if (!t) continue
      list.push(t)
      open.set(m.symbol, t)
      add(`${d}`)
      add(`${d}${m.symbol}`)
    }
  }
  return list.sort((a, b) => a.end - b.end || a.g - b.g)
}

/** Its odds against luck after each practice trade, by the app's own rule. */
export const climb = (w: World, its: Trade[]) => luckOf([...its].reverse().map((t, i) => ({ id: i, pnl: t.pnl, reason: t.how, risk: t.risk, at: openedAt(w, t), closed: closedAt(w, t) }))).steps.map(x => x.pot)
