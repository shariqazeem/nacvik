import { TF_MS, type Candle } from '@/lib/markets/types'
import { fading, flick, giving, momentOf, olderThan, ownStep, placeOf, rangeOf, stepToFit, stepToSee, THIN, ungiving, View, WIDE } from './camera'
import { clamp, mix, smooth } from './scale'
import { Spring } from './spring'
import { opening } from './touch'
import type { Box, How } from './types'

/** Narrower than this and it's a phone's chart: smaller type, wires and margins. */
const PHONE = 560
/** Let go this close to now, in pixels, and it goes the rest of the way by itself. */
const HOME = 22

export type Span = [from: number, to: number]
export const sameSpan = (a?: Span | null, b?: Span | null) => a === b || (!a && !b) || (!!a && !!b && a[0] === b[0] && a[1] === b[1])

/**
 * What it looks at. `at`: the moment it stands at, when that isn't now. `seen`: the earliest moment worth opening for.
 * `since`: when a trade that's still open went in.
 */
export type Subject = { cs: Candle[]; tf: number; at: number | null; window: Span | null; seen: number | null; since: number | null }

/**
 * Where the chart stands: its box, how wide a candle is, how far back it looks, and which prices it shows. All of it
 * glides by itself, and stops the moment a hand takes hold. No browser and no canvas in here.
 */
export class Stand implements Subject {
  // ---- its place on the page ----
  readonly bx = new Spring(0, 6.5, 0.05)
  readonly by = new Spring(0, 6.5, 0.05)
  readonly bw = new Spring(0, 6.5, 0.05)
  readonly bh = new Spring(0, 6.5, 0.05)
  /** So much of its height is under the candles, for what's drawn in strips there. */
  readonly under = new Spring(0, 6.5, 0.05)
  /** Pixels between the live price and the right edge. */
  readonly room = new Spring(0, 6.5, 0.05)
  /** 0: the working chart. 1: grey candles without a scale. */
  readonly quiet = new Spring(0, 6.5, 0.002)
  /** How dark the candles are then. */
  readonly tone = new Spring(1, 6.5, 0.002)
  /** The radius of the dot: the newest candle stops just before it. */
  readonly dot = new Spring(10, 6.5, 0.02)
  /** Pixels for the prices on the right. */
  readonly col = new Spring(60, 12, 0.05)
  /** Pixels of the screen for each pixel of the page. */
  private dpr = 1
  private placed = false
  private asked: number | null = null

  // ---- what it looks at ----
  cs: Candle[] = []
  tf = TF_MS['1h']
  at: number | null = null
  window: Span | null = null
  seen: number | null = null
  since: number | null = null

  // ---- where it looks ----
  /** Candles back from now. */
  readonly pan = new Spring(0, 7.4, 0.004)
  /** How far the picture still is from where it belongs, in candles: a new one slides in, another window glides. */
  readonly lag = new Spring(0, 7.4, 0.004)
  /** Pixels a candle. */
  readonly step = new Spring(8, 7.4, 0.002)
  /** How far the prices are pulled apart (under 1) or together (over 1) by hand. */
  readonly stretch = new Spring(1, 12, 0.001)
  readonly lo = new Spring(NaN, 7.4, 1e-7)
  readonly hi = new Spring(NaN, 7.4, 1e-7)
  private zoom = 1
  private readonly glides = [this.bx, this.by, this.bw, this.bh, this.under, this.room, this.quiet, this.tone, this.dot, this.col, this.lag, this.stretch]

  // ---- what moves it ----
  /** While it zooms by itself, this place stays at this x. */
  private hold: { x: number; at: number } | null = null
  /** A flick that's still running, in pixels a second. */
  private fling: number | null = null
  /** A drag: how far the hand has pulled, in candles. The chart gives way at the ends, the hand doesn't. */
  private raw: number | null = null
  private pinch: { at: number; apart: number; step: number } | null = null
  /** What shows on its way to where it's going. The scale takes its time, but it always reaches this far. */
  private seeing: Span | null = null
  /** The prices it's on its way to, without what only shows on the way there. */
  private goal: Span | null = null
  /** The prices it showed when the page began to say which, and how long ago that is, in shares of the time it takes. */
  private led: { lo: number; hi: number; t: number } | null = null

