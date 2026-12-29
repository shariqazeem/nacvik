import type { At, Thing } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { disc, wire, words, type Pen } from '@/components/stage/chart/paint'
import { clamp, mix, smooth } from '@/components/stage/chart/scale'
import { endOf, halfWay, worstOf, type Day, type End, type Plan } from '@/lib/markets/days'
import type { Side } from '@/lib/practice/math'
import { away } from './open'

/** A trade as it stands at this moment, its lines as prices. `liq`: where its leverage closes it out. `entry`: the price it waits for. */
export type Stands = { side: Side; price: number; entry?: number | null; stop: number | null; target: number | null; liq: number | null }
/** Of `n` days, how many would have ended at each line, and how many came to the price an order waits for. */
export type Counts = { n: number; entry: number; stop: number; target: number }

/** This far, as a share of the price, a line has to move before the days are counted anew: a price that only breathes changes nothing. */
const STEP = 0.0005
/** So close to the top or the bottom of the chart, in pixels, they thin out: a day that went further leaves it there. */
const EDGE = 26

const dirOf = (side: Side) => (side === 'short' ? -1 : 1)
const planOf = ({ side, price, entry, stop, target, liq }: Stands): Plan => ({
  side,
  entry: entry == null ? null : away(price, entry),
  stop: stop == null ? null : away(price, stop),
  target: target == null ? null : (dirOf(side) * (target - price)) / price,
  out: liq == null || !(liq > 0) ? null : away(price, liq),
})
const near = (a: number | null, b: number | null) => (a == null || b == null ? a === b : Math.abs(a - b) <= STEP)
/** The price has gone past one of its lines, or come to where it waits: there's nothing to count any more. */
const past = ({ side, price, entry, stop, target }: Stands) => {
  const k = dirOf(side)
  const at = entry ?? price
  return (entry != null && k * (price - entry) <= 0) || (stop != null && k * (at - stop) <= 0) || (target != null && k * (target - at) <= 0)
}
/** A colour that's all there on the chart, and gone at its edges. */
function within(p: Pen, color: string, y0: number, y1: number): CanvasGradient {
  const ink = p.g.createLinearGradient(0, y0, 0, y1)
  const e = clamp(EDGE / Math.max(1, y1 - y0), 0, 0.5)
  for (const [at, c] of [[0, `${color}00`], [e, color], [1 - e, color], [1, `${color}00`]] as const) ink.addColorStop(at, c)
  return ink
}

/**
 * A market's last thirty days in the box of your trade: a thread for each, from where the price is now, as it went in the 24
 * hours from its midnight. One that reaches your stop ends on it, one that reaches your target ends on that, and the others
 * run on to where your lines end. Where your order waits for a price, a day that came to it has a dot there, and its colour
 * from there on. It follows the line in your hand, frame by frame. No React in here.
 */
export class Fan implements Thing {
  readonly key: string
  readonly s = 1
  /** The trade they're drawn for. The page says it on every render, and asks the hand, which is ahead of it. */
  asks: () => Stands | null = () => null
  /** The last one it was asked for: on its way out it stays as it was. */
  private last: Stands | null = null
  private plan: Plan | null = null
  private ends: End[] = []
  private sum: Counts
  /** How far it could go your way, on either side: held while the price stays about where it was. */
  private room: Partial<Record<Side, { from: number; to: number }>> = {}
  /** Where each thread ends right now, in hours, how much of its colour it has, where it went in, and how much of the dot there. They run after what was asked. */
  private readonly h: number[]
  private readonly hot: number[]
  private readonly from: number[]
  private readonly came: number[]
  /** How much of "24 h later" is there: all of it or nothing, but on its way. */
  private later = 0

  constructor(
    market: string,
    private readonly days: Day[],
    private readonly where: () => Pick<At, 'dot' | 'chart' | 'y'>,
  ) {
    this.key = `fan ${market}`
    this.sum = { n: days.length, entry: 0, stop: 0, target: 0 }
    this.h = days.map(() => 24)
    this.hot = days.map(() => 0)
    this.from = days.map(() => 0)
    this.came = days.map(() => 0)
  }

  /** How many of them end at each line of a trade. Null for one that's over already. */
  count(t: Stands): Counts | null {
    if (past(t)) return null
    const to = planOf(t)
    const was = this.plan
    if (!was || was.side !== to.side || !near(was.entry ?? null, to.entry ?? null) || !near(was.stop, to.stop) || !near(was.target, to.target) || !near(was.out, to.out)) {
      this.plan = to
      this.ends = this.days.map(d => endOf(d, to))
      const at = (how: End['how']) => this.ends.filter(e => e.how === how).length
      this.sum = { n: this.days.length, entry: this.days.length - at('never'), stop: at('stop'), target: at('target') }
    }
    return this.sum
  }
  /** A price for the chart to have room for, when nothing on the side a trade could go says how far: half of the days got that far. */
  reach({ side, price }: Pick<Stands, 'side' | 'price'>): number {
    const was = this.room[side]
    if (was && Math.abs(was.from / price - 1) < 0.01) return was.to
    const to = price * (1 + (side === 'short' ? -1 : 1) * halfWay(this.days, side))
    this.room[side] = { from: price, to }
    return to
  }
  /** The same for the trade as it stands now. */
  get counts(): Counts | null {
    const t = this.asks()
    return t && this.count(t)
  }

