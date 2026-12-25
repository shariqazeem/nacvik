import { stage, type Pen, type Thing } from '@/components/stage'
import { SLIM } from '@/components/stage/places'
import { isCalm } from '@/components/stage/chart/calm'
import { disc, wide, wire, words } from '@/components/stage/chart/paint'
import { clamp, dayWords, mix, priceWords, smooth } from '@/components/stage/chart/scale'
import { Spring } from '@/components/stage/chart/spring'
import { usd } from '@/lib/client/format'
import { endOf, type End, type Hours, type Plan, type Side } from './hours'

/**
 * The market's last thirty days as thirty threads, all from where you stand now: what the price did in the next 24 hours,
 * each time. Your stop ends the ones that reach it, your target too, and the more you put in the thicker they are. One of
 * them after another is drawn in ink and says its date and what it would have made. No React in here.
 */

export type Asked = {
  days: Hours[]
  plan: Plan
  /** The live price the shares are counted from. */
  price: number | null
  /** How far the scale reaches either way, as a share of it. */
  reach: number
  /** How much of the market it is, in dollars. */
  size: number
  /** What a day makes, fees in. */
  made: (e: End, side: Side) => number
}

const BLANK: Asked = { days: [], plan: { side: null, stop: null, target: null, out: null }, price: null, reach: 0.08, size: 100, made: () => 0 }
/** How long one day has the floor, in milliseconds. */
const TURN = 2500
/** The days end on UTC's midnight, as everywhere in Nacvik. */
const UTC = () => 0

/** The threads one after another, never two neighbours: it goes round by a number that shares nothing with how many there are. */
const stride = (n: number) => [7, 11, 13, 17, 5, 3].find(k => n % k !== 0 && k < n) ?? 1

export class Spray implements Thing {
  readonly key = 'spray'
  readonly s = 1.7
  private is = BLANK
  private ends: End[] = []
  /** Where each thread ends right now, in hours, and how much it has its colour. They run after what was asked. */
  private h: number[] = []
  private hot: number[] = []
  private readonly thick = new Spring(1.5, 9, 0.004)
  /** Since when they take turns, and how many turns they've had since something was changed. */
  private t0: number | null = null
  private from = 0
  private turn = -1
  /** The one you point at. */
  private held: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Where it was painted last, for pointing at it. */
  private seen: { x0: number; x1: number; y: (m: number) => number } | null = null

  give(next: Asked) {
    const { days, plan } = next
    const was = this.is
    this.is = next
    if (was.days !== days) {
      this.h = days.map(() => 24)
      this.hot = days.map(() => 0)
      this.t0 = null
      this.held = null
    }
    const p = was.plan
    if (was.days !== days || p.side !== plan.side || p.stop !== plan.stop || p.target !== plan.target || p.out !== plan.out) {
      this.ends = days.map(d => endOf(d, plan))
      this.from = Math.max(0, this.turn)
    }
    this.thick.go(1 + 0.5 * Math.log2(1 + Math.max(0, next.size) / 90))
  }
  /** A page that leaves takes its clock with it. */
  rest() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** The thread nearest to a point, while one is near. Null lets go of it. True when that changed something. */
  pick(x: number | null, y = 0): boolean {
    const { seen, is } = this
    let to: number | null = null
    if (x != null && seen && is.days.length && x > seen.x0 + 10 && x < seen.x1 + 12) {
      const h = clamp(((x - seen.x0) / (seen.x1 - seen.x0)) * 24, 0, 24)
      let near = 16
      is.days.forEach((d, i) => {
        if (this.h[i] < h - 0.6) return
        const away = Math.abs(seen.y(this.value(i, h)) - y)
        if (away < near) [near, to] = [away, i]
      })
    }
    if (to === this.held) return false
    this.held = to
    if (to == null) this.t0 = null
    stage.wake()
    return true
  }