  get phone() {
    return this.bw.to < PHONE
  }
  /** It has its scales, and hands can use it. */
  get working() {
    return this.quiet.x < 0.5
  }
  /** The newest candle is where it belongs. */
  get here() {
    return !this.hold && Math.abs(this.pan.to * this.step.to) < HOME
  }
  /** A hand or its last push is moving it. */
  get moved() {
    return this.raw != null || this.pinch != null || this.fling != null
  }

  // ================================================================ its place

  /** True when anything about it changed. */
  place(box: Box, how: How = {}): boolean {
    const now = !!how.instant || !this.placed
    let changed = !this.placed
    const to = (s: Spring, x: number) => {
      if (s.to === x && (!now || s.x === x)) return
      changed = true
      if (now) s.set(x)
      else s.go(x)
    }
    // Without its scales there's no way back to now: so it goes there by itself.
    if (how.quiet != null && how.quiet >= 0.5 && this.quiet.to < 0.5) this.fit()
    const was = { step: this.size, own: this.asked == null, phone: this.phone }
    to(this.bx, box.x)
    to(this.by, box.y)
    to(this.bw, box.w)
    to(this.bh, box.h)
    if (how.room != null) to(this.room, how.room)
    if (how.quiet != null) to(this.quiet, how.quiet)
    to(this.tone, how.tone ?? (this.quiet.to >= 0.5 ? 0.3 : 1))
    if (how.dot != null) to(this.dot, how.dot)
    if (how.step !== undefined && how.step !== this.asked) {
      this.asked = how.step
      changed = true
    }
    const by = this.size / was.step
    if (!this.placed || was.phone !== this.phone) this.step.set(this.size)
    else if (now && by !== 1 && was.own === (this.asked == null)) {
      // The page moves it from frame to frame: the candles go along, exactly.
      this.step.x *= by
      this.step.v *= by
    }
    this.placed = true
    return changed
  }
  /** Candles stand on whole pixels of the screen, so its own size is a whole number of them. */
  density(dpr: number, first: boolean) {
    if (dpr === this.dpr) return
    this.dpr = dpr
    if (first) this.step.set(this.size)
  }

  // ================================================================ sizes

  /** Where the newest candle ends: a little before the dot. */
  right(k: 'x' | 'to' = 'x') {
    const r = this.dot[k]
    return this.bx[k] + this.bw[k] - this.room[k] - (r + 7) * clamp(r / 4)
  }
  /** How high the candles' own part is. */
  high(k: 'x' | 'to' = 'x') {
    return Math.max(1, this.bh[k] - this.under[k])
  }
  private width(k: 'x' | 'to' = 'to') {
    return Math.max(20, this.right(k) - this.bx[k])
  }
  /** Where the live price stands on the time scale: it goes along when you look back. */
  get now() {
    return this.bx.x + this.bw.x - this.room.x + (this.elsewhere ? 0 : this.pan.x * this.step.x)
  }
  /** A window that ended before the newest candle: it looks there, and not at now. */
  get elsewhere(): Span | null {
    const n = this.cs.length
    return this.window && n && this.window[1] < this.cs[n - 1].ts ? this.window : null
  }
  /** The place at the right end when nobody moved it: after the newest candle, at its own clock, or a little past its window. */
  private home(): number {
    const w = this.elsewhere
    if (w) return this.placeOf(w[1]) + (0.26 * this.width()) / this.size
    if (this.at == null || !this.cs.length) return this.cs.length
    // The candle that's still being made reaches past that moment: this much further left, the dot never stands on it.
    return this.placeOf(this.at) + clamp(0.9 - 3 / this.size)
  }
  private placeOf(ms: number) {
    return placeOf(this.cs, this.tf, ms)
  }
  private get end() {
    return this.home() - this.pan.x + this.lag.x
  }
  /** Pixels a candle when nobody has zoomed. */
  private base(): number {
    const width = this.width()
    if (this.window) return stepToFit(this.placeOf(this.window[1]) - this.placeOf(this.window[0]), width, this.phone)
    if (this.asked != null) return this.asked
    const n = this.cs.length
    const own = ownStep(width, this.phone)
    const step = this.seen == null || !n ? own : stepToSee(this.placeOf(this.seen), n, width, own, this.phone)
    // A trade that's still open is there from its entry on, for as long as its candles are candles.
    const all = this.since == null || !n ? step : Math.max(this.phone ? 2.5 : 3, width / Math.max(1, n - this.placeOf(this.since) + 1.5))
    return Math.max(1, all < step ? Math.floor(all * this.dpr + 1e-6) : Math.round(step * this.dpr)) / this.dpr
  }
  /** Pixels a candle where it's going. */
  private get size() {
    return clamp(this.base() * this.zoom, THIN, WIDE)
  }
  /** How far on and how far back a hand can take it, in candles. */
  private reach(): Span {
    const home = this.home()
    return [Math.min(0, home - this.cs.length), Math.max(0, home - (0.35 * this.width()) / this.step.to)]
  }