  paint(p: Pen, { a, k, dt }: Pick<Parameters<Thing['paint']>[1], 'a' | 'k' | 'dt'>): boolean {
    const t = (this.last = this.asks() ?? this.last)
    if (!t || !this.count(t)) return false
    const { days, ends } = this
    const { look, phone } = p
    const { dot, chart, y } = this.where()
    const [x0, x1] = [dot.x, chart.xe]
    // Gone back in time, or with no room beside the price, there's no place for what came next.
    a *= dot.a * smooth((x1 - x0 - 30) / 30)
    if (a < 0.01) return false

    // The dot glides after a tick, and they stay tied to it. In a hand it's somewhere else, and they begin at the price.
    const off = dot.y - dot.price
    const lift = Math.abs(off) < 9 ? off : 0
    const X = (h: number) => mix(x0, x1, h / 24)
    const Y = (h: number, m: number) => y(t.price * (1 + m)) + lift * (1 - h / 24)
    // Counted from where the lines were a hair ago, and drawn to where they are.
    const now = planOf(t)
    const dir = dirOf(t.side)
    const lines = { entry: -dir * (now.entry ?? 0), stop: -dir * (worstOf(now) ?? 0), target: dir * (now.target ?? 0) }
    /** How far a day had gone after so many hours. It bends to where it went in and to its end, which are inside an hour and not at its close. */
    const gone = (i: number, h: number) => {
      const { c } = days[i]
      const e = ends[i]
      const j = Math.min(23, Math.floor(h))
      const m = mix(j ? c[j - 1] : 0, c[j], clamp(h - j))
      const bent = e.how === 'stop' || e.how === 'target' ? mix(lines[e.how], m, clamp(Math.abs(e.h - h) * 1.4)) : m
      if (now.entry == null || e.how === 'never') return bent
      return h <= e.from ? mix(lines.entry, m, clamp((e.from - h) * 1.4)) : mix(lines.entry, bent, clamp((h - e.from) / Math.min(0.7, e.h - e.from)))
    }

    const run = isCalm() ? 1 : 1 - Math.exp(-dt * 13)
    let busy = false
    const all = days.map((_, i) => {
      const e = ends[i]
      const hot = e.how === 'stop' || e.how === 'target' ? 1 : 0
      const came = now.entry != null && e.how !== 'never' ? 1 : 0
      const goals: [number[], number, number][] = [[this.h, e.h, 0.02], [this.from, e.from, 0.02], [this.hot, hot, 0.01], [this.came, came, 0.01]]
      for (const [of, goal] of goals) of[i] += (goal - of[i]) * run
      if (goals.some(([of, goal, by]) => Math.abs(goal - of[i]) > by)) busy = true
      else for (const [of, goal] of goals) of[i] = goal
      const grown = smooth(clamp(k * 1.9 - (i / days.length) * 0.9))
      const to = Math.max(0.05, this.h[i] * grown)
      // Up to where it went in, and from there on.
      const from = Math.min(this.from[i], to)
      const [before, pts]: [number, number][][] = [[], []]
      const put = (h: number) => {
        const at: [number, number] = [X(h), Y(h, h ? gone(i, h) : 0)]
        if (from > 0 && h <= from) before.push(at)
        if (h >= from) pts.push(at)
      }
      put(0)
      for (let h = 1; h < to - 0.02; h++) {
        if (h - 1 < from && from < h) put(from)
        put(h)
      }
      if (from < to && from > Math.max(0, Math.ceil(to - 0.02) - 1)) put(from)
      put(to)
      return { before, pts, grown, hot: this.hot[i], came: this.came[i], up: e.how === 'target' }
    })
    const [pale, up, down] = [look.faint, look.up, look.down].map(c => within(p, c, chart.y0, chart.y1))
    const w = phone ? 1 : 1.2
    for (const d of all) {
      if (d.before.length > 1) wire(p, d.before, pale, w, a, 0)
      if (d.hot < 0.99 && d.pts.length > 1) wire(p, d.pts, pale, w, a * (1 - d.hot), 0)
    }
    for (const d of all) if (d.hot > 0.01 && d.pts.length > 1) wire(p, d.pts, d.up ? up : down, w, a * 0.5 * d.hot, 0)
    for (const d of all) {
      const [x, end] = d.pts[d.pts.length - 1]
      if (d.came > 0.01 && d.grown === 1) disc(p, ...d.pts[0], phone ? 1.8 : 2.2, look.ink, a * d.came)
      if (d.hot > 0.01 && d.grown === 1 && end > chart.y0 && end < chart.y1) disc(p, x, end, phone ? 2 : 2.6, d.up ? look.up : look.down, a * d.hot)
    }
    // On the row of the chart's times, unless the words of a line so low down need the place: their second row stands 44 px under it.
    const low = Math.max(...[t.stop, t.target].map(q => (q == null ? 0 : y(q))))
    const room = chart.times - low > (this.later > 0.5 ? 60 : 63) ? 1 : 0
    this.later = Math.abs(room - this.later) > 0.02 ? this.later + (room - this.later) * run : room
    if (this.later !== room) busy = true
    words(p, '24 h later', x1, chart.times, { color: look.grey, align: 'right', a: a * smooth(k * 3 - 2) * this.later })
    return busy
  }
}
