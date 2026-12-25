import type { Points, Room, Thing } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { across, disc, wide, words, type Pen } from '@/components/stage/chart/paint'
import { clamp, mix, smooth } from '@/components/stage/chart/scale'
import { Spring } from '@/components/stage/chart/spring'
import { usd } from '@/lib/client/format'

/**
 * Someone's trades end to end, as one wire that runs into a ring. It's faint until it's read: then it turns to ink from
 * left to right, one trade after another, and each winds into the ring; after the last one the wire itself runs on into
 * it. While nobody knows them yet it lies straight, and what comes in runs along it.
 */

type Pts = [x: number, y: number][]

/**
 * One closed trade. `at`: when, in milliseconds. `went`: what it was worth on its way, in dollars, or null when only its
 * end is known. `path`: the same as its loop in the ring has it (lib/agent/path.ts).
 */
export type Went = { id: number; symbol: string; pnl: number; at: number; went: number[] | null; path: number[] }

export type LineIn = {
  /** Oldest first. None: they aren't known yet, or, with `runs`, there are none. */
  trades: Went[]
  /** How many of them have been read. */
  read: number
  /** Only these keep their colour. */
  lit: ReadonlySet<number> | null
  /** They're somebody's, and not the example that only lies there: once they've all been read, the wire runs on into the ring. */
  runs: boolean
}

/** Points along one trade. */
const N = 25
const way = (t: Went): number[] => Array.from({ length: N }, (_, k) => (t.went ? t.went[Math.round((k / (N - 1)) * (t.went.length - 1))] : t.pnl * smooth(k / (N - 1))))

type Laid = {
  trades: Went[]
  room: Room
  phone: boolean
  /** Where the first one begins, and how wide one is. */
  x0: number
  step: number
  /** Where it lies while it's straight, and how high nothing won and nothing lost is. */
  flat: number
  zero: number
  each: { t: Went; pts: Pts }[]
  /** Neighbours on the same market, with one name for them, when all the names have room. */
  names: { from: number; to: number; x: number; symbol: string; pnl: number }[]
}

export class Line implements Thing {
  readonly key = 'trades'
  readonly s = 0.4
  private want: LineIn = { trades: [], read: 0, lit: null, runs: false }
  /** Whose shape it has: the last ones, until it has straightened. */
  private trades: Went[] = []
  private laid: Laid | null = null
  private seen = false
  /** 0 is straight, 1 is the way they went. */
  private readonly bend = new Spring(0, 7.5, 0.002)
  /** How much of what runs along it is there. */
  private readonly runs = new Spring(0, 6, 0.004)
  private ran = 0
  /** How many trades far the ink is, and how much of it is there. */
  private head = 0
  private readonly ink = new Spring(0, 10, 0.004)
  /** How much of its colour each one keeps. */
  private readonly on = new Map<number, Spring>()
  private end: Pts = []

  give(to: LineIn) {
    this.want = to
  }
  /** How far it has got: the page's own count goes along. */
  get done() {
    return this.trades === this.want.trades && this.head >= this.trades.length
  }

  private lay(p: Pen, room: Room): Laid {
    const { phone } = p
    const was = this.laid
    if (was && was.trades === this.trades && was.phone === phone && was.room.x === room.x && was.room.w === room.w && was.room.y0 === room.y0 && was.room.y1 === room.y1) return was
    const n = this.trades.length
    const step = room.w / Math.max(n, phone ? 5 : 7)
    const x0 = room.x + room.w - step * n
    let sum = 0
    let lo = 0
    let hi = 0
    const ways = this.trades.map(t => {
      const w = way(t).map(v => sum + v)
      sum += t.pnl
      lo = Math.min(lo, ...w)
      hi = Math.max(hi, ...w)
      return w
    })
    const pad = (hi - lo || 1) * 0.04
    const Y = (m: number) => mix(room.y1, room.y0, (m - lo + pad) / (hi - lo + pad * 2))
    const every = step < 8 ? 6 : step < 24 ? 3 : step < 60 ? 2 : 1
    const each = ways.map((w, i) => {
      const pts: Pts = []
      for (let k = 0; k < N; k += every) pts.push([x0 + (i + k / (N - 1)) * step, Y(w[k])])
      if ((N - 1) % every) pts.push([x0 + (i + 1) * step, Y(w[N - 1])])
      return { t: this.trades[i], pts }
    })
    const names: Laid['names'] = []
    for (let i = 0; i < n && !phone; ) {
      let k = i + 1
      while (k < n && this.trades[k].symbol === this.trades[i].symbol) k++
      const some = this.trades.slice(i, k)
      names.push({ from: i, to: k, x: x0 + ((i + k) / 2) * step, symbol: k - i > 1 ? `${k - i} ${some[0].symbol}` : some[0].symbol, pnl: some.reduce((s, t) => s + t.pnl, 0) })
      i = k
    }
    const wideOf = (q: Laid['names'][number]) => Math.max(wide(p, q.symbol, 14, 600), wide(p, usd(q.pnl, { sign: true }), 14, 500))
    const fit = names.every((q, i) => !i || q.x - names[i - 1].x > (wideOf(q) + wideOf(names[i - 1])) / 2 + 10)
    return (this.laid = { trades: this.trades, room: { ...room }, phone, x0, step, flat: mix(room.y0, room.y1, 0.5), zero: Y(0), each, names: fit ? names : [] })
  }

