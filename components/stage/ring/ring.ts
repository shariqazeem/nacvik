import { isCalm } from '../chart/calm'
import { clamp, mix, smooth } from '../chart/scale'
import { Spring } from '../chart/spring'
import { wayTo } from '../climb'
import type { Rgb, Wire } from './coil'
import { bend, comesIn, cutAt, cutTo, even, fly, lanes, loop, measure, S, startOf, thread, tube, type Points, type RingAt, type Tube } from './wind'

/**
 * What the ring is wound from, and how that changes: loops wind on and off, a trade that closes flies in from the chart,
 * and one wire can stay tied to something on the page. It gives back a tube for each of them, every frame; coil.ts draws
 * them.
 */

export type By = 'you' | 'agent'
export type Id = string | number
/** A trade in the ring: whose it is, and the way it went (lib/agent/path.ts). `opened`, `closed`: when, for the home's story. */
export type LoopIn = { id: Id; by: By; path: number[]; opened?: number; closed?: number }

export type RingIn = {
  /** Whose ring this is. Another key unwinds the one that's there and winds this one on; the same one only takes what's new. */
  key: string
  /** Its loops, oldest first: your trades, then its practice, then its own. */
  loops: LoopIn[]
  /** Its odds against luck, 1 in `pot`. The better they are, the tighter the ring. */
  pot: number
  /** It trades: the ring is pulled all the way. */
  trading?: boolean
}

/** A wire from the ring to something on the page. */
export type Tie = {
  /** The same key is the same wire: it's there already. */
  key: string
  by: By
  /** Where it lies on the page, from its far end to the one the ring pulls at. null: there's nothing to be seen of it. */
  line: () => Points | null
  /** The loop it goes on as, if that one is wound already. */
  id?: Id
  /** It comes out of the ring and goes there, because the trade is the agent's own. */
  out?: boolean
  /** It's tied to the dot: it stops at its edge. */
  dot?: boolean
  /** It lies on the chart, and fades with it. */
  chart?: boolean
  /** How quickly it winds in, when that isn't the ring's own way. */
  w?: number
}

type Flight = { line: Float32Array | (() => Points | null); t0: number; ms: number; to: Tube | null; land?: () => void }
type Loop = Wire & {
  id: Id
  by: By
  lane: number
  bent: Float32Array
  /** Nothing of its way was known but its two ends. */
  straight: boolean
  /** Its way came later: it bends to this. */
  bends: Float32Array | null
  start: number
  /** Winding on since then, or off, in so many milliseconds. */
  born: number
  gone: number | null
  ms: number
  flight: Flight | null
  /** When it left the page to fly in, and when its trade closed. */
  flew: number | null
  closed: number | null
  /** How much of its colour it keeps while others are looked at. */
  lit: number
  /** It flew into a full ring: the lane it would have had. 0: it has its own. */
  under: number
  /** How far it has given way to one that's landing on it. */
  thin: number
}

/** What a frame needs to know. */
export type FrameIn = {
  x: number
  y: number
  R: number
  a: number
  phone: boolean
  /** How much of the chart is there: a wire tied to a trade on it goes with it. */
  chart: number
  /** Someone was here then: it turns for a while after. */
  touched: number
  colours: { ink: Rgb; agent: Rgb; quiet: Rgb }
  /** The dot, while it's at the live price. */
  dot: { x: number; y: number; r: number } | null
}
/** `far`: the ones that reach further than the ring's own window. `strung`: the wire runs through the dot, like a bead. */
export type RingFrame = { busy: boolean; at: RingAt; wires: Wire[]; far: { wire: Wire; by: By }[]; tied: Tube | null; strung: boolean }

const TILT = 0.26
/** A trade that flew in stays this long before the account's list has to have it; its two closing times are this near. Milliseconds. */
const LISTED = 90_000
const NEAR = 180_000
/** What isn't looked at is this far on its way to a hairline's grey. */
const PALE = 0.86

/** Slack while luck would do as well, and tight once it's ready. */
export const slackOf = (r: Pick<RingIn, 'loops' | 'pot' | 'trading'>) => (r.trading ? 0 : r.loops.length < 5 ? 0.5 : mix(0.95, 0.13, clamp(wayTo(r.pot))))

export class Ring {
  loops: Loop[] = []
  /** How far it has turned, and how fast it's turning because of what just happened. */
  spin = 0.6
  kick = 0
  readonly loose = new Spring(0, 5.5, 0.001)
  /** How much the page looks at some of its loops only. */
  readonly focus = new Spring(0, 9.5, 0.002)
  /** How much of the thread is there. */
  readonly drawn = new Spring(0, 4, 0.001)
  key: string | null = null
  private only: ((id: Id, by: By) => boolean) | null = null
  /** `lets`: it has let go of the page, and winds back into the ring. */
  private tied: { tie: Tie; wire: Wire; to: Tube; lets?: boolean; through?: boolean } | null = null
  /** The hoop everything is wound on. */
  private core: Wire = { pts: tube(), lin: [0, 0, 0], r: 1, a: 1 }

