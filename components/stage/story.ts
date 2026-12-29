import type { Candle } from '@/lib/markets/types'
import { indexAt, smoothly } from './candles'
import { clamp, mix, smooth } from './chart/scale'
import { laid, type LoopIn, type RingIn } from './ring/ring'

/**
 * The home's story. You run along the price from before the first trade to now, and the chart draws itself behind you.
 * As each of your trades closes it leaves you and winds into the ring; then its own practice fills the ring, which pulls
 * tight as you arrive beside it. Every trade is there when it really happened.
 *
 * On a laptop all of the chart fits, and it stands still. A phone has no room for that: there it runs past you.
 */

const MS = 5400
/** How many candles a phone's chart shows behind you, and how many it looks ahead. */
const BEHIND = 40
const AHEAD = 28

export class Story {
  /** The moment it has got to, and the price there. */
  at: number
  price: number
  /** The chart runs past you: these are its candles, up to that moment, and the prices to show. */
  readonly slides: boolean
  cut: Candle[] = []
  prices: [number, number] = [0, 1]
  private readonly all: { l: LoopIn; lane: number; closed: number }[]
  private k = 0
  private readonly from: number
  private readonly to: number
  /** From here on it's the agent that trades. */
  private readonly begins: number
  private readonly way: (ms: number) => number
  private readonly t0: number

  constructor(
    public ring: RingIn,
    /** All the candles, also those the story hasn't come to, and the price at the end of them. */
    readonly cs: Candle[],
    private readonly ms: number,
    readonly now: number,
    start: number,
    phone: boolean,
  ) {
    const to = (this.to = cs[cs.length - 1].ts + ms)
    this.all = laid(ring.loops)
      .map(([l, lane]) => ({ l, lane, closed: Math.min(l.closed ?? to, to) }))
      .sort((a, b) => a.closed - b.closed)
    const yours = this.all.filter(q => q.l.by === 'you')
    const its = this.all.filter(q => q.l.by === 'agent')
    const first = Math.min(...this.all.map(q => q.l.opened ?? q.closed))
    this.from = Math.max(cs[0].ts, first - 12 * 3_600_000)
    this.begins = yours[yours.length - 1]?.closed ?? this.from
    const last = its[its.length - 1]?.closed ?? this.begins
    // With none of its own there's nothing to wait for between yours and now.
    this.way = curve([[0, this.from], ...(its.length ? ([[2200, this.begins + 5 * 3_600_000], [3750, last + 5 * 3_600_000]] as [number, number][]) : ([[3600, this.begins + 5 * 3_600_000]] as [number, number][])), [MS, to]])
    this.slides = phone
    this.t0 = start + 350
    this.at = this.from
    this.price = smoothly(cs, ms, this.from, 1)
    this.slice()
  }

  /** False until it has begun. */
  step(now: number): boolean {
    const ms = now - this.t0
    if (ms < 0) return false
    this.at = Math.min(this.to, this.way(ms))
    this.price = ms >= MS ? this.now : smoothly(this.cs, this.ms, this.at, smooth((MS - ms) / 500))
    this.slice()
    return true
  }
  private slice() {
    if (!this.slides) return
    // The candle it's in is still being made: the chart makes it, from the price.
    const { cs, price } = this
    const i = indexAt(cs, this.at)
    this.cut = cs.slice(0, Math.max(1, i))
    // Time runs too fast here for a chart that only sees what has happened: it looks ahead a little, and each candle
    // counts for more as it comes nearer and for less as it goes, so the prices glide.
    const at = i + (this.at - cs[i].ts) / this.ms
    let [lo, hi] = [price, price]
    for (let k = Math.max(0, i - BEHIND); k < Math.min(cs.length, i + AHEAD); k++) {
      const w = k > at ? smooth(1 - (k - at) / AHEAD) : smooth((k - at + BEHIND) / 12)
      lo = Math.min(lo, mix(price, cs[k].l, w))
      hi = Math.max(hi, mix(price, cs[k].h, w))
    }
    this.prices = [lo, hi]
  }
  /** The trades that have closed since it was asked last. */
  due(): [LoopIn, number][] {
    const out: [LoopIn, number][] = []
    for (let q; (q = this.all[this.k]) && q.closed <= this.at; this.k++) out.push([q.l, q.lane])
    return out
  }
  /** All that haven't yet. */
  rest(): [LoopIn, number][] {
    const out = this.all.slice(this.k).map(({ l, lane }): [LoopIn, number] => [l, lane])
    this.k = this.all.length
    return out
  }
  /** How many of them that was, yours and its own. */
  get told(): [number, number] {
    let yours = 0
    for (let i = 0; i < this.k; i++) if (this.all[i].l.by === 'you') yours++
    return [yours, this.k - yours]
  }
  /** How tight the ring is on its way to where it ends: 0 to 1. */
  get tight() {
    return smooth(clamp((this.at - this.begins) / Math.max(1, this.to - this.begins)))
  }
  done(now: number) {
    return now - this.t0 >= MS
  }
}

/** A smooth way through a few points that never turns back, slow into the last one. */
export function curve(p: [x: number, y: number][]): (x: number) => number {
  const n = p.length - 1
  const lean = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]))
  const m = [lean[0] * 0.6, ...lean.slice(1).map((x, i) => (x + lean[i] > 0 ? (2 * x * lean[i]) / (x + lean[i]) : 0)), 0]
  return x => {
    let i = 0
    while (i < n - 1 && x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0]
    const t = clamp((x - p[i][0]) / h)
    const a = t * t * (3 - 2 * t)
    return p[i][1] * (1 - a) + p[i + 1][1] * a + h * (m[i] * t * (1 - t) * (1 - t) - m[i + 1] * t * t * (1 - t))
  }
}
