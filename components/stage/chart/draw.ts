import { usd } from '@/lib/client/format'
import { FIB, FIB_AT, fibAt } from '@/lib/agent/fib'
import type { Candle } from '@/lib/markets/types'
import { fading, placeOf, type View } from './camera'
import type { Column, Label } from './column'
import { outward } from './lines'
import type { Over } from './overlay'
import { across, candles, disc, dotted, endMark, figures, further, ringlet, roomFor, slanted, upright, wide, wire, words, type Pen } from './paint'
import { clamp, decimals, mix, momentWords, priceWords, smooth, zoneOf } from './scale'
import type { Shown } from './spring'
import { carried, OVER } from './touch'
import type { Band, Level, Mark, OnChart, Part, Size } from './types'

/**
 * One frame of the chart, from numbers that are already settled (chart.ts). From the back to the front: bands, zones,
 * candles, your indicators, levels, what you drew, trades, the crosshair; then the numbers beside and under them. The dot
 * isn't here: it belongs to the stage, which draws it after this.
 */

export type Frame = {
  p: Pen
  dark: boolean
  v: View
  tf: Size
  /** How dark the candles are, how much of the scales is there, and how far another market has faded in. */
  tone: number
  axis: number
  fresh: number
  /** Where the dot belongs, how much of it is there, and its radius (0: this page has none). */
  dot: { x: number; y: number; a: number; r: number }
  /** The live price where it's drawn, what's written beside it, and how high it stands. A tick glides there, and its number is there at once. `tip`: the newest candle's close is still on its way. */
  price: number | null
  said: number | null
  home: number
  tip: boolean
  /** The moment it stands at, by the minute: a line of yours is somewhere else every hour. */
  now: number
  /** Where lines end, where prices end, and where words start. */
  xe: number
  xr: number
  edge: number
  /** The candles of another size, on their way out. */
  ghost: { cs: Candle[]; ms: number; a: number } | null
  bands: Shown<Band>
  levels: Shown<Level>
  marks: Shown<Mark>
  others: Shown<OnChart>
  /** How much of each trade over past prices is drawn: they come one after another. */
  row: Map<string, number>
  ticks: Shown<{ price: number; s: string }>
  times: Shown<{ t: number; s: string }>
  /** Which numbers are there beside the chart. `atOnce`: this is its first picture. */
  column: Column
  /** What the page draws over it. */
  wires: readonly ArrayLike<number>[]
  atOnce: boolean
  /** `open`: 0 while it's being set up, 1 once it runs. `entry`: where it went in. `held`: how much a hand has hold of a line. `covered`: a finger is on it, and its words stand over that. */
  trade: { t: OnChart; a: number; open: number; grow: number; entry: number; lines: { part: Part; price: number; a: number; held: number; covered: boolean; turned: boolean }[] } | null
  /** How high the words of its handles stand, each row of them: nothing else is written there. */
  taken: readonly number[]
  /** How much a trade that has only just ended still runs into the dot, as it did while it was open. */
  into: number
  /** The dot is being pulled and it isn't a trade yet: a thread back to the price. */
  thread: number
  cross: { x: number; y: number; a: number; i: number | null } | null
  /** What you're measuring: where it begins and ends, how long it is, and how far its words keep from a finger. */
  ruler: { x0: number; x1: number; from: number; to: number; ms: number; a: number; over: number } | null
  /** The level that says what it is. */
  told: { key: string; a: number } | null
  chosen: string | null
  tol: number
  older: string | null
  /** Your indicators with what paints them, and the bottom of the chart when some of them are under the candles. */
  over: (Over & { ink: typeof import('./overlay') }) | null
  floor: number
}

/** A price at a moment inside the candles: between a candle's open and its close, or from the trade's own readings. */
export function priceAt(v: View, t: number, path?: [number, number][]): number | null {
  if (path && path.length > 1 && t >= path[0][0] && t <= path[path.length - 1][0]) {
    let i = 1
    while (path[i][0] < t) i++
    const [t0, p0] = path[i - 1]
    const [t1, p1] = path[i]
    return t1 > t0 ? mix(p0, p1, (t - t0) / (t1 - t0)) : p1
  }
  const { cs } = v
  if (!cs.length) return null
  const at = placeOf(cs, v.tf, t)
  const i = clamp(Math.floor(at), 0, cs.length - 1)
  return mix(cs[i].o, cs[i].c, clamp(at - i))
}

/** A trade's way through the chart: where it went in, the close of every candle on the way, and where it is or came out. */
export function wayOf(v: View, t: OnChart, upto = Infinity): [number, number][] {
  if (t.openedAt == null) return []
  const { cs, tf } = v
  const from = t.openedAt
  const end = Math.min(upto, t.closedAt ?? Infinity)
  const out: [number, number][] = [[v.when(from), v.y(t.entry)]]
  // Played back from before it went in: it isn't there yet, and nothing runs back to it.
  if (end < from) return out
  if (t.path?.length) {
    for (const [m, price] of t.path) if (m > from && m < end) out.push([v.when(m), v.y(price)])
  } else {
    // An open trade's last candle is still forming: its price is the live one, and that's where the wire ends anyway.
    const n = end === Infinity ? cs.length - 1 : cs.length
    for (let i = Math.max(0, Math.floor(placeOf(cs, tf, from))); i < n; i++) {
      const close = cs[i].ts + tf
      if (close <= from) continue
      if (close >= end) break
      out.push([v.x(i + 1), v.y(cs[i].c)])
    }
  }
  if (end !== Infinity) {
    const price = t.closedAt != null && end >= t.closedAt && t.exit != null ? t.exit : priceAt(v, end, t.path)
    if (price != null) out.push([v.when(end), v.y(price)])
  }
  return out
}

/** The same way with its end at x, y, or only this much of the way there. */
export function endingAt(way: [number, number][], x: number, y: number, k: number): [number, number][] {
  if (k <= 0 || way.length < 2) return way
  const [ex, ey] = way[way.length - 1]
  return [...way.slice(0, -1), [mix(ex, x, k), mix(ey, y, k)]]
}