  /** `quick`: it's there at once. `from`: where on the page one that's new leaves from, if it's anywhere there. */
  wear(next: RingIn | null, now: number, quick: boolean, from: ((id: Id) => () => Points | null) | null = null) {
    const still = quick || isCalm()
    const slack = next ? slackOf(next) : this.loose.to
    if (still) this.loose.set(slack)
    else this.loose.go(slack)
    const here = this.loops.filter(l => l.gone == null)
    const off = (l: Loop) => {
      l.gone = now
      l.ms = still ? 1 : 420
      l.flight = null
    }
    if (!next || next.key !== this.key) {
      here.forEach(off)
      this.key = next?.key ?? null
      if (next) this.wind(next.loops, now, still)
      return
    }
    const known = new Set(here.map(name))
    const asked = new Map(next.loops.map(l => [name(l), l]))
    let news = next.loops.filter(l => !known.has(name(l)))
    for (const l of here) {
      const same = asked.get(name(l))
      if (same) {
        if (l.straight && same.path.length > 2) {
          l.straight = false
          if (still) l.bent = bend(same.path)
          else l.bends = bend(same.path)
        }
        continue
      }
      if (l.flew != null) {
        // It flew in as it closed; the account lists the same trade a moment later, under its number. It's this loop still.
        const listed = news.find(q => q.by === l.by && q.closed != null && l.closed != null && Math.abs(q.closed - l.closed) < NEAR)
        if (listed) {
          l.id = listed.id
          news = news.filter(q => q !== listed)
          continue
        }
        if (now - l.flew < LISTED) continue
      }
      if (!l.flight) off(l)
    }
    // Its first loops, or many at once: they wind on together.
    if (news.length > 6 || (!here.length && !from)) {
      here.forEach(off)
      this.wind(next.loops, now, still)
    } else if (from && !still) news.forEach((l, k) => this.fly(l, from(l.id), now, { ms: 1150, wait: k * 260 }))
    else news.forEach((l, k) => this.loops.push(this.made(l, this.top() + 1, still ? now - 2000 : now + k * 520, still ? 1 : 1000)))
  }
  /** Nothing on it yet, but the hoop: the home's story winds it. */
  bare(next: RingIn) {
    this.loops = []
    this.key = next.key
  }
  private wind(loops: LoopIn[], now: number, quick: boolean) {
    for (const [l, lane] of laid(loops)) this.loops.push(this.made(l, lane, quick ? now - 2000 : now + 120 + (lane * 560) / loops.length, quick ? 1 : 720))
  }
  private made({ id, by, path, closed }: LoopIn, lane: number, born: number, ms: number): Loop {
    return { id, by, lane, bent: bend(path), straight: path.length < 3, bends: null, start: startOf(lane), born, gone: null, ms, flight: null, flew: null, closed: closed ?? null, lit: 1, under: 0, thin: 0, pts: tube(), lin: [0, 0, 0], r: 1, a: 1 }
  }
  /** Its candles have been read: from a straight line to the way it went. */
  private bow(l: Loop, dt: number): boolean {
    const to = l.bends!
    const k = isCalm() ? 1 : 1 - Math.exp(-dt * 4)
    let left = 0
    l.bent = l.bent.map((b, i) => {
      left = Math.max(left, Math.abs(to[i] - b) * (1 - k))
      return b + (to[i] - b) * k
    })
    if (left > 0.01) return true
    l.bent = to
    l.bends = null
    return false
  }
  private top() {
    return this.loops.reduce((m, l) => (l.gone == null ? Math.max(m, l.lane, l.under) : m), 0)
  }
  /** One more, at once. */
  add(l: LoopIn, lane: number, now: number, ms: number) {
    this.loops.push(this.made(l, lane, now, ms))
  }