  /** How high a price will stand once all of this has settled. */
  rest(price: number): number {
    const [lo, hi] = this.goal ?? [this.lo.x, this.hi.x]
    const h = this.high('to')
    return this.by.to + h - ((price - lo) / (hi - lo)) * h
  }

  /** The same when these are all its candles and it stands at the end of them: where the home's story is going. */
  restAt(price: number, cs = this.cs): number {
    const h = this.high('to')
    const from = cs.length - (this.width() - (this.phone ? 36 : 78)) / this.step.to
    const r = rangeOf(cs, from, cs.length, { price, h, margin: Math.max(h * 0.05, 12), pin: this.phone ? 42 : 46, stretch: this.stretch.x })
    return r ? this.by.to + h - ((price - r.lo) / (r.hi - r.lo)) * h : NaN
  }

  see(): View {
    const [least, most] = this.seeing ?? [Infinity, -Infinity]
    const lo = Number.isFinite(this.lo.x) ? Math.min(this.lo.x, least) : 0
    const hi = Number.isFinite(this.hi.x) && this.hi.x > lo ? Math.max(this.hi.x, most) : lo + 1
    return new View({ x: this.bx.x, y: this.by.x, w: this.bw.x, h: this.high() }, this.right(), this.end, this.step.x, lo, hi, this.cs, this.tf)
  }

  // ================================================================ what it looks at