/** The first part of a way: this share of its length. */
export function upTo(way: [number, number][], share: number): [number, number][] {
  if (share >= 1 || way.length < 2) return way
  const long = way.slice(1).map(([x, y], i) => Math.hypot(x - way[i][0], y - way[i][1]))
  let left = long.reduce((a, b) => a + b, 0) * Math.max(0, share)
  const out = [way[0]]
  for (let i = 0; i < long.length; i++) {
    const [x0, y0] = way[i]
    const [x1, y1] = way[i + 1]
    const k = long[i] > left ? left / long[i] : 1
    out.push([mix(x0, x1, k), mix(y0, y1, k)])
    if (k < 1) break
    left -= long[i]
  }
  return out
}

/**
 * Where trades over past prices say what they made. The best and the worst of them, as many of one as of the other, and
 * clear of the candles and of the dot: over a long that won, under one that lost. One without room goes without, and the
 * next has its turn.
 */
export function sums(v: View, row: OnChart[], phone: boolean, dot: { x: number; r: number } = { x: Infinity, r: 0 }): { t: OnChart; x: number; y: number }[] {
  const { box, cs } = v
  const of = (k: 1 | -1) => row.filter(t => t.made! * k > 0).sort((a, b) => Math.abs(b.made!) - Math.abs(a.made!) || (b.closedAt ?? 0) - (a.closedAt ?? 0))
  const [won, lost] = [of(1), of(-1)]
  const half = phone ? 24 : 27
  const right = Math.min(box.x + box.w - 4, dot.r > 0 ? dot.x - dot.r - 7 : Infinity)
  const out: { t: OnChart; x: number; y: number }[] = []
  for (const t of row.flatMap((_, i) => [won[i], lost[i]])) {
    if (out.length >= (phone ? 2 : 6)) break
    const end = t && wayOf(v, t).pop()
    if (!end) continue
    const over = (t.side === 'long') === t.made! > 0
    const x = clamp(end[0], box.x + half + 4, right - half)
    const last = Math.min(cs.length - 1, Math.round(v.at(x + half)))
    let y = end[1]
    for (let i = Math.max(0, Math.round(v.at(x - half))); i <= last; i++) y = over ? Math.min(y, v.y(cs[i].h)) : Math.max(y, v.y(cs[i].l))
    y += over ? -13 : 13
    const taken = out.some(q => Math.abs(q.x - x) < half * 2 + 6 && Math.abs(q.y - y) < 34)
    if (!taken && y > box.y - 12 && y < box.y + box.h + 20) out.push({ t, x, y })
  }
  return out
}

/** A line's price at a moment (seconds), on and past its two points. */
export const lineNow = (m: Mark, sec: number) => (m.price2 == null || m.t1 == null || m.t2 == null || m.t1 === m.t2 ? null : m.price + ((m.price2 - m.price) * (sec - m.t1)) / (m.t2 - m.t1))

