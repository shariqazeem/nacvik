import { smooth } from './scale'
import { Spring } from './spring'
import type { OnChart, Part, Side } from './types'

export const PARTS: Part[] = ['stop', 'target', 'entry']
/** How long what a hand did stands while the page catches up, in milliseconds. */
export const CATCH_UP = 700

/** So much room a line's words need beyond it, in pixels, or this share of a low chart. One in its place always has more. */
const BEYOND = [31, 0.22] as const

/** `given`: what the page last said. `mine`: a hand has moved it since. `aside`: how far its handle stands along the line, 0 to 2. `turn`: 1 once its words stand on the side of the price. */
type Line = { p: Spring; a: Spring; held: Spring; aside: Spring; turn: Spring; given: number | null; mine: boolean }
const line = (): Line => ({ p: new Spring(0, 12, 1e-6), a: new Spring(0, 13, 0.004), held: new Spring(0, 14, 0.004), aside: new Spring(0, 11, 0.004), turn: new Spring(0, 8, 0.004), given: null, mine: false })
/** Whether a line has its words under it: they're on the side away from the price. */
export const outward = (k: Part, side: Side) => (k === 'stop') === (side === 'long')

const nameOf = (t: OnChart) => t.id ?? (t.kind === 'draft' || t.kind === 'order' ? 'draft' : `${t.by}:${t.openedAt ?? 0}`)

/** The trade on the chart: its lines glide when the page moves them, and stay where a hand puts them. */
export class Lines {
  t: OnChart | null = null
  /** How much of it is there. */
  readonly a = new Spring(0, 11, 0.004)
  /** 0 while it's being set up, 1 once it runs. */
  readonly running = new Spring(0, 9.5, 0.002)
  /** A new one's lines grow from its entry. */
  readonly grow = new Spring(1, 9.5, 0.002)
  readonly of: Record<Part, Line> = { stop: line(), target: line(), entry: line() }
  /** The trade as it was while you could take hold of it, and how much of its handles is still there: they fade with its lines. */
  grip: OnChart | null = null
  readonly grips = new Spring(0, 24, 0.02)
  /** Until then a hand's own numbers stand. */
  private keep = 0

  /** The trade that's there, or on its way in. */
  get on(): OnChart | null {
    return this.a.to === 1 ? this.t : null
  }
  /** Where its lines are going: what the chart has to make room for. */
  prices(): number[] {
    return this.on ? PARTS.filter(k => this.of[k].a.to === 1).map(k => this.of[k].p.to) : []
  }
  has(k: Part) {
    return this.on != null && this.of[k].a.to === 1
  }

  /** What the page says. Another trade is drawn afresh; the same one glides to where its lines are now. `held`: the ones a hand has. */
  take(t: OnChart | null, now: number, atOnce: boolean, held: readonly Part[]) {
    if (!t) {
      if (now < this.keep) return
      for (const s of [this.a, this.grips]) atOnce ? s.set(0) : s.go(0)
      return
    }
    const was = this.on
    // What you set up keeps its lines where they are as it becomes an order or a trade, and so does a trade that has just closed.
    const closed = was?.kind === 'open' && t.kind === 'past' && was.by === t.by && was.openedAt === t.openedAt
    const goesOn = was != null && was.side === t.side && (nameOf(was) === nameOf(t) || ((was.kind === 'draft' || was.kind === 'order') && t.kind !== 'past') || closed)
    const running = t.kind === 'open' || t.kind === 'past' ? 1 : 0
    this.t = t
    if (t.moves?.length) (this.grip = t), this.grips.set(1)
    else if (goesOn && !atOnce) this.grips.go(0)
    else this.grips.set(0)
    if (!goesOn) {
      this.running.set(running)
      this.grow.set(atOnce ? 1 : 0)
    }
    this.running.go(running)
    this.grow.go(1)
    this.a.go(1)
    if (atOnce) this.a.set(1)
    for (const k of PARTS) {
      const l = this.of[k]
      // A draft goes in at the live price, which has its own place. One that's over went in where it did: its line is where it would have.
      const price = k !== 'entry' ? t[k] : t.kind === 'draft' ? null : t.kind === 'past' ? (t.moves?.includes('entry') ? (t.alt?.entry ?? t.entry) : null) : t.entry
      const waiting = held.includes(k) || (goesOn && l.mine && price === l.given && now < this.keep)
      l.given = price
      if (waiting) continue
      l.mine = false
      if (price == null) {
        l.a.go(0)
        continue
      }
      l.p.near = price * 1e-6
      l.p.w = 12
      if (goesOn && l.a.to === 1) l.p.go(price)
      else l.p.set(price)
      l.a.go(1)
      if (atOnce || !goesOn) l.a.set(1)
      if (!goesOn) l.turn.set(0)
    }
  }

