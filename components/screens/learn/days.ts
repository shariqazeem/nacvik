import type { Room, Thing } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { across, words, type Pen } from '@/components/stage/chart/paint'
import { clamp, mix, smooth } from '@/components/stage/chart/scale'
import { Spring } from '@/components/stage/chart/spring'
import type { Candle } from '@/lib/markets/types'

/**
 * How far a market went on each of its last days, up and down from where the day opened. A line across them is a stop:
 * every day that went that far is red from the line on.
 */

/** One day, as shares of where it opened. `ts`: when it began, in milliseconds. */
export type Day = { ts: number; hi: number; lo: number }

const DAY = 86_400_000
/** About three months: enough to count on, and each one still wide enough to see on a phone. */
export const SHOWN = 90
/** Fewer than this say nothing. */
export const LEAST = 10
/** The nearest and the furthest a line can be. */
const NEAR = 0.002
const FAR = 0.12

/** The last days that are over, oldest first. Today isn't. */
export const daysOf = (candles: Candle[], now: number): Day[] =>
  candles
    .filter(c => c.o > 0 && c.ts + DAY <= now)
    .slice(-SHOWN)
    .map(c => ({ ts: c.ts, hi: c.h / c.o - 1, lo: c.l / c.o - 1 }))

/** A day that went as far as the line. Under zero it's a long's stop, over it a short's. */
export const reached = (d: Day, cut: number) => (cut < 0 ? d.lo <= cut : d.hi >= cut)

