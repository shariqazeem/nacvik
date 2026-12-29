import type { Candle } from '@/lib/markets/types'
import { createChart, type Chart, type ChartEvent, type OnChart } from './chart'
import { isCalm } from './chart/calm'
import { disc, remeasure, type Pen } from './chart/paint'
import { clamp, mix, smooth } from './chart/scale'
import { Spring } from './chart/spring'
import { SIZE_MS, type Look, type Size } from './chart/types'
import { along, beginsAt, climbOf, drawnAt, paintClimb, pick, type Climb } from './climb'
import { fitting } from './candles'
import { PHONE, standing, type Free, type Place, type Room, type Standing } from './places'
import { Coil, EDGE, linear, type Rgb } from './ring/coil'
import { Ring, slackOf, type Id, type By, type LoopIn, type RingFrame, type Tie } from './ring/ring'
import type { Points } from './ring/wind'
import { Story } from './story'
import type { At, Moment, Scene, Thing } from './types'
import { beyond, flat } from './wire'

/**
 * The stage: one chart, one dot and one ring behind every page. A page says what it wants to see (its scene), places.ts
 * says where that stands, and everything goes there from where it is.
 *
 * Two canvases. One is the page's: candles, lines, wires on their way, and the dot. The other is a small window that
 * moves with the ring. A wire that crosses from one to the other is the same wire in both.
 *
 * It rests: nothing is painted while nothing moves. No React in here.
 */

/** What the live market gives, for a page that didn't bring its own candles. */
export type Live = { market: string; tf: Size; candles: Candle[] | null; older: string | null }

const NOBODY: Free = { top: null, over: null, under: null, beside: null }
/** The home's story waits this long for its candles, in milliseconds. After that the ring is simply there. */
const PATIENCE = 2500
const PICTURES: Place[] = ['agent', 'share', 'rise']

export class Engine {
  readonly chart: Chart = createChart()
  readonly ring = new Ring()
  scene: Scene | null = null
  /** Where things are on the frame just painted. */
  at: At

  // ---- the page ----
  private root: HTMLElement | null = null
  private page: HTMLCanvasElement | null = null
  private window: HTMLCanvasElement | null = null
  private g: CanvasRenderingContext2D | null = null
  private coil: Coil | null = null
  private W = 0
  private H = 0
  private dpr = 1
  private phone = false
  private look: Look = { paper: '#FFFFFF', ink: '#0B0B0C', grey: '#62626A', faint: '#C9C9CF', line: '#E6E6EA', agent: '#D21DBE', up: '#12805A', down: '#C8401C', colour: false, font: 'sans-serif' }
  private colours: { ink: Rgb; agent: Rgb; quiet: Rgb } = { ink: [0, 0, 0], agent: [0, 0, 0], quiet: [0, 0, 0] }
  private free: Free = NOBODY
  private step = false
  private live: Live | null = null
  private priced: { market: string; price: number | null } | null = null
  /** Set by the page: measures its words again (words.ts). */
  words: (() => void) | null = null

  // ---- one frame after another ----
  private raf = 0
  private last = 0
  private touched = 0
  /** A slow frame never moves things further than this many seconds. */
  longest = 0.05
  frames = 0
  private stale = true
  private jump = true
  private readonly fns = new Set<(at: At) => void>()

  // ---- where things are ----
  private l: Standing | null = null
  private readonly rx = new Spring(0, 6.5, 0.05)
  private readonly ry = new Spring(0, 6.5, 0.05)
  private readonly rR = new Spring(0, 6.5, 0.05)
  private readonly rA = new Spring(0, 6.5, 0.002)
  /** How much of the chart is there. */
  private readonly cA = new Spring(0, 6.5, 0.002)
  /** How far the dot still is from where it belongs, its size, and how much of it is there. */
  private readonly ox = new Spring(0, 8.4, 0.05)
  private readonly oy = new Spring(0, 8.4, 0.05)
  private readonly yr = new Spring(0, 8.4, 0.05)
  private readonly ya = new Spring(0, 9.5, 0.002)
  /** How much of the climb is drawn. */
  private readonly ck = new Spring(0, 4, 0.001)
  private readonly glides = [this.rx, this.ry, this.rR, this.rA, this.cA, this.ox, this.oy, this.yr, this.ya, this.ck]

  // ---- the dot ----
  private you: { at: Standing['dot']['at'] | 'ring'; x: number; y: number; r: number; a: number } = { at: 'none', x: 0, y: 0, r: 0, a: 0 }
  /** It's drawn with the ring, which is all round it. */
  private near = false
  private strung = false
  /** On its way along the climb: 0 is where it starts, 1 the middle of the ring. */
  private roll: number | null = null
  private rolling: { from: number; to: number; t0: number; ms: number } | null = null
  /** A yes is being held: how much of its wire has come out of the ring. */
  private yes: number | null = null

