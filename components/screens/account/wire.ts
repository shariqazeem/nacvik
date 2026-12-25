import { idOf, stage, type Climb, type Id, type Room, type Thing } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { disc, ringlet, type Pen } from '@/components/stage/chart/paint'
import { clamp, mix, smooth } from '@/components/stage/chart/scale'
import { Spring } from '@/components/stage/chart/spring'
import { lineTo } from '@/lib/agent/path'
import type { PositionView } from '@/lib/views'

/**
 * Your balance as one wire: it comes from your wallet, outside the page, goes through every trade that has closed the way
 * that trade went, yours in ink and your agent's in its colour, and ends in you. A new account is one straight wire.
 * What's open now, what's on its way and what you're typing bend its end, so you stand higher or lower.
 *
 * Behind a step it's as quiet as the chart is there: what has been is thin and grey, and only what you're doing now is in
 * ink.
 *
 * On your agent's page your trades are a line of dots. Coming from there, you run along it, and each of them bends into its
 * place in this one as you pass.
 */

type By = 'you' | 'agent'
type Pts = [x: number, y: number][]

/** Points along one trade. */
const N = 49

/** One closed trade: what it was worth on its way, in dollars. It leaves at 0 and ends at its result. */
export type Leg = { id: Id; by: By; went: number[] }

/** It's wire: it bends, it doesn't fold. */
const soft = (a: number[]) =>
  a.map((_, i) => {
    let sum = 0
    let n = 0
    for (let j = Math.max(0, i - 2); j <= Math.min(a.length - 1, i + 2); j++, n++) sum += a[j]
    return sum / n
  })

/** `path`: how it went, in units of what it risked (lib/agent/path.ts). Without one, all that's known is where it ended. */
export function legOf(p: Pick<PositionView, 'id' | 'side' | 'entry' | 'exit' | 'stop' | 'size' | 'pnl'>, by: By, path?: number[]): Leg {
  const way = path && path.length > 2 ? path : null
  const ends = lineTo({ side: p.side, entry: p.entry, exit: p.exit ?? p.entry, stop: p.stop })
  const unit = (p.size * ((p.stop != null && Math.abs(p.entry - p.stop)) || p.entry * 0.01)) / p.entry
  const raw = Array.from({ length: N }, (_, k) => {
    const f = k / (N - 1)
    if (!way) return ends[1] * unit * smooth(f)
    const x = f * (way.length - 1)
    const i = Math.min(way.length - 2, Math.floor(x))
    return mix(way[i], way[i + 1], x - i) * unit
  })
  const w = soft(soft(raw))
  // Its result has the fees taken off, and its path doesn't.
  const off = w[N - 1] - (p.pnl ?? 0)
  return { id: idOf(by === 'you' ? 'y' : 'r', p.id), by, went: w.map((x, k) => x - mix(w[0], off, k / (N - 1))) }
}

export type Purse = {
  /** Every trade that has closed, oldest first. */
  legs: Leg[]
  /** All that's in the account. */
  all: number
  /** What the open trades make or lose at this price, and whose they are. */
  open: number
  by: By | null
  /** What came in, or went out, since the last trade closed, what's still on its way, and what you're typing. */
  moved: number
  /** There's a step in the column, and it's about this much: what you're typing, or have just sent. */
  quiet?: boolean
  doing?: number
}

/** Your trades as a line of dots, `r` large, in the order of the legs. It begins where you stood. */
type Row = { r: number; at: { x: number; y: number }[] }

function rowOf(legs: Leg[], c: Climb | null): Row | null {
  if (!c || legs.length < 2) return null
  const known = new Map(c.yours.map(q => [q.id, q]))
  const at: Row['at'] = [c.start]
  let n = 0
  for (const l of legs) {
    const q = known.get(l.id)
    if (q) n++
    at.push(q ?? at[at.length - 1])
  }
  return n > legs.length / 2 ? { r: c.r * 1.05, at } : null
}