  /**
   * Other candles, another moment, another stretch of time. The picture stays where it is, and glides from there to
   * where it belongs. True when that's too far to glide: then it's there at once, and should fade in.
   */
  look(next: Subject): boolean {
    const { cs, tf, at, window } = this
    const end = cs.length ? momentOf(cs, tf, this.end) : 0
    Object.assign(this, next)
    if (!this.cs.length) return false
    if (!cs.length) {
      this.open()
      return true
    }
    const off = () => this.placeOf(end) - this.home()
    const resized = this.tf !== tf
    if (resized) {
      // The same stretch of time in other candles; from there it goes to its own size.
      this.release()
      this.pinch = null
      this.step.x = clamp((this.step.x * this.tf) / tf, this.size / 7, this.size * 7)
    }
    if (!sameSpan(this.window, window)) {
      this.zoom = 1
      this.stretch.go(1)
      this.release()
      this.pan.set(0)
      const far = off()
      if (Math.abs(far) * this.step.x > this.width() * 2.5) {
        this.open()
        return true
      }
      this.lag.x = far
    } else if (resized) {
      if (this.pan.to > 0.5) {
        this.pan.set(Math.max(0, -off()))
        this.lag.set(0)
      } else {
        this.pan.set(0)
        this.lag.x = clamp(off(), -14, 14)
      }
    } else if (this.at != null && at != null) {
      // Its own clock moves, and it slides along exactly. After a jump the prices are right at once as well.
      if (Math.abs(this.placeOf(at) - this.placeOf(this.at)) * this.step.x > this.width() / 2) this.lo.set(NaN)
    } else if (this.cs.length !== cs.length || this.cs[0].ts !== cs[0].ts || this.at !== at) {
      if (this.pan.to > 0.5 || this.raw != null || this.pinch) {
        // Looking back, the picture stays where it is, whatever comes at either end.
        const by = this.lag.x - off() - this.pan.x
        this.pan.x += by
        this.pan.to += by
        if (this.raw != null) this.raw += by
      } else this.lag.x = clamp(off() + this.pan.x, -40, 40)
      const shift = this.placeOf(cs[0].ts)
      if (this.hold) this.hold.at += shift
      if (this.pinch) this.pinch.at += shift
    }
    return false
  }
  /** There at once, at its own size and its own place. */
  private open() {
    this.release()
    this.zoom = 1
    this.stretch.set(1)
    this.pan.set(0)
    this.lag.set(0)
    this.lo.set(NaN)
    this.hi.set(NaN)
    this.seeing = null
    this.step.set(this.size)
  }
  /** Another market: nothing of the last one stays. */
  clear() {
    this.cs = []
    this.window = this.at = this.seen = this.since = this.raw = this.pinch = null
    this.open()
  }
  /** Nothing moves it by itself any more. */
  private release() {
    this.hold = null
    this.fling = null
  }

  // ================================================================ by itself

  /** dt seconds on. True while something still moves. */
  tick(dt: number): boolean {
    let busy = false
    for (const s of this.glides) if (s.step(dt)) busy = true
    if (!this.cs.length) return busy
    this.step.go(this.size)
    if (this.step.step(dt)) busy = true
    if (this.hold) {
      this.keep(this.hold.at, this.hold.x)
      if (!this.step.still) return true
      this.hold = null
      this.settle()
      return true
    }
    if (this.fling != null) {
      const f = flick(this.fling, dt)
      const [least, most] = this.reach()
      const to = this.pan.x + f.dx / this.step.x
      if (to < least || to > most) {
        // Past the end it gives way, and comes back.
        this.pan.x = to
        this.pan.to = clamp(to, least, most)
        this.pan.v = (f.v / this.step.x) * 0.5
        this.fling = null
      } else {
        this.pan.set(to)
        this.fling = f.v
        if (Math.abs(f.v) < 16) {
          this.fling = null
          this.settle()
        }
      }
      return true
    }
    return this.pan.step(dt) || busy
  }
  /** Looks so that this place stands at this x. */
  private keep(at: number, x: number) {
    this.pan.set(this.home() + this.lag.x - (at - (x - this.right()) / this.step.x))
  }

  /**
   * The least and the most of the candles you see right now, each as far as there is something of it: from where it's more
   * there than not, and sooner while they change their size. null: they're all in view anyway, or a hand has pulled the
   * prices apart to see less.
   */
  private shows(fresh: number, price: number | null): Span | null {
    if (Number.isNaN(this.lo.x) || this.stretch.x < 0.999) return null
    const v = this.see()
    const { box, cs } = v
    const there = 1 - clamp(this.quiet.x)
    const edge = fading(box, box.x + box.w - this.col.x * there, there, this.phone)
    const early = 0.3 * clamp(4 * Math.abs(Math.log(this.step.x / this.step.to)))
    // Counted from the live price, or else from the middle, so one that's only half there never pulls the scale to where nothing is.
    const mid = price ?? (this.lo.x + this.hi.x) / 2
    let [least, most] = [mid, mid]
    for (let i = Math.max(0, Math.floor(v.at(box.x))); i < Math.min(cs.length, Math.ceil(v.at(box.x + box.w))); i++) {
      const k = clamp((edge(v.x(i + 0.5)) * fresh - 0.6 + early) / 0.4)
      if (!k) continue
      least = Math.min(least, mix(mid, cs[i].l, k))
      most = Math.max(most, mix(mid, cs[i].h, k))
    }
    return [least, most]
  }
  /** What's drawn is where it stands from here on. */
  private stay() {
    const { lo, hi, seeing } = this
    this.goal = null
    if (!seeing) return
    if (seeing[0] < lo.x) lo.x = seeing[0]
    if (seeing[1] > hi.x) hi.x = seeing[1]
    this.seeing = null
  }