/** Whether a wire runs through a box. Its points come four numbers at a time, x and y first. */
export function through(w: ArrayLike<number>, x0: number, y0: number, x1: number, y1: number): boolean {
  for (let k = 4; k + 1 < w.length; k += 4) {
    const [ax, ay, bx, by] = [w[k - 4], w[k - 3], w[k], w[k + 1]]
    if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue
    // The corners of the box aren't all on one side of it.
    const of = (x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    const at = [of(x0, y0), of(x1, y0), of(x0, y1), of(x1, y1)]
    if (Math.min(...at) <= 0 && Math.max(...at) >= 0) return true
  }
  return false
}

/** How far to the left a box is clear of a wire that runs through it. */
export function clearOf(w: ArrayLike<number>, x0: number, y0: number, x1: number, y1: number): number {
  if (!through(w, x0, y0, x1, y1)) return 0
  let left = x1
  for (let k = 4; k + 1 < w.length; k += 4) {
    const [ax, ay, bx, by] = [w[k - 4], w[k - 3], w[k], w[k + 1]]
    if (Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue
    // Only the part of it that's as high as the box.
    const at = (y: number) => mix(ax, bx, clamp((y - ay) / (by - ay)))
    left = Math.min(left, ...(ay === by ? [ax, bx] : [at(y0), at(y1)]))
  }
  return x1 - left
}
/** A number goes no further aside than this: its line has to stay one. */
const ASIDE = 84

const levelName = (l: Level) => l.name ?? `${l.role === 'resistance' ? 'Resistance' : l.role === 'support' ? 'Support' : 'Level'}${l.half ? ' zone' : ''}`
/** `Support, 3 touches, 1 further back`: what a level is, for whoever asks. */
export function levelWords(l: Level, back: number): string {
  const n = l.touches ?? l.at.length
  return l.name ?? `${levelName(l)}, ${n} ${n === 1 ? 'touch' : 'touches'}${back > 0 ? (back >= n ? ', all further back' : `, ${back} further back`) : ''}`
}

/** What it would have done, as a trade of its own: its grey way. */
const instead = (t: OnChart): OnChart | null => (t.alt ? { ...t, entry: t.alt.entry ?? t.entry, openedAt: t.alt.openedAt ?? t.openedAt, exit: t.alt.exit, closedAt: t.alt.closedAt, path: undefined } : null)

export function draw(f: Frame) {
  const { p, v, dot } = f
  const { cs, tf: ms } = v
  const { g, look: C, phone } = p
  const { box } = v
  const left = box.x
  const top = box.y
  const bottom = top + box.h
  const { xe, xr, axis, over, floor } = f
  const n = cs.length
  const near = fading(box, xe, axis, phone)
  const first = left + (phone ? 16 : 24)
  const night = f.dark ? 1.7 : 1
  const last = n ? cs[n - 1].ts + ms : 0
  const away = clamp(1 - dot.a) * clamp(dot.r / 4)

  // While there's a scale, nothing drawn on the chart runs into its prices or its dates.
  const own = smooth(axis * 4)
  const within = (from: number, to: number) => {
    g.save()
    g.beginPath()
    g.rect(left, from, mix(xr + 40, xe, own) - left, to - from + mix(20, phone ? 5 : 12, own))
    g.clip()
  }
  within(top - 40, bottom)

  // ---- bands, for a lesson ----
  for (const { v: b, a } of f.bands.all.values()) {
    const color = b.tone === 'ink' ? C.ink : C[b.tone]
    const y0 = clamp(v.y(Math.max(b.from, b.to)), top - 12, bottom + 12)
    const y1 = clamp(v.y(Math.min(b.from, b.to)), top - 12, bottom + 12)
    if (y1 - y0 < 0.5) continue
    g.globalAlpha = a.x * (b.tone === 'ink' ? 0.045 : 0.08) * night
    g.fillStyle = color
    g.fillRect(left, y0, xe - left, y1 - y0)
    g.globalAlpha = 1
    if (b.tone === 'ink') for (const y of [y0, y1]) if (y > top - 8 && y < bottom + 8) dotted(p, first, xe, y, C.grey, 1.25, a.x * 0.7)
  }

  // ---- the bands of zones: yours in ink, its own in magenta ----
  for (const { v: l, a } of f.levels.all.values())
    if (l.half) {
      const y0 = v.y(l.price * (1 + l.half))
      const y1 = v.y(l.price * (1 - l.half))
      g.globalAlpha = a.x * axis * 0.07 * night
      g.fillStyle = C.agent
      g.fillRect(first, y0, xe - first, y1 - y0)
      g.globalAlpha = 1
    }
  for (const { v: m, a } of f.marks.all.values())
    if (m.kind === 'zone' && m.price2 != null) {
      const y0 = v.y(Math.max(m.price, m.price2))
      const y1 = v.y(Math.min(m.price, m.price2))
      g.globalAlpha = a.x * axis * (m.pending ? 0.06 : 0.085) * night
      g.fillStyle = C.ink
      g.fillRect(first, y0, xe - first, y1 - y0)
      g.globalAlpha = 1
    } else if (m.kind === 'fib' && m.price2 != null && m.t1 != null && m.t2 != null) {
      // Where most of a pullback is over: between the two your agent trades at.
      const x0 = Math.max(left, v.middle(Math.min(m.t1, m.t2) * 1000))
      const [y0, y1] = FIB_AT.map(k => v.y(fibAt(m, k))).sort((p, q) => p - q)
      g.globalAlpha = a.x * axis * 0.06 * night
      g.fillStyle = C.ink
      g.fillRect(x0, y0, Math.max(0, xe - x0), y1 - y0)
      g.globalAlpha = 1
    }

  // ---- the insides of your bands ----
  if (over) {
    within(top - 10, bottom)
    over.ink.behind(over)
    g.restore()
  }

  // ---- candles, and the ones they come from when you change their size ----
  const from = v.at(left) - 1
  const to = v.at(xr) + 1
  if (f.ghost && f.ghost.a > 0.01) {
    const G = f.ghost
    candles(p, v, G.cs, { from: placeOf(G.cs, G.ms, v.time(left)) - 2, to: G.cs.length, a: f.tone * G.a, edge: near, x: i => v.when(G.cs[i].ts + G.ms / 2), step: (v.step * G.ms) / ms })
  }
  const T = f.trade
  const past = T?.t.kind === 'past' ? T : null
  // Under a trade's way the candles step back, so that the way is what you read. What came after a trade that's over is only a trace.
  const under: { at: number; a: number }[] = []
  const goes = (t: OnChart, a: number) => t.openedAt != null && under.push({ at: placeOf(cs, ms, t.openedAt), a: a * axis })
  if (T) goes(T.t, T.a * T.open)
  for (const { v: t, a } of f.others.all.values()) if (t.kind === 'open') goes(t, a.x)
  const until = past ? placeOf(cs, ms, past.t.upto ?? past.t.closedAt ?? last) : Infinity
  const dim = (i: number) => {
    let a = past && i > until ? mix(1, 0.22, past.a) : 1
    for (const u of under) a = Math.min(a, mix(1, 0.42, clamp(i - u.at + 0.5) * u.a))
    return a
  }
  candles(p, v, cs, { from, to, a: f.tone * f.fresh, edge: near, tip: f.tip ? f.price : null, dim: past || under.length ? dim : undefined })

  // ---- your lines on the price ----
  if (over) {
    within(top - 10, bottom)
    over.ink.overlaid(over)
    g.restore()
  }

  // ---- what your agent sees: prices the market turned at ----
  const drawnOn = (l: Level) => [...f.marks.all.values()].some(q => q.v.kind === 'level' && !q.v.pending && Math.abs(q.v.price - l.price) / l.price <= f.tol)
  for (const { v: l, a } of f.levels.all.values()) {
    const y = v.y(l.price)
    if (y < top - 20 || y > bottom + 20) continue
    const x0 = Math.max(first, l.at.length ? v.middle(l.at[0]) : first)
    across(p, x0, xe, y, C.agent, 1, a.x * axis * f.fresh * 0.55)
  }

  // ---- what you drew, in ink ----
  // A trade's lines have words of their own at their end, a stop and a target on their far side: a Fib's names make room for them.
  const saidAt = (l: { part: Part; price: number; turned: boolean }) => clamp(v.y(l.price), top - 6, bottom + 6) + (outward(l.part, T!.t.side) !== l.turned ? 25 : -25)
  const theirs = (T?.lines ?? []).flatMap(l => (l.part === 'entry' ? [{ y: v.y(l.price), far: 9 }] : [{ y: v.y(l.price), far: 9 }, { y: saidAt(l), far: 18 }]))
  const clearAt = (y: number) => mix(1, theirs.reduce((m, q) => Math.min(m, smooth((Math.abs(y - q.y) - q.far) / 1.5)), 1), T?.a ?? 0)
  /** Where they begin, for the line of the price itself. */
  const names: { y: number; x: number }[] = []
  /** The bells of your alerts step back while you set up an order, where your 30 days stand, and beside a trade that's over. */
  const rung = T && (T.t.kind === 'draft' || T.t.kind === 'past') ? 1 - smooth(T.a) : 1
  for (const [key, { v: m, a }] of f.marks.all) {
    const al = a.x * axis * f.fresh
    const w = f.chosen === key ? 2.25 : 1.75
    if (m.kind === 'trend') {
      if (m.t1 == null) continue
      const x1 = v.middle(m.t1 * 1000)
      const y1 = v.y(m.price)
      if (m.t2 != null && m.price2 != null && m.t2 !== m.t1) {
        const x2 = v.middle(m.t2 * 1000)
        const y2 = v.y(m.price2)
        const [a0, b0, a1, b1] = x1 <= x2 ? [x1, y1, x2, y2] : [x2, y2, x1, y1]
        const lean = (b1 - b0) / (a1 - a0 || 1)
        slanted(p, a0, b0, xe + 4, b0 + lean * (xe + 4 - a0), C.ink, w, al, m.pending)
        if (m.bell) bell(p, xe - BELL, b0 + lean * (xe - BELL - a0), rung * al)
        point(p, x2, y2, al, !!m.pending)
      }
      point(p, x1, y1, al, !!m.pending)
      continue
    }
    if (m.kind === 'fib') {
      if (m.t1 == null) continue
      const x1 = v.middle(m.t1 * 1000)
      const y1 = v.y(m.price)
      if (m.t2 != null && m.price2 != null) {
        const x2 = v.middle(m.t2 * 1000)
        const y2 = v.y(m.price2)
        const x0 = Math.max(left, Math.min(x1, x2))
        slanted(p, x1, y1, x2, y2, C.ink, 1, al * 0.4, true)
        const high = Math.abs(y2 - y1)
        const small = phone ? 11.5 : 12
        for (const k of FIB) {
          const y = v.y(fibAt(m, k))
          const s = String(k)
          const its = k === 0.5 || k === 0.618
          // Its name stands at the end of its line, beside its price. Too close together, only the ones that matter most have one.
          const named = high * 0.118 > small + 1 || (its ? high * 0.118 > small - 1 || k === 0.618 : k === 0 || k === 1)
          const there = named ? clearAt(y) : 0
          const end = xe - (wide(p, s, small, its ? 600 : 450) + 7) * there
          const strong = its || k === 0 || k === 1
          across(p, x0, end, y, C.ink, f.chosen === key ? 1.75 : 1, al * (strong ? 0.75 : 0.32))
          if (named) words(p, s, xe, y, { size: small, weight: its ? 600 : 450, color: its ? C.ink : C.grey, align: 'right', a: al * there, halo: 4 })
          if (there * al > 0.4) names.push({ y, x: end })
        }
        point(p, x2, y2, al, !!m.pending)
      }
      point(p, x1, y1, al, !!m.pending)
      continue
    }
    if (m.kind === 'note') {
      if (m.t1 == null) continue
      const x = v.middle(m.t1 * 1000)
      const y = v.y(m.price)
      if (x < left - 6 || x > xe + 6) continue
      point(p, x, y, al, !!m.pending)
      const text = (m.text ?? '').trim()
      if (text && box.h > 150) {
        const s = text.length > 26 ? `${text.slice(0, 25).trimEnd()}…` : text
        const right = x + 18 + wide(p, s, 13, 600) < xe - 4
        // Far enough for the ring of its handle, and enough paper around the letters to cover a line that runs through the gaps between words.
        words(p, s, right ? x + 18 : x - 18, y, { size: 13, weight: 600, color: C.ink, align: right ? 'left' : 'right', a: al, halo: 9 })
      }
      continue
    }
    const ys = m.kind === 'zone' ? [v.y(m.price), v.y(m.price2 ?? m.price)] : [v.y(m.price)]
    for (const y of ys) m.pending ? dotted(p, first, xe, y, C.ink, w, al) : across(p, first, xe, y, C.ink, m.kind === 'zone' ? 1 : w, al)
    if (typeof m.bell === 'number') bell(p, xe - BELL, v.y(m.bell), rung * al)
  }

  // ---- trades ----
  const labels: Label[] = []
  const label = (key: string, price: number, color: string, a: number, o: Partial<Label> = {}, said = price) => {
    const to = v.y(price)
    const off = to < top - 8 ? -1 : to > bottom + 8 ? 1 : undefined
    const y = off === -1 ? top - 4 : off ? bottom + 4 : to
    const s = priceWords(said)
    const aside = Math.max(0, ...f.wires.map(w => clearOf(w, xr - roomFor(p, s, 13.5, 620) - 5, y - 10, xr + 8, y + 10)))
    labels.push({ key, y, s, color, weight: 620, size: 13.5, a, rank: 0, off, live: true, aside: aside < ASIDE ? aside : 0, ...o })
  }
  const ways: { t: OnChart; pts: [number, number][]; a: number; into: number }[] = []
  let greys: (readonly [x: number, y: number, a: number])[] = []
  const go = (t: OnChart, a: number, share = 1, into = 0) => {
    const pts = upTo(endingAt(wayOf(v, t, t.kind === 'past' ? t.upto : undefined), dot.x, f.home, into), share)
    if (!pts.length || a <= 0.004 || share <= 0) return
    // One that's still open runs into the dot.
    if (t.kind !== 'past') pts.push([dot.x, f.home])
    ways.push({ t, pts, a, into })
  }
  for (const [k, { v: t, a }] of f.others.all) go(t, a.x * f.fresh, f.row.get(k))
  if (T && T.a > 0.004) {
    const { t, lines } = T
    const al = T.a * f.fresh
    const la = al * axis
    const o = smooth(T.open)
    const grow = smooth(T.grow)
    const alt = instead(t)
    const ye = v.y(T.entry)
    const x0 = mix(dot.x, t.openedAt != null ? Math.max(first, v.when(t.openedAt)) : dot.x, o)
    const x1 = past ? Math.min(xe, Math.max(x0 + 40, v.when(Math.max(t.closedAt ?? 0, t.upto ?? 0)) + 60)) : xe
    const back = past ? 0 : away

    // Where leverage closes it out goes along with the price it waits for, as its stop and its target do.
    if (t.liq && !past) liquidation(f, t.kind === 'order' ? carried(t.liq, t.entry, T.entry) : t.liq, t.side, la, label)
    // Words over a finger can come to stand right on this thin line, which is no longer than they are. It makes room while they pass.
    const clear = lines.reduce((m, l) => (l.covered ? Math.min(m, mix(1, clamp((Math.abs(v.y(l.price) - OVER - ye) - 10) / 8), l.held)) : m), 1)
    // The price an order waits for is a line of its own, from the upright one on. Where the price has come to it, the dot is in between.
    const order = t.kind === 'order'
    const apartBy = (dot.r + 8) * (order ? 1 - smooth((Math.abs(ye - f.home) - dot.r) / 10) : 1)
    if (!past) across(p, o < 0.5 ? x0 + apartBy : x0, mix(x0, x1, grow), ye, C.ink, order ? 1.75 : 1, la * (order ? 1 : 0.2) * clear)
    for (const l of lines) {
      const a = la * l.a
      if (a <= 0.004) continue
      const y = v.y(l.price)
      if (l.part === 'entry') {
        // One that's over, and its entry can be moved: a thin line to hold it by, from where it would have gone in.
        if (past) across(p, Math.max(first, v.when(alt?.openedAt ?? t.openedAt ?? 0)), x1, y, C.ink, 1, a * 0.45)
        continue
      }
      const color = l.part === 'stop' ? C.down : C.up
      const end = past ? x1 : x1 - f.column.aside(l.part)
      // Being set up: from the dot to the line, and along it. Running: from where it went in.
      upright(p, x0, ye, mix(ye, y, grow), color, 2, a * (1 - o))
      across(p, x0 - 1, mix(x0, end, grow), y, color, 2, a * (1 - o))
      if (t.moving?.includes(l.part)) dotted(p, mix(end, x0, grow), end, y, color, 1.75, a * o, 5)
      else across(p, mix(end, x0, grow), end, y, color, 1.5, a * o)
      // In your hand, or when you've gone back to look: all the way through, to see what price did there.
      across(p, first, x0, y, color, 1, a * Math.max(l.held * 0.4, back * 0.5))
      label(l.part, l.price, color, a)
    }
    if (o > 0.01 && t.openedAt != null) {
      if (alt) {
        // Where it would have ended, and where it would have begun when that's another place. Between them both went the same way.
        const pts = wayOf(v, alt, t.upto)
        wire(p, pts, C.grey, 2, al * 0.9)
        const ends = (t.alt!.entry != null && t.alt!.entry !== t.entry) || (t.alt!.openedAt != null && t.alt!.openedAt !== t.openedAt) ? [pts[0]] : []
        if ((t.upto ?? Infinity) >= t.alt!.closedAt) ends.push(pts[pts.length - 1])
        greys = ends.map(([x, y]) => [x, y, al] as const)
      }
      go(t, al * o, 1, f.into)
    }
  }
  const mine = ways.find(w => w.t.kind === 'open' && w.t.by === 'you')
  const its = ways.find(w => w.t.kind === 'open' && w.t.by === 'agent')
  // One that's over is a strand, about to leave for the ring. One that's still open leaves room to read its candles.
  const thick = phone ? 2.4 : 2.8
  for (const w of ways) wire(p, w.pts, w.t.by === 'agent' ? C.agent : C.ink, w.t.kind === 'open' ? thick : w.t === T?.t ? thick + 0.6 : w.t.made != null ? (phone ? 2 : 2.6) : phone ? 2.2 : 2.8, w.a, 2)
  if (mine && its) {
    // Yours and its on the same price: two strands side by side, from where the later one went in.
    const both = (mine.t.openedAt ?? 0) >= (its.t.openedAt ?? 0) ? mine : its
    const a = Math.min(mine.a, its.a)
    wire(p, both.pts, C.agent, thick * 2.5, a)
    wire(p, both.pts, C.ink, thick, a, 0)
  }
  // The rings where price turned, over a trade's way, and over a line of yours at the same price: one level, both of you.
  for (const { v: l, a } of f.levels.all.values()) {
    const y = v.y(l.price)
    if (y < top - 20 || y > bottom + 20) continue
    // The newest first. Where many share a few days, on 4h and 1D, one ring stands for those under it.
    let beside = Infinity
    for (let i = l.at.length - 1; i >= 0; i--) {
      const x = v.middle(l.at[i])
      if (x <= left + 8) break
      if (x >= xe - 4 || beside - x < (phone ? 10 : 12)) continue
      ringlet(p, x, y, phone ? 4 : 5, 2, C.agent, a.x * axis * f.fresh * clamp((x - left - 8) / 24))
      beside = x
    }
  }

  for (const { t, pts, a, into } of ways) {
    if (t.made != null) {
      // One of many: where it went in, and small.
      endMark(p, t, pts[0][0], pts[0][1], a, phone ? 0.7 : 0.82)
      continue
    }
    const over = t.kind === 'past'
    if (over && pts.length > 1) endMark(p, t, pts[pts.length - 1][0], pts[pts.length - 1][1], a * (1 - into))
    endMark(p, t, pts[0][0], pts[0][1], a * mix(1, apart(dot, pts[0][0]), over ? into : 1))
  }
  for (const [x, y, a] of greys) {
    disc(p, x, y, phone ? 6 : 7, C.paper, a)
    disc(p, x, y, phone ? 3.6 : 4.4, C.grey, a)
  }
  if (f.row.size) {
    const row = [...f.others.all].filter(([k]) => f.row.has(k))
    const there = new Map(row.map(([k, { v: t, a }]) => [t, a.x * f.fresh * smooth((f.row.get(k)! - 0.8) / 0.2)]))
    for (const { t, x, y } of sums(v, [...there.keys()], phone, dot)) words(p, usd(t.made!, { sign: true }), x, y, { size: phone ? 12.5 : 14, weight: 620, color: t.made! > 0 ? C.up : C.down, align: 'center', a: there.get(t), halo: 4 })
  }
  if (f.thread > 0.004) upright(p, dot.x, f.home, dot.y, C.ink, 1.75, f.thread * 0.35)

  // ---- the live price: a thin line from the dot to its number ----
  const live = clamp(dot.r / 4)
  if (f.price != null && live > 0) {
    const to = names.reduce((m, q) => (Math.abs(q.y - f.home) < 8 ? Math.min(m, q.x) : m), xe)
    if (!T || T.a < 1) across(p, dot.x + dot.r + 8, to, f.home, C.ink, 1, 0.2 * axis * live * dot.a * (1 - (T?.a ?? 0)))
    if (away > 0.01) dotted(p, first, xe, f.home, C.ink, 1.25, 0.4 * axis * away, 5)
    label('live', f.price, C.ink, live, { fixed: true }, f.said ?? f.price)
  }

  // ---- what's under the candles ----
  if (over) {
    g.restore()
    over.ink.strips(over)
    within(top - 40, floor)
  }

  if (f.ruler) measured(f, f.ruler)

  // ---- the crosshair ----
  const X = f.cross && f.cross.a > 0.004 ? f.cross : null
  if (X) {
    const cx = X.i != null ? v.x(X.i + 0.5) : X.x
    upright(p, cx, top - 12, floor + 8, C.ink, 1, 0.24 * X.a)
    across(p, left, xe, X.y, C.ink, 1, 0.24 * X.a)
  }

  // ---- what the levels are, on a trade that's over and can be changed: there they stand among its own lines ----
  if (past?.t.moves?.length) {
    const x1 = xe - wide(p, 'Resistance', 13, 600) - 10
    const end = Math.min(xe, v.when(Math.max(past.t.closedAt ?? 0, past.t.upto ?? 0)) + 60)
    // How far each line of it keeps other words away: a stop and a target have words of their own, on their far side.
    const taken = past.lines.flatMap(l => {
      const y = v.y(l.price)
      const own = l.part === 'entry' ? [] : [{ y: saidAt(l), far: 18, to: end + 130 }]
      return [{ y, far: 10, to: end }, ...own].filter(q => q.to > x1)
    })
    const clear = (y: number) => (y < top || y > bottom ? 0 : taken.reduce((m, q) => Math.min(m, smooth((Math.abs(y - q.y) - q.far) / 4)), 1))
    for (const [k, { v: l, a }] of f.levels.all) {
      const y = v.y(l.price)
      const under = l.role === 'support'
      const at = [under ? y + 15 : y - 14, under ? y - 14 : y + 15]
      const [out, back] = at.map(clear)
      const al = a.x * axis * f.fresh * past.a * smooth(past.grow) * (f.told?.key === k ? 1 - f.told.a : 1)
      const o = { size: 13, weight: 600, color: C.agent, align: 'right' as const, halo: 5 }
      // On its own side of the line. Without room there on the other one, and never on both.
      words(p, levelName(l), xe, at[0], { ...o, a: al * clamp(out * 2 - 1) })
      words(p, levelName(l), xe, at[1], { ...o, a: al * clamp(1 - out * 2) * back })
    }
  }

  // ---- what a level is, for whoever asks ----
  if (f.told && f.told.a > 0.004) {
    const l = f.levels.all.get(f.told.key)?.v
    if (l) {
      const y = v.y(l.price)
      const back = l.at.filter(t => v.middle(t) <= left + 8).length
      const under = l.role === 'support' ? y + 16 < bottom : y - 16 < top
      words(p, levelWords(l, back), xe, under ? y + 15 : y - 14, { size: 13, weight: 600, color: C.agent, align: 'right', a: f.told.a * axis, halo: 5 })
    }
  }

  over?.ink.named(over)

  // ---- words for the bands, beside the candles and never over them ----
  const beside = dot.x + dot.r + 12
  for (const { v: b, a } of f.bands.all.values()) {
    if (!b.words) continue
    const y0 = clamp(v.y(Math.max(b.from, b.to)), top - 4, bottom)
    const y1 = clamp(v.y(Math.min(b.from, b.to)), top, bottom + 4)
    const color = b.tone === 'ink' ? C.grey : C[b.tone]
    const lines = wrap(p, b.words, xe - beside - 4, 13, 600)
    if (y1 - y0 < lines.length * 16 + 12) continue
    lines.forEach((s, i) => words(p, s, beside, y0 + 16 + i * 16, { size: 13, weight: 600, color, a: a.x }))
  }

  if (f.older && n) {
    const x = v.x(0)
    const room = x - left - 28
    if (room > 60) words(p, f.older, x - 16, (top + bottom) / 2, { size: 13, color: C.grey, align: 'right', a: axis * smooth((room - 60) / 60) })
  }
  g.restore()

  // ---- prices, on the right ----
  if (axis > 0.01) {
    const crossed = (s: string, y: number) => f.wires.some(w => through(w, xr - wide(p, s) - 5, y - 10, xr + 5, y + 10))
    // What belongs to someone comes before a round price, and what you drew before what your agent sees.
    const also = (key: string, price: number, color: string, a: number, rank: number, weight = 600, o: Partial<Label> = {}) => {
      const y = v.y(price)
      const s = priceWords(price)
      if (y > top - 8 && y < bottom + 8) labels.push({ key, y, s, color, weight, size: 13, a, rank, ...o, out: o.out || crossed(s, y) })
    }
    if (T && T.t.kind !== 'draft') also('entry', past ? (T.lines.find(l => l.part === 'entry' && l.a > 0.5)?.price ?? T.entry) : T.entry, C.ink, T.a, 1, 450)
    for (const [k, { v: m, a }] of f.marks.all) {
      if (m.kind === 'level' || m.kind === 'zone') also(`${k} p`, m.price, C.ink, a.x, 1, 620)
      if (m.kind === 'zone' && m.price2 != null) also(`${k} q`, m.price2, C.ink, a.x, 1, 620)
      // A line has another price every hour. Only the one you chose says where it is now.
      if (m.kind === 'fib' && m.price2 != null) for (const q of FIB) also(`${k} ${q}`, fibAt(m, q), q === 0.5 || q === 0.618 ? C.ink : C.grey, a.x, q === 0.5 || q === 0.618 ? 1 : 2, q === 0.5 || q === 0.618 ? 600 : 450)
      const now = m.kind === 'trend' ? lineNow(m, f.now / 1000) : null
      if (now != null && now > 0) also(`${k} now`, now, C.ink, a.x, 1, 620, { from: v.when(f.now), out: f.chosen !== k })
    }
    if (over) labels.push(...over.ink.numbers(over))
    for (const [k, { v: l, a }] of f.levels.all) if (!drawnOn(l)) also(k, l.price, C.agent, a.x * f.fresh, 2)
    for (const [k, { v: q, a }] of f.ticks.all) {
      const y = v.y(q.price)
      if (y > top - 4 && y < bottom + 4) labels.push({ key: `round ${k}`, y, s: q.s, color: C.grey, weight: 450, size: 13, a: a.x, rank: 3, out: crossed(q.s, y) })
    }
    for (const q of f.column.settle(labels, X && X.a > 0.5 ? X.y : null, f.atOnce)) {
      const o = { size: q.size, weight: q.weight, color: q.color, a: q.a * q.seen * axis }
      if (q.from != null) across(p, Math.max(first, q.from), xe, q.at, C.ink, 1, 0.2 * o.a)
      const x = xr - f.column.aside(q.key)
      if (q.live) figures(p, q.s, x, q.at, o)
      else words(p, q.s, x, q.at, { ...o, align: 'right' })
      if (q.off) further(p, x - roomFor(p, q.s, q.size, q.weight) - 10, q.at, q.off < 0, q.color, o.a)
    }
    if (X) figures(p, over ? over.ink.heightWords(over, X.y) : priceWords(v.price(X.y)), xr, X.y, { size: 13.5, weight: 620, color: C.ink, a: X.a * axis })

    // ---- time, underneath ----
    const zone = zoneOf(f.tf)
    const row = floor + (phone ? 16 : 26)
    const end = Math.min(v.x(n) + 4, xe - 8)
    const when = X && X.i != null ? momentWords(cs[X.i].ts, f.tf, zone) : ''
    const half = when ? wide(p, when, 13, 620) / 2 : 0
    const cx = X && X.i != null ? clamp(v.x(X.i + 0.5), left + f.edge + half, xe - half) : 0
    for (const { v: k, a } of f.times.all.values()) {
      const x = v.middle(k.t)
      const w = wide(p, k.s) / 2
      const by = when && X ? mix(1, smooth((Math.abs(x - cx) - half - w - 4) / 12), X.a) : 1
      words(p, k.s, x, row, { color: C.grey, align: 'center', a: a.x * axis * f.fresh * smooth((x - w - left - f.edge * 0.4) / 40) * smooth((end - x) / 14) * by })
    }
    if (X && when) words(p, when, cx, row, { weight: 620, color: C.ink, align: 'center', a: X.a * axis })
    if (X && X.i != null) reading(f, cs[X.i], X.a * axis, top - (phone ? 15 : 16))
  }
}

/** "18 h", "90 min", "3 days". */
export function spanWords(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 120) return `${min} min`
  const h = min / 60
  if (h < 48) return `${Number(h.toFixed(h < 10 ? 1 : 0))} h`
  return `${Number((h / 24).toFixed(h < 240 ? 1 : 0))} days`
}

/** From here to there: how far, and how long it took. Only for you to look at. */
function measured(f: Frame, r: NonNullable<Frame['ruler']>) {
  const { p, v, xe } = f
  const { g, look: C } = p
  const [y0, y1] = [v.y(r.from), v.y(r.to)]
  const [x0, x1] = [Math.min(r.x0, r.x1), Math.max(r.x0, r.x1)]
  const up = r.to >= r.from
  g.globalAlpha = r.a * 0.07 * (f.dark ? 1.7 : 1)
  g.fillStyle = C.ink
  g.fillRect(x0, Math.min(y0, y1), x1 - x0, Math.abs(y1 - y0))
  g.globalAlpha = 1
  for (const y of [y0, y1]) across(p, x0, x1, y, C.ink, 1, r.a * 0.5)
  const by = r.to / r.from - 1
  const far = `${by < 0 ? '−' : '+'}${Math.abs(by * 100).toFixed(2)}%`
  const rest = `${priceWords(Math.abs(r.to - r.from), decimals(r.from))}${r.ms ? ` in ${spanWords(r.ms)}` : ''}`
  // Past its end, clear of a finger. Where there's no room for them there, they stand before it, and the arrow ends at them.
  const { y: top, h } = v.box
  const need = 42 + r.over
  const above = up ? y1 - need > top - 8 : y1 + need > top + h
  const inside = above !== up
  const [a, b] = above ? [y1 - 30 - r.over, y1 - 13 - r.over] : [y1 + 15 + r.over, y1 + 32 + r.over]
  const x = (x0 + x1) / 2
  const back = up ? 1 : -1
  const tip = inside ? y1 + back * (46 + r.over) : y1
  const long = (y0 - tip) * back
  if (long > 0) upright(p, x, y0, tip, C.ink, 1.5, r.a)
  if (long > 14) for (const side of [-1, 1]) slanted(p, x, tip, x + side * 5, tip + back * 6, C.ink, 1.5, r.a)
  const half = Math.max(wide(p, far, 14.5, 650), wide(p, rest, 13, 450)) / 2
  const at = clamp(x, v.box.x + half + 8, xe - half - 4)
  words(p, far, at, a, { size: 14.5, weight: 650, color: by < 0 ? C.down : C.up, align: 'center', a: r.a, halo: 4 })
  words(p, rest, at, b, { size: 13, weight: 450, color: C.ink, align: 'center', a: r.a, halo: 4 })
}

/** The dot where a trade went in stands aside while the live one is on top of it. */
const apart = (dot: Frame['dot'], x: number) => mix(1, smooth((dot.x - x - dot.r - 5) / 8), clamp(dot.r / 4) * dot.a)

function point(p: Pen, x: number, y: number, a: number, pending: boolean) {
  disc(p, x, y, 7.5, p.look.paper, a)
  if (pending) ringlet(p, x, y, 5, 1.75, p.look.ink, a)
  else disc(p, x, y, 5, p.look.ink, a)
}

/** How far from the end of its line a bell stands: clear of the handle of a line you chose. */
const BELL = 36
/** A small bell, standing on its line: you'll hear when price gets here. */
function bell(p: Pen, x: number, y: number, a: number) {
  if (a <= 0.01) return
  const { g } = p
  disc(p, x, y, 11, p.look.paper, a)
  g.save()
  g.globalAlpha *= a
  g.fillStyle = p.look.ink
  g.beginPath()
  g.moveTo(x - 5.6, y + 2.9)
  g.bezierCurveTo(x - 4, y + 1.4, x - 4.2, y - 0.4, x - 3.8, y - 2)
  g.bezierCurveTo(x - 3.3, y - 4.4, x - 1.7, y - 5.6, x, y - 5.6)
  g.bezierCurveTo(x + 1.7, y - 5.6, x + 3.3, y - 4.4, x + 3.8, y - 2)
  g.bezierCurveTo(x + 4.2, y - 0.4, x + 4, y + 1.4, x + 5.6, y + 2.9)
  g.closePath()
  g.fill()
  g.beginPath()
  g.arc(x, y + 4.2, 1.7, 0, Math.PI)
  g.fill()
  g.restore()
}

/** Words in as many lines as they need. */
function wrap(p: Pen, s: string, room: number, size: number, weight: number): string[] {
  const lines: string[] = []
  for (const word of s.split(' ')) {
    const last = lines.length - 1
    if (last >= 0 && wide(p, `${lines[last]} ${word}`, size, weight) <= room) lines[last] += ` ${word}`
    else lines.push(word)
  }
  return lines
}

/** Where leverage closes you out: a dotted line, or an arrow at the edge when it's further, as long as it's near enough to matter. */
function liquidation(f: Frame, price: number, side: OnChart['side'], a: number, label: (key: string, price: number, color: string, a: number, o?: Partial<Label>) => void) {
  const { p, v, dot, xe } = f
  const { box } = v
  const y = v.y(price)
  const long = side === 'long'
  const C = p.look
  const far = Math.max(box.y - y, y - (box.y + box.h))
  if (far > box.h) return
  label('liquidation', price, C.down, a, { weight: 450, size: 13 })
  // What your own lines say goes first: without room beside that, its price in red says enough.
  const free = (...rows: number[]) => a * rows.reduce((m, r) => f.taken.reduce((m, q) => Math.min(m, smooth((Math.abs(r - q) - 15) / 5)), m), 1)
  if (far <= 8) {
    dotted(p, dot.x + dot.r + 10, xe, y, C.down, 1.5, a * 0.9)
    const at = long ? y + 13 : y - 12
    words(p, 'Liquidation', xe, at, { size: 13, color: C.down, align: 'right', a: free(at), halo: 4 })
  } else if (f.price != null) {
    const share = `${(Math.abs(price / f.price - 1) * 100).toFixed(1)}% away`
    const at = long ? box.y + box.h + 4 : box.y - 4
    if (p.phone) {
      const [one, two] = long ? [at - 16, at] : [at, at + 16]
      words(p, 'Liquidation', xe, one, { size: 12.5, color: C.down, align: 'right', a: free(one, two) })
      words(p, share, xe, two, { size: 12.5, color: C.down, align: 'right', a: free(one, two) })
    } else words(p, `Liquidation, ${share}`, xe - 4, at, { size: 13, color: C.down, align: 'right', a: free(at) })
  }
}

/** A candle read out, over the chart: its open, high, low and close, and how far it went. */
function reading(f: Frame, c: Candle, a: number, y: number) {
  const { p, v, xr, edge } = f
  const C = p.look
  const by = c.c / c.o - 1
  // In full where there's room for it.
  const name = p.phone ? ['O', 'H', 'L', 'C'] : ['Open', 'High', 'Low', 'Close']
  const parts: [string, string, number][] = [
    [name[0], C.grey, 450],
    [priceWords(c.o), C.ink, 600],
    [name[1], C.grey, 450],
    [priceWords(c.h), C.ink, 600],
    [name[2], C.grey, 450],
    [priceWords(c.l), C.ink, 600],
    [name[3], C.grey, 450],
    [priceWords(c.c), C.ink, 600],
    [`${by < 0 ? '−' : '+'}${Math.abs(by * 100).toFixed(2)}%`, by < 0 ? C.down : C.up, 600],
  ]
  let size = 13
  const gaps = (s: number) => parts.map((_, i) => (i === 0 ? 0 : i % 2 ? 0.34 * s : p.phone ? 0.8 * s : 1.15 * s))
  const long = (s: number) => parts.reduce((w, q) => w + wide(p, q[0], s, q[2]), 0) + gaps(s).reduce((w, q) => w + q, 0)
  const room = xr - v.box.x - edge
  const full = long(size)
  if (full > room) size = Math.max(10.5, (size * room) / full)
  let x = v.box.x + edge
  const gap = gaps(size)
  parts.forEach(([s, color, weight], i) => {
    x += gap[i]
    words(p, s, x, y, { size, weight, color, a, halo: 5 })
    x += wide(p, s, size, weight)
  })
}
