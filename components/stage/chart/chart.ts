import { FIB, fibAt } from '@/lib/agent/fib'
import type { MarkMove } from '@/lib/client/marks'
import type { Candle } from '@/lib/markets/types'
import { isCalm } from './calm'
import { cleaned, placeOf, speedOf, withPrice, type View } from './camera'
import { Column } from './column'
import { draw, endingAt, wayOf } from './draw'
import { CATCH_UP, Lines, outward, PARTS } from './lines'
import { remeasure, roomFor, type Pen } from './paint'
import { clamp, mix, priceTicks, priceWords, smooth, timeTicks } from './scale'
import { bounce, Shown, Spring } from './spring'
import { sameSpan, Stand } from './stand'
import type { Studies } from './studies'
import { best, boundsOf, carried, CLEAR, drawn, EDGE, HOLD, hitOf, markKey, movedTo, onStep, OVER, partAt, partsOf, pulled, SLOP, spotAt, TAP, TWICE, twoPoints, under, whole, type Drawn, type Grip, type Rail } from './touch'
import { SIZE_MS, type Band, type Box, type Chart, type ChartEvent, type ChartIn, type Handle, type Hit, type How, type Level, type Look, type Mark, type MarkPart, type OnChart, type Part, type Phase, type Press, type Side, type Size, type Spot, type Turn } from './types'

/**
 * The chart itself: what the page gave it, what a hand is doing to it, and one frame after another. Where it stands is
 * in stand.ts, the trade's lines are in lines.ts, the drawing is in draw.ts, and the sums are in camera.ts and touch.ts.
 */

const DAY: Look = { paper: '#FFFFFF', ink: '#0B0B0C', grey: '#62626A', faint: '#C9C9CF', line: '#E6E6EA', agent: '#D21DBE', up: '#12805A', down: '#C8401C', colour: false, font: 'sans-serif' }
/** How long a mark stands where you put it while it's being saved, in milliseconds. */
const SAVING = 1500
/** How long a level you tapped says what it is. */
const TELLING = 2600
/** How long the chart takes to open out to a month. */
const OPENS = 900

/** Their sums and their paint are a good part of all the chart's code, so they come once there's an indicator to show. */
let kit: typeof import('./indicators') | null = null
let coming: Promise<void> | null = null
export const bringIndicators = () =>
  (coming ??= import('./indicators').then(
    k => void (kit = k),
    // They didn't come: the next change asks again.
    () => void (coming = null),
  ))

type Down = { id: number; kind: Press['kind']; x: number; y: number; x0: number; y0: number; t0: number }
/** What a hand is doing. One thing at a time. */
type Hand = Down &
  (
    /** `strayed`: it went up or down like someone scrolling the page, so it isn't a tap any more. */
    | { what: 'press'; hit: Hit | null; strayed: boolean }
    | { what: 'pan'; trail: [t: number, x: number][] }
    | { what: 'pinch'; b: { id: number; x: number; y: number } }
    | { what: 'read' }
    /** `at`: how high the finger holds the dot. `y`: how high it is, because past its limit it gives way. */
    | { what: 'pull'; from: number; at: number; y: number; began: boolean; side: Side | null; stop: number | null; target: number | null }
    | { what: 'line'; part: Part; off: number; began: boolean; was: number }
    | { what: 'mark'; mark: Mark; part: MarkPart; dx: number; dy: number; began: boolean; to: MarkMove }
    | { what: 'draw'; from: Spot; shape: Drawn }
    | { what: 'measure' }
    | { what: 'prices'; stretch: number }
    | { what: 'times'; step: number }
  )

/** How long the dot stays where it was when another market's candles don't come (ms). */
const BARE = 1_500
/** This far above or below where a trade ended (px), the price has gone somewhere else. */
const AWAY = 44
/** The words at a line reach this far beyond it (px). */
const WORDS = 30
/** Which trade it is, on its own page as on this one. */
const tradeKey = (t: OnChart) => String(t.id ?? `${t.by} ${t.openedAt}`)

/** Whether these two draw the same picture. A new `aim` or `catch` alone doesn't change it. */
const same = (a: ChartIn, b: ChartIn) =>
  (Object.keys({ ...a, ...b }) as (keyof ChartIn)[]).every(k => k === 'aim' || k === 'catch' || (a[k] ?? null) === (b[k] ?? null) || (k === 'window' && sameSpan(a.window, b.window)))
const NONE: never[] = []
const isDark = (paper: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(paper.trim())
  return !!m && parseInt(m[1], 16) + parseInt(m[2], 16) + parseInt(m[3], 16) < 300
}

class StageChart implements Chart {
  private fns = new Set<(e: ChartEvent) => void>()
  private given: ChartIn | null = null
  private C = DAY
  private dark = false
  private edge: number | null = null
  /** How much further down than usual the names of your indicators begin (px), and 1 where the chart is too low for that. */
  private readonly lower = new Spring(0, 14, 0.2)
  private readonly under = new Spring(0, 14, 0.01)
  /** When the last frame was, on the page's clock. */
  private last = 0
  /** There has been a picture with candles in it. */
  private painted = false
  private wires: readonly ArrayLike<number>[] = []

  private s = new Stand()
  private lines = new Lines()
  /** The frame on screen, with the candles that are in it. */
  private v: View | null = null
  /** Where lines and candles end, and where prices do. */
  private xe = 0
  private xr = 0
  /** Where the widest of its prices begins. */
  private xn = 0
  private here = true

  // ---- candles ----
  private raw: Candle[] | null = null
  /** The size of the candles that are up: the page may have asked for others that haven't come yet. */
  private tf: Size = '1h'
  /** The live price as it's drawn: a tick glides instead of jumping. */
  private live = new Spring(NaN, 20, 1e-6)
  /** The candles of another size, on their way out, and the new ones on their way in. */
  private ghost: { cs: Candle[]; ms: number; a: Spring } | null = null
  private fresh = new Spring(1, 11, 0.004)
  private wanted = new Set<string>()

  // ---- the dot ----
  private at = { x: 0, y: 0, a: 0 }
  /** Let go of, on its way back to the price. */
  private back: { x: number; v: number } | null = null
  private nudging: { left: number; t: number } | null = null
  /** The next dip, when more are to come. */
  private again: ReturnType<typeof setTimeout> | undefined
  /** How far it has dipped by itself, in this picture. */
  private dip = 0
  /**
   * An order that waits for a price is moved whole: where its lines were when it was taken hold of, for its stop and its
   * target to stay as far from it. `seen`: its stop was in the picture then, and stays in it. `at`: where it was put last.
   */
  private along: { entry: number; stop: number | null; target: number | null; seen: boolean; at: number } | null = null
  /** How high it was in the picture before this one, and how much of that way is left. */
  private from: number | null = null
  private leap = new Spring(0, 9, 0.05)
  /** The trade that's over and still runs into you, and how much of that is left. `joined`: how much in this picture. */
  private into: { of: string; k: Spring } | null = null
  private joined = 0
  /** How much of it the page shows, and whether it stays there. */
  private onPage = 1
  private stays = true
  /** Whether there's a price to stand at, and since when there are no candles to have one. */
  private stands = new Spring(1, 14, 0.01)
  private bare: number | null = null

  // ---- what's drawn on it ----
  private levels = new Shown<Level>()
  private marks = new Shown<Mark>()
  private others = new Shown<OnChart>()
  /** The trades over past prices, on their way: since when, in how long, and how many the page knows of. */
  private row: { key: string; keys: string[]; t0: number; ms: number; told: number } | null = null
  private bands = new Shown<Band>()
  private ticks = new Shown<{ price: number; s: string }>(16)
  private times = new Shown<{ t: number; s: string }>(16)
  private column = new Column()
  private names = 0
  private studies: Studies | null = null

  // ---- hands ----
  private hand: Hand | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private tapped = { t: -1e9, x: 0, y: 0 }
  private turned = { t: -1e9, side: false }
  /** The crosshair, and the candle it's on. */
  private cross: { x: number; y: number } | null = null
  private crossAt: { x: number; y: number; i: number | null } = { x: 0, y: 0, i: null }
  private crossA = new Spring(0, 22, 0.01)
  private reads = ''
  /** The level that says what it is: because the crosshair is on it, or until then because you tapped it. */
  private told: string | null = null
  private onLevel = false
  private toldTill = 0
  private toldA = new Spring(0, 14, 0.01)
  /** A mark in your hand, or just put down: where it is now. */
  private moved: { id: number | string; to: MarkMove; till: number } | null = null
  /** What you're drawing, and the first point of a line that's waiting for its second. */
  private pending: Drawn | null = null
  private pendingTill = Infinity
  private half: Spot | null = null
  /** What you measured, from here to there. It stays until you press somewhere else. */
  private ruler: { from: Spot; to: Spot } | null = null
  private readonly rulerA = new Spring(0, 18, 0.01)
  /** How many prices were in view when a hand took hold, so the chart can't open for ever. */
  private opened = 1

