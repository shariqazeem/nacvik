import type { MarkKind, MarkMove } from '@/lib/client/marks'
import type { View } from './camera'
import { clamp } from './scale'
import type { Box, Hit, Mark, MarkPart, OnChart, Part, Press, Side, Spot } from './types'

/** What's under a finger, and what a finger means. Nothing here knows the browser. */

/** How far a press may wander before it's a drag, in pixels. */
export const SLOP: Record<Press['kind'], number> = { mouse: 3, pen: 5, touch: 7 }
/** A finger that stays this long reads the candles, in milliseconds. */
export const HOLD = 340
/** Two taps this close together, in time and place, fit the chart. */
export const TWICE = { ms: 320, px: 32 }
export const TAP = 280
/** How far above a line its words stand while a finger is on it, in pixels: there they can be read. */
export const OVER = 42
/** The next line has to be this far off for the words between the two, and for the row beyond them. Without that they're left out. */
export const CLEAR = [40, 58] as const

/** A place to take hold of something, and how far from it you still have it. */
export type Grip = { hit: Hit; x: number; y: number; r: number }
/** A line to take hold of anywhere along it. */
export type Rail = { hit: Hit; x0: number; y0: number; x1: number; y1: number; r: number }

/** How far a point is from a line between two others. */
export function toLine(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0
  const dy = y1 - y0
  const long = dx * dx + dy * dy
  const m = long ? clamp(((x - x0) * dx + (y - y0) * dy) / long) : 0
  return Math.hypot(x - (x0 + m * dx), y - (y0 + m * dy))
}

/** What a finger at x, y has hold of: the closest grip for its size, else a line it's on. */
export function under(grips: Grip[], rails: Rail[], x: number, y: number): Hit | null {
  let best: Hit | null = null
  let near = 1
  for (const g of grips) {
    const d = Math.hypot(x - g.x, y - g.y) / g.r
    if (d < near) {
      near = d
      best = g.hit
    }
  }
  if (best) return best
  near = 1
  for (const l of rails) {
    const d = toLine(x, y, l.x0, l.y0, l.x1, l.y1) / l.r
    if (d < near) {
      near = d
      best = l.hit
    }
  }
  return best
}

/** The place under a finger: its price, its candle's moment, and that candle's wick when it's within 10 px. */
export function spotAt(v: View, x: number, y: number): Spot {
  const i = Math.floor(v.at(x))
  const c = v.cs[i]
  const t = c ? c.ts : v.time(v.x(i))
  let wick: number | null = null
  if (c) {
    const high = Math.abs(v.y(c.h) - y)
    const low = Math.abs(v.y(c.l) - y)
    if (Math.min(high, low) <= 10) wick = high <= low ? c.h : c.l
  }
  return { price: v.price(y), t, wick }
}

/** This close to the price a pull is nothing yet: a stop needs at least 0.3%, and a hand needs some way. */
export const NEAR = 0.003
/** What a pull of the dot means: down is long, up is short. `dy`: how far it was pulled, in pixels. */
export function pulled(price: number, stop: number, dy: number): Side | null {
  const away = stop / price - 1
  if (Math.abs(dy) < 10 || Math.abs(away) < NEAR) return null
  return away < 0 ? 'long' : 'short'
}

/** How far a line of a trade can go. A stop and a target keep to their own side of the price, and a stop stays inside liquidation. */
export function boundsOf(t: OnChart, part: Part, price: number | null): [number, number] {
  const given = t.bounds?.[part]
  if (given) return given[0] <= given[1] ? given : [given[1], given[0]]
  const at = t.kind === 'past' ? t.entry : (price ?? t.entry)
  const gap = at * 0.0012
  if (part === 'entry') return [at * 0.2, at * 5]
  const below = (part === 'stop') === (t.side === 'long')
  if (below) {
    const floor = part === 'stop' && t.liq ? Math.min(t.liq * 1.0005, at - gap) : at * 0.05
    return [floor, at - gap]
  }
  const top = part === 'stop' && t.liq ? Math.max(t.liq * 0.9995, at + gap) : at * 3
  return [at + gap, top]
}

/** Where a line stands when a hand has it here: inside what it may do, and on the nearest of the market's own prices. */
export function onStep(price: number, [from, to]: [number, number], tick?: number): number {
  const p = clamp(price, from, to)
  if (!tick) return p
  const n = Math.round(p / tick)
  return [n, n + 1, n - 1].map(i => Number((i * tick).toPrecision(12))).find(x => x >= from && x <= to) ?? p
}