  /** The dot is pulled: this is the trade it makes. `jump`: whether two prices are too far apart to follow at once. */
  pull(side: Side, entry: number, stop: number, target: number | null, jump: (a: number, b: number) => boolean) {
    const goesOn = this.on?.kind === 'draft' && this.on.side === side
    this.t = { kind: 'draft', by: 'you', side, entry, stop, target }
    this.a.set(1)
    this.running.set(0)
    this.grow.set(1)
    for (const k of PARTS) {
      const l = this.of[k]
      const price = k === 'stop' ? stop : k === 'target' ? target : null
      l.given = null
      l.mine = false
      if (price == null) {
        if (k === 'entry') l.a.set(0)
        else l.a.go(0)
        continue
      }
      l.p.near = price * 1e-6
      l.p.w = 24
      // The stop is the finger. The target follows it, and glides when it takes another level.
      if (k === 'target' && goesOn && l.a.to === 1 && (!l.p.still || jump(l.p.to, price))) l.p.go(price)
      else l.p.set(price)
      l.a.set(1)
      if (!goesOn) l.turn.set(0)
    }
  }
  /** A hand puts a line here. `glide`: a key did. */
  put(k: Part, price: number, glide = false) {
    const l = this.of[k]
    if (glide) l.p.go(price)
    else l.p.set(price)
    l.mine = true
  }
  /** Taken back: to where the page has it. */
  putBack(k: Part, price: number) {
    this.of[k].p.go(price)
    this.of[k].mine = false
  }
  /** The hand is off it. Its numbers stand until the page has caught up. */
  leave(now: number) {
    this.keep = now + CATCH_UP
  }
  /** The page had its time: from here on it's right. True once. */
  late(now: number): boolean {
    if (!this.keep || now < this.keep) return false
    this.keep = 0
    return true
  }
  /**
   * Handles stand over the dot, on the upright line, while a trade is being set up; beside it once it runs. One that would
   * lie on the dot or on the other handle moves along its own line instead. `at`: where a price is on the screen.
   */
  spread(at: (price: number) => number, dot: number, atOnce: boolean): boolean {
    const near = (d: number) => 1 - smooth((Math.abs(d) - 22) / 14)
    const { stop, target } = this.of
    const [s, t] = [at(stop.p.to), at(target.p.to)]
    const both = stop.a.to === 1 && target.a.to === 1 ? near(s - t) : 0
    target.aside.go(this.running.to || near(t - dot))
    stop.aside.go((this.running.to || near(s - dot)) + both)
    if (atOnce) for (const l of [stop, target]) l.aside.set(l.aside.to)
    return !stop.aside.still || !target.aside.still
  }
  /**
   * What lies beyond the chart is the page's, with words of its own: a line that waits at an edge has its words on the inside.
   * `at`: where a price is on the screen. `from`, `to`: from where to where the chart goes there.
   */
  turn(at: (price: number) => number, from: number, to: number, atOnce: boolean): boolean {
    const side = this.on?.side
    if (!side) return false
    const room = Math.min(BEYOND[0], (to - from) * BEYOND[1])
    let busy = false
    for (const k of PARTS) {
      const { p, a, turn } = this.of[k]
      const y = at(p.to)
      turn.go((outward(k, side) ? to - y : y - from) < room + (turn.to ? 3 : -3) ? 1 : 0)
      // Nobody has read them yet: they're where they belong from the start.
      if (atOnce || Math.min(this.a.x, a.x, this.grow.x) < 0.5) turn.set(turn.to)
      if (!turn.still) busy = true
    }
    return busy
  }
  clear() {
    this.t = null
    this.keep = 0
    this.a.set(0)
    this.grips.set(0)
    for (const k of PARTS) Object.assign(this.of[k], { given: null, mine: false })
  }

  tick(dt: number, held: Part | null): boolean {
    let busy = this.a.step(dt)
    if (this.running.step(dt)) busy = true
    if (this.grow.step(dt)) busy = true
    if (this.grips.step(dt)) busy = true
    for (const k of PARTS) {
      const l = this.of[k]
      l.held.go(held === k ? 1 : 0)
      for (const s of [l.p, l.a, l.held, l.aside, l.turn]) if (s.step(dt)) busy = true
    }
    if (this.t && this.a.still && this.a.x === 0) this.t = null
    return busy
  }
}