  // ---- what's on the page ----
  private climb: Climb | null = null
  private climbed: Scene['climb'] = null
  private thing: { t: Thing; a: number; k: number; room?: Room } | null = null
  private leaving: { t: Thing; a: number; k: number; t0: number; room?: Room } | null = null
  private story: Story | null = null
  private told = false
  /** Its story can't begin before its candles are here. Since when it waits for them, and no longer than this. */
  private waits: number | null = null
  /** Where the page's own clock stands, while it runs. */
  private ran: Moment | null = null
  private far: RingFrame['far'] = []
  private sinceRing = 0

  constructor() {
    this.at = this.now()
    this.chart.on(e => {
      if (e.what === 'wake') return this.wake()
      this.scene?.on?.(e)
      if (e.what === 'line') this.scene?.onLine?.(e.phase, e.part, e.price)
      for (const fn of this.hears) fn(e)
    })
  }
  private readonly hears = new Set<(e: ChartEvent) => void>()
  /** What the chart tells, for the stage's own parts. */
  hear(fn: (e: ChartEvent) => void) {
    this.hears.add(fn)
    return () => void this.hears.delete(fn)
  }

  // ================================================================ on the page

  mount(root: HTMLElement, page: HTMLCanvasElement, window_: HTMLCanvasElement): () => void {
    Object.assign(this, { root, page, window: window_, g: page.getContext('2d') })
    this.coil = coilOf(window_, () => this.wake())
    const off = new AbortController()
    const { signal } = off
    const colours = () => this.takeColours()
    const night = new MutationObserver(colours)
    night.observe(document.documentElement, { attributes: true, attributeFilter: ['data-night'] })
    const size = new ResizeObserver(() => this.size())
    size.observe(root)
    // Someone's here: the ring turns for a while.
    const here = () => this.touch()
    for (const e of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(e, here, { signal, passive: true })
    document.addEventListener('visibilitychange', () => !document.hidden && this.touch(), { signal })
    // The page's font can come after the first picture.
    document.fonts?.ready.then(() => {
      if (signal.aborted) return
      remeasure()
      this.wake()
    })
    colours()
    // A new canvas has a size of its own, also when the window's hasn't changed since the last one.
    this.W = this.H = 0
    this.size()
    this.jump = true
    this.touch()
    return () => {
      off.abort()
      night.disconnect()
      size.disconnect()
      cancelAnimationFrame(this.raf)
      this.raf = 0
      this.root = this.page = this.window = this.g = null
    }
  }
  private size() {
    const { root, page } = this
    if (!root || !page) return
    const W = root.clientWidth
    const H = root.clientHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (!W || !H || (W === this.W && H === this.H && dpr === this.dpr)) return
    Object.assign(this, { W, H, dpr, phone: W < PHONE })
    page.width = Math.round(W * dpr)
    page.height = Math.round(H * dpr)
    page.style.width = `${W}px`
    page.style.height = `${H}px`
    this.jump = this.stale = true
    // The canvas is empty now: this can't wait for the next frame.
    if (this.last) this.tick(performance.now())
    else this.wake()
  }
  private takeColours() {
    if (!this.root) return
    const s = getComputedStyle(this.root)
    const c = (name: string) => s.getPropertyValue(name).trim()
    const look: Look = { ...this.look, paper: c('--paper'), ink: c('--ink'), grey: c('--grey'), faint: c('--faint'), line: c('--line'), agent: c('--agent'), up: c('--up'), down: c('--down'), font: s.fontFamily }
    if (!look.ink) return
    this.look = look
    this.colours = { ink: linear(look.ink), agent: linear(look.agent), quiet: linear(look.line) }
    this.chart.look(look)
    this.wake()
  }
  /** Red and green candles, or hollow and solid ones. */
  coloured(on: boolean) {
    this.look = { ...this.look, colour: on }
    this.chart.look(this.look)
  }
  private get night() {
    return this.colours.ink[0] > 0.4
  }

  // ================================================================ what it's asked for

  private again() {
    this.stale = true
    this.wake()
  }
  /** The page's scene, on every render of it. */
  show(scene: Scene | null) {
    this.scene = scene
    this.words?.()
    this.again()
  }
  /** What the page's words leave free, measured from the top of the stage. */
  leave(free: Free) {
    const was = this.free
    if (free.top === was.top && free.over === was.over && free.under === was.under && free.beside === was.beside) return
    this.free = free
    this.again()
  }
  /** There's one thing to do in the column, over the page's words. */
  stepping(on: boolean) {
    if (on === this.step) return
    this.step = on
    this.again()
  }
  /** The step's words are where the page's own were, and the ring is small above them. */
  private get beside() {
    return this.step && !this.scene?.alone
  }
  /** The market's own candles and price, when the page didn't bring them. */
  feed(live: Live) {
    this.live = live
    this.again()
  }
  price(market: string, price: number | null) {
    if (this.priced?.market === market && this.priced.price === price) return
    this.priced = { market, price }
    this.again()
  }
  /** Calls back after every frame. Returns what stops it. */
  follow = (fn: (at: At) => void) => {
    this.fns.add(fn)
    if (this.frames) fn(this.at)
    return () => void this.fns.delete(fn)
  }

  /** A trade leaves the page and winds into the ring: from where it lies on the chart, or else from the dot. */
  fly(l: LoopIn, { trade, ms, wait, land }: { trade?: OnChart; ms?: number; wait?: number; land?: () => void } = {}) {
    const from = (): Points | null => {
      const way = trade && this.cA.x > 0.05 ? this.chart.way(trade) : null
      return way?.length ? way : [[this.you.x, this.you.y], [this.you.x, this.you.y]]
    }
    this.ring.fly(l, from, performance.now(), { ms, wait, land: () => (land?.(), this.wake()) })
    this.touch()
  }
  /** Unlock is being held: you go up its climb and into the ring. `k`: how far, 0 to 1. At 0 you let go, and come back. */
  hold = (k: number) => {
    if (!this.climb) return
    if (k <= 0) {
      if (this.roll != null) this.send(0, 700 * this.roll + 200)
      return
    }
    this.rolling = null
    this.roll = k < 0.86 ? 0.86 * Math.pow(k / 0.86, 1.35) : k
    if (this.scene?.ring) this.ring.loose.go(slackOf(this.scene.ring) * (1 - smooth(k)))
    this.ring.kick = Math.max(this.ring.kick, k * 0.8)
    this.touch()
  }
  /** The same by itself, for whoever watches how it goes: up its climb and into the ring. Then the page says you're `inside`. */
  climbIn = (ms: number) => {
    if (!this.climb) return
    this.roll = this.roll ?? 0
    if (this.scene?.ring) this.ring.loose.go(0)
    this.send(1, ms)
  }
  /** A yes is being held: the wire of the trade comes out of the ring to where it will start. */
  reach = (k: number) => {
    this.yes = k > 0 ? k : null
    this.touch()
  }
  /** Back to now, at its own size. */
  fit = () => this.chart.fit()
  /** The dot dips and springs back, to show what it does. */
  nudge = (times?: number) => this.chart.nudge(times)

  private send(to: number, ms: number) {
    this.rolling = { from: this.roll ?? 0, to, t0: performance.now(), ms: isCalm() ? 1 : ms }
    this.wake()
  }

  // ================================================================ frames

  wake = () => {
    if (this.raf || !this.g) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }
  touch() {
    this.touched = performance.now()
    this.wake()
  }
  private tick = (t: number) => {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (!this.g) return
    // A frame's own time, unless it's running late.
    const now = Math.max(t, performance.now() - 30)
    const dt = Math.min(this.longest, Math.max(0, (now - this.last) / 1000))
    this.last = now
    this.frames++
    const runs = this.run(now)
    if (this.stale) this.settle(now)
    else if (runs && this.scene && this.l?.chart.on) this.give(this.scene, this.l)
    let busy = this.tell(now) || runs
    if (this.travel(now)) busy = true
    for (const s of this.glides) if (s.step(dt)) busy = true
    if (this.ring.step(dt)) busy = true
    if (this.paint(dt, now)) busy = true
    this.at = this.now()
    for (const fn of [...this.fns]) fn(this.at)
    if (busy && !this.raf) this.raf = requestAnimationFrame(this.tick)
  }
  private now(): At {
    const { l, you, rx, ry, rR, rA, shown } = this
    const { E, C, colX, foot, act, room } = l ?? { E: 48, C: 400, colX: 0, foot: 0, act: 0, room: { x: 0, w: 0, y0: 0, y1: 0 } }
    return {
      ...{ W: this.W, H: this.H, phone: this.phone, E, C, colX, foot, act, room },
      dot: { x: shown?.dot?.x ?? you.x, y: shown?.dot?.y ?? you.y, r: you.r, a: you.a, price: this.priceY() },
      ring: { x: shown?.x ?? rx.x, y: shown?.y ?? ry.x, R: shown?.R ?? rR.x, out: this.out, a: rA.x },
      chart: this.chart.ends(),
      climb: this.climb,
      place: this.scene?.place ?? null,
      running: this.story != null,
      told: this.story?.told ?? (this.waits != null ? [0, 0] : null),
      going: this.roll != null && this.roll > 0.02,
      x: ms => this.chart.x(ms),
      y: price => this.chart.y(price),
    }
  }
  private out = 0
  /** Where the ring's picture stands, and the dot when it's in it. A device that needs longer than a frame for that picture
   *  is a moment behind, and the words that belong to them wait with it. */
  private shown: { x: number; y: number; R: number; dot: { x: number; y: number } | null } | null = null

  // ================================================================ where everything belongs

  /** Send everything to where the page wants it. */
  private settle(now: number) {
    const { scene: s, phone, W, H } = this
    if (!W || !H) return
    this.stale = false
    const quick = this.jump || isCalm()
    this.jump = false
    const go = (q: Spring, x: number) => (quick ? q.set(x) : q.go(x))

    const ring = s?.ring ?? null
    this.takeRing(s, now, quick)
    const slack = this.story ? slackOf(this.story.ring) : ring ? slackOf(ring) : 0
    const l = (this.l = standing(s?.place ?? 'corner', { W, H, phone, slack, free: this.free, over: s?.over, tone: s?.tone, step: this.beside, inside: s?.inside }))

    // The ring. What it does while there's none of it to see needn't be seen. One that leaves fades where it is, and soon:
    // a page without it has its own words there.
    const arrives = this.rA.x < 0.01 && !!ring
    const goRing = (q: Spring, x: number) => (quick || arrives ? q.set(x) : q.go(ring ? x : q.x))
    goRing(this.rx, l.ring.x)
    goRing(this.rR, l.ring.R)
    if (!l.ring.ride && !l.ring.stay) goRing(this.ry, l.ring.y)
    if (quick || arrives) this.snap = true
    this.rA.w = ring ? 6.5 : 16
    go(this.rA, ring ? 1 : 0)

    // The chart.
    const on = l.chart.on && !!s?.market
    if (on) {
      const { box, quiet, tone, now: at } = l.chart
      const { step } = this.give(s!, l)
      this.chart.place(box, { quiet, tone, step, room: box.x + box.w - at, dot: l.dot.at === 'price' ? l.dot.r : 0, edge: l.E, below: this.free.beside, instant: quick || this.cA.x < 0.01 })
    }
    this.cA.w = on ? 6.5 : 13
    go(this.cA, on ? 1 : 0)

    // The climb, and the page's own picture.
    const climbs = !!s?.climb && PICTURES.includes(s.place) && !l.flat
    // It's drawn in front of you, and out of the way at once. So is a chart that goes.
    this.ck.w = climbs ? 4.4 : 16
    if (climbs) {
      this.climbed = s!.climb
      this.climb = climbOf(this.climbed!, l.room, phone)
      if (this.ck.to === 0) quick ? this.ck.set(1) : this.ck.go(1)
    } else go(this.ck, 0)
    this.take(s?.thing ?? null, now, quick)

    this.takeDot(s, l, quick)
    this.ring.look(s?.lit ?? this.pointed)
  }
  private snap = false

  private takeRing(s: Scene | null, now: number, quick: boolean) {
    const next = s?.ring ?? null
    if (this.story && (s?.place !== 'first' || next?.key !== this.story.ring.key)) this.end(now)
    if (this.story) return void (this.story.ring = next!)
    if (!next) return void (quick && this.ring.wear(null, now, true))
    if (s!.story && (!this.told || s!.story === 'again') && !isCalm() && s!.place === 'first' && next.loops.length && (this.ring.key !== next.key || this.waits != null)) {
      const { tf, candles, price } = this.candlesOf(s!)
      if (candles?.length) {
        this.told = true
        this.waits = null
        this.story = new Story(next, candles, SIZE_MS[tf], price ?? candles[candles.length - 1].c, now, this.phone)
      } else if (this.waits == null) {
        this.waits = now
        setTimeout(() => this.again(), PATIENCE + 50)
      }
      if (this.story || (this.waits != null && now - this.waits < PATIENCE)) {
        this.ring.bare(next)
        this.ring.loose.set(1)
        return
      }
    }
    this.waits = null
    // It isn't seen until it has something to show, so its first winding is one. One that comes while you're looking leaves
    // from its place on the climb.
    const climbs = !!s!.climb && PICTURES.includes(s!.place)
    const from = (id: Id) => (): Points | null => {
      const q = this.climb?.all.find(q => q.id === id)
      return q ? [[q.x, q.y], [q.x + 1, q.y]] : null
    }
    this.ring.wear(next, now, quick, climbs ? from : null)
  }
  /** Everything is where the story ends: it's over, or someone doesn't wait for it. */
  private end(now: number) {
    const t = this.story
    if (!t) return
    for (const [l, lane] of t.rest()) this.ring.add(l, lane, now, 500)
    this.ring.loose.go(slackOf(t.ring))
    if (!t.done(now) && this.you.at === 'price') {
      // The dot goes the rest of the way by itself.
      const { x, y } = this.you
      this.story = null
      if (this.scene && this.l) this.give(this.scene, this.l)
      const to = this.belongs()
      this.ox.x += x - to.x
      this.oy.x += y - to.y
    }
    this.story = null
    this.stale = true
  }

  /** What the chart gets, and how wide a candle is. */
  private give(s: Scene, l: Standing): { step: number | null } {
    const { market, ...rest } = s
    if (!market) return { step: l.chart.step }
    let { tf, candles, price, older } = this.candlesOf(s)
    let { step } = l.chart
    let at = this.ran?.at ?? s.at ?? null
    if (this.ran?.prices) rest.prices = this.ran.prices
    if (s.since != null && !this.phone && candles?.length) {
      const f = fitting(candles, SIZE_MS[tf], s.since, l.chart.now - l.chart.box.x - l.dot.r - 7)
      ;({ tf, candles, step } = f)
    }
    const t = this.story
    if (t?.slides) {
      at = t.at
      candles = t.cut
      price = t.price
      rest.prices = t.prices
    }
    this.chart.set({
      market: market.id,
      tf,
      candles,
      price,
      said: t?.slides ? null : (this.ran?.said ?? s.price),
      at,
      window: rest.window,
      prices: rest.prices,
      trade: rest.trade,
      others: rest.others,
      levels: rest.levels,
      marks: rest.marks,
      chosen: rest.chosen,
      bands: rest.bands,
      tool: rest.tool,
      tol: rest.tol,
      pull: rest.pull,
      aim: rest.aim,
      catch: rest.catch,
      older: rest.older ?? older,
      studies: rest.studies,
      quarters: rest.quarters,
      reach: rest.reach,
      rows: rest.rows,
    })
    return { step }
  }
  /** The page's own candles, or else the market's. */
  private candlesOf(s: Scene): { tf: Size; candles: Candle[] | null; price: number | null; older: string | null } {
    const tf = s.tf ?? '1h'
    if (this.ran) return { tf, price: this.ran.price, candles: this.ran.candles, older: null }
    const live = this.live?.market === s.market?.id && this.live?.tf === tf ? this.live : null
    return { tf, price: this.liveOf(s), ...(s.candles !== undefined ? { candles: s.candles ?? null, older: null } : { candles: live?.candles ?? null, older: live?.older ?? null }) }
  }

  private takeDot(s: Scene | null, l: Standing, quick: boolean) {
    const { you } = this
    const at = !s ? 'none' : s.inside ? 'ring' : l.dot.at
    const was = you.at
    if (at !== was) {
      // You've just been let in, all the way up the climb: you're there already.
      const there = at === 'ring' && this.roll != null && this.roll > 0.98
      const { x, y } = you
      you.at = at
      if (was === 'ring' && at === 'start' && this.climb && !quick) {
        // Taken back: out of the ring, down its record to where you stand.
        this.roll = 1
        this.send(0, 1100)
      } else if (at === 'ring' || at === 'price') {
        this.roll = null
        this.rolling = null
      }
      if (there) {
        this.ring.kick = 2.2
        this.yr.set(you.r)
      }
      const goes = !quick && was !== 'none' && at !== 'none' && !there
      if (!goes) {
        this.ox.set(0)
        this.oy.set(0)
      }
      this.leaves = goes ? { x, y } : null
      if (was === 'none') this.yr.set(l.dot.r)
    }
    const r = at === 'ring' ? this.rR.to * 0.46 : at === 'none' ? this.yr.to : l.dot.r
    if (quick) {
      this.yr.set(r)
      this.ya.set(at === 'none' ? 0 : 1)
    } else {
      this.yr.go(r)
      this.ya.go(at === 'none' ? 0 : 1)
    }
  }

  /** The page's own picture: the last one leaves as this one is drawn. */
  private take(t: Thing | null, now: number, quick: boolean) {
    const was = this.thing
    if (was && t && was.t.key === t.key) return void (was.t = t)
    this.leaving = was && !quick ? { ...was, t0: now } : null
    this.thing = t && { t, a: quick ? 1 : 0, k: quick ? 1 : 0 }
  }

  // ================================================================ by itself

  /** The page's own clock, one frame on. */
  private run(now: number): boolean {
    const was = this.ran
    this.ran = this.scene?.run?.(now) ?? null
    // It has stopped: what the page says holds again.
    if (was && !this.ran) this.stale = true
    return this.ran != null
  }
  private tell(now: number): boolean {
    const t = this.story
    if (!t) return false
    if (!t.step(now)) return true
    const { scene: s, l } = this
    if (s && l && t.slides) this.give(s, l)
    this.ring.loose.go(mix(1, slackOf(t.ring), t.tight))
    for (const [q, lane] of t.due()) {
      if (q.by === 'agent') this.ring.add(q, lane, now, 620)
      else this.ring.fly(q, [[this.you.x, this.you.y], [this.you.x, this.you.y]], now, { ms: 1250, lane }) // it leaves from where you were
    }
    if (t.done(now)) this.end(now)
    return true
  }
  private travel(now: number): boolean {
    const r = this.rolling
    if (!r) return false
    const p = clamp((now - r.t0) / r.ms)
    this.roll = mix(r.from, r.to, smooth(p))
    if (p < 1) return true
    this.rolling = null
    if (r.to === 0) {
      this.roll = null
      if (this.scene?.ring) this.ring.loose.go(slackOf(this.scene.ring))
    }
    return true
  }

  // ================================================================ painting

  /** The page's price, or else the market's. */
  private liveOf(s: Scene | null): number | null {
    if (this.ran) return this.ran.price
    if (s?.price !== undefined) return s.price
    return s?.market && this.priced?.market === s.market.id ? this.priced.price : null
  }
  /** How high the live price is, or will be once the chart has settled. */
  private priceY(settled = false): number {
    const { l, scene: s, story: t } = this
    const price = t ? t.price : this.liveOf(s)
    // While the home tells its story, the ring waits where you'll stand at the end of it.
    const y = price == null ? NaN : settled ? (t ? this.chart.restAt(t.now, t.slides ? t.cs : undefined) : this.chart.rest(price)) : this.chart.y(price)
    const box = l?.chart.box
    // Before the first candles there's no height for any price.
    return Number.isFinite(y) && box && y > box.y - box.h && y < box.y + box.h * 2 ? y : this.chart.dot().y || this.H * 0.4
  }
  /** Where the dot belongs now. */
  private belongs(): { x: number; y: number } {
    const { climb, story: t } = this
    const ring = { x: this.rx.x, y: this.ry.x, R: this.rR.x }
    if (this.roll != null && climb) return along(climb, this.roll, ring)
    switch (this.you.at) {
      case 'ring':
        return ring
      case 'start':
        return climb?.start ?? (this.l ? beginsAt(this.l.room, this.phone) : { x: 0, y: this.H * 0.7 })
      case 'end':
        return this.thing?.t.dot?.() ?? { x: this.you.x, y: this.you.y }
      case 'price':
        if (t && !t.slides) return { x: this.chart.x(t.at) + this.yr.x + 7, y: this.chart.y(t.price) }
        return this.chart.dot()
      default:
        return { x: this.you.x, y: this.you.y }
    }
  }
  /** Where the dot stood when it was sent somewhere else. */
  private leaves: { x: number; y: number } | null = null
  private placeDot() {
    const { you } = this
    const { x, y } = this.belongs()
    if (this.leaves) {
      this.ox.x = this.leaves.x - x
      this.oy.x = this.leaves.y - y
      this.ox.go(0)
      this.oy.go(0)
      // A chart that hasn't been painted since still says where its price was on another page.
      if (you.at !== 'price' || !this.cA.to || this.cA.x > 0.004) this.leaves = null
    }
    Object.assign(you, { x: x + this.ox.x, y: y + this.oy.x, r: this.yr.x, a: this.ya.x * (you.at === 'price' && !this.story ? this.chart.dot().a : 1) })
    if (this.roll != null) you.r = mix(this.yr.x, this.rR.x * 0.46, smooth((this.roll - 0.86) / 0.14))
  }

  private paint(dt: number, now: number): boolean {
    const { g, l, W, H, dpr, scene: s } = this
    if (!g || !l) return false
    let busy = false
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    const p: Pen = { g, dpr, look: this.look, phone: this.phone }

    const a = this.cA.x
    this.chart.seen(a, this.cA.to === 1)
    if (a > 0.004) {
      const t = this.story && !this.story.slides ? this.story : null
      g.save()
      if (t) {
        // Only what has happened yet.
        g.beginPath()
        g.rect(0, 0, Math.max(0, this.chart.x(t.at) + this.yr.x * 0.6 + 7), H)
        g.clip()
      }
      // A price on the scale steps aside where the ring's own wire runs over it.
      this.chart.over(this.rA.x < 0.01 ? [] : this.far.map(w => w.wire.pts))
      if (this.chart.paint(g, now)) busy = true
      g.restore()
      if (a < 0.996) {
        // The chart is all there is so far: this takes it down to as much as there should be.
        g.save()
        g.globalCompositeOperation = 'destination-out'
        g.globalAlpha = 1 - a
        g.fillRect(0, 0, W, H)
        g.restore()
      }
    }

    if (this.climb && this.ck.x > 0.004) {
      const lit = s?.lit ?? this.pointed
      paintClimb(p, this.climb, { a: Math.min(1, this.ck.x * 5) * (this.ck.to ? 1 : this.ck.x), k: this.ck.x, lit: lit && (id => lit(id, 'agent') || lit(id, 'you')) })
    } else if (this.ck.to === 0) this.climb = null

    if (this.paintThing(p, dt, now)) busy = true

    // The ring stands at the height of the price, or as high as what winds into it.
    const { ride, stay } = l.ring
    if (this.ring.key && !this.beside) {
      if (ride) this.ry.go(clamp(this.priceY(true), ...ride))
      else if (stay) this.ry.go(clamp((PICTURES.includes(s?.place ?? 'corner') ? this.climb?.height : this.thing?.t.height?.()) ?? l.ring.y, ...stay))
      if (this.snap) this.ry.set(this.ry.to)
    }
    this.snap = false
    if (!this.ry.still) busy = true

    this.placeDot()
    if (!this.ox.still || !this.oy.still) busy = true
    this.tieUp()
    if (this.paintRing(p, dt, now)) busy = true
    // With nothing on it, the canvas isn't there at all: a slow device can't go on showing its last picture behind a page of words.
    const bare = a <= 0.004 && !this.climb && !this.thing && !this.leaving && this.you.a <= 0.004 && this.rA.x < 0.01
    if (this.page) this.page.style.visibility = bare ? 'hidden' : ''
    return busy
  }

  private paintThing(p: Pen, dt: number, now: number): boolean {
    let busy = false
    const { leaving: q, thing: t, l } = this
    if (q) {
      const a = q.a * (1 - (now - q.t0) / 180)
      if (a > 0) {
        // Where it was: the next page's room isn't its own.
        q.t.paint(p, { room: q.room ?? l!.room, a, k: q.k, dt: 0, now })
        busy = true
      } else this.leaving = null
    }
    if (!t) return busy
    if (t.a < 1 || t.k < 1) {
      t.a = Math.min(1, t.a + dt / 0.25)
      t.k = Math.min(1, t.k + dt / (t.t.s ?? 1.1))
      busy = true
    }
    t.room = l!.room
    return t.t.paint(p, { room: l!.room, a: smooth(t.a), k: t.k, dt, now }) || busy
  }

  /** What the ring's loose end is tied to. */
  private tieUp() {
    this.ring.tie(this.wire(), this.fresh)
    this.fresh = false
    if (this.yes != null) this.ring.drawn.set(this.yes)
  }
  private fresh = true
  private wire(): Tie | null {
    const { scene: s, you } = this
    if (!s?.ring || (this.beside && s.place !== 'first')) return null
    /** On a page with no room for the chart there's no dot to tie it to. */
    const dot = this.l?.dot.at !== 'none'
    if (this.yes != null) return dot ? { key: 'yes', by: 'agent', out: true, dot: true, line: () => [[you.x - you.r - 12, you.y], [you.x, you.y]] } : null
    const tied = s.tie !== undefined ? s.tie : s.place === 'first' ? (s.trade ? null : 'dot') : PICTURES.includes(s.place) ? 'climb' : s.place === 'trade' ? this.itsOpen(s) : null
    if (!tied) {
      const { t } = this.thing ?? {}
      return t?.tail ? { key: `thing ${t.key}`, by: 'you', line: () => t.tail?.() ?? null } : null
    }
    if (tied === 'dot') return this.story || this.waits != null || !dot ? null : { key: 'dot', by: 'you', dot: true, line: () => [[you.x - you.r * 0.6, you.y], [you.x, you.y]] }
    if (tied === 'climb') {
      if (this.ring.flying) return null
      const c = this.climb
      const last = c?.all.filter(q => q.id != null).slice(-1)[0]
      // Its practice is drawn first, and then winds in.
      if (!c || !last || this.ck.x < drawnAt(c)) return null
      const steps = c.all.filter(q => q.id != null).slice(-2)
      return { key: `climb ${last.by} ${last.id}`, by: last.by, id: last.id!, w: 7, line: () => [[steps[0].x, steps[0].y], [c.last.x, c.last.y]] }
    }
    // A trade of yours is tied once it has landed. Its own comes out of the ring.
    if (this.ring.flying) return null
    const { trade, id } = tied
    const out = trade.kind !== 'past'
    return { key: `trade ${trade.id ?? `${trade.by} ${trade.openedAt}`}`, by: trade.by, id, out, chart: true, line: () => this.chart.way(trade) }
  }
  /** Its own open trade on this market, unless you're setting one up. */
  private itsOpen(s: Scene): { trade: OnChart; id?: Id } | null {
    if (s.trade && s.trade.kind !== 'open') return null
    const trade = [s.trade, ...(s.others ?? [])].find(t => t?.kind === 'open' && t.by === 'agent')
    return trade ? { trade } : null
  }

  private paintRing(p: Pen, dt: number, now: number): boolean {
    const { coil, window: canvas, you } = this
    const a = this.rA.x
    if (canvas) canvas.style.visibility = a < 0.01 ? 'hidden' : ''
    if (a < 0.01) {
      this.near = this.strung = false
      this.shown = null
      this.paintDot(p)
      return false
    }
    this.sinceRing += dt
    const cut = coil?.ok ? coil.inner : null
    if (coil?.ok && !coil.ready()) {
      // The ring's last picture isn't finished: it stays up, and so does this canvas's half of its wires.
      for (const w of this.far) beyond(p, w, this.at.ring, cut, this.night)
      if (!this.near) this.paintDot(p)
      return true
    }
    this.shown = { x: this.rx.x, y: this.ry.x, R: this.rR.x, dot: null }
    const f = this.ring.frame(
      {
        ...{ x: this.rx.x, y: this.ry.x, R: this.rR.x, a, phone: this.phone, chart: this.cA.x, touched: this.touched, colours: this.colours },
        dot: you.at === 'price' && you.a > 0.5 ? you : null,
      },
      this.sinceRing,
      now,
    )
    this.sinceRing = 0
    this.far = f.far
    this.strung = f.strung
    this.out = f.at.out
    const { R, thick } = f.at
    if (!coil?.ok) {
      // It can't be drawn in the round here.
      this.near = false
      flat(p, f, this.night)
      this.paintDot(p)
      return f.busy
    }
    coil.window(f.at.x, f.at.y, f.at.reach + 26 + 44 * clamp(R / 150, 0.22, 1), this.dpr, !f.busy && this.rR.still)
    const inner = coil.inner
    for (const w of f.far) beyond(p, w, f.at, inner, this.night)

    // You: on the page's canvas, until you're at the ring.
    const within = (by: number) => you.x > inner.x - by && you.x < inner.x + inner.w + by && you.y > inner.y - by && you.y < inner.y + inner.h + by
    this.near = within(0)
    if (this.near) this.shown.dot = { x: you.x, y: you.y }
    else this.paintDot(p)
    const inside = Math.hypot(you.x - f.at.x, (you.y - f.at.y) / Math.cos(f.at.tilt)) / Math.max(1, R)
    // In the ring you lie among its strands. Off it nothing runs over you, not even the thread that goes through you, also
    // where only its canvas lies over yours.
    const puck = you.a > 0.01 && within(EDGE + you.r) ? { x: you.x, y: you.y, z: mix(-thick * 0.6 + you.r * 0.19, thick + you.r * 0.4, smooth((inside - 0.25) / 0.5)), r: you.r, tilt: this.near ? f.at.tilt : 0, a: you.a, over: !this.near || inside > 1, cut: !this.near } : null
    coil.draw(f.wires, puck, {
      ...{ shadow: (this.night ? 0.5 : 0.17) * a, dx: 0.3, dy: 0.85, ground: -thick - R * 0.03, soft: clamp(R / 190, 0.2, 1.1) },
      ...{ puck: this.colours.ink, paper: [f.at.y, Math.tan(f.at.tilt), R * 1.4], detail: R < 30 ? 'small' : f.wires.length < 16 ? 'full' : 'ring' },
    })
    return f.busy
  }

  private paintDot(p: Pen) {
    const { you, scene: s, look } = this
    if (you.a < 0.01) return
    // A wire that runs into you isn't cut off just before it.
    const strung = this.strung || you.at === 'end' || (you.at === 'price' && (s?.place === 'after' || s?.trade?.kind === 'open' || !!s?.others?.length))
    if (!strung) disc(p, you.x, you.y, you.r + 4, look.paper, you.a)
    disc(p, you.x, you.y, you.r, look.ink, you.a)
  }

  // ================================================================ pointing at it

  private pointed: ((id: Id, by: By) => boolean) | null = null
  /** What a loop of the ring or a step of the climb under a point is, and it keeps its colour while the rest goes pale. null: nothing is pointed at. */
  point(x: number | null, y = 0): { id: Id; by: By; x: number; y: number } | null {
    const step = x != null && this.climb && this.ck.x > 0.9 && this.roll == null ? pick(this.climb, x, y) : null
    const on = x == null ? null : step ? { id: step.id!, by: step.by, x: step.x, y: step.y } : this.rR.x > 40 && Math.hypot(x - this.rx.x, y - this.ry.x) < this.out + 8 ? this.loopAt(x, y) : null
    const was = this.pointed
    this.pointed = on && ((id, by) => id === on.id && by === on.by)
    if (on || was) {
      this.ring.look(this.scene?.lit ?? this.pointed)
      this.wake()
    }
    return on
  }
  private loopAt(x: number, y: number) {
    const l = this.ring.pick(x, y)
    return l && { ...l, x, y }
  }
}

const coils = new WeakMap<HTMLCanvasElement, Coil>()
/** A canvas has one, however often it's mounted. */
function coilOf(canvas: HTMLCanvasElement, again: () => void): Coil {
  const known = coils.get(canvas)
  if (known) return known
  const c = new Coil(canvas, again)
  coils.set(canvas, c)
  return c
}
