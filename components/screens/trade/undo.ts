import type { ChartMark, MarkMove } from '@/lib/client/marks'

/** What you did to your marks on one market, so it can be taken back, and done again. Pure. */

export type Shape = Pick<ChartMark, 'kind' | 'price' | 'price2' | 't1' | 't2' | 'text'>
/** `was` is null for one you drew, `now` for one you took away. */
export type Step = { id: number; was: Shape | null; now: Shape | null }
export type Hands = { add: (m: Shape) => Promise<{ id: number }>; move: (id: number, to: MarkMove) => Promise<number>; remove: (id: number) => Promise<void> }

export const shapeOf = ({ kind, price, price2, t1, t2, text }: Shape): Shape => ({ kind, price, price2, t1, t2, text })
const placeOf = ({ price, price2, t1, t2 }: Shape): MarkMove => ({ price, ...(price2 != null && { price2 }), ...(t1 != null && { t1 }), ...(t2 != null && { t2 }) })

const MOST = 100

export class Undo {
  private past: Step[][] = []
  private next: Step[][] = []
  /** One that's moved, or comes back, is a new one to your account: which it became. */
  private names = new Map<number, number>()
  private going: Promise<unknown> = Promise.resolve()

  constructor(
    private hands: () => Hands,
    private changed: () => void = () => {},
  ) {}

  get back() {
    return this.past.length > 0
  }
  get again() {
    return this.next.length > 0
  }
  /** What it's called by now. */
  now(id: number): number {
    let n = id
    for (let q = this.names.get(n); q != null; q = this.names.get(n)) n = q
    return n
  }
  renamed(was: number, now: number) {
    if (was !== now) this.names.set(was, now)
  }
  did(...steps: Step[]) {
    if (!steps.length) return
    this.past.push(steps)
    if (this.past.length > MOST) this.past.shift()
    this.next = []
    this.changed()
  }
  /** Another market: what you did there isn't taken back from here. */
  clear() {
    this.past = []
    this.next = []
    this.names.clear()
    this.changed()
  }
  /** One after another, however fast you press. */
  undo() {
    return this.go(true)
  }
  redo() {
    return this.go(false)
  }

  private go(back: boolean): Promise<void> {
    const run = this.going.then(async () => {
      const [from, to] = back ? [this.past, this.next] : [this.next, this.past]
      const steps = from.pop()
      if (!steps) return
      const left = back ? [...steps].reverse() : [...steps]
      const did: Step[] = []
      const { add, move, remove } = this.hands()
      try {
        while (left.length) {
          const s = left[0]
          const [was, now] = back ? [s.now, s.was] : [s.was, s.now]
          const id = this.now(s.id)
          if (!now) await remove(id)
          else this.renamed(id, was ? await move(id, placeOf(now)) : (await add(now)).id)
          did.push(left.shift()!)
        }
      } finally {
        // What didn't go through can be tried again.
        const order = (l: Step[]) => (back ? l.reverse() : l)
        if (left.length) from.push(order(left))
        if (did.length) to.push(order(did))
        this.changed()
      }
    })
    this.going = run.catch(() => {})
    return run
  }
}