type Laid = {
  room: Room
  phone: boolean
  /** Where the trades begin, and where the last one ended. */
  start: { x: number; y: number }
  end: { x: number; y: number }
  legs: { by: By; pts: Pts }[]
  /** How wide one trade is. */
  step: number
  /** Pixels for a dollar. */
  px: number
}

export class Wire implements Thing {
  readonly s = 1.5
  private purse: Purse | null = null
  private laid: Laid | null = null
  private readonly x = new Spring(0, 8.4, 0.05)
  private readonly y = new Spring(0, 8.4, 0.05)
  private seen = false
  /** The line it bends out of, while it does. */
  private row: Row | null = null
  /** Its room, which gets lower or higher as the words around it change. */
  private room: Room | null = null
  private readonly top = new Spring(0, 9, 0.2)
  private readonly low = new Spring(0, 9, 0.2)
  /** How quiet it is, and how much of its end is what you're doing now. */
  private readonly hush = new Spring(0, 6.5, 0.002)
  private readonly doing = new Spring(0, 8.4, 0.002)

  constructor(readonly key: string) {}

  /** Null while nobody knows what's in it: then there's only you. */
  give(purse: Purse | null) {
    if (purse?.legs !== this.purse?.legs) this.laid = null
    this.purse = purse
  }

  /** Nothing in it and never has been: only you, in the middle, until money's on its way. */
  private get none() {
    const q = this.purse
    return !q || (!q.legs.length && q.all < 0.005)
  }

  private lay(room: Room, phone: boolean): Laid {
    const was = this.laid
    if (was && was.phone === phone && was.room.x === room.x && was.room.w === room.w && was.room.y0 === room.y0 && was.room.y1 === room.y1) return was
    const legs = this.purse?.legs ?? []
    const n = legs.length
    // The last of it, from where your last trade ended to you.
    const w = room.w - (phone ? 54 : 120)
    const step = w / Math.max(n, phone ? 5 : 7)
    const x0 = room.x + w - step * n
    let sum = 0
    let lo = 0
    let hi = 0
    for (const l of legs) {
      for (const v of l.went) {
        lo = Math.min(lo, sum + v)
        hi = Math.max(hi, sum + v)
      }
      sum += l.went[N - 1]
    }
    // A balance that hardly moved is a wire that hardly bends.
    const least = Math.max(1, (this.purse?.all ?? 0) * 0.02)
    const spare = Math.max(0, least - (hi - lo)) / 2
    const pad = spare + (hi - lo + spare * 2) * 0.03
    lo -= pad
    hi += pad
    const Y = (m: number) => (n ? mix(room.y1, room.y0, (m - lo) / (hi - lo)) : mix(room.y0, room.y1, 0.62))
    const each = step < 14 ? 6 : step < 40 ? 3 : step < 90 ? 2 : 1
    sum = 0
    const out = legs.map((l, i) => {
      const pts: Pts = []
      for (let k = 0; k < N; k += each) pts.push([x0 + (i + k / (N - 1)) * step, Y(sum + l.went[k])])
      sum += l.went[N - 1]
      return { by: l.by, pts }
    })
    return (this.laid = { room: { ...room }, phone, start: { x: x0, y: Y(0) }, end: { x: x0 + step * n, y: Y(sum) }, legs: out, step, px: (room.y1 - room.y0) / (hi - lo) })
  }

  /** How much higher than its end you stand. What's open is to scale; money on its way is a bend, however much it is. */
  private rise(l: Laid): number {
    const q = this.purse
    if (!q) return 0
    const over = Math.max(20, l.end.y - l.room.y0 + 10)
    const under = Math.max(l.phone ? 10 : 20, l.room.y1 - l.end.y + (l.phone ? 8 : 20)) // a phone's rows begin right under it
    const most = Math.min(l.phone ? 56 : 130, q.moved > 0 ? over : under)
    const before = q.all - Math.max(0, q.moved)
    const bend = Math.sign(q.moved) * most * (1 - Math.exp(-Math.abs(q.moved) / Math.max(60, before * 0.5)))
    return clamp(bend + q.open * l.px, -under, over)
  }