  private readonly glides = [this.live, this.fresh, this.leap, this.stands, this.crossA, this.toldA, this.rulerA, this.lower, this.under]
  private readonly shows = [this.levels, this.marks, this.others, this.bands, this.ticks, this.times]

  // ================================================================ what it's given

  on(fn: (e: ChartEvent) => void) {
    this.fns.add(fn)
    return () => void this.fns.delete(fn)
  }
  private say(e: ChartEvent) {
    for (const fn of [...this.fns]) fn(e)
  }
  private wake() {
    this.say({ what: 'wake' })
  }
  /** Something here ends then: paint again. */
  private wakeIn(ms: number) {
    setTimeout(() => this.wake(), ms + 30)
  }
  private clock() {
    return Math.max(this.last, typeof performance === 'object' ? performance.now() : 0)
  }

  look(l: Look) {
    if (l.font !== this.C.font) remeasure()
    this.C = l
    this.dark = isDark(l.paper)
    this.wake()
  }

  place(box: Box, how: How = {}) {
    const edged = how.edge != null && how.edge !== this.edge
    if (edged) this.edge = how.edge!
    const { below } = how
    // They go down as far as there's chart for them. Where that isn't enough they'd run under the words: they step aside.
    const clear = (below ?? 0) + 11 - box.y
    const lower = below === undefined ? this.lower.to : clamp(clear, 0, Math.max(0, box.h - 100))
    const under = below === undefined ? this.under.to : clear - lower > 6 ? 1 : 0
    const moved = lower !== this.lower.to || under !== this.under.to
    for (const [s, to] of [[this.lower, lower], [this.under, under]] as const) if (s.to !== to) how.instant || !this.painted ? s.set(to) : s.go(to)
    if (this.s.place(box, how) || edged || moved) this.wake()
  }

  set(next: ChartIn) {
    const was = this.given
    this.given = next
    if (was && same(was, next)) return
    const other = !was || was.market !== next.market
    if (other) this.clear()
    const { s } = this
    const old = { cs: s.cs, tf: s.tf }

    let cs = s.cs
    let tf = s.tf
    if (next.candles?.length && (next.candles !== this.raw || next.tf !== this.tf)) {
      this.raw = next.candles
      this.tf = next.tf
      tf = SIZE_MS[next.tf]
      cs = cleaned(next.candles)
      const a = old.cs[old.cs.length - 1]
      const b = cs[cs.length - 1]
      // The newest candle keeps the ends it has seen since the exchange last answered.
      if (next.at == null && was?.at == null && tf === old.tf && a && b && a.ts === b.ts && (a.h > b.h || a.l < b.l)) cs = [...cs.slice(0, -1), { ...b, h: Math.max(a.h, b.h), l: Math.min(a.l, b.l) }]
    }
    cs = withPrice(cs, tf, next.price, next.at ?? Date.now())
    if (next.price != null && next.price > 0) {
      this.live.near = next.price * 1e-6
      if (next.at != null || !Number.isFinite(this.live.x) || Math.abs(next.price / this.live.x - 1) > 0.01) this.live.set(next.price)
      else this.live.go(next.price)
    }
    // Where price first turned at a level: how far back it opens. Once for each market and candle size.
    const resized = old.cs.length > 0 && tf !== old.tf
    const touches = cs.length && (s.seen == null || resized) ? (next.levels ?? []).flatMap(l => l.at) : []
    const seen = touches.length ? Math.min(...touches) : resized ? null : s.seen

    const open = [next.trade, ...(next.others ?? [])].flatMap(t => (t?.kind === 'open' && t.openedAt ? [t.openedAt] : []))
    const since = open.length ? Math.min(...open) : null
    if (s.look({ cs, tf, at: next.at ?? null, window: next.window ?? null, seen, since })) {
      // Another picture: its candles fade in, and the dot goes there from where it was.
      this.fresh.set(this.painted && !isCalm() ? 0 : 1)
      if (this.painted && this.stands.to && !isCalm()) this.from = this.at.y
    } else if (resized) {
      this.wanted.clear()
      this.times.clear()
      this.ghost = isCalm() ? null : { cs: old.cs, ms: old.tf, a: new Spring(1, 12, 0.004) }
      this.ghost?.a.go(0)
      if (this.ghost) this.fresh.set(0)
    }
    this.fresh.go(1)

    const atOnce = !this.painted || other
    this.indicate(cs, tf, atOnce || isCalm())
    this.levels.sync(this.named(next.levels ?? []), atOnce)
    const others = (next.others ?? []).map((t): [string, OnChart] => [t.id ?? `${t.by}:${t.openedAt ?? 0}`, t])
    this.others.sync(others, atOnce)
    this.lineUp(others.filter(([, t]) => t.made != null), atOnce)
    this.bands.sync((next.bands ?? []).map((b, i) => [`${i} ${b.tone}`, b]), atOnce)
    if (next.tool !== was?.tool) {
      this.half = null
      this.rulerA.go(0)
      // What's whole already is on its way to being saved.
      if (this.pendingTill === Infinity) this.pending = null
    }
    if (next.marks !== was?.marks) {
      // The page has them now, with what a hand did.
      if (this.hand?.what !== 'mark') this.moved = null
      if (this.hand?.what !== 'draw' && !this.half) this.pending = null
    }
    this.syncMarks(atOnce)
    this.takeTrade(atOnce)
    this.wake()
  }

  /** What you put on it. The first one brings the rest of the code, and fades in when that's here. */
  private indicate(cs: Candle[], tf: number, atOnce: boolean) {
    const list = this.given?.studies ?? NONE
    if (!this.studies) {
      if (!list.length) return
      if (!kit) {
        void bringIndicators().then(() => {
          if (!kit || this.studies) return
          this.indicate(this.s.cs, this.s.tf, isCalm())
          this.wake()
        })
        return
      }
      this.studies = new kit.Studies()
    }
    this.studies.take(list, atOnce)
    this.studies.feed(cs, tf, this.given?.quarters)
  }

  /** Trades over past prices come one after another, once the chart has opened out to them. */
  private lineUp(row: [string, OnChart][], atOnce: boolean) {
    const keys = row.map(([k]) => k)
    const key = keys.join(' ')
    if (key === (this.row?.key ?? '')) return
    const there = isCalm() || row.every(([, t]) => t.came)
    this.row = keys.length ? { key, keys, t0: there ? -1e9 : this.clock() + (atOnce ? 0 : OPENS), ms: Math.min(3600, 500 + 150 * keys.length), told: 0 } : null
  }
  /** How much of each is there by now. */
  private drawnBy(now: number): Map<string, number> {
    const out = new Map<string, number>()
    const { keys, t0, ms } = this.row ?? { keys: [], t0: 0, ms: 1 }
    const k = clamp((now - t0) / ms) * keys.length
    // The last one is whole when its time is over.
    keys.forEach((key, i) => out.set(key, smooth(clamp((k - i) * 1.4))))
    return out
  }

  seen(a: number, stays: boolean) {
    this.onPage = a
    if (stays === this.stays) return
    this.stays = stays
    if (stays) return
    const h = this.hand
    if (h) this.up({ id: h.id, x: h.x, y: h.y, kind: h.kind, t: h.t0, lost: true })
    this.leave()
  }
  /** There's something to take hold of: it's no picture, and it isn't on its way out. */
  private get works() {
    return this.s.working && this.stays
  }

  /** Another market: nothing of the last one stays. */
  private clear() {
    this.stopHold()
    clearTimeout(this.again)
    this.raw = this.ghost = this.hand = this.back = this.nudging = this.cross = this.told = this.moved = this.pending = this.half = this.row = this.ruler = null
    this.rulerA.set(0)
    this.pendingTill = Infinity
    this.toldTill = 0
    this.live.set(NaN)
    this.crossA.set(0)
    this.toldA.set(0)
    this.wanted.clear()
    this.ticks.clear()
    this.times.clear()
    this.column.clear()
    this.lines.clear()
    this.studies?.clear()
    this.s.clear()
  }

