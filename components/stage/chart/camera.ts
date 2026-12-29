import type { Candle } from '@/lib/markets/types'
import { clamp, smooth } from './scale'
import type { Box } from './types'

/**
 * Where the candles stand, and what a drag, a pinch or a new candle does to that. Nothing here knows the browser.
 *
 * Along the time scale everything counts in candles: candle i runs from i (its open) to i + 1 (its close), and a
 * moment inside it is in between. `end` is the place in that count that stands at the right end of the candles.
 */

/** Where a moment falls: also between two candles, before the first and after the last. */
export function placeOf(cs: Candle[], tf: number, ms: number): number {
  const n = cs.length
  if (!n) return 0
  if (ms <= cs[0].ts) return (ms - cs[0].ts) / tf
  const last = cs[n - 1].ts
  if (ms >= last) return n - 1 + (ms - last) / tf
  let a = 0
  let b = n - 1
  while (a < b) {
    const m = (a + b + 1) >> 1
    if (cs[m].ts <= ms) a = m
    else b = m - 1
  }
  return a + Math.min(1, (ms - cs[a].ts) / tf)
}

/** The moment at a place: the other way round. */
export function momentOf(cs: Candle[], tf: number, at: number): number {
  const n = cs.length
  if (!n) return 0
  if (at <= 0) return cs[0].ts + at * tf
  if (at >= n - 1) return cs[n - 1].ts + (at - (n - 1)) * tf
  const i = Math.floor(at)
  return cs[i].ts + (at - i) * tf
}

/** One frame of the chart: from places, moments and prices to pixels, and back. `right`: where `end` stands. */
export class View {
  constructor(
    readonly box: Box,
    readonly right: number,
    readonly end: number,
    readonly step: number,
    readonly lo: number,
    readonly hi: number,
    /** The candles in it, and how long one of them is. */
    readonly cs: Candle[] = [],
    readonly tf = 3_600_000,
  ) {}
  x(at: number) {
    return this.right + (at - this.end) * this.step
  }
  at(x: number) {
    return this.end + (x - this.right) / this.step
  }
  y(price: number) {
    const { y, h } = this.box
    return y + h - ((price - this.lo) / (this.hi - this.lo)) * h
  }
  price(y: number) {
    return this.lo + ((this.box.y + this.box.h - y) / this.box.h) * (this.hi - this.lo)
  }
  /** Where a moment stands, whether there's a candle or not. */
  when(ms: number) {
    return this.x(placeOf(this.cs, this.tf, ms))
  }
  time(x: number) {
    return momentOf(this.cs, this.tf, this.at(x))
  }
  /** The middle of the candle a moment falls in. */
  middle(ms: number) {
    return this.x(Math.floor(placeOf(this.cs, this.tf, ms) + 1e-6) + 0.5)
  }
}

/** How much of a candle there is near the sides: it comes in at the left, and goes out under the prices. `xe`: where they begin. `axis`: how much of them is there. */
export function fading(box: Box, xe: number, axis: number, phone: boolean) {
  const soft = Math.min(phone ? 60 : 130, box.w * 0.25)
  return (x: number) => clamp((x - box.x) / soft) * (1 - clamp(axis) * smooth((x - xe + 30) / 28))
}

/** How narrow and how wide a candle can get, in pixels. */
export const THIN = 1.2
export const WIDE = 48

/** Past the end of what there is, a drag gives way less and less: `over` pixels pulled, `room` pixels to pull in. */
export const rubber = (over: number, room: number) => (over <= 0 ? 0 : (1 - 1 / ((over * 0.55) / room + 1)) * room)
/** The other way round: the pull that shows as `shown` pixels. */
export const unrubber = (shown: number, room: number) => (shown <= 0 ? 0 : ((1 / (1 - Math.min(0.98, shown / room)) - 1) * room) / 0.55)

/** What a pull of `raw` candles back from now shows. Between `least` and `most` it's just that; past them it gives way. */
export function giving(raw: number, least: number, most: number, step: number, width: number): number {
  const room = width * 0.5
  if (raw < least) return least - rubber((least - raw) * step, room) / step
  if (raw > most) return most + rubber((raw - most) * step, room) / step
  return raw
}
/** The pull that shows this: to take a stretched chart by the hand again without a jump. */
export function ungiving(shown: number, least: number, most: number, step: number, width: number): number {
  const room = width * 0.5
  if (shown < least) return least - unrubber((least - shown) * step, room) / step
  if (shown > most) return most + unrubber((shown - most) * step, room) / step
  return shown
}