  /** A trade leaves the page and winds in. `line`: where it lies, or what says so when it leaves. */
  fly(l: LoopIn, line: Points | (() => Points | null), now: number, { ms = 1700, wait = 0, lane, land }: { ms?: number; wait?: number; lane?: number; land?: () => void } = {}) {
    // The list may have brought it a moment ago.
    this.loops = this.loops.filter(q => name(q) !== name(l))
    const q = this.made(l, lane ?? this.top() + 1, -1e9, 1)
    const calm = isCalm()
    q.flew = now
    q.flight = { line: typeof line === 'function' ? line : even(line), t0: now + (calm ? 0 : wait), ms: calm ? 1 : ms, to: null, land }
    this.loops.push(q)
  }
  /**
   * A full ring only draws its inner loops. One that flies in after that lies down where you see it best, on one of its own
   * kind, which thins out under it as it lands. So what you've seen come in is there, and the ring keeps its look.
   */
  private seat(l: Loop, room: number) {
    if (l.lane <= room) return
    const here = this.loops.filter(q => q !== l && q.gone == null && q.lane <= room)
    const own = here.filter(q => q.by === l.by)
    // On top, and nobody else is on the way to it.
    const near = (q: Loop) => Math.sqrt(q.lane) * Math.sin(q.lane * 2.399963) - 100 * here.filter(o => o.flight && o.lane === q.lane).length
    const [at] = (own.length ? own : here).sort((p, q) => near(q) - near(p))
    if (!at) return
    l.under = l.lane
    l.lane = at.lane
  }
  private below(l: Loop) {
    return this.loops.find(q => q !== l && q.gone == null && !q.flight && q.lane === l.lane)
  }
  get flying() {
    return this.loops.some(l => l.flight)
  }

  /** `quick`: all of it is there at once. */
  tie(next: Tie | null, quick = false) {
    if (!next) {
      if (this.tied && this.drawn.x > 0.9) this.tied.lets = true
      this.drawn.w = 8
      return void this.drawn.go(0)
    }
    this.drawn.w = next.w ?? 4
    if (this.tied?.tie.key === next.key && this.drawn.to === 1) {
      this.tied.tie = next
      return
    }
    this.tied = { tie: next, wire: { pts: tube(), lin: [0, 0, 0], r: 1, a: 1, open: true }, to: tube() }
    this.drawn.set(quick || isCalm() ? 1 : 0)
    this.drawn.go(1)
  }

  /** Only these keep their colour. null: all of them do. */
  look(only: ((id: Id, by: By) => boolean) | null) {
    if (only) this.only = only
    this.focus.go(only ? 1 : 0)
  }

  /** The loop under a point, if there's one within `reach` pixels. */
  pick(x: number, y: number, reach = 12): { id: Id; by: By } | null {
    let best: Loop | null = null
    let near = reach
    for (const l of this.loops)
      if (l.a && l.gone == null && !l.flight)
        for (let k = 0; k < S * 4; k += 8) {
          const d = Math.hypot(l.pts[k] - x, l.pts[k + 1] - y)
          if (d >= near) continue
          near = d
          best = l
        }
    return best && { id: best.id, by: best.by }
  }

  step(dt: number) {
    const a = this.loose.step(dt)
    const b = this.focus.step(dt)
    if (!b && this.focus.x === 0) this.only = null
    const c = this.drawn.step(dt)
    if (!c && this.drawn.x === 0 && this.drawn.to === 0) this.tied = null
    return a || b || c
  }