  /** A level that moved a little is still the same one: it keeps its name, and doesn't fade out and in again. */
  private *named(list: Level[]): Iterable<[string, Level]> {
    const taken = new Set<string>()
    for (const l of list) {
      let key = ''
      for (const [k, q] of this.levels.all) if (!key && !taken.has(k) && q.a.to === 1 && Math.abs(q.v.price / l.price - 1) < 0.0025) key = k
      if (!key) key = `level ${++this.names}`
      taken.add(key)
      yield [key, l]
    }
  }
  private get saved(): Mark[] {
    return this.given?.marks ?? []
  }
  /** Your marks as they are now: the one in your hand where it is, and the one you're drawing. */
  private syncMarks(atOnce = false) {
    const { moved, pending, marks } = this
    const list: [string, Mark][] = this.saved.map(m => [String(m.id), moved?.id === m.id ? { ...m, ...moved.to } : m])
    if (pending) list.push(['drawing', { id: 'drawing', ...pending, pending: true }])
    const drew = pending ? null : marks.all.get('drawing')
    const known = new Set(marks.all.keys())
    marks.sync(list, atOnce)
    if (!drew) return
    // What you drew turns into what's saved, in the same place: nothing fades between the two.
    marks.all.delete('drawing')
    for (const [k, q] of marks.all) if (!known.has(k) && q.v.kind === drew.v.kind) q.a.set(1)
  }
  private takeTrade(atOnce = false) {
    // While the dot is pulled, the trade is what the pull makes of it.
    if (this.hand?.what === 'pull') return
    this.lines.take(this.given?.trade ?? null, this.clock(), atOnce, this.hand?.what !== 'line' ? NONE : this.along ? PARTS : [this.hand.part])
  }

  // ================================================================ one frame

  /** The picture on screen, or the one that's about to be the first. */
  private get shown(): View {
    if (!this.v && this.s.cs.length && Number.isNaN(this.s.lo.x)) this.range(0)
    return this.v ?? this.s.see()
  }
  x(ms: number) {
    return this.shown.when(ms)
  }
  time(x: number) {
    return this.shown.time(x)
  }
  y(price: number) {
    return this.shown.y(price)
  }
  /** How high it will stand once the chart has settled: what goes along with it goes straight there. */
  rest(price: number) {
    const v = this.shown
    return v.cs.length ? this.s.rest(price) : v.y(price)
  }
  /** The same at the end of all these candles, which the chart may not have yet. */
  restAt(price: number, cs?: Candle[]) {
    return this.s.restAt(price, cs)
  }
  price(y: number) {
    return this.shown.price(y)
  }
  dot() {
    return { ...this.at }
  }
  ends() {
    const { box } = this.shown
    return { xe: this.xe, y0: box.y, y1: box.y + box.h, times: this.floor + (this.s.phone ? 16 : 26) }
  }
  over(wires: readonly ArrayLike<number>[]) {
    if (wires.length !== this.wires.length) this.wake()
    this.wires = wires
  }

  way(t: OnChart): [number, number][] {
    const v = this.shown
    if (!v.cs.length) return []
    const out = endingAt(wayOf(v, t, t.kind === 'past' ? t.upto : undefined), this.at.x, this.at.y, this.into?.of === tradeKey(t) ? this.joined : 0)
    // One that's still open ends where the price is now.
    if (t.kind !== 'past' && out.length) out.push([this.s.now, this.at.y])
    return out
  }

  /** Which prices are in view. They stand still while you hold something against them. */
  private range(dt: number): boolean {
    const { s, hand: h, lines, given: g } = this
    if (h && (h.what === 'pull' || h.what === 'line' || h.what === 'mark' || h.what === 'draw' || h.what === 'measure') && Number.isFinite(s.lo.x)) {
      const reaching = (h.what === 'pull' && h.side != null) || (h.what === 'line' && h.began)
      if (!s.against(reaching ? this.edgeOf(h.y) : null, dt, this.opened * 8)) return false
      // The finger is still, and the prices under it aren't.
      this.v = s.see()
      if (h.what === 'pull') this.pullTo('move')
      else if (h.what === 'line') this.lineTo('move')
      return true
    }
    if (g?.prices) return s.show(g.prices, dt)
    const working = s.quiet.to < 0.5
    const atNow = s.here && !s.elsewhere
    return s.follow(dt, {
      lines: working && (atNow || lines.t?.kind === 'past') ? lines.prices() : [],
      reach: working && atNow && lines.on ? g?.reach : null,
      rows: g?.rows,
      near: working ? [...(g?.levels ?? []).map(l => l.price), ...this.saved.filter(m => m.kind === 'level' || m.kind === 'zone').map(m => m.price)] : [],
      beside: working && this.studies ? (from, to) => this.studies!.beside(from, to) : undefined,
      price: working && atNow && g?.pull ? g.price : null,
      quick: h?.what === 'prices',
      fresh: this.fresh.x,
    })
  }

  /** Everything that moves by itself, dt seconds on. `real`: the time that really passed, when dt jumps to the end. */
  private tick(dt: number, real: number): boolean {
    const { s, hand: h } = this
    let busy = s.tick(dt)
    for (const q of this.glides) if (q.step(dt)) busy = true
    for (const q of this.shows) if (q.step(dt)) busy = true
    this.column.step(dt)
    if (this.lines.tick(dt, h?.what === 'line' && h.began ? h.part : h?.what === 'pull' && h.side ? 'stop' : null)) busy = true
    if (this.ghost && !this.ghost.a.step(dt)) this.ghost = null
    if (this.ghost) busy = true
    if (this.back) {
      this.back = isCalm() ? null : bounce(this.back, dt)
      busy = true
    }
    if (this.nudging) {
      this.nudging.t += dt
      if (this.nudging.t >= 1.1 || !this.canPull() || this.lines.on) {
        const left = this.nudging.left - 1
        this.nudging = null
        if (left > 0) this.again = setTimeout(() => this.nudge(left), 3600)
      }
      busy = true
    }
    if (s.cs.length && this.range(h?.what === 'pull' || h?.what === 'line' ? real : dt)) busy = true
    return busy
  }

  /**
   * A trade that has only just ended still runs into you, as it did while it was open: it ended less than two candles ago,
   * the price is still about there, and that's where you're looking. As soon as one of these isn't so any more it lets go,
   * once, and its end glides to where it was. True while it does.
   */
  private join(t: OnChart | null, home: number, dt: number): boolean {
    const { s, v } = this
    this.joined = 0
    if (!v || t?.kind !== 'past' || t.closedAt == null) {
      this.into = null
      return false
    }
    const ago = placeOf(v.cs, v.tf, this.given?.at ?? Date.now()) - placeOf(v.cs, v.tf, t.closedAt)
    const still = !s.elsewhere && ago < 2 && (t.upto ?? Infinity) >= t.closedAt && (t.exit == null || Math.abs(v.y(t.exit) - home) < AWAY)
    if (this.into?.of !== tradeKey(t)) this.into = { of: tradeKey(t), k: new Spring(still ? 1 : 0, 9, 0.002) }
    else if (!still) this.into.k.go(0)
    const busy = this.into.k.step(dt)
    this.joined = this.into.k.x * clamp(this.at.a) * clamp(s.dot.x / 4)
    return busy
  }

  /** What was waiting for the page, or for you, and has had its time. */
  private expire(now: number) {
    if (this.lines.late(now)) this.takeTrade()
    if (this.moved && now >= this.moved.till) {
      this.moved = null
      this.syncMarks()
    }
    if (this.pending && now >= this.pendingTill) {
      this.pending = null
      this.pendingTill = Infinity
      this.syncMarks()
    }
    if (now >= this.toldTill) this.toldTill = 0
    this.toldA.go(this.toldTill || (this.cross && this.onLevel) ? 1 : 0)
  }

