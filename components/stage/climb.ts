import { LUCK_ODDS } from '@/lib/agent/readiness'
import { across, disc, ringlet, wide, words, type Pen } from './chart/paint'
import { clamp, mix, smooth } from './chart/scale'
import type { Room } from './places'
import type { Id } from './ring/ring'

/**
 * Your agent's life as one line, from left to right: you, your trades, then its practice, a step for each trade, up from
 * where luck does just as well to Ready. The line runs into the ring, which stands as high as its practice has got.
 * Sums first, then how it's painted.
 */

/** Which trades, oldest first: the ids of yours, and its practice with its odds after each (lib/agent/readiness.ts). */
export type ClimbIn = { yours: (Id | null)[]; steps: { id: Id | null; pot: number }[] }

/** One trade on it. `id` is null where one of yours is still to come. */
export type Step = { x: number; y: number; by: 'you' | 'agent'; id: Id | null }
export type Climb = {
  room: Room
  phone: boolean
  yours: Step[]
  its: Step[]
  all: Step[]
  last: Step
  /** The size of a dot of yours, and of a ringlet of its own. With many trades there's the line alone: `beads` is 0. */
  r: number
  bead: number
  beads: number
  /** Where you are at its start, and how high its practice has got. */
  start: { x: number; y: number }
  height: number
  /** Everything on it is above this. */
  foot: number
}

/** It writes your rules after five of your trades. */
const FIRST = 5
/** How far up odds of 1 in `pot` are: 0 is where luck does just as well, 1 is Ready. */
export const wayTo = (pot: number) => Math.log(Math.max(0.35, pot)) / Math.log(LUCK_ODDS)

const high = (room: Room, way: number) => mix(room.y1, room.y0, way)
/** Where you stand at its start. */
export const beginsAt = (room: Room, phone: boolean) => ({ x: room.x + (phone ? 8 : 11), y: high(room, 0) })

export function climbOf({ yours: ids, steps }: ClimbIn, room: Room, phone: boolean): Climb {
  const n = steps.length
  const places = n ? ids.length : Math.max(ids.length, FIRST)
  // With none of yours yet its practice begins past the word "You".
  const lead = (phone ? 20 : 36) + (n && !ids.length ? (phone ? 24 : 30) : 0)
  const w = room.w - lead
  const most = phone ? 26 : 44
  // Yours stay far enough apart to count, and leave room for the way its practice will take.
  const mine = Math.min(clamp(w / (places + n), phone ? 5 : 12, most), (w * (n ? 0.4 : 0.6)) / Math.max(1, places))
  const gap = n ? Math.min(most, (w - places * mine) / n) : mine
  const from = room.x + lead
  const zero = high(room, 0)
  const yours: Step[] = Array.from({ length: places }, (_, i) => ({ x: from + (i + 0.5) * mine, y: zero, by: 'you', id: ids[i] ?? null }))
  const its: Step[] = steps.map((s, i) => {
    const way = wayTo(s.pot)
    // Worse than luck is only a little lower.
    return { x: from + places * mine + (i + 0.5) * gap, y: high(room, way < 0 ? way * 0.3 : Math.min(1.08, way)), by: 'agent', id: s.id }
  })
  const all = [...yours, ...its]
  const size = (g: number) => clamp(g * 0.3, phone ? 1.8 : 2.8, phone ? 5 : 7)
  const last = all[all.length - 1] ?? { x: from, y: zero, by: 'you', id: null }
  return {
    room,
    phone,
    yours,
    its,
    all,
    last,
    r: size(mine),
    bead: size(gap),
    beads: smooth((gap - (phone ? 5 : 6.5)) / 3),
    start: beginsAt(room, phone),
    height: n ? last.y : zero,
    foot: its.reduce((y, s) => Math.max(y, s.y), zero) + (phone ? 3 : 6),
  }
}

/** A place along it, from you (0) into the middle of the ring (1): the way you go when you unlock it. */
export function along(c: Climb, k: number, ring: { x: number; y: number; R: number }): { x: number; y: number } {
  const line = 0.86
  const rim = { x: ring.x - ring.R, y: ring.y }
  if (k >= line) {
    const q = smooth((k - line) / (1 - line))
    return { x: mix(rim.x, ring.x, q), y: mix(rim.y, ring.y, q) - Math.sin(q * Math.PI) * ring.R * 0.1 }
  }
  const pts = [c.start, ...c.all, rim]
  const far = [0]
  for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y))
  const w = (k / line) * far[far.length - 1]
  let i = 0
  while (i < pts.length - 2 && far[i + 1] < w) i++
  const m = clamp((w - far[i]) / (far[i + 1] - far[i] || 1))
  return { x: mix(pts[i].x, pts[i + 1].x, m), y: mix(pts[i].y, pts[i + 1].y, m) }
}

/** The trade under a point, if there's one within `reach` pixels. */
export function pick(c: Climb, x: number, y: number, reach = 14): Step | null {
  let best: Step | null = null
  let near = reach
  for (const s of c.all) {
    const d = Math.hypot(s.x - x, s.y - y)
    if (s.id == null || d >= near) continue
    near = d
    best = s
  }
  return best
}

