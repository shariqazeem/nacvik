import { clear, spread } from './scale'
import { Spring } from './spring'

/** A number beside the chart, at the height of what it belongs to. */
export type Label = {
  key: string
  y: number
  s: string
  color: string
  weight: number
  size: number
  /** How much of what it belongs to is there. */
  a: number
  /** 0: always there, and moves aside for another one. Above that it's there when there's room, the lowest first. */
  rank: number
  /** Of two that are always there, the one that stays where it is. */
  fixed?: boolean
  /** What it belongs to is off the chart: above it, or below. */
  off?: -1 | 1
  /** It counts while you look at it. */
  live?: boolean
  /** Where on the chart it comes from: a thin line leads from there to the number, as one does from the dot. */
  from?: number
  /** Not now: it goes, or stays away. */
  out?: boolean
  /** So many pixels to the left, where a wire runs through its place. */
  aside?: number
}
/** `at`: where it stands. `seen`: how much of it is there. */
export type Told = Label & { at: number; seen: number }

/**
 * Two numbers never stand closer than this, in pixels, from middle to middle. One that's there may come a little closer
 * before it goes, so nothing flickers while the price moves.
 */
const APART = [16, 13.5] as const
/** A round price only helps you read the scale: it keeps well away from a number that says something. */
const ROUND = [28, 24.5] as const

/** The numbers beside the chart. A number is there or it isn't: none of them ever waits half faded. */
export class Column {
  private readonly on = new Map<string, Spring>()
  private readonly by = new Map<string, Spring>()

  /** Which of them are there, and where. `read`: how high the crosshair's own number stands. `atOnce`: without fading. */
  settle(list: Label[], read: number | null, atOnce = false): Told[] {
    const first = list.filter(q => q.rank === 0)
    const heights = spread(first, APART[0])
    const out: Told[] = []
    const taken: number[] = []
    const names = new Set<string>()
    const put = (q: Label, at: number) => {
      names.add(q.key)
      const near = (list: number[]) => list.reduce((m, y) => Math.min(m, Math.abs(y - at)), Infinity)
      const beside = q.rank > 0 ? near(taken) : Infinity
      const under = read == null ? Infinity : Math.abs(read - at)
      const by = Math.min(beside, under)
      let s = this.on.get(q.key)
      const k = s?.to ? 1 : 0
      const there = !q.out && beside >= (q.rank > 2 ? ROUND : APART)[k] - 0.01 && under >= APART[k] - 0.01
      if (!s) this.on.set(q.key, (s = new Spring(there && atOnce ? 1 : 0, 20, 0.01)))
      s.go(there ? 1 : 0)
      if (atOnce) s.set(s.to)
      let to = this.by.get(q.key)
      if (!to) this.by.set(q.key, (to = new Spring(q.aside ?? 0, 14, 0.1)))
      to.go(q.aside ?? 0)
      if (atOnce) to.set(to.to)
      // One that's going anyway has no say in who else is there.
      if (there && q.a > 0.3) taken.push(at)
      // On its way out it never stands under another number.
      if (s.x > 0) out.push({ ...q, at, seen: s.x * clear(by, 9) })
    }
    first.forEach((q, i) => put(q, heights[i]))
    for (const q of list.filter(q => q.rank > 0).sort((a, b) => a.rank - b.rank)) put(q, q.y)
    for (const m of [this.on, this.by]) for (const k of [...m.keys()]) if (!names.has(k)) m.delete(k)
    return out
  }

  /** How far a number has stepped aside: its line ends that much sooner. */
  aside(key: string) {
    return this.by.get(key)?.x ?? 0
  }

  /** True while one of them comes or goes. */
  get busy() {
    for (const m of [this.on, this.by]) for (const s of m.values()) if (!s.still) return true
    return false
  }
  step(dt: number) {
    for (const m of [this.on, this.by]) for (const s of m.values()) s.step(dt)
  }
  clear() {
    this.on.clear()
    this.by.clear()
  }
}