  paint(g: CanvasRenderingContext2D, now: number): boolean {
    return (this.going = this.picture(g, now))
  }
  /** Something was still on its way in the last picture. */
  private going = false
  private picture(g: CanvasRenderingContext2D, now: number): boolean {
    const { s, lines, hand: h } = this
    // After a rest the first step is a small one, however long ago the last frame was. A slow frame is as long as it was,
    // up to a point: things arrive on time where pictures are slow to come.
    const gap = Math.max(0, now - this.last) / 1000
    const real = this.last && (this.going || gap < 0.12) ? Math.min(gap, 0.12) : 1 / 60
    this.last = now
    const dpr = g.getTransform?.().a || 1
    s.density(dpr, !this.painted)
    this.expire(now)
    const dt = isCalm() ? 30 : real
    // What's under the candles takes its part of the height. A picture without scales has none of it.
    const low = (s.working && this.studies?.settle(s.bh.to, s.phone)) || 0
    this.painted ? s.under.go(low) : s.under.set(low)
    let busy = this.tick(dt, real)

    const v = (this.v = s.see())
    const floor = s.by.x + s.bh.x
    const { box, cs } = v
    if (this.studies?.tick(dt, v)) busy = true
    const n = cs.length
    const p: Pen = { g, dpr, look: this.C, phone: s.phone }
    const price = Number.isFinite(this.live.x) ? this.live.x : null

    // Room for the numbers: as wide as the widest, in steps, so one digit more doesn't shake the chart.
    const widest = [this.given?.price ?? 0, ...lines.prices()].reduce((w, q) => (q > 0 ? Math.max(w, roomFor(p, priceWords(q), 13.5, 620)) : w), 0)
    const col = Math.max(s.phone ? 50 : 60, Math.ceil((widest + 13) / 4) * 4)
    if (!this.painted) s.col.set(col)
    else if (s.col.to !== col) {
      s.col.go(col)
      busy = true
    }
    const quiet = clamp(s.quiet.x)
    this.xr = box.x + box.w
    this.xn = this.xr - widest
    this.xe = mix(this.xr - s.col.x, this.xr, quiet)

    // Where the dot belongs: at the live price, moving with the candles; under a finger; or on its way back.
    const home = n && price != null ? v.y(price) : this.at.y || box.y + box.h / 2
    if (this.from != null && n) {
      this.leap.x = this.from - home
      this.from = null
      busy = true
    }
    this.dip = this.nudging ? Math.sin(Math.PI * smooth(this.nudging.t / 1.1)) * (s.phone ? 30 : 42) : 0
    const dy = h?.what === 'pull' ? h.y - home : this.nudging ? this.dip : (this.back?.x ?? this.leap.x)
    const x = s.now
    // Without candles there's no price, so there's no dot. It waits a moment for another market's.
    if (n) this.bare = null
    else if (this.bare == null) {
      this.bare = now
      this.wakeIn(BARE)
    }
    this.stands.go(n || now - this.bare! < BARE ? 1 : 0)
    if (!this.stands.still) busy = true
    const there = n || this.painted ? this.stands.x : 0
    this.at = { x, y: home + dy, a: there * (s.elsewhere ? quiet : 1 - (1 - quiet) * smooth((x - this.xe + 46) / 34)) }
    if (!n || box.h <= 24 || box.w <= 40) return busy
    // A line in your hand keeps its handle where you took it.
    if (lines.on && !h) {
      if (lines.spread(q => v.y(q), home, !this.painted)) busy = true
      if (lines.turn(q => v.y(q), v.box.y, v.box.y + v.box.h, !this.painted)) busy = true
    }

    const axis = 1 - quiet
    const scale = priceTicks(v.lo, v.hi, clamp(box.h / 84, 2, 7))
    this.ticks.sync(axis > 0.01 ? scale.list.map(k => [String(k), { price: k, s: priceWords(k, scale.dp) }]) : [], !this.painted)
    const till = Math.min(cs[n - 1].ts + v.tf, v.time(this.xr))
    const moments = axis > 0.01 ? timeTicks(v.time(box.x), till, v.step / v.tf, this.tf, s.phone ? 58 : 92) : []
    this.times.sync(moments.map(k => [`${k.t} ${k.words}`, { t: k.t, s: k.words }]), !this.painted)
    for (const q of [this.ticks, this.times]) if (q.step(0)) busy = true
    if (this.cross) {
      const i = Math.floor(v.at(this.cross.x))
      this.crossAt = { ...this.cross, i: i >= n ? (h?.what === 'read' ? n - 1 : null) : Math.max(0, i) }
    }

    const row = this.drawnBy(now)
    if (this.row && now < this.row.t0 + this.row.ms) busy = true
    const t = lines.a.x > 0 ? lines.t : null
    if (this.join(t, home, dt)) busy = true
    draw({
      p,
      dark: this.dark,
      v,
      tf: this.tf,
      tone: s.tone.x,
      axis,
      fresh: this.fresh.x,
      dot: { ...this.at, r: s.dot.x },
      price,
      said: this.given?.said ?? this.given?.price ?? price,
      home,
      tip: !this.live.still,
      now: Math.floor((this.given?.at ?? Date.now()) / 60_000) * 60_000,
      xe: this.xe,
      xr: this.xr,
      edge: this.edge ?? (s.phone ? 20 : 48),
      ghost: this.ghost && { cs: this.ghost.cs, ms: this.ghost.ms, a: this.ghost.a.x },
      bands: this.bands,
      levels: this.levels,
      marks: this.marks,
      others: this.others,
      row,
      ticks: this.ticks,
      times: this.times,
      column: this.column,
      wires: this.wires,
      atOnce: !this.painted,
      trade: t && {
        t,
        a: lines.a.x,
        open: lines.running.x,
        grow: lines.grow.x,
        entry: t.kind === 'draft' ? (price ?? t.entry) : t.kind !== 'past' && lines.has('entry') ? lines.of.entry.p.x : t.entry,
        lines: PARTS.map(k => ({ part: k, price: lines.of[k].p.x, a: lines.of[k].a.x, held: lines.of[k].held.x, covered: this.covered(k), turned: lines.of[k].turn.x > 0.5 })),
      },
      taken: this.wordsAt(),
      into: this.joined,
      thread: h?.what === 'pull' ? (h.side ? 0 : 1) : !lines.on && (this.back || this.nudging) ? 1 : 0,
      cross: this.crossA.x > 0 ? { ...this.crossAt, a: this.crossA.x } : null,
      ruler: this.ruler && this.rulerA.x > 0 ? { x0: v.middle(this.ruler.from.t), x1: v.middle(this.ruler.to.t), from: best(this.ruler.from), to: best(this.ruler.to), ms: Math.abs(this.ruler.to.t - this.ruler.from.t), a: this.rulerA.x, over: h?.what === 'measure' && h.kind === 'touch' ? OVER : 0 } : null,
      told: this.told && this.toldA.x > 0 ? { key: this.told, a: this.toldA.x } : null,
      chosen: this.given?.chosen != null ? String(this.given.chosen) : null,
      tol: this.given?.tol ?? 0.005,
      older: this.given?.older ?? null,
      over: kit && this.studies?.on.size && price != null ? { ink: kit.ink, p, dark: this.dark, v, st: this.studies, lies: this.studies.lie(floor), xe: this.xe, axis, fresh: this.fresh.x, edge: this.edge ?? (s.phone ? 20 : 48), top: box.y + (s.phone ? 3 : 5) + this.lower.x, under: this.under.x, names: lines.on || h?.what === 'pull' ? this.at.x - 14 : this.xe - (s.phone ? 6 : 60), trade: t ? lines.a.x : 0, price, read: this.cross && this.crossAt.i != null ? { i: this.crossAt.i, a: this.crossA.x } : null } : null,
      floor,
    })
    this.painted = true
    if (this.row) {
      const n = [...row.values()].filter(e => e > 0.6).length
      if (n !== this.row.told) this.say({ what: 'drawn', n: (this.row.told = n) })
    }
    this.after(v)
    return busy || this.column.busy
  }

  /** What the picture just painted tells the page. */
  private after(v: View) {
    const { here } = this.s
    if (here !== this.here) this.say({ what: 'now', here: (this.here = here) })
    const q = this.s.needs(Date.now(), this.studies?.reach ?? 0)
    if (q && !this.wanted.has(String(q.from))) {
      this.wanted.add(String(q.from))
      this.say({ what: 'older', ...q })
    }
    // Who's reading what: the candle under the crosshair, and the level it's on.
    const c = this.cross && this.crossAt.i != null ? v.cs[this.crossAt.i] : null
    const level = this.cross && !this.beneath(this.crossAt.y) ? this.levelAt(this.crossAt.y, 7) : null
    if (level && !this.toldTill) this.told = level
    if (this.onLevel !== !!level) {
      this.onLevel = !!level
      this.wake()
    }
    const reads = c ? `${c.ts} ${c.c} ${level ?? ''}` : ''
    if (reads === this.reads) return
    this.reads = reads
    this.say({ what: 'read', candle: c, level: level ? (this.levels.all.get(level)?.v ?? null) : null })
  }
  private levelAt(y: number, reach: number): string | null {
    let best: string | null = null
    let near = reach
    for (const [k, q] of this.levels.all) {
      const d = Math.abs(this.shown.y(q.v.price) - y)
      if (q.a.to !== 1 || d > near) continue
      near = d
      best = k
    }
    return best
  }