  /** The prices follow what's in view. `lines`: a trade's, which count while you're at now. `near`: what else counts when it isn't far from the candles, and `beside` the same for what runs along with them, between two places. `quick`: a hand is pulling them. `fresh`: how much of the candles is there yet. */
  follow(dt: number, o: { lines: number[]; reach?: number | null; rows?: boolean; near: number[]; beside?: (from: number, to: number) => number[]; price: number | null; quick: boolean; fresh?: number }): boolean {
    const { lo, hi } = this
    this.led = null
    const h = this.high('to')
    const step = this.step.to
    const end = this.home() - this.pan.to
    const working = this.quiet.to < 0.5
    // What's fading out on the left doesn't count. What stands beyond now does, when you've gone back.
    const from = end - (this.width() - (this.phone ? 36 : 78)) / step
    const beyond = Math.max(0, this.bx.to + this.bw.to - (working ? this.col.to : 0) - this.right('to')) / step
    const r = rangeOf(this.cs, from, end + beyond, { lines: o.lines, reach: o.reach, near: o.beside ? [...o.near, ...o.beside(from, end + beyond)] : o.near, price: o.price, h, margin: Math.max(h * 0.05, 12), pin: this.phone ? (o.rows ? 56 : 42) : 46, stretch: this.stretch.x })
    if (!r) {
      this.seeing = this.goal = null
      return false
    }
    if (Number.isNaN(lo.x) || Number.isNaN(hi.x)) {
      lo.set(r.lo)
      hi.set(r.hi)
    }
    this.goal = [r.lo, r.hi]
    const [least, most] = (this.seeing = this.shows(o.fresh ?? 1, o.price)) ?? [r.lo, r.hi]
    r.lo = Math.min(r.lo, least)
    r.hi = Math.max(r.hi, most)
    lo.near = hi.near = (r.hi - r.lo) * 1e-4
    // It makes room sooner than it closes in.
    const w = o.quick ? 45 : this.moved ? 13 : null
    lo.w = w ?? (r.lo < lo.x ? 12 : 7.4)
    hi.w = w ?? (r.hi > hi.x ? 12 : 7.4)
    if (Math.abs(r.lo - lo.to) > lo.near) lo.go(r.lo)
    if (Math.abs(r.hi - hi.to) > hi.near) hi.go(r.hi)
    const a = lo.step(dt)
    return hi.step(dt) || a
  }
  /**
   * Just these prices, with a little room over and under them. The page says them again on every frame: they're there at
   * once, unless what stood here before is much the same. Then they take a moment, so nothing jumps as it begins.
   */
  show([from, to]: [number, number], dt: number): boolean {
    const { lo, hi } = this
    this.stay()
    const h = this.high('to')
    const room = ((to - from) * Math.max(h * 0.05, 12)) / h
    const [a, b] = [from - room, to + room]
    if (!this.led) this.led = { lo: lo.x, hi: hi.x, t: Math.min(hi.x, b) - Math.max(lo.x, a) > (b - a) * 0.5 ? 0 : 1 }
    const k = smooth((this.led.t = Math.min(1, this.led.t + dt / 0.3)))
    lo.set(k < 1 ? mix(this.led.lo, a, k) : a)
    hi.set(k < 1 ? mix(this.led.hi, b, k) : b)
    return k < 1
  }
  /** The prices stand still, because a hand holds something against them. At an edge they open further that way. */
  against(y: number | null, dt: number, most: number): boolean {
    const { lo, hi } = this
    this.stay()
    lo.set(lo.x)
    hi.set(hi.x)
    const span = hi.x - lo.x
    if (y == null || span > most) return false
    const o = opening(y, { x: this.bx.x, y: this.by.x, w: this.bw.x, h: this.high() }, dt)
    if (o.under <= 0 && o.over <= 0) return false
    lo.set(Math.max(lo.x * 0.5, lo.x - span * o.under))
    hi.set(hi.x + span * o.over)
    return true
  }