  paint(p: Pen, { room, a, dt }: { room: Room; a: number; k: number; dt: number }): boolean {
    const { g, look, phone } = p
    const { want } = this
    const calm = isCalm()
    let busy = false
    const known = want.trades.length > 0
    // Another one's: it straightens first, and then takes their shape.
    if (want.trades !== this.trades && (calm || !this.seen || !this.trades.length || this.bend.x < 0.01)) {
      this.trades = want.trades
      this.head = 0
      this.ink.set(0)
      this.on.clear()
    }
    const theirs = this.trades === want.trades
    this.bend.go(known && theirs ? 1 : 0)
    if (calm || !this.seen) this.bend.set(this.bend.to)
    this.seen = true
    if (this.bend.step(dt)) busy = true
    const bend = this.bend.x
    this.runs.go(known || want.runs || calm ? 0 : 1)
    if (this.runs.step(dt)) busy = true
    if (this.runs.x > 0) {
      this.ran += dt
      busy = true
    }

    const n = this.trades.length
    if (theirs && want.read > 0) {
      this.ink.set(1)
      const upto = Math.min(n, want.read)
      if (calm) this.head = upto
      else if (bend > 0.7 && this.head < upto) this.head = Math.min(upto, this.head + dt * Math.max(9, n / 2))
      if (this.head < upto) busy = true
    } else {
      this.ink.go(0)
      if (this.ink.step(dt)) busy = true
      if (this.ink.x === 0) this.head = 0
    }

    const l = this.lay(p, room)
    const right = room.x + room.w
    const Y = (y: number) => mix(l.flat, y, bend)
    const w = phone ? 2.4 : 3
    const draw = (pts: Pts, color: string, width: number, al: number) => {
      if (pts.length < 2 || al < 0.01) return
      g.globalAlpha = al
      g.strokeStyle = color
      g.lineWidth = width
      g.lineJoin = g.lineCap = 'round'
      g.beginPath()
      g.moveTo(pts[0][0], Y(pts[0][1]))
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], Y(pts[i][1]))
      g.stroke()
      g.globalAlpha = 1
      g.lineCap = 'butt'
    }

    // Nothing won and nothing lost.
    across(p, room.x, right, Math.round(l.zero) + 0.5, look.line, 1, a * bend)
    // Straight, it comes from outside the page.
    if (bend < 1) draw([[n ? l.x0 : right, l.flat], [0, l.flat]], look.faint, 1.75, n ? a * (1 - bend) : a)
    for (const q of l.each) draw(q.pts, look.faint, 1.75, a)
    const small = Math.min(1, l.step / 13)
    if (small > 0.45) for (const q of l.each) disc(p, q.pts[q.pts.length - 1][0], Y(q.pts[q.pts.length - 1][1]), (phone ? 2 : 2.8) * small, look.faint, a * bend)

    if (this.runs.x > 0.004) {
      const gap = phone ? 46 : 74
      const from = (this.ran * (phone ? 70 : 110)) % gap
      for (let x = from; x < right; x += gap) disc(p, x, l.flat, phone ? 2.4 : 3.2, look.ink, a * this.runs.x * smooth(clamp(x / 60)) * smooth(clamp((right - x) / 24)))
    }

    // What's been read, in ink. When only some of them are looked at, the others are faint again.
    const ink = a * this.ink.x
    if (ink > 0.004)
      for (let i = 0; i < n && i < this.head; i++) {
        const q = l.each[i]
        let on = this.on.get(q.t.id)
        if (!on) this.on.set(q.t.id, (on = new Spring(1, 13, 0.004)))
        on.go(!want.lit || want.lit.has(q.t.id) ? 1 : 0)
        if (calm) on.set(on.to)
        else if (on.step(dt)) busy = true
        const f = clamp(this.head - i)
        const pts = f < 1 ? q.pts.slice(0, Math.max(2, Math.ceil(f * q.pts.length))) : q.pts
        draw(pts, look.ink, w + (want.lit ? 0.6 * on.x : 0), ink * on.x)
        if (f >= 1 && small > 0.45) disc(p, q.pts[q.pts.length - 1][0], Y(q.pts[q.pts.length - 1][1]), (phone ? 2.6 : 3.8) * small, look.ink, ink * on.x)
      }

    // Which market, and what it made.
    for (const q of l.names) {
      const al = ink * bend * smooth(clamp((this.head - q.to + 0.4) * 2)) * mix(0.3, 1, Math.max(...l.trades.slice(q.from, q.to).map(t => this.on.get(t.id)?.x ?? 1)))
      words(p, q.symbol, q.x, room.y1 + 32, { size: 14, weight: 600, color: look.ink, align: 'center', a: al })
      words(p, usd(q.pnl, { sign: true }), q.x, room.y1 + 53, { size: 14, weight: 500, color: q.pnl > 0 ? look.up : look.down, align: 'center', a: al })
    }

    const last = l.each[n - 1]?.pts
    this.end = last ? last.slice(-2).map(([x, y]) => [x, Y(y)]) : [[right - 20, l.flat], [right, l.flat]]
    return busy
  }

  height = () => this.end[1]?.[1] ?? null
  /** Trades that only lie there aren't tied to anything, and neither is what hasn't been read yet. */
  tail = (): Points | null => (this.want.runs && this.trades.length > 0 && this.head >= this.trades.length && this.end.length ? this.end : null)
  /** The trade under a finger, and where it ended. */
  pick(x: number, y: number): { t: Went; x: number; y: number } | null {
    const l = this.laid
    if (!l || this.bend.x < 0.9 || !l.each.length) return null
    const i = Math.floor((x - l.x0) / l.step)
    const q = l.each[i]
    if (!q || i >= this.head) return null
    const near = q.pts.reduce((b, pt) => (Math.abs(pt[0] - x) < Math.abs(b[0] - x) ? pt : b))
    return Math.abs(near[1] - y) < 34 ? { t: q.t, x: near[0], y: near[1] } : null
  }
}