/** In steps of 0.1%, and never on zero: pulled past it, it's a stop for the other side. */
export function settle(cut: number, lo = -FAR, hi = FAR): number {
  const x = Math.round(clamp(cut, Math.max(-FAR, lo), Math.min(FAR, hi)) * 1000) / 1000
  return Math.abs(x) < NEAR ? (cut < 0 ? -NEAR : NEAR) : x
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Bar = { hi: Spring; lo: Spring }

export class Days implements Thing {
  readonly key = 'days'
  readonly s = 1.1
  private days: Day[] = []
  private cut = -0.015
  /** The newest one is the last, whichever market it is: another market's days grow out of these. */
  private readonly bars: Bar[] = []
  private readonly top = new Spring(0.04, 9, 0.00005)
  private readonly low = new Spring(-0.04, 9, 0.00005)
  private readonly line = new Spring(-0.015, 22, 0.00002)
  private held = false
  /** The day someone points at, from the first one shown. */
  private pointed = -1
  private room: Room | null = null
  private seen = false

  /** `held`: the line is in someone's hand, and stays under it. */
  give(o: { days: Day[]; cut: number; held: boolean }) {
    if (o.days !== this.days) {
      this.days = o.days
      const n = o.days.length
      while (this.bars.length < n) this.bars.unshift({ hi: new Spring(0, 9, 0.00005), lo: new Spring(0, 9, 0.00005) })
      const gone = this.bars.length - n
      this.bars.forEach((b, i) => {
        b.hi.go(i < gone ? 0 : o.days[i - gone].hi)
        b.lo.go(i < gone ? 0 : o.days[i - gone].lo)
      })
      if (n) {
        // Room for the line on both sides, also in a market that hardly moves.
        this.top.go(Math.max(0.02, ...o.days.map(d => d.hi)) * 1.05)
        this.low.go(Math.min(-0.02, ...o.days.map(d => d.lo)) * 1.05)
      }
    }
    this.cut = o.cut
    this.held = o.held
  }

  private Y(m: number) {
    const { y0, y1 } = this.room!
    return mix(y0, y1, (this.top.x - m) / (this.top.x - this.low.x))
  }
  /** Where the line is, from left to right, and how high. Null before it's painted. */
  at(phone: boolean): { x0: number; x1: number; y: number } | null {
    const r = this.room
    return r && { x0: r.x, x1: r.x + r.w + (phone ? 10 : 26), y: this.Y(this.line.x) }
  }
  /** What a height on the page is worth: where a hand has the line, before it lets go. */
  loose(y: number): number {
    const { y0, y1 } = this.room!
    const [lo, hi] = this.ends
    return clamp(this.top.to - ((y - y0) / (y1 - y0)) * (this.top.to - this.low.to), lo, hi)
  }
  /** A step up or down by keyboard: over zero it's on the other side at once. */
  step(cut: number, by: number): number {
    const to = cut + by
    return settle(Math.abs(to) < NEAR - 1e-9 ? (by < 0 ? -NEAR : NEAR) : to, ...this.ends)
  }
  /** The furthest it can go, down and up. */
  get ends(): [number, number] {
    return [settle(-FAR, this.low.to), settle(FAR, -FAR, this.top.to)]
  }
  /** The day under a point of the page, with where its bar ends; it's in ink while you're on it. Null lets go of it. */
  pick(x: number | null): { day: Day; x: number; y0: number; y1: number } | null {
    const { room: r, days } = this
    const i = x == null || !r || !days.length ? -1 : Math.floor(((x - r.x) / r.w) * days.length)
    const d = days[i]
    this.pointed = d ? i : -1 // a pointer that moves keeps the stage awake
    return d && r ? { day: d, x: r.x + ((i + 0.5) * r.w) / days.length, y0: this.Y(d.hi), y1: this.Y(d.lo) } : null
  }

  paint(p: Pen, { room, a, k, dt }: { room: Room; a: number; k: number; dt: number }): boolean {
    const { g, look, phone } = p
    // What the line says stands after its end: on a phone inside the page's edge, on a laptop clear of the column.
    this.room = room = { ...room, w: room.w - (phone ? 51 : 20) }
    const all = [this.top, this.low, ...this.bars.flatMap(b => [b.hi, b.lo])]
    this.line.go(this.cut)
    if (isCalm() || !this.seen) for (const s of [...all, this.line]) s.set(s.to)
    if (this.held) this.line.set(this.cut)
    let busy = this.line.step(dt)
    for (const s of all) if (s.step(dt)) busy = true
    if (this.days.length) this.seen = true

    const n = this.bars.length
    const right = room.x + room.w
    const zero = this.Y(0)
    across(p, room.x, right, Math.round(zero) + 0.5, look.line, 1, a)
    if (!n) return busy

    const step = room.w / Math.max(this.days.length, 1)
    const wide = Math.max(phone ? 1.5 : 2, step * 0.56)
    const cut = this.Y(this.line.x)
    const under = this.line.x < 0
    const first = n - this.days.length
    g.globalAlpha = a
    for (const [i, b] of this.bars.entries()) {
      const x = room.x + (i - first + 0.5) * step
      if (x < room.x) continue
      // They grow out of where the day opened, one after another.
      const e = smooth(clamp(k * 1.8 - (0.8 * (i - first)) / n))
      const y0 = this.Y(b.hi.x * e)
      const y1 = this.Y(b.lo.x * e)
      g.fillStyle = i - first === this.pointed ? look.ink : look.faint
      g.fillRect(x - wide / 2, y0, wide, Math.max(1, y1 - y0))
      const far = under ? y1 - cut : cut - y0
      if (far <= 0) continue
      g.fillStyle = look.down
      g.fillRect(x - wide / 2, under ? cut : y0, wide, far)
    }
    g.globalAlpha = 1
    across(p, room.x, right + (phone ? 10 : 26), cut, look.down, 2, a * smooth(clamp(k * 3)))

    this.days.forEach((d, i) => {
      const at = new Date(d.ts)
      if (at.getUTCDate() === 1 && i > 3 && i < this.days.length - 3) words(p, MONTHS[at.getUTCMonth()], room.x + i * step, room.y1 + (phone ? 14 : 21), { size: 13, color: look.grey, align: 'center', a: a * k })
    })
    return busy
  }
}