/** How fast a finger went when it left, in pixels a second, from its last twelfth of a second. */
export function speedOf(trail: [t: number, x: number][], now: number): number {
  const recent = trail.filter(([t]) => now - t <= 85)
  if (recent.length < 2) return 0
  const [t0, x0] = recent[0]
  const [t1, x1] = recent[recent.length - 1]
  return t1 - t0 < 8 ? 0 : ((x1 - x0) / (t1 - t0)) * 1000
}
/** A flick runs out by itself: how far it goes in dt seconds, and what's left. The same at any frame rate. */
export const GRIP = 3.4
export const flick = (v: number, dt: number) => {
  const e = Math.exp(-GRIP * dt)
  return { dx: (v * (1 - e)) / GRIP, v: v * e }
}

/** Pixels a candle, when nobody asked for a number: about five days of hours on a laptop, two on a phone. */
export const ownStep = (width: number, phone: boolean) => (phone ? clamp(width / 40, 4.5, 7) : clamp(width / 112, 6, 11))
/**
 * Narrow enough to see where price turned at its levels, as long as candles stay readable. When that's much further
 * back than a readable chart can show, its own size is better. `first`: the place of the earliest touch.
 */
export function stepToSee(first: number, end: number, width: number, own: number, phone: boolean): number {
  const least = Math.min(own, phone ? 4 : 5)
  const need = width / Math.max(1, end - first + 3)
  return need < least / 2 ? own : clamp(need, least, own)
}
/** Pixels a candle to look at a stretch of time: it takes this share of the chart, and what led to it the rest. */
export const stepToFit = (candles: number, width: number, phone: boolean) => clamp((width * (phone ? 0.5 : 0.42)) / Math.max(1, candles), phone ? 2 : 2.4, phone ? 15 : 24)

export type Range = { lo: number; hi: number }
/** The lines of a trade may take so many times the height of the candles. */
const MOST_LINES = 3
/**
 * The prices to show: what the candles in view did, the lines of a trade, and a level when it's near. A line far away
 * never presses the candles flat: it waits at the edge, and takes no more there than its words need. `price` (when there's a dot to pull) always has
 * some chart above and below it. `margin`: pixels left free at both ends. `pin`: the same for a trade's lines, which
 * have words on them. `reach`: a price that counts like one of its lines, without the words.
 */
export function rangeOf(cs: Candle[], from: number, to: number, o: { lines?: number[]; reach?: number | null; near?: number[]; price?: number | null; h: number; margin?: number; pin?: number; stretch?: number }): Range | null {
  let lo = Infinity
  let hi = -Infinity
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(cs.length, Math.ceil(to)); i++) {
    if (cs[i].l < lo) lo = cs[i].l
    if (cs[i].h > hi) hi = cs[i].h
  }
  const price = o.price != null && o.price > 0 ? o.price : null
  if (price != null) {
    lo = Math.min(lo, price)
    hi = Math.max(hi, price)
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  if (hi - lo < hi * 1e-6) {
    lo *= 0.995
    hi *= 1.005
  }
  let span = hi - lo
  const near = (o.near ?? []).filter(p => p > lo - span * 0.3 && p < hi + span * 0.3)
  lo = Math.min(lo, ...near)
  hi = Math.max(hi, ...near)
  span = hi - lo
  // The lines of a trade, the nearest first, as long as the candles keep a quarter of the height. One that's further away
  // wouldn't be seen in its place anyway, so it leaves them theirs: at half as far again it takes nothing any more. In
  // between it gives way little by little, or the scale would jump to and fro with every new high.
  const lines = (o.lines ?? []).filter(p => p > 0)
  const all = o.reach != null && o.reach > 0 ? [...lines, o.reach] : lines
  const most = span * MOST_LINES
  let [under, over] = [0, 0]
  for (const p of [...all].sort((a, b) => Math.max(lo - a, a - hi) - Math.max(lo - b, b - hi))) {
    const [u, v] = [Math.max(under, lo - p), Math.max(over, p - hi)]
    const has = under + over
    const share = u + v <= most ? 1 : clamp(1 - (u + v - most) / (most / 2)) * ((most - has) / (u + v - has))
    under += (u - under) * share
    over += (v - over) * share
  }
  const [low, high] = [lo, hi]
  lo -= under
  hi += over
  // Room to pull the dot either way.
  if (price != null) {
    const s = 0.17
    const a = price - lo
    const b = hi - price
    if (a < s * (a + b)) lo = price - (s / (1 - s)) * b
    else if (b < s * (a + b)) hi = price + (s / (1 - s)) * a
  }
  // The margins are pixels, and how much price a pixel is depends on them: a few rounds and it holds still.
  const margin = Math.min(o.margin ?? 0, o.h * 0.2)
  const pin = Math.min(o.pin ?? margin, o.h * 0.25)
  // What waits at an edge has its words there too, and the candles keep out of them.
  const drawn = lines.flatMap(p => (p < lo ? [low] : p > hi ? [high] : [p]))
  let a = lo
  let b = hi
  for (let i = 0; i < 8; i++) {
    const per = (b - a) / o.h
    a = Math.min(lo - per * margin, ...drawn.map(p => p - per * pin))
    b = Math.max(hi + per * margin, ...drawn.map(p => p + per * pin))
  }
  const more = ((b - a) * ((o.stretch ?? 1) - 1)) / 2
  return { lo: a - more, hi: b + more }
}