  // ================================================================ what's under a hand

  /** The price now, or the newest there is. */
  private get now() {
    const { cs } = this.s
    return Number.isFinite(this.live.x) ? this.live.x : (cs[cs.length - 1]?.c ?? 1)
  }
  private canPull() {
    const t = this.given?.trade
    return !!this.given?.pull && this.works && !!this.given.price && this.s.cs.length > 0 && (!t || t.kind === 'draft' || t.kind === 'order')
  }

  handles(): Handle[] {
    const { v, s, hand: h, lines } = this
    if (!v?.cs.length || !this.given || (!this.stays && this.onPage < 0.02)) return []
    const out: Handle[] = []
    const there = (1 - clamp(s.quiet.x)) * this.onPage
    const top = v.box.y
    const bottom = top + v.box.h
    const pulling = h?.what === 'pull'
    const free = v.box.x + v.box.w - s.col.x - 2
    // While it dips by itself it can be taken where it is, and where it was.
    if (this.canPull()) out.push({ key: 'dot', x: this.at.x, y: this.at.y - this.dip / 2, a: there * this.at.a, price: v.price(this.at.y), aim: pulling ? v.price(this.at.y) : this.now, from: this.now * 0.8, to: this.now * 1.2, below: true, held: pulling, bare: false, covered: false, room: 0 })
    // Once nobody can take hold of it any more, its handles fade where its lines are.
    const yours = this.stays && lines.on && (pulling || lines.on.moves?.length)
    const left = yours ? 1 : lines.grips.x
    const t = yours ? lines.on : left > 0.02 ? lines.grip : null
    if (t) {
      const trade: OnChart = { ...t, entry: t.kind === 'draft' ? (this.given.price ?? t.entry) : t.entry }
      for (const k of ['target', 'stop', 'entry'] as const) {
        const l = lines.of[k]
        if (!(yours ? lines.has(k) : l.a.x > 0) || !(pulling || t.moves?.includes(k))) continue
        const beside = k === 'entry' ? (s.phone ? 40 : 60) : pulling ? 0 : l.aside.x * (s.phone ? 34 : 44)
        const x = t.kind === 'past' ? Math.min(this.xe, v.when(Math.max(t.closedAt ?? 0, t.upto ?? 0)) + 60) - 26 : Math.min(this.at.x + beside, this.xe - 12)
        const [from, to] = boundsOf(t, k, this.given.price)
        const held = !!yours && ((h?.what === 'line' && h.part === k) || (pulling && k === 'stop'))
        const covered = this.covered(k)
        out.push({
          key: k,
          x,
          // The dot under your hand is the stop, and it can be further than its line goes: its words stay clear of it.
          y: pulling && k === 'stop' ? this.at.y : clamp(v.y(l.p.x), top - 6, bottom + 6),
          a: there * lines.a.x * l.a.x * smooth(lines.grow.x * 1.4 - 0.4) * left,
          price: l.p.x,
          aim: l.p.to,
          from,
          to,
          // Its words are on the side away from the price, unless it waits at an edge, or a thumb comes from below.
          below: !covered && outward(k, t.side) !== l.turn.x > 0.5,
          turning: (!covered && Math.abs(l.turn.x - 0.5) < 0.35) || undefined,
          held,
          bare: pulling,
          covered,
          // Over a finger they go as far as the prices themselves before they'd stand on their own line.
          room: (covered ? this.xn - 6 : free) - x,
          gone: !yours || undefined,
          trade,
        })
      }
    }
    // The words at the price an order waits for stand between that and its target.
    const [entry, goal] = [out.find(q => q.key === 'entry'), out.find(q => q.key === 'target')]
    if (entry && goal && !entry.covered) entry.gap = Math.abs(entry.y - goal.y) - (lines.of.target.turn.x > 0.5 ? 44 : 0)
    // What stands over a finger goes first: a handle beside the way isn't cut in two by it, and other words aren't under it.
    const over = out.find(q => q.covered)
    for (const q of over ? out : []) {
      if (!q.trade || q === over) continue
      const off = q.y - over!.y + OVER
      if (q.x > over!.x + 3 && Math.abs(off) < 23) q.bare = true
      q.a *= smooth((Math.abs(off + (q.below ? 25 : -25)) - 18) / 8)
    }
    for (const [key, { v: m, a }] of this.marks.all) {
      if (m.pending || m.fixed || a.to !== 1) continue
      // The two edges of a narrow zone are held side by side, so a finger never takes the wrong one.
      const beside = m.kind === 'zone' && m.price2 != null ? 48 * (1 - smooth((Math.abs(v.y(m.price) - v.y(m.price2)) - 40) / 16)) : 0
      for (const part of partsOf(m)) {
        const at = partAt(m, part)
        const x = at.t != null ? v.middle(at.t * 1000) : this.xe - 12 - (part === 'lo' ? beside : 0)
        const y = v.y(at.price)
        if (x < v.box.x - 4 || x > this.xe + 4 || y < top - 8 || y > bottom + 8) continue
        const held = h?.what === 'mark' && h.mark.id === m.id && h.part === part
        out.push({ key: markKey(m.id, part), x, y, a: String(this.given.chosen ?? '') === key ? there : 0, price: at.price, aim: at.price, from: this.now * 0.5, to: this.now * 1.5, below: false, held, bare: false, covered: false, room: free - x, gone: !this.stays || undefined, mark: m })
      }
    }
    return out
  }

  /** How high the words of your trade's lines stand: what each would make or lose, and the row beyond it. As Handles.tsx puts them. */
  private wordsAt(): number[] {
    const rows = this.given?.rows ? [0, 19] : [0]
    return this.handles().flatMap(q => (q.trade && (q.key !== 'entry' || q.trade.kind === 'order') && q.a > 0.1 ? rows.filter((_, i) => (q.gap ?? Infinity) >= CLEAR[i]!).map(more => q.y + (q.below ? 1 : -1) * ((q.covered ? OVER : 25) + more)) : []))
  }

  /** A finger is on this line, so its words stand over that. */
  private covered(k: Part): boolean {
    const h = this.hand
    return h?.kind === 'touch' && ((h.what === 'line' && h.part === k) || (h.what === 'pull' && k === 'stop'))
  }