  paint(p: Pen, { room: to, a, k, dt }: { room: Room; a: number; k: number; dt: number }): boolean {
    const { g, look, phone } = p
    const q = this.purse
    const calm = isCalm()
    // Another window is another picture. Other words around it only make it lower or higher.
    const other = !this.room || this.room.x !== to.x || this.room.w !== to.w
    this.room = to
    let busy = false
    // On a phone a step's words come in over the picture's last pixels: you stay clear of them.
    for (const [s, y] of [[this.top, to.y0], [this.low, to.y1 - (phone && q?.quiet ? 14 : 0)]] as const) {
      if (other || calm) s.set(y)
      else s.go(y)
      if (s.step(dt)) busy = true
    }
    const room = { ...to, y0: this.top.x, y1: this.low.x }
    const l = this.lay(room, phone)
    const none = this.none
    for (const [s, on] of [[this.hush, q?.quiet], [this.doing, q?.quiet && Math.abs(q.doing ?? 0) > 0.005]] as const) {
      if (calm || !this.seen) s.set(on ? 1 : 0)
      else s.go(on ? 1 : 0)
      if (s.step(dt)) busy = true
    }
    const X = room.x + room.w * (none ? 0.5 : 1)
    const Y = l.end.y - this.rise(l)
    if (!this.seen) {
      // You come from where you were.
      const { x, y, a } = stage.at.dot
      this.x.set(a > 0.5 ? x : X)
      this.y.set(a > 0.5 ? y : Y)
      this.row = calm ? null : rowOf(q?.legs ?? [], stage.at.climb)
    } else if (other || calm) {
      this.x.set(X)
      this.y.set(Y)
    }
    this.seen = true
    if (k >= 1 || l.legs.length !== (this.row?.at.length ?? 0) - 1) this.row = null
    const { row } = this
    const n = l.legs.length
    // Along the line first, and up or down from the last of them.
    this.x.w = this.y.w = row ? 6.5 : 8.4
    this.x.go(X)
    this.y.go(row && this.x.x < row.at[n].x ? row.at[n].y : Y)
    if (this.x.step(dt)) busy = true
    if (this.y.step(dt)) busy = true
    if (!q || (a < 0.01 && !row)) return busy
    const you = { x: this.x.x, y: this.y.x }

    /** How much of its own shape a place on it has: 0 is where the first trade begins, `n` where the last one ends. */
    const t = k * this.s
    const bent = (u: number) => (row ? smooth((t - 0.05 - 0.3 * (u / n)) / 0.5) : 1)
    const place = (u: number, [x, y]: [number, number]): [number, number] => {
      if (!row) return [x, y]
      const i = Math.min(n - 1, Math.floor(u))
      const [p0, p1] = [row.at[i], row.at[i + 1]]
      const e = bent(u)
      return [mix(mix(p0.x, p1.x, u - i), x, e), mix(mix(p0.y, p1.y, u - i), y, e)]
    }
    // Those dots are on the page already: they don't fade in.
    const here = row && a > smooth(t / 0.25) - 0.02 ? 1 : a
    /** The line between them comes as they part. */
    const drawn = (u: number) => here * clamp(bent(u) * 2.5)

    const hush = this.hush.x
    const full = phone ? 2.4 : 3
    const w = mix(full, phone ? 1.4 : 1.7, hush)
    const stroke = (pts: Pts, color: string, al: number) => {
      if (pts.length < 2 || al < 0.01) return
      g.globalAlpha = al
      g.strokeStyle = color
      g.lineWidth = w
      g.lineJoin = g.lineCap = 'round'
      g.beginPath()
      g.moveTo(pts[0][0], pts[0][1])
      // Through the middle of each stretch, so it bends where its points would fold.
      for (let i = 1; i < pts.length - 1; i++) g.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2)
      const [x, y] = pts[pts.length - 1]
      g.lineTo(x, y)
      g.stroke()
      g.globalAlpha = 1
      g.lineCap = 'butt'
    }
    const line = (pts: Pts, color: string, al: number) => {
      if (hush > 0.004) stroke(pts, look.faint, al)
      stroke(pts, color, al * (1 - hush))
    }
    /** What you're doing now: out of the grey, into ink and to its full width on its way to you. */
    const rises = (pts: Pts, there: number) => {
      const al = there * this.doing.x
      const [[x0], [x1]] = [pts[0], pts[pts.length - 1]]
      if (al < 0.01 || x1 - x0 < 1) return
      const ink = g.createLinearGradient(x0, 0, x1, 0)
      ink.addColorStop(0, look.faint)
      ink.addColorStop(0.45, look.ink)
      const half = pts.map((_, i) => mix(w, full, smooth(i / pts.length / 0.6)) / 2)
      g.globalAlpha = al
      g.fillStyle = ink
      g.beginPath()
      pts.forEach(([x, y], i) => g.lineTo(x, y - half[i]))
      for (let i = pts.length - 1; i >= 0; i--) g.lineTo(pts[i][0], pts[i][1] + half[i])
      g.fill()
      g.globalAlpha = 1
    }
    /** From one height to another, softly. */
    const ease = (x0: number, y0: number, x1: number, y1: number): Pts => Array.from({ length: 33 }, (_, i) => [mix(x0, x1, i / 32), mix(y0, y1, smooth(i / 32))])

