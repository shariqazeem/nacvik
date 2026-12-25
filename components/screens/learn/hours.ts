import type { Candle } from '@/lib/markets/types'
import { lossAtStop } from '@/lib/live/limits'

/**
 * A market's last thirty days, hour by hour, and how a trade would have gone on each of them: opened where the day opened,
 * with your side, your stop, your target and your leverage. Moves are shares of the price it opened at. Pure.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** As many days as it looks back. */
export const MANY = 30
/** Fewer whole days than this say nothing about a market. */
export const FEW = 10

export type Side = 'long' | 'short'
/** Where each hour closed, and how far it went inside it. */
export type Hours = { ts: number; c: number[]; hi: number[]; lo: number[] }

/** When today began, in UTC, as everything in Nacvik counts its days. */
export const dayStart = (now: number) => Math.floor(now / DAY) * DAY
/** What it needs: two stretches, because one answer never holds all thirty days. The same all day long, for everyone. */
export const stretches = (now: number): [from: number, to: number][] => {
  const today = dayStart(now)
  return [
    [today - MANY * DAY, today - (MANY / 2) * DAY],
    [today - (MANY / 2) * DAY, today],
  ]
}

/** The whole days in these hours, oldest first. An hour nobody traded in keeps the price before it; a day with many of those isn't one. */
export function hoursOf(candles: Candle[], now: number): Hours[] {
  const today = dayStart(now)
  const days = new Map<number, Candle[]>()
  for (const q of candles) {
    const ts = dayStart(q.ts)
    if (ts >= today || ts < today - MANY * DAY) continue
    const day = days.get(ts) ?? []
    day[Math.round((q.ts - ts) / HOUR)] = q
    days.set(ts, day)
  }
  const out: Hours[] = []
  for (const [ts, day] of [...days].sort((a, b) => a[0] - b[0])) {
    const open = day[0]?.o
    if (!(open > 0) || day.filter(Boolean).length < 20) continue
    const h: Hours = { ts, c: [], hi: [], lo: [] }
    let last = open
    for (let i = 0; i < 24; i++) {
      const q = day[i]
      h.hi.push((q?.h ?? last) / open - 1)
      h.lo.push((q?.l ?? last) / open - 1)
      last = q?.c ?? last
      h.c.push(last / open - 1)
    }
    out.push(h)
  }
  return out
}

/** What's been decided so far. Distances are shares of the price. `out`: how far against you closes you out. */
export type Plan = { side: Side | null; stop: number | null; target: number | null; out: number | null }
/** Where a day ends for a trade: the hour, and how far the price had gone by then. */
export type End = { h: number; at: number; how: 'stop' | 'target' | 'out' | 'day' }

/** An hour that reaches both ends at the worse one: nobody knows which came sooner. */
export function endOf(d: Hours, p: Plan): End {
  const k = p.side === 'short' ? -1 : 1
  const [worst, best] = k > 0 ? [d.lo, d.hi] : [d.hi, d.lo]
  // Closed out before its stop: then the stop never gets its turn.
  const out = p.out != null && (p.stop == null || p.out < p.stop) ? p.out : null
  for (let h = 0; h < 24; h++) {
    const against = -k * worst[h]
    if (out != null) {
      if (against >= out) return { h: h + 0.5, at: -k * out, how: 'out' }
    } else if (p.stop != null && against >= p.stop) return { h: h + 0.5, at: -k * p.stop, how: 'stop' }
    if (p.target != null && k * best[h] >= p.target) return { h: h + 0.5, at: k * p.target, how: 'target' }
  }
  return { h: 24, at: d.c[23], how: 'day' }
}

export type Counts = { n: number; up: number; stop: number; target: number; out: number }
export function countOf(days: Hours[], p: Plan): Counts {
  const c: Counts = { n: days.length, up: 0, stop: 0, target: 0, out: 0 }
  for (const d of days) {
    if (d.c[23] > 0) c.up++
    const { how } = endOf(d, p)
    if (how !== 'day') c[how]++
  }
  return c
}

/** What such a day makes, in dollars, fees in. At its stop it's what the order says it can lose, and never more than you put in. */
export function madeOn(e: End, side: Side, o: { margin: number; size: number; fee: number }): number {
  const k = side === 'short' ? -1 : 1
  if (e.how === 'out') return -o.margin
  const by = k * e.at
  return Math.max(-o.margin, e.how === 'stop' ? -lossAtStop(o.size, -by, o.fee) : o.size * (by - 2 * o.fee))
}

/** How far the scale reaches either way: as far as most of these days went, and never so close that a stop has no room. */
export function reachOf(days: Hours[], least: number): number {
  const far = days.map(d => Math.max(...d.hi, ...d.lo.map(x => -x))).sort((a, b) => a - b)
  const most = far.length ? far[Math.floor((far.length - 1) * 0.86)] * 1.12 : 0
  return Math.min(0.4, Math.max(least, most))
}