const MARKS: [pot: number, words: string][] = [[1, 'Luck does just as well'], [5, '1 in 5'], [10, '1 in 10'], [LUCK_ODDS, 'Ready']]

/** How much of it has been drawn when its line reaches the last trade. */
export const drawnAt = (c: Climb) => (c.all.length + 3) / (c.all.length + 8)

/** `k`: how much of it has been drawn. `lit`: the only trades that keep their colour, or null for all of them. */
export function paintClimb(p: Pen, c: Climb, { a, k, lit }: { a: number; k: number; lit: ((id: string | number) => boolean) | null }) {
  if (a <= 0.004) return
  const { g, look } = p
  const { room, yours, its, phone } = c
  // The heights that mean something. The lowest needs no words: it's where luck does just as well, and the page says so.
  // On a low screen there's no room between them for more than where it began and Ready.
  const both = room.y1 - room.y0 >= 100
  for (const [pot, name] of MARKS) {
    if (!both && pot !== 1 && pot !== LUCK_ODDS) continue
    const way = wayTo(pot)
    const y = high(room, way)
    const top = pot === LUCK_ODDS
    const e = smooth((k * 1.4 - way * 0.4) * 1.6)
    // On a phone the ring's name hangs into the end of this: the thin ones stop before it.
    across(p, room.x, mix(room.x, room.x + room.w - (phone && !top ? 20 : 0), e), y, top ? look.ink : look.line, top ? 1.5 : 1, a)
    if (!way) continue
    if (!top) {
      words(p, name, room.x, y - 12, { size: phone ? 13 : 14.5, color: look.grey, a: a * e })
      continue
    }
    const [size, weight] = [phone ? 16 : 19, 620]
    words(p, name, room.x, y - 16, { size, weight, color: look.ink, a: a * e })
    const next = room.x + wide(p, name, size, weight) + (phone ? 9 : 14)
    const small = phone ? 13 : 15
    const whole = `Luck does as well 1 time in ${LUCK_ODDS}`
    // Said in full where it ends before the line does: after that comes the ring. Else like the ones under it.
    words(p, !phone && next + wide(p, whole, small) <= room.x + room.w - 12 ? whole : `1 in ${LUCK_ODDS} by luck`, next, y - 15, { size: small, color: look.grey, a: a * e })
  }
  // Nothing of its own yet: the way its practice goes from here, dotted, since nobody knows how it will.
  const ahead = its.length ? 0 : smooth(k * 2 - 1)
  if (ahead > 0) {
    const [from, to] = [yours[yours.length - 1] ?? c.start, { x: room.x + room.w, y: high(room, 1) }]
    const on = (q: number) => [mix(from.x, to.x, q), mix(from.y, to.y, q)] as const
    const far = Math.hypot(to.x - from.x, to.y - from.y)
    g.globalAlpha = a * ahead
    g.strokeStyle = look.agent
    g.lineWidth = phone ? 2 : 2.4
    g.lineCap = 'round'
    g.setLineDash([0.01, phone ? 7 : 9])
    g.beginPath()
    g.moveTo(...on((c.r + 9) / far))
    g.lineTo(...on(ahead - 8 / far))
    g.stroke()
    g.setLineDash([])
    g.lineCap = 'butt'
    g.globalAlpha = 1
    // Between where luck does just as well and the first line over it.
    const [x, y] = on(wayTo(5) * 0.55)
    if (both) words(p, 'Its practice', x - (phone ? 12 : 16), y, { size: phone ? 13 : 14.5, color: look.grey, align: 'right', a: a * ahead })
  }
  // The way between its trades, then every trade on top.
  const n = c.all.length
  const upto = k * (n + 8)
  if (its.length) {
    const from = yours[yours.length - 1] ?? its[0]
    g.globalAlpha = a * mix(1, 0.5, c.beads) * (lit ? 0.4 : 1)
    g.strokeStyle = look.agent
    g.lineWidth = phone ? mix(2, 1.2, c.beads) : mix(2.4, 1.6, c.beads)
    g.lineJoin = g.lineCap = 'round'
    g.beginPath()
    g.moveTo(from.x, from.y)
    for (const s of its.slice(0, Math.floor(clamp(upto - yours.length - 3, 0, its.length)))) g.lineTo(s.x, s.y)
    g.stroke()
    g.lineCap = 'butt'
    g.globalAlpha = 1
  }
  c.all.forEach((s, i) => {
    const e = smooth(clamp(upto - i, 0, 8) / 8)
    if (e < 0.02) return
    const on = !lit || (s.id != null && lit(s.id))
    if (s.by === 'you') return s.id != null ? disc(p, s.x, s.y, c.r * e * 1.05, on ? look.ink : look.faint, a) : ringlet(p, s.x, s.y, c.r * e, 1.5, look.faint, a)
    const r = i === n - 1 || (lit && on) ? Math.max(c.bead, phone ? 3.6 : 5) : c.bead * c.beads
    if (r > 0.6) ringlet(p, s.x, s.y, r * e, Math.max(1.3, r * 0.52), on ? look.agent : look.faint, a)
  })
}