    // It's drawn from your wallet to you.
    const cut = row ? room.x + room.w + 20 : mix(-8, room.x + room.w + 20, 1 - Math.pow(1 - k, 2.2))
    g.save()
    g.beginPath()
    g.rect(-20, 0, cut + 20, room.y1 + 600)
    g.clip()
    if (!n) {
      // No trades yet: from your wallet to you, and nothing in between. While there's nothing in it, only what's on its way.
      const x = none ? 0 : Math.max(0, you.x - room.w * 0.55)
      if (!none) line([[0, l.end.y], [x, l.end.y]], look.ink, a)
      const last = ease(x, l.end.y, you.x, you.y)
      line(last, look.ink, a * (none ? smooth((l.end.y - you.y) / 30) : 1))
      rises(last, a)
    } else {
      const start = place(0, [l.start.x, l.start.y])
      const end = place(n, [l.end.x, l.end.y])
      line([[0, start[1]], start], look.ink, drawn(0))
      l.legs.forEach((s, i) => line(row ? s.pts.map((q, j) => place(i + j / (s.pts.length - 1), q)) : s.pts, s.by === 'agent' ? look.agent : look.ink, drawn(i + 0.5)))
      if (you.x > end[0]) {
        const by = Math.abs(q.moved) > 0.005 ? 'you' : (q.by ?? l.legs[n - 1].by)
        const last = ease(...end, you.x, you.y)
        line(last, by === 'agent' ? look.agent : look.ink, drawn(n))
        rises(last, drawn(n))
      }
      // Where each one ended. A hundred of them leave no room for marks.
      const r = l.step < 6 ? 0 : Math.min(1, l.step / 13)
      const mark = here * (1 - hush)
      l.legs.forEach((s, i) => {
        const e = bent(i + 1)
        const [x, y] = place(i + 1, s.pts[s.pts.length - 1])
        if (s.by === 'agent') r && ringlet(p, x, y, (phone ? 4 : 5.2) * r, (phone ? 1.6 : 2) * r, look.agent, mark * e)
        else disc(p, x, y, mix(row?.r ?? 0, (phone ? 2.6 : 3.8) * r, e), look.ink, mix(here, mark, e))
      })
      disc(p, ...start, phone ? 3.4 : 5, look.ink, mark * bent(0))
    }
    g.restore()
    return busy
  }

  dot = () => (this.seen ? { x: this.x.x, y: this.y.x } : null)
}