  hit(x: number, y: number, kind: Press['kind'] = 'mouse'): Hit | null {
    const { v, lines } = this
    if (!v?.cs.length || !this.works) return null
    const { box } = v
    const bottom = box.y + box.h
    const grips: Grip[] = []
    for (const q of this.handles()) if (q.a > 0.5 && !q.bare && !q.gone) grips.push({ hit: hitOf(q.key, this.saved)!, x: q.x, y: q.y, r: q.key === 'dot' ? 30 : 22 })
    const got = under(grips, [], x, y)
    if (got) return got
    if (x > this.xe + 6 && x < this.xr + 24 && y > box.y - 20 && y < bottom + 12) return { on: 'prices' }
    if (x > box.x && x < this.xe && y > this.floor + 6 && y < this.floor + (this.s.phone ? 30 : 42)) return { on: 'times' }
    for (const [id, q] of this.studies?.names ?? NONE) if (x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h) return { on: 'study', id }
    if (!this.inside(x, y)) return null

    // A mouse is exact: it can take a trade's line anywhere along it. A finger takes its handle.
    const fine = kind === 'mouse'
    const r = fine ? 6 : 14
    const rails: Rail[] = []
    const t = lines.on
    if (fine && t) {
      const x0 = t.kind === 'draft' || t.kind === 'order' || t.openedAt == null ? this.at.x : Math.max(box.x, v.when(t.openedAt))
      const x1 = t.kind === 'past' ? Math.min(this.xe, v.when(Math.max(t.closedAt ?? 0, t.upto ?? 0)) + 60) : this.xe
      for (const k of PARTS) if (lines.has(k) && t.moves?.includes(k)) rails.push({ hit: { on: 'line', part: k }, x0, y0: v.y(lines.of[k].p.x), x1, y1: v.y(lines.of[k].p.x), r })
    }
    for (const { v: m, a } of this.marks.all.values()) {
      if (m.pending || m.fixed || a.to !== 1) continue
      const on: Hit = { on: 'mark', id: m.id, part: null }
      if (m.kind === 'level' || m.kind === 'zone') {
        for (const price of m.kind === 'zone' && m.price2 != null ? [m.price, m.price2] : [m.price]) rails.push({ hit: on, x0: box.x, y0: v.y(price), x1: this.xe, y1: v.y(price), r })
        continue
      }
      if (m.t1 == null) continue
      const x1 = v.middle(m.t1 * 1000)
      const y1 = v.y(m.price)
      if (m.kind === 'note' || m.t2 == null || m.price2 == null) {
        rails.push({ hit: on, x0: x1, y0: y1, x1, y1, r: r + 6 })
        continue
      }
      const x2 = v.middle(m.t2 * 1000)
      const lean = (v.y(m.price2) - y1) / (x2 - x1 || 1)
      const x0 = Math.min(x1, x2)
      if (m.kind === 'fib') {
        for (const k of FIB) rails.push({ hit: on, x0, y0: v.y(fibAt(m, k)), x1: this.xe, y1: v.y(fibAt(m, k)), r })
        rails.push({ hit: on, x0: x1, y0: y1, x1: x2, y1: v.y(m.price2), r })
        continue
      }
      rails.push({ hit: on, x0, y0: y1 + lean * (x0 - x1), x1: this.xe, y1: y1 + lean * (this.xe - x1), r })
    }
    this.given?.levels?.forEach((l, i) => rails.push({ hit: { on: 'level', i }, x0: box.x, y0: v.y(l.price), x1: this.xe, y1: v.y(l.price), r: fine ? 5 : 11 }))
    // Under the candles none of these is there, however far down its price would be.
    const on = this.beneath(y) ? null : under([], rails, x, y)
    if (on) return on
    const i = Math.floor(v.at(x))
    return v.cs[i] ? { on: 'candle', i, candle: v.cs[i] } : null
  }
  private inside(x: number, y: number) {
    const { v } = this
    return !!v && x >= v.box.x && x <= this.xe + 6 && y >= v.box.y - 12 && y <= this.floor + 6
  }
  /** The bottom of all of it, under the strips. */
  private get floor() {
    return this.s.by.x + this.s.bh.x
  }
  /** Down among the strips, where there's no price. */
  private beneath(y: number) {
    return this.s.under.x > 1 && !!this.v && y > this.v.box.y + this.v.box.h + 8
  }

  // ================================================================ hands

  get holding() {
    return !!this.hand && this.hand.what !== 'press'
  }
  get touch(): 'pan-y' | 'none' {
    return this.given?.tool ? 'none' : 'pan-y'
  }
  private stopHold() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
  private unmeasure() {
    this.rulerA.go(0)
    this.wake()
  }
  private stopReading() {
    this.cross = null
    this.crossA.go(0)
  }

  down(e: Press): boolean {
    const { v, s } = this
    if (!v?.cs.length || !this.given || !this.works) return false
    const h = this.hand
    if (h) {
      if (h.id === e.id) return true
      // A second finger: both have the chart now.
      if (e.on || !(h.what === 'press' || h.what === 'pan' || h.what === 'read' || h.what === 'draw' || h.what === 'measure')) return false
      this.stopHold()
      this.stopReading()
      if (h.what === 'draw') this.undraw()
      else if (h.what === 'measure') this.unmeasure()
      s.grip((h.x + e.x) / 2, Math.hypot(h.x - e.x, h.y - e.y))
      this.hand = { id: h.id, kind: h.kind, x: h.x, y: h.y, x0: h.x0, y0: h.y0, t0: h.t0, what: 'pinch', b: { id: e.id, x: e.x, y: e.y } }
      this.wake()
      return true
    }
    // Of two handles over each other the nearest one has it. While you draw, a press belongs to a handle only when it's right on it.
    const own = e.on ? hitOf(e.on, this.saved) : null
    const hit = (this.given.tool && own) || this.hit(e.x, e.y, e.kind) || own
    const scale = hit?.on === 'prices' || hit?.on === 'times'
    if (!e.on && !scale && !hit && !this.inside(e.x, e.y)) return false
    const base: Down = { id: e.id, kind: e.kind, x: e.x, y: e.y, x0: e.x, y0: e.y, t0: e.t }
    this.opened = s.hi.x - s.lo.x
    const { tool } = this.given
    const free = !own && !scale && hit?.on !== 'study' && !this.beneath(e.y)
    if (this.rulerA.to) this.unmeasure()
    if (free && (tool === 'measure' || (!tool && e.shift && e.kind === 'mouse' && this.inside(e.x, e.y)))) {
      const at = spotAt(v, e.x, e.y)
      this.ruler = { from: at, to: at }
      this.rulerA.set(0)
      this.hand = { ...base, what: 'measure' }
    } else if (free && tool && tool !== 'measure') {
      // While you mark, a touch on the chart draws.
      const at = spotAt(v, e.x, e.y)
      const from = this.half ?? at
      this.hand = { ...base, what: 'draw', from, shape: drawn(tool, from, at, this.given.tol ?? 0.005) }
      this.sketch('start')
    } else if (hit?.on === 'dot') {
      if (!this.canPull()) return false
      this.nudge(0)
      this.back = null
      this.leap.set(0)
      this.hand = { ...base, what: 'pull', from: this.at.y, at: this.at.y, y: this.at.y, began: false, side: null, stop: null, target: null }
    } else if (hit?.on === 'line') {
      if (!this.lines.has(hit.part)) return false
      const { x } = this.lines.of[hit.part].p
      this.hand = { ...base, what: 'line', part: hit.part, off: e.y - v.y(x), began: false, was: x }
      this.takeAlong(hit.part)
    } else if (hit?.on === 'mark' && hit.part) {
      const mark = this.saved.find(m => m.id === hit.id)
      if (!mark) return false
      const at = partAt(mark, hit.part)
      this.hand = { ...base, what: 'mark', mark, part: hit.part, dx: at.t != null ? e.x - v.middle(at.t * 1000) : 0, dy: e.y - v.y(at.price), began: false, to: {} }
    } else if (hit?.on === 'prices') this.hand = { ...base, what: 'prices', stretch: s.stretch.x }
    else if (hit?.on === 'times') this.hand = { ...base, what: 'times', step: s.step.x }
    else {
      this.hand = { ...base, what: 'press', hit, strayed: false }
      if (e.kind !== 'mouse') {
        this.stopHold()
        this.timer = setTimeout(() => this.startReading(), HOLD)
      }
    }
    if (this.hand.what !== 'press') this.stopReading()
    s.take()
    this.wake()
    return true
  }
  private startReading() {
    const h = this.hand
    if (h?.what !== 'press') return
    this.hand = { ...h, what: 'read' }
    this.cross = { x: h.x, y: h.y }
    this.crossA.go(1)
    this.wake()
  }