  /** How far a day had gone after so many hours, on the way to where it ends for this trade. */
  private value(i: number, h: number): number {
    const { c } = this.is.days[i]
    const e = this.ends[i]
    const j = Math.min(23, Math.floor(h))
    const at = mix(j ? c[j - 1] : 0, c[j], clamp(h - j))
    // The last stretch bends to its end, which is inside an hour and not at its close.
    return e.how === 'day' ? at : mix(e.at, at, clamp(Math.abs(e.h - h) * 1.4))
  }

  paint(p: Pen, { room, a, k, dt, now }: Parameters<Thing['paint']>[1]): boolean {
    const { days, plan, price, reach, made } = this.is
    const { at } = stage
    a *= at.dot.a
    if (!days.length || price == null || a < 0.01) return false
    const calm = isCalm()
    const { look, phone } = p
    // A phone or a tablet: what a day made is written over the chart, and the threads go as far as the prices.
    const slim = at.W < SLIM
    let busy = this.thick.step(calm ? 9 : dt)

    // ---- its place: from you to where the chart's own prices begin, on a laptop with room for what a day made ----
    const right = (phone ? at.W - at.E : at.colX - 40) - wide(p, priceWords(price), 13.5, 620) - (slim ? 16 : 26)
    const x0 = at.dot.x
    const x1 = right - (slim ? 6 : 118)
    const near = reach * 0.8
    // The few days that went further end at the edge.
    const soft = (m: number) => (Math.abs(m) < near ? m : Math.sign(m) * (near + (reach - near) * (1 - Math.exp(-(Math.abs(m) - near) / 0.03))))
    const live = at.dot.price
    const lift = at.dot.y - live
    const zero = at.y(price)
    const y = (m: number) => at.y(price * (1 + soft(m))) - zero + live
    const X = (h: number) => mix(x0, x1, h / 24)
    // A dot that's still on its way takes them with it.
    const Y = (h: number, m: number) => y(m) + lift * (1 - h / 24)
    this.seen = { x0, x1, y }

    const n = days.length
    const line = (i: number, to: number): [number, number][] => {
      const pts: [number, number][] = [[x0, at.dot.y]]
      for (let h = 1; h < to - 0.02; h++) pts.push([X(h), Y(h, this.value(i, h))])
      pts.push([X(to), Y(to, this.value(i, to))])
      return pts
    }
    const good = (e: End) => plan.side != null && made(e, plan.side) > 0
    // The two lines a trade ends at, and which way it is from them to you.
    const way = plan.side === 'short' ? -1 : 1
    const lines = [plan.stop == null ? 0 : -way * plan.stop, plan.target == null ? 0 : way * plan.target].flatMap(m => (m ? [{ y: y(m), to: Math.sign(m) }] : []))

    // ---- all of them ----
    const run = calm ? 1 : 1 - Math.exp(-dt * 13)
    for (let i = 0; i < n; i++) {
      const e = this.ends[i]
      const ended = e.how !== 'day'
      this.h[i] += (e.h - this.h[i]) * run
      this.hot[i] += ((ended ? 1 : 0) - this.hot[i]) * run
      if (Math.abs(e.h - this.h[i]) > 0.02 || Math.abs((ended ? 1 : 0) - this.hot[i]) > 0.01) busy = true
      else [this.h[i], this.hot[i]] = [e.h, ended ? 1 : 0]

      const q = smooth(clamp(k * 1.9 - (i / n) * 0.9))
      if (q <= 0) continue
      const pts = line(i, Math.max(0.05, this.h[i] * q))
      const hot = this.hot[i]
      if (hot < 0.99) wire(p, pts, look.faint, this.thick.x, a * 0.95 * (1 - hot), 0)
      if (hot > 0.01) wire(p, pts, e.how === 'target' ? look.up : look.down, this.thick.x, a * 0.6 * hot, 0)
      if (q === 1) disc(p, ...pts[pts.length - 1], phone ? 2 : 2.6, plan.side ? (good(e) ? look.up : look.down) : look.faint, a)
    }

    // ---- one of them, by its date ----
    if (k >= 1 && this.t0 == null) {
      this.t0 = now
      this.from = Math.max(0, this.turn)
    }
    const since = this.t0 == null ? 0 : now - this.t0
    let i = -1
    let drawn = 1
    let there = 1
    let wait = 0
    if (this.held != null) i = this.held
    else if (calm) i = n - 1
    else if (this.t0 != null) {
      if (since >= TURN) {
        // Everyone has had a turn since you last changed something: the last one stays, and nothing moves any more.
        if (this.turn - this.from < n) {
          this.turn++
          this.t0 = now
        }
      }
      if (this.turn < 0) this.turn = 0
      const part = (now - this.t0) / TURN
      const last = this.turn - this.from >= n
      i = (n - 1 + this.turn * stride(n)) % n
      drawn = smooth(part * 3)
      there = last ? 1 : 1 - smooth((part - 0.88) / 0.12)
      if (drawn < 1 || there < 1) busy = true
      else if (!last) wait = TURN * 0.88 - (now - this.t0)
    }
    if (i >= 0 && i < n) {
      const e = this.ends[i]
      const pts = line(i, Math.max(0.05, this.h[i] * drawn))
      const al = a * there
      wire(p, pts, look.ink, phone ? 1.9 : 2.3, al, 3)
      if (drawn > 0.985) {
        const [x, end] = pts[pts.length - 1]
        disc(p, x, end, phone ? 5 : 6.5, look.paper, al)
        disc(p, x, end, phone ? 3 : 4.2, look.ink, al)
        this.says(p, days[i], e, { right, end, al, lines, top: phone ? 176 : slim ? room.y0 - 14 : 164, bottom: at.H - 158 })
      }
    }

    // ---- where they end: the dates under the chart go on ----
    // A narrow chart writes its own closer to it.
    words(p, '24 h later', x1, phone ? room.y1 + 14 : at.H - (at.colX < 600 ? 142 : 132), { size: 13, color: look.grey, align: slim ? 'right' : 'center', a: a * smooth(k * 3 - 2) })

    // Until the next one's turn nothing has to be painted.
    this.rest()
    if (!busy && wait > 0) this.timer = setTimeout(() => stage.wake(), wait + 8)
    return busy
  }

