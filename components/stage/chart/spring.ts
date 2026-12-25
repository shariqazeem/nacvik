/**
 * A spring that never overshoots and can be sent somewhere new at any moment: everything that moves by itself on the
 * chart moves on one of these. `w`: how quick it is (about 4 / w seconds to arrive). `near`: close enough to be there.
 */
export class Spring {
  x: number
  to: number
  v = 0
  constructor(
    x: number,
    public w: number,
    public near: number,
  ) {
    this.x = this.to = x
  }
  /** There at once. */
  set(x: number) {
    this.x = this.to = x
    this.v = 0
  }
  /** On its way there. */
  go(to: number) {
    this.to = to
  }
  get still() {
    return this.x === this.to && this.v === 0
  }
  /** Moves on by dt seconds, exactly, however long that is. True while it's on its way. */
  step(dt: number): boolean {
    if (this.still) return false
    const { w } = this
    const d = this.x - this.to
    const b = this.v + w * d
    const e = Math.exp(-w * dt)
    this.x = this.to + (d + b * dt) * e
    this.v = (this.v - w * b * dt) * e
    if (Math.abs(this.x - this.to) < this.near && Math.abs(this.v) < this.near * 20) {
      this.set(this.to)
      return false
    }
    return true
  }
}

/** What comes and goes on the chart: each thing fades in when it's named, and out when it isn't any more. */
export class Shown<T> {
  readonly all = new Map<string, { v: T; a: Spring }>()
  constructor(readonly w = 13) {}
  /** `atOnce`: without fading, for a first picture or another market. */
  sync(list: Iterable<[string, T]>, atOnce = false) {
    const named = new Set<string>()
    for (const [k, v] of list) {
      named.add(k)
      const q = this.all.get(k)
      if (q) q.v = v
      else this.all.set(k, { v, a: new Spring(atOnce ? 1 : 0, this.w, 0.004) })
      this.all.get(k)!.a.go(1)
    }
    for (const [k, q] of this.all) if (!named.has(k)) atOnce ? this.all.delete(k) : q.a.go(0)
  }
  step(dt: number): boolean {
    let busy = false
    for (const [k, q] of this.all) {
      if (q.a.step(dt)) busy = true
      else if (q.a.x === 0) this.all.delete(k)
    }
    return busy
  }
  clear() {
    this.all.clear()
  }
}

/** The dot let go of: back to where it belongs, a little past it, and still. A slow frame is taken in small steps. */
export function bounce(s: { x: number; v: number }, dt: number): { x: number; v: number } | null {
  let { x, v } = s
  for (let left = dt; left > 0; left -= 0.004) {
    const h = Math.min(0.004, left)
    v += (-620 * x - 23 * v) * h
    x += v * h
  }
  return Math.abs(x) < 0.05 && Math.abs(v) < 2 ? null : { x, v }
}
