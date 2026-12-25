import type { Level, Mark } from '@/components/stage/chart'
import { levels } from '@/lib/ta/structure'
import type { Candle } from '@/lib/markets/types'
import type { Side } from './hours'
import type { Tool, Turned } from './lessons'

/** Where a market turned, for the lesson about it: the same hourly read your agent trades by (components/venue/lib.ts). Pure. */

/** Not so near that the price stands on it, and near enough that a stop can go past it. */
const NEAR = [0.004, 0.045] as const
/** Its last five days, hour by hour. */
const LOOK = 120

export type Found = Turned & { role: 'support' | 'resistance'; lo: number; hi: number }

/** The price it turned at, on the side your stop is: the nearest it turned at twice, or else the end of its last two days. */
export function turnedAt(h1: Candle[], price: number, side: Side): Found | null {
  const cs = h1.slice(-LOOK)
  if (cs.length < 40 || !(price > 0)) return null
  const role = side === 'long' ? 'support' : 'resistance'
  const away = (p: number) => (side === 'long' ? price - p : p - price) / price
  const within = (p: number) => away(p) >= NEAR[0] && away(p) <= NEAR[1]
  const l = levels(cs)
    .filter(q => q.touches >= 2 && within(q.price))
    .sort((a, b) => away(a.price) - away(b.price))[0]
  if (l) return { price: l.price, at: l.points.map(q => cs[q.i]?.ts).filter(t => t != null), n: l.touches, role, lo: l.lo, hi: l.hi }
  // The candle that's still forming hasn't turned anywhere yet.
  const end = cs.slice(-49, -1).reduce((a, b) => (side === 'long' ? (b.l < a.l ? b : a) : b.h > a.h ? b : a))
  const p = side === 'long' ? end.l : end.h
  return within(p) ? { price: p, at: [end.ts], n: 1, role, lo: p, hi: p } : null
}

/** The same place as your agent sees it: a thin line, and a small ring wherever the price turned. */
export const levelOf = (f: Found): Level => ({ price: f.price, at: f.at, role: f.role, touches: f.n })

/** Drawn the way you'd draw it: at the price, as a band round it, or as a line through two of its ends. It's there to be seen, not to be moved. */
export function markOf(f: Found, tool: Tool, h1: Candle[], side: Side): Mark {
  const its = { id: 'lesson', fixed: true }
  if (tool === 'zone') {
    const half = Math.max(0.0022, (f.hi - f.lo) / f.price / 2)
    return { ...its, kind: 'zone', price: f.price * (1 - half), price2: f.price * (1 + half) }
  }
  if (tool === 'trend') {
    const cs = h1.slice(-97, -1)
    const far = (part: Candle[]) => part.reduce((a, b) => (side === 'long' ? (b.l < a.l ? b : a) : b.h > a.h ? b : a))
    const at = (q: Candle) => (side === 'long' ? q.l : q.h)
    const [a, b] = [far(cs.slice(0, Math.floor(cs.length * 0.6))), far(cs.slice(Math.ceil(cs.length * 0.7)))]
    return { ...its, kind: 'trend', price: at(a), price2: at(b), t1: Math.round(a.ts / 1000), t2: Math.round(b.ts / 1000) }
  }
  return { ...its, kind: 'level', price: f.price }
}