  /** Its date, and what it would have made: beside its end, or on a phone and a tablet in one line over the chart, away from what your agent says. */
  private says(p: Pen, d: Hours, e: End, o: { right: number; end: number; al: number; lines: { y: number; to: number }[]; top: number; bottom: number }) {
    const { look } = p
    const { plan, made } = this.is
    const sums = (plan.side ? [plan.side] : (['long', 'short'] as const)).map(side => {
      const m = made(e, side)
      const s = usd(m, { sign: true })
      return { s: plan.side ? s : `${side === 'long' ? 'Long' : 'Short'} ${s}`, color: m > 0 ? look.up : look.down }
    })
    const date = dayWords(d.ts, UTC)
    if (stage.at.W < SLIM) {
      let x = stage.at.E
      words(p, date, x, o.top - 10, { size: 13.5, color: look.grey, a: o.al })
      x += wide(p, date, 13.5, 450) + 9
      for (const q of sums) {
        words(p, q.s, x, o.top - 10, { size: 15.5, weight: 620, color: q.color, a: o.al })
        x += wide(p, q.s, 15.5, 620) + 12
      }
      return
    }
    const [size, step] = sums.length > 1 ? [17, 22] : [20, 24]
    let y = clamp(o.end, o.top + 24, o.bottom - step * sums.length)
    // No line goes through them: they stand on your side of it.
    for (const l of o.lines) if (Math.abs(y - l.y) < 24) y = l.y + l.to * 24
    const first = y - (sums.length > 1 ? step : step / 2)
    words(p, date, o.right, first, { size: 14, color: look.grey, align: 'right', a: o.al, halo: 6 })
    sums.forEach((q, i) => words(p, q.s, o.right, first + step * (i + 1), { size, weight: 620, color: q.color, align: 'right', a: o.al, halo: 6 }))
  }
}