  /** The candles it needs next: you've gone back far enough to see where these end. `reach`: a line on it is worked out from so many before each candle. */
  needs(now: number, reach = 0): { from: number; to: number } | null {
    if (!this.cs.length || this.at != null) return null
    const left = this.see().at(this.bx.x) - reach
    if (this.pan.to < 1 && left > 4) return null
    return olderThan(this.cs[0].ts, left, this.bw.x / this.step.x, this.tf, now)
  }

  // ================================================================ hands

  /** A hand is on it: it stops where it is. */
  take() {
    this.release()
    this.pan.set(this.pan.x)
  }
  /** Nothing came of that hand. */
  settle() {
    this.raw = this.pinch = null
    const [least, most] = this.reach()
    const to = clamp(this.pan.x, least, most)
    this.pan.go(Math.abs(to) * this.step.x < HOME ? 0 : to)
  }
  grab() {
    this.take()
    this.pinch = null
    const [least, most] = this.reach()
    this.raw = ungiving(this.pan.x, least, most, this.step.x, this.width('x'))
  }
  drag(dx: number) {
    if (this.raw == null) return
    const [least, most] = this.reach()
    this.raw += dx / this.step.x
    this.pan.set(giving(this.raw, least, most, this.step.x, this.width('x')))
  }
  /** Let go of, at this speed (pixels a second). */
  drop(speed: number) {
    const [least, most] = this.reach()
    if (Math.abs(speed) < 90 || this.pan.x < least || this.pan.x > most) return this.settle()
    this.raw = null
    this.fling = clamp(speed, -5200, 5200)
  }
  /** Two fingers, `apart` pixels from each other, with x in the middle. */
  grip(x: number, apart: number) {
    this.take()
    this.raw = null
    this.pinch = { at: this.see().at(x), apart: Math.max(24, apart), step: this.step.x }
  }
  squeeze(x: number, apart: number) {
    if (!this.pinch) return
    this.resize((this.pinch.step * apart) / this.pinch.apart)
    // What was between the fingers stays between them.
    this.keep(this.pinch.at, x)
  }
  /** This many pixels a candle, now. */
  resize(step: number) {
    const s = clamp(step, THIN, WIDE)
    this.zoom = s / this.base()
    this.step.set(s)
  }
  /** Closer or further, on its way. `x`: what stays where it is. null: the newest candle does. */
  zoomBy(by: number, x: number | null) {
    this.fling = null
    const base = this.base()
    this.zoom = clamp(this.size * by, THIN, WIDE) / base
    if (x == null) this.hold = null
    else if (!this.hold || Math.abs(this.hold.x - x) > 1) this.hold = { x, at: this.see().at(x) }
  }
  /** Moves it by so many pixels at once: two fingers on a trackpad. */
  shove(dx: number) {
    this.release()
    const [least, most] = this.reach()
    const to = clamp(this.pan.x + dx / this.step.x, least, most)
    this.pan.set(Math.abs(to) * this.step.x < 0.5 ? 0 : to)
  }
  /** Moves it by a share of the screen, on its way: an arrow key. */
  walk(share: number) {
    this.release()
    const [least, most] = this.reach()
    const to = clamp(this.pan.to + (share * this.width()) / this.step.to, least, most)
    this.pan.go(Math.abs(to) * this.step.to < HOME ? 0 : to)
  }
  /** Back to now, at its own size. */
  fit() {
    this.release()
    this.zoom = 1
    this.stretch.go(1)
    // From very far back it doesn't run through everything in between.
    const far = (2.5 * this.width()) / this.step.x
    if (Math.abs(this.pan.x) > far) this.pan.x = Math.sign(this.pan.x) * far
    this.pan.go(0)
  }
}