/** Two lists of candles as one, oldest first. Where both have a candle, the newer list knows better. */
export function join(older: Candle[], newer: Candle[]): Candle[] {
  if (!older.length) return newer
  if (!newer.length) return older
  const first = newer[0].ts
  let k = older.length
  while (k > 0 && older[k - 1].ts >= first) k--
  return k === 0 ? newer : older.slice(0, k).concat(newer)
}

/** The candles with the live price in them: it moves the newest one, and starts the next when its time comes. */
export function withPrice(cs: Candle[], tf: number, price: number | null, now: number): Candle[] {
  const last = cs[cs.length - 1]
  if (!last || price == null || !(price > 0)) return cs
  const bucket = Math.floor(now / tf) * tf
  if (bucket > last.ts && bucket - last.ts <= tf * 2) return [...cs, { ts: bucket, o: last.c, h: Math.max(last.c, price), l: Math.min(last.c, price), c: price, v: 0 }]
  if (last.c === price) return cs
  const out = cs.slice()
  out[out.length - 1] = { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price }
  return out
}

/** Candles that can be drawn: whole, in order, one for each moment. */
export function cleaned(cs: Candle[]): Candle[] {
  let ok = true
  for (let i = 0; i < cs.length && ok; i++) {
    const c = cs[i]
    ok = c.l > 0 && c.h >= c.l && Number.isFinite(c.h) && c.o > 0 && c.c > 0 && (i === 0 || c.ts > cs[i - 1].ts)
  }
  if (ok) return cs
  const out: Candle[] = []
  for (const c of cs) if (c.l > 0 && c.h >= c.l && Number.isFinite(c.h) && c.o > 0 && c.c > 0 && (!out.length || c.ts > out[out.length - 1].ts)) out.push(c)
  return out
}

/** The address gives 600 candles at a time at most, from the last six months (app/api/candles). */
export const BLOCK = 500
const BACK = 180 * 86_400_000 - 3_600_000
/**
 * Which candles to ask for next: when less than a screen of them is left before what you see. Blocks are cut at the
 * same moments for everyone, so the server can keep them. null: there's enough, or there's nothing older.
 * `first`: the oldest candle's moment. `left`: the place at the left edge. `across`: candles across the screen.
 */
export function olderThan(first: number, left: number, across: number, tf: number, now: number): { from: number; to: number } | null {
  if (left > Math.max(30, across)) return null
  const oldest = Math.ceil((now - BACK) / tf) * tf
  if (first - oldest < tf) return null
  const long = BLOCK * tf
  const from = Math.floor((first - 1) / long) * long
  return { from: Math.max(from, oldest), to: Math.min(from + long, now) }
}