/** Where a line of an order goes when the order goes somewhere else: as far from it as it was, as a share of its price. */
export const carried = (line: number, from: number, to: number) => (line * to) / from

/** This close to the edge of the chart, in pixels, a finger is at it. */
export const EDGE = 16
/** A finger held at the edge of the chart opens it further that way: by which share of its height, in dt seconds. */
export function opening(y: number, box: Box, dt: number): { under: number; over: number } {
  const push = (d: number) => clamp((d + EDGE) / 46) * 0.6 * dt
  return { under: push(y - (box.y + box.h)), over: push(box.y - y) }
}

export type Drawn = { kind: MarkKind; price: number; price2: number | null; t1: number | null; t2: number | null }
const secs = (ms: number) => Math.round(ms / 1000)
/** The end of a wick when it's on one. */
export const best = (s: Spot) => s.wick ?? s.price
/** These have two points, for a drag or for two taps. */
export const twoPoints = (k: MarkKind) => k === 'trend' || k === 'fib'

/**
 * What a touch from one place to another draws. A level is where the finger is. A zone runs between the two, and a tap
 * makes one a little either side. A line, a Fib and a note take the wick they're on.
 */
export function drawn(kind: MarkKind, from: Spot, at: Spot, tol: number): Drawn {
  if (kind === 'level') return { kind, price: at.price, price2: null, t1: null, t2: null }
  if (kind === 'note') return { kind, price: best(at), price2: null, t1: secs(at.t), t2: null }
  if (kind === 'zone') {
    if (Math.abs(at.price - from.price) / from.price < tol / 4) return { kind, price: from.price * (1 - tol / 2), price2: from.price * (1 + tol / 2), t1: null, t2: null }
    return { kind, price: from.price, price2: at.price, t1: null, t2: null }
  }
  if (at.t === from.t) return { kind, price: best(from), price2: null, t1: secs(from.t), t2: null }
  return { kind, price: best(from), price2: best(at), t1: secs(from.t), t2: secs(at.t) }
}
/** Whether it can be kept as it is. */
export function whole(d: Drawn): boolean {
  if (d.kind === 'zone') return d.price2 != null && Math.abs(d.price2 - d.price) / Math.min(d.price, d.price2) >= 0.0005
  if (twoPoints(d.kind)) return d.price2 != null && d.t1 != null && d.t2 != null && d.t1 !== d.t2 && (d.kind === 'trend' || Math.abs(d.price2 / d.price - 1) >= 0.0005)
  return true
}

export const partsOf = (m: Pick<Mark, 'kind'>): MarkPart[] => (m.kind === 'zone' ? ['hi', 'lo'] : twoPoints(m.kind) ? ['a', 'b'] : m.kind === 'note' ? ['n'] : ['p'])
/** Where a part of a mark is: its price, and its moment (seconds) when it sits on a candle. */
export const partAt = (m: Mark, part: MarkPart): { price: number; t: number | null } =>
  part === 'hi' || part === 'b' ? { price: m.price2 ?? m.price, t: part === 'b' ? (m.t2 ?? null) : null } : { price: m.price, t: part === 'a' || part === 'n' ? (m.t1 ?? null) : null }
/** What changes when a part of a mark goes somewhere else. The two points of a line or a Fib stay on different candles. */
export function movedTo(m: Mark, part: MarkPart, at: Spot): MarkMove {
  const t = secs(at.t)
  if (part === 'hi') return { price2: at.price }
  if (part === 'a') return { price: best(at), ...(t !== m.t2 ? { t1: t } : {}) }
  if (part === 'b') return { price2: best(at), ...(t !== m.t1 ? { t2: t } : {}) }
  if (part === 'n') return { price: best(at), t1: t }
  return { price: at.price }
}

export const markKey = (id: number | string, part: MarkPart) => `mark:${id}:${part}`
/** Which handle a key names. */
export function hitOf(key: string, marks: Mark[]): Hit | null {
  if (key === 'dot') return { on: 'dot' }
  if (key === 'stop' || key === 'target' || key === 'entry') return { on: 'line', part: key }
  if (key === 'prices' || key === 'times') return { on: key }
  if (!key.startsWith('mark:')) return null
  const cut = key.lastIndexOf(':')
  const m = marks.find(q => String(q.id) === key.slice(5, cut))
  return m ? { on: 'mark', id: m.id, part: key.slice(cut + 1) as MarkPart } : null
}