  move(e: Press) {
    const { v, s, hand: h } = this
    if (!v) return
    if (!h) {
      if (e.kind === 'mouse') this.hover(e)
      return
    }
    if (h.what === 'pinch') {
      if (e.id === h.id) Object.assign(h, { x: e.x, y: e.y })
      else if (e.id === h.b.id) h.b = { id: e.id, x: e.x, y: e.y }
      else return
      s.squeeze((h.x + h.b.x) / 2, Math.hypot(h.x - h.b.x, h.y - h.b.y))
      return this.wake()
    }
    if (e.id !== h.id) return
    const dx = e.x - h.x
    h.x = e.x
    h.y = e.y
    const far = Math.hypot(e.x - h.x0, e.y - h.y0)
    if (h.what === 'press') {
      if (far < SLOP[h.kind]) return
      this.stopHold()
      if (h.kind !== 'mouse' && Math.abs(e.y - h.y0) > Math.abs(e.x - h.x0)) {
        h.strayed = true
        return
      }
      this.stopReading()
      s.grab()
      this.hand = { ...h, what: 'pan', trail: [[e.t, e.x]] }
      // A mouse has moved the chart since its first pixel. A finger's first few told a drag from a scroll.
      if (h.kind === 'mouse') s.drag(e.x - h.x0)
    } else if (h.what === 'pan') {
      h.trail.push([e.t, e.x])
      if (h.trail.length > 12) h.trail.shift()
      s.drag(dx)
    } else if (h.what === 'read') this.cross = { x: e.x, y: e.y }
    else if (h.what === 'pull') {
      // It's under the finger from the first pixel. What it means starts at the second.
      h.y = h.at = clamp(h.from + e.y - h.y0, v.box.y - 14, v.box.y + v.box.h + 22)
      const first = !h.began
      if (!first || far >= 2) {
        h.began = true
        this.pullTo(first ? 'start' : 'move')
      }
    } else if (h.what === 'line') {
      const first = !h.began
      if (first && far < 1.5) return
      h.began = true
      this.lineTo(first ? 'start' : 'move')
    } else if (h.what === 'mark') {
      const first = !h.began
      if (first && far < 4) return
      h.began = true
      h.to = movedTo(h.mark, h.part, spotAt(v, e.x - h.dx, e.y - h.dy))
      this.moved = { id: h.mark.id, to: h.to, till: Infinity }
      this.syncMarks()
      this.say({ what: 'mark', phase: first ? 'start' : 'move', id: h.mark.id, part: h.part, to: h.to })
    } else if (h.what === 'draw') {
      h.shape = drawn(h.shape.kind, h.from, spotAt(v, e.x, e.y), this.given?.tol ?? 0.005)
      this.sketch('move')
    } else if (h.what === 'measure') {
      if (far < SLOP[h.kind] || !this.ruler) return
      this.ruler = { ...this.ruler, to: spotAt(v, e.x, e.y) }
      this.rulerA.go(1)
    } else if (h.what === 'prices') s.stretch.set(clamp(h.stretch * Math.exp((e.y - h.y0) / 190), 0.25, 8))
    else if (h.what === 'times') {
      // The moment you took hold of stays under the finger, and the newest candle where it is.
      const right = s.right()
      s.resize((h.step * Math.max(12, right - e.x)) / Math.max(12, right - h.x0))
    }
    this.wake()
  }
  /** A mouse passes over: it reads the candles, unless it's on something it could take hold of. */
  private hover(e: Press) {
    const { v } = this
    // You're there: it comes to your hand.
    if (e.on === 'dot') this.nudge(0)
    const tool = this.given?.tool
    if (tool && tool !== 'measure' && this.half && v && this.inside(e.x, e.y)) {
      // The line you began goes along to where its second point would be.
      this.pending = drawn(tool, this.half, spotAt(v, e.x, e.y), this.given!.tol ?? 0.005)
      this.syncMarks()
      this.stopReading()
      return this.wake()
    }
    const on = e.on ? null : this.hit(e.x, e.y)
    // While you draw it reads everywhere: that's how you see which price you're at.
    const reads = on?.on === 'candle' || on?.on === 'level' || (on?.on === 'mark' && !on.part) || (!!tool && !e.on && on?.on !== 'study' && this.inside(e.x, e.y))
    if (!reads && !this.cross) return
    if (reads) {
      this.cross = { x: e.x, y: e.y }
      this.crossA.go(1)
    } else this.stopReading()
    this.wake()
  }

  /** The dot is where the finger is: what that means as a trade. */
  private pullTo(phase: Phase) {
    const { v, hand: h } = this
    const price = this.given?.price
    if (h?.what !== 'pull' || !v || !price) return
    const at = v.price(h.at)
    const side = pulled(price, at, h.at - v.y(price))
    h.y = h.at
    h.side = side
    h.stop = h.target = null
    if (side) {
      const made = this.given?.aim?.(side, at, price) ?? { stop: at, target: price * 2 - at }
      h.stop = made.stop
      h.target = made.target
      // Further than a stop can go the dot gives way under the finger, and its line stays at the limit.
      const over = h.at - v.y(made.stop)
      if (Math.abs(over) > 2) h.y = v.y(made.stop) + Math.sign(over) * 26 * (1 - 1 / ((Math.abs(over) - 2) / 60 + 1))
      this.lines.pull(side, price, made.stop, made.target, (a, b) => Math.abs(v.y(a) - v.y(b)) > 14)
    } else if (this.lines.on) this.lines.a.go(0)
    this.say({ what: 'pull', phase, side, stop: h.stop, target: h.target })
  }
  private lineTo(phase: Phase) {
    const { v, hand: h } = this
    const { t } = this.lines
    if (h?.what !== 'line' || !v || !t) return
    const under = v.price(h.y - h.off)
    const price = onStep(this.given?.catch?.(h.part, under) ?? under, boundsOf(t, h.part, this.given?.price ?? null), t.tick)
    this.lines.put(h.part, price)
    this.goAlong(price)
    this.lineSays(phase, h.part, price)
  }
  private takeAlong(part: Part) {
    const { lines, v } = this
    const { stop, target, entry } = lines.of
    if (part !== 'entry' || lines.t?.kind !== 'order') return void (this.along = null)
    const y = v && lines.has('stop') ? v.y(stop.p.x) : null
    // On a very low chart its stop is at the edge from the start. There only the finger opens it, or the price under a hand that keeps still would go on by itself.
    const clear = WORDS + EDGE
    this.along = { entry: entry.p.to, stop: lines.has('stop') ? stop.p.to : null, target: lines.has('target') ? target.p.to : null, seen: y != null && y > v!.box.y + clear && y < v!.box.y + v!.box.h - clear, at: entry.p.to }
  }
  private goAlong(price: number, glide = false) {
    const { along, lines } = this
    if (!along) return
    along.at = price
    for (const k of ['stop', 'target'] as const) {
      const was = along[k]
      if (was != null) lines.put(k, onStep(carried(was, along.entry, price), [0, Infinity], lines.t?.tick), glide)
    }
  }
  private lineSays(phase: Phase, part: Part, price: number) {
    const { along, lines } = this
    const to = (k: 'stop' | 'target') => (along?.[k] == null ? null : lines.of[k].p.to)
    this.say({ what: 'line', phase, part, price, ...(along && { stop: to('stop'), target: to('target') }) })
  }
  /** What comes to the edge of the prices first: the finger, or the stop that goes along with it, and the words on that. */
  private edgeOf(y: number): number {
    const { v, along, lines } = this
    if (!v || !along?.seen) return y
    const at = v.y(lines.of.stop.p.x)
    return lines.t?.side === 'long' ? Math.max(y, at + WORDS) : Math.min(y, at - WORDS)
  }
  /** What you're drawing, for the chart and for the page. */
  private sketch(phase: Phase) {
    const h = this.hand
    if (h?.what !== 'draw') return
    this.pending = h.shape
    this.pendingTill = Infinity
    this.syncMarks()
    this.say({ what: 'draw', phase, mark: h.shape })
  }
  private undraw() {
    const was = this.pending
    this.pending = this.half = null
    this.syncMarks()
    if (was) this.say({ what: 'draw', phase: 'cancel', mark: was })
  }

  up(e: Press) {
    const { s, hand: h } = this
    if (!h) return
    if (h.what === 'pinch') {
      if (e.id !== h.id && e.id !== h.b.id) return
      // The finger that stays goes on dragging.
      const left = e.id === h.id ? h.b : { id: h.id, x: h.x, y: h.y }
      s.grab()
      this.hand = { ...left, kind: h.kind, x0: left.x, y0: left.y, t0: e.t, what: 'pan', trail: [[e.t, left.x]] }
      return this.wake()
    }
    if (e.id !== h.id) return
    this.stopHold()
    this.hand = null
    const lost = !!e.lost
    if (h.what === 'pan') s.drop(lost || h.kind === 'mouse' || isCalm() ? 0 : speedOf(h.trail, e.t))
    else s.settle()

    if (h.what === 'press' && !lost && !h.strayed) this.tap(h, e)
    else if (h.what === 'read') this.stopReading()
    else if (h.what === 'pull') this.release(h, lost)
    else if (h.what === 'line' && h.began) {
      const { lines, along } = this
      const { x } = lines.of[h.part].p
      if (lost) {
        lines.putBack(h.part, h.was)
        for (const k of ['stop', 'target'] as const) if (along?.[k] != null) lines.putBack(k, along[k])
      } else lines.leave(this.clock())
      this.wakeIn(CATCH_UP)
      this.lineSays(lost ? 'cancel' : 'end', h.part, lost ? h.was : x)
      this.along = null
    } else if (h.what === 'line') {
      // Held for a while without moving isn't a tap: you thought better of it.
      if (!lost && e.t - h.t0 < TAP * 2) this.say({ what: 'tap', part: h.part })
    } else if (h.what === 'mark') {
      if (h.began) {
        this.moved = lost ? null : { id: h.mark.id, to: h.to, till: this.clock() + SAVING }
        this.syncMarks()
        this.wakeIn(SAVING)
        this.say({ what: 'mark', phase: lost ? 'cancel' : 'end', id: h.mark.id, part: h.part, to: lost ? {} : h.to })
      } else if (!lost) this.say({ what: 'choose', id: this.given?.chosen === h.mark.id ? null : h.mark.id })
    } else if (h.what === 'draw') {
      if (lost) this.undraw()
      else if (whole(h.shape)) {
        this.half = null
        this.pendingTill = this.clock() + SAVING
        this.wakeIn(SAVING)
        this.say({ what: 'draw', phase: 'end', mark: h.shape })
      } else if (twoPoints(h.shape.kind) && h.shape.t2 == null) this.half = h.from
      else this.undraw()
    } else if (h.what === 'measure' && (lost || !this.rulerA.to)) this.unmeasure()
    this.wake()
  }
  /** The dot springs back. What it made stays until the page has it. */
  private release(h: Extract<Hand, { what: 'pull' }>, lost: boolean) {
    if (this.v) this.back = { x: h.y - this.v.y(this.live.x), v: 0 }
    if (!h.began) return this.nudge()
    if (!lost && h.side) {
      this.lines.leave(this.clock())
      this.wakeIn(CATCH_UP)
    } else this.takeTrade()
    this.say({ what: 'pull', phase: lost ? 'cancel' : 'end', side: lost ? null : h.side, stop: lost ? null : h.stop, target: lost ? null : h.target })
  }

