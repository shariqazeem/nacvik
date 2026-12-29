import type { Candle } from './types'

/**
 * A market's last thirty days, hour by hour, and where a trade would have ended on each of them: opened where the day opened,
 * with its side, its stop, its target and its leverage, and left alone for 24 hours. An order that waits for a price goes in
 * on the days that came to it. Moves are shares of the price the day opened at. Pure: the server gets the days out of its
 * candles, and the chart draws them into the trade you're setting up (components/screens/trade/fan.ts).
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** As many days as it looks back. */
export const MANY = 30
/** Fewer whole days than this say nothing about a market. */
export const FEW = 10

/** Where each hour closed, and how far it went inside it. */
export type Day = { ts: number; c: number[]; hi: number[]; lo: number[] }

/** When today began, in UTC, as everything in Nacvik counts its days. */
export const dayStart = (now: number) => Math.floor(now / DAY) * DAY
/** From when to when it looks: whole days only, so it's the same all day long, for everyone. */
export const stretch = (now: number): [from: number, to: number] => [dayStart(now) - MANY * DAY, dayStart(now)]

/** A thousandth of a percent is all a chart can show. */
const short = (x: number) => Math.round(x * 1e5) / 1e5

/** The whole days in these 1-hour candles, oldest first. An hour nobody traded in keeps the price before it; a day with many of those isn't one. */
export function daysOf(hours: Candle[], now: number): Day[] {
  const [from, to] = stretch(now)
  const days = new Map<number, Candle[]>()
  for (const q of hours) {
    if (q.ts < from || q.ts >= to) continue
    const ts = dayStart(q.ts)
    const day = days.get(ts) ?? []
    day[Math.round((q.ts - ts) / HOUR)] = q
    days.set(ts, day)
  }
  const out: Day[] = []
  for (const [ts, day] of [...days].sort((a, b) => a[0] - b[0])) {
    const open = day[0]?.o
    if (!(open > 0) || day.filter(Boolean).length < 20) continue
    const d: Day = { ts, c: [], hi: [], lo: [] }
    let last = open
    for (let i = 0; i < 24; i++) {
      const q = day[i]
      d.hi.push(short((q?.h ?? last) / open - 1))
      d.lo.push(short((q?.l ?? last) / open - 1))
      last = q?.c ?? last
      d.c.push(short(last / open - 1))
    }
    out.push(d)
  }
  return out
}

/**
 * A trade, its distances as shares of the price. `out`: how far against you its leverage closes it out. `entry`: how far the
 * price has to come before an order that waits for it goes in; its target can then be short of the price as well (below 0).
 */
export type Plan = { side: 'long' | 'short'; stop: number | null; target: number | null; out: number | null; entry?: number | null }
/**
 * Where a day ends for a trade: after how many hours, how far the price had gone by then, and at which of its lines. `from`:
 * after how many hours it went in. `never`: the price didn't come to it that day.
 */
export type End = { from: number; h: number; at: number; how: 'stop' | 'target' | 'day' | 'never' }

/** How far against you it can go before it's over: its stop, or its leverage when that comes first. */
export const worstOf = (p: Pick<Plan, 'stop' | 'out'>): number | null => (p.stop == null ? p.out : p.out == null ? p.stop : Math.min(p.stop, p.out))

/** How far these days went a trade's way at their furthest, half of them further and half of them less. */
export function halfWay(days: Day[], side: Plan['side']): number {
  const most = days.map(d => (side === 'short' ? -Math.min(...d.lo) : Math.max(...d.hi))).sort((a, b) => a - b)
  return Math.max(0, most[most.length >> 1] ?? 0)
}

/**
 * An hour that reaches both ends at the worse one: nobody knows which came sooner. In the hour an order goes in only its stop
 * counts, which is behind it: the price can have been at its target before it came to you.
 */
export function endOf(d: Day, p: Plan): End {
  const k = p.side === 'short' ? -1 : 1
  const [against, along] = k > 0 ? [d.lo, d.hi] : [d.hi, d.lo]
  const worst = worstOf(p)
  let from = p.entry == null ? 0 : -1
  for (let h = 0; h < 24; h++) {
    const goesIn = from < 0 && -k * against[h] >= p.entry!
    if (goesIn) from = h + 0.4
    if (from < 0) continue
    if (worst != null && -k * against[h] >= worst) return { from, h: h + 0.5, at: -k * worst, how: 'stop' }
    if (!goesIn && p.target != null && k * along[h] >= p.target) return { from, h: h + 0.5, at: k * p.target, how: 'target' }
  }
  return from < 0 ? { from: 24, h: 24, at: d.c[23], how: 'never' } : { from, h: 24, at: d.c[23], how: 'day' }
}