  /** Every tube, where it is now. The ones with two ends come first. */
  frame(o: FrameIn, dt: number, now: number): RingFrame {
    const { x, y, R, a, phone, colours } = o
    let busy = false
    this.kick *= Math.exp(-dt * 1.6)
    const awake = isCalm() ? 0 : smooth((o.touched + 30_000 - now) / 2500)
    if (awake > 0 || this.kick > 0.01) {
      this.spin -= dt * (0.05 * awake + this.kick)
      busy = true
    }
    this.loops = this.loops.filter(l => l.gone == null || now - l.gone <= l.ms)
    const n = this.loops.length
    const m = measure(R, n, this.loose.x)
    const at: RingAt = { x, y, R, tilt: TILT, spin: this.spin, ...m }
    const focus = this.focus.x
    const colour = (w: Wire, by: By, pale: number) => {
      const c = by === 'you' ? colours.ink : colours.agent
      for (let k = 0; k < 3; k++) w.lin[k] = mix(c[k], colours.quiet[k], pale)
      w.by = by
      w.pale = pale
    }

    const { core } = this
    loop(core.pts, 0, null, 0, at)
    core.r = m.wire * mix(1, 0.8, clamp(n / 3))
    core.a = a
    colour(core, 'agent', this.only ? focus * PALE : 0)
    const open: Wire[] = []
    const shut: Wire[] = [core]
    const far: RingFrame['far'] = []

    for (const l of this.loops) {
      // A small ring has no room for the later ones. One with less than half its room would be a hair that breaks up.
      const room = clamp(m.most - l.lane + 1)
      if (room < 0.5 && !l.flight) {
        l.a = 0
        continue
      }
      if (l.bends) busy = this.bow(l, dt) || busy
      loop(l.pts, l.lane, l.bent, l.start, at)
      l.r = m.wire * (l.flight ? 1 : 0.4 + 0.6 * room) * (1 - l.thin)
      l.a = a
      l.open = false
      const f = l.flight
      if (f) {
        busy = true
        const p = clamp((now - f.t0) / f.ms)
        if (p <= 0) continue
        if (typeof f.line === 'function') {
          const line = f.line()
          // There's nothing of it on the page any more: it just winds on.
          if (!line?.length) {
            l.flight = null
            l.born = now
            l.ms = 720
            f.land?.()
            continue
          }
          f.line = even(line)
        }
        if (!f.to) {
          f.to = tube()
          this.seat(l, Math.floor(m.most))
          l.start = comesIn(this.spin)
          loop(l.pts, l.lane, l.bent, l.start, at)
        }
        f.to.set(l.pts)
        fly(l.pts, f.line, f.to, p < 0.5 ? 2 * p * p : 1 - Math.pow(2 - 2 * p, 2.6) / 2)
        l.open = true
        l.r = mix(phone ? 1.4 : 1.8, m.wire, smooth(p))
        colour(l, l.by, 0)
        far.push({ wire: l, by: l.by })
        const q = l.under && p > 0.6 ? this.below(l) : null
        if (q) q.thin = smooth((p - 0.6) / 0.4)
        if (p >= 1) {
          if (q) Object.assign(q, { lane: l.under, thin: 0 })
          l.flight = null
          this.kick += 0.9
          f.land?.()
        }
      } else {
        const t = l.gone != null ? 1 - (now - l.gone) / l.ms : (now - l.born) / l.ms
        if (t < 1) {
          busy = true
          const e = l.gone != null ? smooth(t) : 1 - Math.pow(1 - clamp(t), 3)
          if (e <= 0.001) continue
          l.open = true
          cutAt(l.pts, e)
        }
        const lit = !this.only || this.only(l.id, l.by) ? 1 : 0
        l.lit = Math.abs(lit - l.lit) < 0.01 || !dt ? lit : l.lit + (lit - l.lit) * (1 - Math.exp(-dt * 13))
        if (l.lit !== lit) busy = true
        colour(l, l.by, (1 - l.lit) * focus * PALE)
        if (this.only) l.r *= 1 + 0.35 * focus * l.lit
      }
      ;(l.open ? open : shut).push(l)
    }

    const tied = this.string(at, o)
    if (tied) {
      open.push(tied.wire)
      far.push({ wire: tied.wire, by: this.tied!.tie.by })
      colour(tied.wire, this.tied!.tie.by, 0)
    }
    return { busy, at, wires: [...open, ...shut], far, tied: tied?.wire.pts ?? null, strung: !!tied?.strung }
  }

  /** The wire that's tied to something on the page. */
  private string(at: RingAt, o: FrameIn): { wire: Wire; strung: boolean } | null {
    const e = smooth(this.drawn.x)
    const t = this.tied
    if (!t || e < 0.004) return null
    const { tie, wire, to } = t
    if (tie.chart && o.chart < 0.02) return null
    const line = tie.line()
    if (!line?.length) return null
    const own = tie.id == null ? null : this.loops.find(l => l.id === tie.id && l.by === tie.by && l.gone == null && !l.flight)
    loop(to, own ? Math.min(own.lane, Math.floor(at.most)) : 1, own?.bent ?? null, own?.start ?? 0, at)
    const { dot } = o
    const bead = dot && { x: dot.x, y: dot.y, r: dot.r + (o.phone ? 13 : 20) }
    const [ex, ey] = line[line.length - 1]
    // Once it runs through you it goes on doing so. Candles that go by take its end further off, and at some point it would jump.
    t.through = !!bead && (t.through || Math.hypot(ex - bead.x, ey - bead.y) < bead.r + 34)
    if (!thread(wire.pts, even(line, clamp(line.length + 6, 40, 78)), to, bead, t.through)) return null
    if (tie.dot && dot) {
      let k = 0
      while (k < S - 1 && Math.hypot(wire.pts[k * 4] - dot.x, wire.pts[k * 4 + 1] - dot.y) < dot.r * 0.85) k++
      cutTo(wire.pts, k / (S - 1))
    }
    if (e < 1) tie.out || t.lets ? cutTo(wire.pts, 1 - e) : cutAt(wire.pts, e)
    wire.r = Math.max(at.wire, o.phone ? 1.4 : 1.8)
    wire.a = o.a * (tie.chart ? o.chart : 1)
    return { wire, strung: t.through }
  }
}

const name = (l: { id: Id; by: By }) => `${l.by} ${l.id}`

/** Each loop with its place in the bundle. */
export function laid(loops: LoopIn[]): [LoopIn, number][] {
  const yours = loops.filter(l => l.by === 'you')
  const its = loops.filter(l => l.by === 'agent')
  const lane = lanes(yours.length, its.length)
  return [...yours.map((l, k): [LoopIn, number] => [l, lane.you[k]]), ...its.map((l, k): [LoopIn, number] => [l, lane.agent[k]])]
}