  private tap(h: Down & { hit: Hit | null }, e: Press) {
    if (h.kind !== 'mouse' && e.t - h.t0 > TAP) return
    if (e.t - this.tapped.t < TWICE.ms && Math.hypot(e.x - this.tapped.x, e.y - this.tapped.y) < TWICE.px) {
      this.tapped.t = -1e9
      return this.fit()
    }
    this.tapped = { t: e.t, x: e.x, y: e.y }
    const { hit } = h
    if (hit?.on === 'study') return this.say({ what: 'study', id: hit.id })
    const chosen = this.given?.chosen ?? null
    if (hit?.on === 'mark') this.say({ what: 'choose', id: chosen === hit.id ? null : hit.id })
    else if (chosen != null) this.say({ what: 'choose', id: null })
    // A mouse reads a level by being on it. A finger taps it.
    if (hit?.on !== 'level' || h.kind === 'mouse') return
    const l = this.given?.levels?.[hit.i]
    for (const [k, q] of this.levels.all) if (q.v === l) this.told = k
    this.toldTill = this.clock() + TELLING
    this.wakeIn(TELLING)
  }

  leave() {
    if (this.hand || !this.cross) return
    this.stopReading()
    this.wake()
  }

  wheel(e: Turn): boolean {
    const { s, v } = this
    if (!v?.cs.length || !this.works) return false
    const on = this.inside(e.x, e.y) ? 'chart' : this.hit(e.x, e.y)?.on
    if (on !== 'chart' && on !== 'prices' && on !== 'times') return false
    if (this.hand) return true
    // Two fingers on a trackpad never go quite straight: the way they start is the way they go.
    if (e.t - this.turned.t > 160) this.turned.side = !e.pinch && Math.abs(e.dx) > Math.abs(e.dy)
    this.turned.t = e.t
    if (on === 'prices') s.stretch.set(clamp(s.stretch.x * Math.exp(e.dy * 0.0017), 0.25, 8))
    else if (this.turned.side && !e.pinch) s.shove(-e.dx)
    // A mouse wheel leaves the newest candle where it is, as long as you're at now. A pinch is where the fingers are.
    else s.zoomBy(Math.exp(-e.dy * (e.pinch ? 0.011 : 0.0017)), s.here && !e.pinch ? null : e.x)
    this.wake()
    return true
  }

  key(e: Pick<KeyboardEvent, 'key' | 'shiftKey'>): boolean {
    const { s, hand: h } = this
    if (e.key === 'Escape') {
      if (h && h.what !== 'press' && h.what !== 'pinch') {
        this.up({ id: h.id, x: h.x, y: h.y, kind: h.kind, t: h.t0, lost: true })
        return true
      }
      if (this.rulerA.to) {
        this.unmeasure()
        return true
      }
      if (!this.half) return false
      this.undraw()
      this.wake()
      return true
    }
    if (!this.works || !s.cs.length) return false
    if (e.key === 'Enter' && this.given?.tool && this.given.tool !== 'measure') {
      // Without a pointer it's drawn where the price is, and its handles take it from there.
      const at = (back: number): Spot => {
        const c = s.cs[Math.max(0, s.cs.length - 1 - back)]
        return { price: c.c, t: c.ts, wick: null }
      }
      const { tool, tol = 0.005 } = this.given
      const mark = drawn(tool, at(twoPoints(tool) ? 24 : 0), at(0), tol)
      if (whole(mark)) this.say({ what: 'draw', phase: 'end', mark })
      return true
    }
    const middle = s.here ? null : (s.bx.x + s.right()) / 2
    if (e.key === 'ArrowLeft') s.walk(e.shiftKey ? 0.6 : 0.12)
    else if (e.key === 'ArrowRight') s.walk(e.shiftKey ? -0.6 : -0.12)
    else if (e.key === '+' || e.key === '=') s.zoomBy(1.3, middle)
    else if (e.key === '-' || e.key === '_') s.zoomBy(1 / 1.3, middle)
    else if (e.key === 'Home' || e.key === '0') s.fit()
    else return false
    this.wake()
    return true
  }

  push(key: string, by: { up?: number; side?: number; far?: boolean; end?: boolean; tap?: boolean }) {
    const { lines, v } = this
    if (!v?.cs.length) return
    if (by.tap) {
      const on = hitOf(key, this.saved)
      if (on?.on === 'line' && lines.has(on.part)) this.say({ what: 'tap', part: on.part })
      else if (on?.on === 'mark') this.say({ what: 'choose', id: this.given?.chosen === on.id ? null : on.id })
      return
    }
    // A page about a trade that's over has no live price: a step is a share of where it went in.
    const price = this.given?.price || lines.on?.entry || v.cs[v.cs.length - 1].c
    const share = (by.up ?? 0) * (by.far ? 0.01 : 0.001)
    const hit = hitOf(key, this.saved)
    if (hit?.on === 'dot') {
      // Down is long and up is short, as with a finger. Where the stop goes is the page's to say.
      if (by.up && this.canPull()) this.say({ what: 'pull', phase: 'end', side: by.up < 0 ? 'long' : 'short', stop: null, target: null })
      return
    }
    if (hit?.on === 'line') {
      const { part } = hit
      if (!lines.has(part) || !lines.t!.moves?.includes(part)) return
      const l = lines.of[part]
      if (!by.end) {
        const { tick } = lines.t!
        const far = tick && Math.abs(share * price) < tick ? Math.sign(share) * tick : share * price
        // One key after another moves the order from where the first one found it.
        if (part !== 'entry' || this.along?.at !== l.p.to) this.takeAlong(part)
        lines.put(part, onStep(l.p.to + far, boundsOf(lines.t!, part, price), tick), true)
        this.goAlong(l.p.to, true)
        lines.leave(this.clock())
        this.wakeIn(CATCH_UP)
      }
      this.lineSays(by.end ? 'end' : 'move', part, l.p.to)
      if (by.end) this.along = null
      return this.wake()
    }
    if (hit?.on !== 'mark' || !hit.part) return
    const saved = this.saved.find(m => m.id === hit.id)
    if (!saved) return
    const mine = this.moved?.id === saved.id ? this.moved.to : {}
    if (by.end) {
      if (!this.moved) return
      this.moved.till = this.clock() + SAVING
      this.wakeIn(SAVING)
      return this.say({ what: 'mark', phase: 'end', id: saved.id, part: hit.part, to: mine })
    }
    const m = { ...saved, ...mine }
    const at = partAt(m, hit.part)
    const x = v.middle((at.t ?? 0) * 1000) + ((by.side ?? 0) * (by.far ? 10 : 1) - 0.5) * v.step
    const to = { ...mine, ...movedTo(m, hit.part, { price: at.price + share * price, t: v.time(x), wick: null }) }
    this.moved = { id: saved.id, to, till: Infinity }
    this.syncMarks()
    this.say({ what: 'mark', phase: 'move', id: saved.id, part: hit.part, to })
    this.wake()
  }

  fit() {
    this.s.fit()
    this.wake()
  }

  nudge(times = 1) {
    clearTimeout(this.again)
    if (times < 1) {
      if (this.nudging) this.back = { x: this.dip, v: 0 }
      this.nudging = null
    } else if (isCalm() || !this.canPull() || this.lines.on || this.hand) return
    else {
      this.back = null
      this.nudging = { left: times, t: 0 }
    }
    this.wake()
  }
}

export const createChart = (): Chart => new StageChart()
