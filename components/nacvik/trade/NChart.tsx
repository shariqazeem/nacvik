'use client'

/**
 * The trade chart. The candles are drawn by TradingView's open-source chart library (Lightweight Charts™,
 * Apache-2.0, credited on /risks): smooth to pan, pinch and zoom, a price scale you can drag, a crosshair that
 * reads each candle out. Over the candles, one canvas layer draws what is yours and what is the agent's:
 *   your lines    stop (red, dashed) and take profit (green, dashed), held and dragged by their pills
 *   liquidation   a dotted red line where this leverage closes you out, or a note at the edge it lies past
 *   its levels    at most two, the nearest below and above the price, ringed where price really turned there
 *   its machine   a rail along the top, the head that rides it (the logo's eyes) and the pen it draws with
 * A closed trade's run-back still plays on the old canvas (TradeChart) until What if replaces it.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type {
  AutoscaleInfo,
  CandlestickData,
  IChartApi,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  Logical,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts'
import { TF_MS, type Tf } from '@/lib/markets/types'
import { useCandles } from '@/components/venue/Chart'
import { IDLE, RAISED, type Machine, type MLevel, type MState } from './machine'
import { axisPx, ChartSkeleton, TradeChart, useCovered, type ChartLine, type LineKey, type LiqMark, type Marks, type RunbackView, type YouMark } from './TradeChart'
import { drawHead, halo, HEAD_BOT, HEAD_TOP, markX, pill, RAIL_Y, readPal, TOP_ROOM, type Pal } from '../chart/paint'
import type { Eye } from '../kit/Face'

type Bar = CandlestickData<UTCTimestamp>

/**
 * Start here's picture of its step, drawn under everything else on the live chart: the side a trade earns on, a normal
 * and a rough day around the price (with liquidation, through `liq`), or what the stop puts at risk.
 */
export type StartPic = { k: 'sides'; side: 'long' | 'short' } | { k: 'bands'; normal: number | null; rough: number | null; liq?: LiqMark | null } | { k: 'risk'; stop: number }
type Props = {
  marketId: string
  tf: Tf
  live: number | null
  levels: MLevel[]
  machine: Machine | null
  lines?: ChartLine[]
  you?: YouMark | null
  runback?: RunbackView | null
  onDrag?: (k: LineKey, price: number) => void
  onDragEnd?: (k: LineKey) => void
  fmt: (p: number) => string
  marks?: Marks | null
  liq?: LiqMark | null
  /** Start here's picture of its step. */
  pic?: StartPic | null
  /** A sheet is open over the chart's lower part (the phone's ticket). */
  sheet?: boolean
  className?: string
  /** What its eye says, when the screen knows better than the machine (it is asking you, it is on its own). */
  eye?: Eye
  /** The desk's chart: no rail, head or pen over the candles; a reading ring on the last candle instead. */
  bare?: boolean
  /** Your marks in ink: levels (a dot handle at the right; one that agrees with its level carries both), zones, lines and notes. */
  yours?: YourMark[]
  /** Marking: a touch on the chart (held, then let go) proposes a mark where your finger is. */
  marking?: boolean
  /** Marking: where the touch is now, whether it just went down, and where it went down. */
  onPend?: (at: ChartPoint, phase: 'down' | 'move', from: ChartPoint) => void
  onMoveMark?: (key: string, part: GripPart, at: ChartPoint) => void
  onMoveMarkEnd?: (key: string) => void
  onTapMark?: (key: string) => void
}

/** A level you marked: `both` when it agrees with one of its levels, `pending` while you place it. */
export type YourMark = {
  key: string
  /** A level (the default), a zone (`price` to `price2`), a line (`price` at `t1` through `price2` at `t2`, seconds) or a note (`text` at `price`, `t1`). */
  kind?: 'level' | 'zone' | 'trend' | 'note'
  price: number
  price2?: number | null
  t1?: number | null
  t2?: number | null
  text?: string | null
  both?: boolean
  pending?: boolean
  /** Its level's price, when they agree. */
  on?: number
}
/** A point under a touch: its price, the candle's time (seconds) and, within 10 px of that candle's high or low, the wick's price. */
export type ChartPoint = { price: number; t: number | null; wick: number | null }
/** The part of a mark a handle holds: a level, a zone's low or high edge, a line's first or second point, a note. */
export type GripPart = 'p' | 'lo' | 'hi' | 'a' | 'b' | 'n'
const partsOf = (mk: YourMark): GripPart[] => (mk.kind === 'zone' ? ['hi', 'lo'] : mk.kind === 'trend' ? ['a', 'b'] : mk.kind === 'note' ? ['n'] : ['p'])
/** Where a handle's part is: its price, and its time for the parts that sit on a candle. */
const partAt = (mk: YourMark, part: GripPart): { price: number; t: number | null } =>
  part === 'hi' || part === 'b' ? { price: mk.price2 ?? mk.price, t: part === 'b' ? (mk.t2 ?? null) : null } : { price: mk.price, t: part === 'a' || part === 'n' ? (mk.t1 ?? null) : null }
/** A line's price at a moment (seconds), on and past its two points. */
function lineAt(m: { price: number; price2?: number | null; t1?: number | null; t2?: number | null }, t: number): number | null {
  if (m.price2 == null || m.t1 == null || m.t2 == null || m.t2 === m.t1) return null
  const v = m.price + ((m.price2 - m.price) * (t - m.t1)) / (m.t2 - m.t1)
  return v > 0 ? v : null
}

const sec = (ts: number) => (ts > 1e12 ? Math.floor(ts / 1000) : ts) as UTCTimestamp
/** The index of the candle a moment falls in, or null before the first. */
function barIndex(bs: Bar[], ts: number) {
  const t = sec(ts)
  if (!bs.length || t < bs[0].time) return null
  let lo = 0
  let hi = bs.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (bs[mid].time <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
/** Where the candles' fraction 0 sits, from the left: the machine works in fractions from here to the live candle. */
const L = 8
const PILL_GAP = 25
/** Room over the candles on the desk's chart, where nothing rides along the top. */
const BARE_TOP = 10
const onLine = (lines: ChartLine[], price: number) => lines.some(l => Math.abs(l.price - price) <= price * 1e-6)

/* ------------------------------------------------------------------------------------------------------------ */
/* Ink candles (up hollow, down solid) by default, or red and green, as you choose. Kept on this device.          */

const TONE_KEY = 'nacvik:candles'
export type CandleTone = 'ink' | 'colour'
const toneSubs = new Set<() => void>()
export function setCandleTone(t: CandleTone) {
  try {
    localStorage.setItem(TONE_KEY, t)
  } catch {}
  toneSubs.forEach(f => f())
}
export function useCandleTone(): CandleTone {
  return useSyncExternalStore(
    fn => {
      toneSubs.add(fn)
      window.addEventListener('storage', fn)
      return () => {
        toneSubs.delete(fn)
        window.removeEventListener('storage', fn)
      }
    },
    () => {
      try {
        return localStorage.getItem(TONE_KEY) === 'colour' ? 'colour' : 'ink'
      } catch {
        return 'ink'
      }
    },
    () => 'ink',
  )
}
const candleColours = (p: Pal, tone: CandleTone) =>
  tone === 'ink'
    ? { upColor: p.paper, downColor: p.ink, borderUpColor: p.ink, borderDownColor: p.ink, wickUpColor: p.ink, wickDownColor: p.ink, borderVisible: true }
    : { upColor: p.up, downColor: p.down, borderUpColor: p.up, borderDownColor: p.down, wickUpColor: p.up, wickDownColor: p.down, borderVisible: true }

/** Its levels on or off, so you can read the bare chart with your own eye. Remembered on this device. */
const LEVELS_KEY = 'nacvik:levels'
const levelSubs = new Set<() => void>()
export function setLevelsShown(on: boolean) {
  try {
    localStorage.setItem(LEVELS_KEY, on ? 'on' : 'off')
  } catch {}
  levelSubs.forEach(f => f())
}
export function useLevelsShown(): boolean {
  return useSyncExternalStore(
    fn => {
      levelSubs.add(fn)
      window.addEventListener('storage', fn)
      return () => {
        levelSubs.delete(fn)
        window.removeEventListener('storage', fn)
      }
    },
    () => {
      try {
        return localStorage.getItem(LEVELS_KEY) !== 'off'
      } catch {
        return true
      }
    },
    () => true,
  )
}

/** "Its levels", as a switch: tap to read the chart without them, tap again to bring them back. Zones when you draw zones. */
export function LevelsToggle({ zones = false }: { zones?: boolean }) {
  const on = useLevelsShown()
  return (
    <button
      type="button"
      onClick={() => setLevelsShown(!on)}
      aria-pressed={on}
      title={`${on ? 'Hide' : 'Show'} its ${zones ? 'zones, drawn like yours' : 'levels'}`}
      className="k-chip press"
      data-levels={on ? 'on' : 'off'}
    >
      <i className="k-its" style={on ? undefined : { opacity: 0.35 }} />
      {zones ? 'Its zones' : 'Its levels'}
    </button>
  )
}

/** The switch between the two, for the row above the chart. */
export function CandleToggle() {
  const tone = useCandleTone()
  const ink = tone === 'ink'
  return (
    <button
      type="button"
      onClick={() => setCandleTone(ink ? 'colour' : 'ink')}
      aria-pressed={!ink}
      aria-label={ink ? 'Colour the candles red and green' : 'Draw the candles in ink'}
      title={ink ? 'Red and green candles' : 'Ink candles'}
      className="press w-8 h-8 rounded-full flex items-center justify-center shrink-0"
      data-candle-tone={tone}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <path d="M4.5 1.5v13M11.5 1.5v13" stroke={ink ? 'var(--ink)' : 'currentColor'} strokeWidth="1.3" style={ink ? undefined : { color: 'var(--up)' }} />
        <rect x="2.5" y="4" width="4" height="7" rx="1" fill="var(--paper)" stroke={ink ? 'var(--ink)' : 'var(--up)'} strokeWidth="1.3" />
        <rect x="9.5" y="5" width="4" height="6" rx="1" fill={ink ? 'var(--ink)' : 'var(--down)'} stroke={ink ? 'var(--ink)' : 'var(--down)'} strokeWidth="1.3" />
        {!ink && <path d="M11.5 1.5v13" stroke="var(--down)" strokeWidth="1.3" />}
      </svg>
    </button>
  )
}

/** What its eye shows: the screen's word if it has one, else what the machine is doing. */
export function eyeOf(m: MState, over?: Eye): Eye {
  if (over) return over
  if (m.pen) return 'drawing'
  if (m.busy) return m.verb === 'Notes' ? 'learning' : 'reading'
  return 'watching'
}

/* ------------------------------------------------------------------------------------------------------------ */
/* The canvas layer over the candles.                                                                            */

type Scene = {
  levels: MLevel[]
  lines: ChartLine[]
  liq: LiqMark | null
  pic?: StartPic | null
  you: YouMark | null
  marks: Marks | null
  eye?: Eye
  drag: LineKey | null
  /** Pixels at the bottom of the pane the price area keeps clear of (a sheet, the margin). */
  bottom: number
  atNow: boolean
  small: boolean
  still: boolean
  bare: boolean
  yours: YourMark[]
}

class Ink implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  machine: Machine | null = null
  request: () => void = () => {}
  bars: Bar[] = []
  pal: Pal
  sc: Scene
  /** Where each of your draggable lines sits, in pixels from the pane's top, so its handle can follow it. */
  onLines: (ys: Partial<Record<LineKey, number>>) => void = () => {}
  /** Where each handle of your marks sits (x null: at the right edge), so it can follow its mark. */
  onMarks: (at: Record<string, { x: number | null; y: number }>) => void = () => {}
  private axis: ISeriesPrimitiveAxisView[] = []
  private pane: IPrimitivePaneView

  constructor(pal: Pal, sc: Scene) {
    this.pal = pal
    this.sc = sc
    this.pane = {
      zOrder: () => 'top' as const,
      renderer: () => ({
        draw: target => target.useMediaCoordinateSpace(({ context, mediaSize }) => this.paint(context, mediaSize.width, mediaSize.height)),
      }),
    }
  }
  attached(p: SeriesAttachedParameter<Time>) {
    this.chart = p.chart as IChartApi
    this.series = p.series as ISeriesApi<'Candlestick'>
    this.request = p.requestUpdate
  }
  detached() {
    this.chart = null
    this.series = null
    this.request = () => {}
  }
  paneViews() {
    return [this.pane]
  }
  priceAxisViews() {
    return this.axis
  }
  /** A number on the price axis that a label would half cover is left out, so labels never print over numbers. */
  covers(price: number) {
    const y = this.y(price)
    return y != null && this.axis.some(a => Math.abs(a.coordinate() - y) < 16)
  }
  updateAllViews() {
    this.axis = this.labels()
    // The axis numbers are formatted once per scale: when a label comes or goes, they are formatted again around it.
    const sig = this.axis.map(a => a.text()).join('|')
    if (sig !== this.sig) {
      this.sig = sig
      queueMicrotask(() => this.onLabels())
    }
  }
  private sig = ''
  minMove = 0.0001
  /** Formats the axis numbers again (the chart sets it). */
  onLabels: () => void = () => {}

  /** The price scale keeps your lines in view at now, and its levels when they're near the candles. */
  autoscaleInfo(from: Logical, to: Logical): AutoscaleInfo | null {
    const sc = this.sc
    const n = this.bars.length
    if (sc.drag || !n) return null
    const a = clamp(Math.floor(from), 0, n - 1)
    const b = clamp(Math.ceil(to), 0, n - 1)
    let lo = Infinity
    let hi = -Infinity
    for (let i = a; i <= b; i++) {
      lo = Math.min(lo, this.bars[i].low)
      hi = Math.max(hi, this.bars[i].high)
    }
    if (!Number.isFinite(lo)) return null
    const span = hi - lo || hi * 0.01
    let lo2 = lo
    let hi2 = hi
    if (to >= n - 2) for (const l of sc.lines) ((lo2 = Math.min(lo2, l.price)), (hi2 = Math.max(hi2, l.price)))
    for (const l of sc.levels) if (l.price > lo - span * 0.3 && l.price < hi + span * 0.3) ((lo2 = Math.min(lo2, l.price)), (hi2 = Math.max(hi2, l.price)))
    if (lo2 === lo && hi2 === hi) return null
    return { priceRange: { minValue: lo2, maxValue: hi2 } }
  }

  get m(): MState {
    return this.machine?.s ?? IDLE
  }
  y(p: number) {
    return this.series?.priceToCoordinate(p) ?? null
  }
  /** The live candle's x, kept on screen: the machine's fraction 1. */
  nowX(w: number) {
    const x = this.chart?.timeScale().logicalToCoordinate((this.bars.length - 1) as Logical)
    return clamp(x ?? w - 40, 90, w - 16)
  }
  fxX(fx: number, w: number) {
    return L + fx * (this.nowX(w) - L)
  }
  /** The x of the candle a moment falls in. */
  barX(ts: number) {
    const i = barIndex(this.bars, ts)
    return i == null ? null : (this.chart?.timeScale().logicalToCoordinate(i as Logical) ?? null)
  }
  /** The x of a moment (seconds): between candles too, and before the first or past the live one. */
  xAt(t: number) {
    const bs = this.bars
    const n = bs.length
    if (!n || !this.chart) return null
    const step = n > 1 ? bs[n - 1].time - bs[n - 2].time : 60
    if (!(step > 0)) return null
    let lg: number
    if (t >= bs[n - 1].time) lg = n - 1 + (t - bs[n - 1].time) / step
    else if (t <= bs[0].time) lg = (t - bs[0].time) / step
    else {
      const i = barIndex(bs, t) ?? 0
      lg = i + (t - bs[i].time) / step
    }
    return this.chart.timeScale().logicalToCoordinate(lg as Logical)
  }

  private labels(): ISeriesPrimitiveAxisView[] {
    const p = this.pal
    const sc = this.sc
    const out: ISeriesPrimitiveAxisView[] = []
    const add = (price: number, back: string, text: string) => {
      const yy = this.y(price)
      if (yy == null) return
      out.push({ coordinate: () => yy, text: () => axisPx(price), textColor: () => text, backColor: () => back, visible: () => true, tickVisible: () => false })
    }
    const last = this.bars[this.bars.length - 1]
    if (last) add(last.close, p.ink, p.onInk)
    for (const l of sc.lines) add(l.price, l.its ? p.agent : l.k === 'stop' ? p.down : l.k === 'target' ? p.up : p.ink2, '#FFFFFF')
    for (const l of sc.levels) if ((this.m.drawn[l.key] ?? 0) >= 1 && !onLine(sc.lines, l.price) && !sc.yours.some(y => y.on === l.price)) add(l.price, p.paper, p.agent)
    if (sc.liq) add(sc.liq.price, p.paper, p.down)
    const lastT = this.bars.length ? this.bars[this.bars.length - 1].time : null
    for (const mk of sc.yours) {
      const back = mk.pending ? p.paper : p.ink
      const text = mk.pending ? p.ink : p.onInk
      const kind = mk.kind ?? 'level'
      if (kind === 'level') add(mk.price, back, text)
      else if (kind === 'zone') {
        add(mk.price, back, text)
        if (mk.price2 != null) add(mk.price2, back, text)
      } else if (kind === 'trend' && lastT != null) {
        // A line's price now, where the agent reads it.
        const at = lineAt(mk, lastT)
        if (at != null) add(at, back, text)
      }
    }
    return out
  }

  /** Start here's picture, under the candles' marks: tints and a bracket, never over the price. */
  private picture(c: CanvasRenderingContext2D, w: number, top: number, bot: number, taken: number[]) {
    const p = this.pal
    const pic = this.sc.pic
    const last = this.bars[this.bars.length - 1]
    if (!pic || !last) return
    const now = last.close
    const py = this.y(now)
    if (py == null) return
    const at = (y: number | null, edge: number) => (y == null ? edge : Math.min(bot, Math.max(top, y)))
    const yy = at(py, (top + bot) / 2)
    const pc = (f: number) => `${(f * 100).toFixed(1)}%`
    c.save()
    if (pic.k === 'sides') {
      const up = pic.side === 'long'
      c.globalAlpha = p.night ? 0.13 : 0.075
      c.fillStyle = up ? p.up : p.down
      c.fillRect(0, top, w, yy - top)
      c.fillStyle = up ? p.down : p.up
      c.fillRect(0, yy, w, bot - yy)
      c.restore()
      halo(c, up ? 'Earns above' : 'Loses above', 12, yy - 14, up ? p.up : p.down, p, 12, 700, 'left')
      halo(c, up ? 'Loses below' : 'Earns below', 12, yy + 15, up ? p.down : p.up, p, 12, 700, 'left')
      taken.push(yy - 14, yy + 15)
      return
    }
    if (pic.k === 'bands') {
      if (pic.normal == null || pic.rough == null) {
        c.restore()
        return
      }
      const band = (f: number, alpha: number) => {
        const a = at(this.y(now * (1 + f)), top)
        const b = at(this.y(now * (1 - f)), bot)
        c.globalAlpha = alpha
        c.fillStyle = p.ink
        c.fillRect(0, a, w, b - a)
        return [a, b] as const
      }
      const [ra, rb] = band(pic.rough, p.night ? 0.07 : 0.035)
      const [na, nb] = band(pic.normal, p.night ? 0.1 : 0.06)
      c.globalAlpha = 1
      c.strokeStyle = p.ink3
      c.lineWidth = 1
      c.setLineDash([3, 3])
      for (const y of [na, nb]) {
        c.beginPath()
        c.moveTo(0, y)
        c.lineTo(w, y)
        c.stroke()
      }
      c.restore()
      halo(c, `Normal day ±${pc(pic.normal)}`, 12, na + 12, p.ink2, p, 11.5, 700, 'left')
      taken.push(na + 12)
      // The rough day's edge, where it's on the chart; past it, the whole height is inside one.
      if (ra > top + 4) halo(c, `1 day in 20 ±${pc(pic.rough)}`, 12, ra + 12, p.ink3, p, 11.5, 700, 'left')
      else if (rb < bot - 4) halo(c, `1 day in 20 ±${pc(pic.rough)}`, 12, rb - 12, p.ink3, p, 11.5, 700, 'left')
      // Inside it all: said on the side away from liquidation's arrow.
      else halo(c, `1 day in 20 ±${pc(pic.rough)}: the whole chart`, 12, pic.liq?.side === 'short' ? bot - 14 : top + 12, p.ink3, p, 11.5, 700, 'left')
      return
    }
    // What the stop risks: the band from the price to the stop. The stop's own label carries the dollars.
    const sy = this.y(pic.stop)
    if (sy != null) {
      const a = at(Math.min(yy, sy), top)
      const b = at(Math.max(yy, sy), bot)
      c.globalAlpha = p.night ? 0.16 : 0.09
      c.fillStyle = p.down
      c.fillRect(0, a, w, b - a)
    }
    c.restore()
    void taken
  }

  private paint(c: CanvasRenderingContext2D, w: number, h: number) {
    if (!this.series || !this.chart) return
    const p = this.pal
    const sc = this.sc
    const m = this.m
    const top = sc.bare ? BARE_TOP : TOP_ROOM
    const bot = h - sc.bottom
    // A short price area (a phone with the ticket open) keeps only lines, rings and the axis: no words to pile up.
    const cramped = bot - top < 150
    const handles: Partial<Record<LineKey, number>> = {}
    // Rows already holding words, so its level labels find another.
    const taken: number[] = []
    if (sc.pic) this.picture(c, w, top, bot, taken)

    // Where this leverage closes you out.
    if (sc.liq) {
      const lq = sc.liq
      const ly = this.y(lq.price)
      const long = lq.side === 'long'
      const busy = !!m.ruler?.key?.startsWith('liq:')
      if (ly != null && ly >= top && ly <= bot) {
        c.save()
        c.strokeStyle = p.down
        c.lineWidth = 1.3
        c.lineCap = 'round'
        c.setLineDash([1, 3.2])
        c.beginPath()
        c.moveTo(0, ly)
        c.lineTo(w, ly)
        c.stroke()
        c.restore()
        if (!busy) {
          halo(c, `Liquidation at ${lq.lev}×`, w - 8, long ? ly + 11 : ly - 10, p.down, p, 11.5, 700, 'right')
          taken.push(long ? ly + 11 : ly - 10)
        }
      } else if (!busy && !cramped) {
        // At the edge it lies past, clear of your lines (and of the Now button).
        let ey = long ? bot - 12 - (sc.atNow ? 0 : 44) : top + 10
        const ys = sc.lines.map(l => this.y(l.price)).filter((v): v is NonNullable<typeof v> => v != null).sort((a, b) => (long ? b - a : a - b))
        for (const yy of ys) if (Math.abs(yy - ey) < 15) ey = long ? yy - 16 : yy + 16
        const ax = w - 12
        const words = `${sc.small ? 'Liquidation' : `At ${lq.lev}×, liquidation`} ${axisPx(lq.price)} · ${(lq.dist * 100).toFixed(1)}% ${long ? 'below' : 'above'}`
        halo(c, words, ax - 11, ey, p.down, p, 11.5, 700, 'right')
        taken.push(ey)
        c.save()
        c.strokeStyle = p.down
        c.lineWidth = 1.6
        c.lineCap = 'round'
        c.lineJoin = 'round'
        c.beginPath()
        if (long) {
          c.moveTo(ax, ey - 6)
          c.lineTo(ax, ey + 5)
          c.moveTo(ax - 4, ey + 1)
          c.lineTo(ax, ey + 5)
          c.lineTo(ax + 4, ey + 1)
        } else {
          c.moveTo(ax, ey + 6)
          c.lineTo(ax, ey - 5)
          c.moveTo(ax - 4, ey - 1)
          c.lineTo(ax, ey - 5)
          c.lineTo(ax + 4, ey - 1)
        }
        c.stroke()
        c.restore()
      }
    }

    // Its levels: drawn left to right as its pen passes, a ring wherever price really turned there.
    const yours: number[] = []
    for (const l of sc.lines) {
      const yy = this.y(l.price)
      if (yy != null) yours.push(yy)
    }
    const clash = (ty: number) => yours.some(yy => Math.abs(yy - ty) < 15) || taken.some(yy => Math.abs(yy - ty) < 14)
    const nx = this.nowX(w)
    for (const l of sc.levels) {
      const d = m.drawn[l.key] ?? 0
      if (d <= 0) continue
      const ly = this.y(l.price)
      if (ly == null || ly < top - 6 || ly > bot + 6) continue
      const xe = d >= 1 ? w : this.fxX(d, w)
      c.save()
      c.strokeStyle = p.agent
      // Drawn like yours: a zone your width, its band and edges drawn with the line as its pen passes.
      if (l.half) {
        const ya = this.y(l.price * (1 + l.half))
        const yb = this.y(l.price * (1 - l.half))
        if (ya != null && yb != null) {
          const night = document.documentElement.dataset.night === '1'
          c.fillStyle = p.agent
          c.globalAlpha = 0.07 * (night ? 1.6 : 1)
          c.fillRect(L - 4, Math.min(ya, yb), xe - (L - 4), Math.abs(yb - ya))
          c.globalAlpha = 0.6
          c.lineWidth = 1
          for (const yy of [ya, yb]) {
            c.beginPath()
            c.moveTo(L - 4, Math.round(yy) + 0.5)
            c.lineTo(xe, Math.round(yy) + 0.5)
            c.stroke()
          }
          c.globalAlpha = 1
        }
      }
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(L - 4, ly)
      c.lineTo(xe, ly)
      c.stroke()
      let earlier = 0
      for (const t of l.at) {
        const x = this.barX(t)
        if (x == null || x < 2) earlier++
        if (x == null || x < 2 || x > w - 2) continue
        if ((x - L) / Math.max(1, nx - L) > d + 0.001) continue
        c.beginPath()
        c.arc(x, ly, 3.7, 0, Math.PI * 2)
        c.fillStyle = p.paper
        c.fill()
        c.lineWidth = 1.8
        c.stroke()
      }
      c.restore()
      if (d >= 1 && !onLine(sc.lines, l.price)) {
        const above = l.role === 'resistance'
        const t1 = above ? ly - 10 : ly + 11
        const t2 = above ? ly + 11 : ly - 10
        const ty = !clash(t1) ? t1 : !clash(t2) ? t2 : null
        const zone = l.half ? ' zone' : ''
        const like = l.half && !earlier ? ' · like yours' : ''
        if (ty != null && !cramped) halo(c, `${above ? 'Resistance' : 'Support'}${zone} · ${l.touches} touches${earlier ? (earlier >= l.touches ? ', all further back' : `, ${earlier} further back`) : ''}${like}`, L + 2, ty, p.agent, p, 11.5, 700, 'left')
      }
    }

    // Your marks, in ink. A level: a line with a dot handle at the right; one that agrees with its level runs on
    // its magenta line and ends in a dot and a ring: one level, both of you. A zone: a band between its two edges.
    // A line: through its two points and on to the right. A note: a dot on its candle with its first words.
    // What you are placing is dotted.
    const grips: Record<string, { x: number | null; y: number }> = {}
    const inside = (yy: number) => yy >= top - 2 && yy <= bot + 2
    c.save()
    c.beginPath()
    c.rect(0, top - 2, w, bot - top + 4)
    c.clip()
    for (const mk of sc.yours) {
      const kind = mk.kind ?? 'level'
      const hx = w - 16
      if (kind === 'zone') {
        const ya = this.y(mk.price)
        const yb = mk.price2 != null ? this.y(mk.price2) : null
        if (ya == null || yb == null) continue
        const y0 = Math.min(ya, yb)
        const y1 = Math.max(ya, yb)
        if (y1 < top - 2 || y0 > bot + 2) continue
        c.save()
        c.fillStyle = p.ink
        // Ink over paper by day; light over dark at night needs a little more to read as a band.
        const night = document.documentElement.dataset.night === '1'
        c.globalAlpha = (mk.pending ? 0.05 : 0.075) * (night ? 1.6 : 1)
        c.fillRect(0, y0, w, y1 - y0)
        c.globalAlpha = 1
        c.strokeStyle = p.ink
        c.lineWidth = 1
        if (mk.pending) c.setLineDash([2, 3])
        for (const yy of [y0, y1]) {
          const ry = Math.round(yy) + 0.5
          c.beginPath()
          c.moveTo(0, ry)
          c.lineTo(mk.pending ? w : hx - 4, ry)
          c.stroke()
        }
        c.setLineDash([])
        if (!mk.pending)
          for (const yy of [y0, y1]) {
            c.beginPath()
            c.arc(hx, Math.round(yy) + 0.5, 3.6, 0, Math.PI * 2)
            c.fill()
          }
        c.restore()
        if (!mk.pending) {
          if (inside(ya)) grips[`${mk.key}:lo`] = { x: null, y: ya }
          if (inside(yb)) grips[`${mk.key}:hi`] = { x: null, y: yb }
        }
        continue
      }
      if (kind === 'trend') {
        if (mk.t1 == null) continue
        const pts: [number, number][] = []
        const xa = this.xAt(mk.t1)
        const ya = this.y(mk.price)
        if (xa == null || ya == null) continue
        pts.push([xa, ya])
        const xb = mk.t2 != null ? this.xAt(mk.t2) : null
        const yb = mk.price2 != null ? this.y(mk.price2) : null
        if (xb != null && yb != null && mk.t2 !== mk.t1) pts.push([xb, yb])
        c.save()
        c.strokeStyle = p.ink
        c.fillStyle = mk.pending ? p.paper : p.ink
        c.lineWidth = 1.5
        if (pts.length === 2) {
          // From the earlier point, through the later one, on to the right edge.
          const [[x0, y0], [x1, y1]] = pts[0][0] <= pts[1][0] ? pts : [pts[1], pts[0]]
          if (mk.pending) c.setLineDash([2, 3])
          c.beginPath()
          c.moveTo(x0, y0)
          if (x1 - x0 > 0.5) c.lineTo(w + 2, y0 + ((y1 - y0) / (x1 - x0)) * (w + 2 - x0))
          else c.lineTo(x1, y1)
          c.stroke()
          c.setLineDash([])
        }
        for (const [x, yy] of pts) {
          c.beginPath()
          c.arc(x, yy, 3.6, 0, Math.PI * 2)
          c.fill()
          if (mk.pending) c.stroke()
        }
        c.restore()
        if (!mk.pending) {
          if (xa >= 0 && xa <= w && inside(ya)) grips[`${mk.key}:a`] = { x: xa, y: ya }
          if (xb != null && yb != null && xb >= 0 && xb <= w && inside(yb)) grips[`${mk.key}:b`] = { x: xb, y: yb }
        }
        continue
      }
      if (kind === 'note') {
        if (mk.t1 == null) continue
        const x = this.xAt(mk.t1)
        const yy = this.y(mk.price)
        if (x == null || yy == null || x < -4 || x > w + 4 || !inside(yy)) continue
        c.save()
        c.beginPath()
        c.arc(x, yy, 4.2, 0, Math.PI * 2)
        c.fillStyle = mk.pending ? p.paper : p.ink
        c.fill()
        c.lineWidth = 1.6
        c.strokeStyle = mk.pending ? p.ink : p.paper
        c.stroke()
        c.restore()
        const words = (mk.text ?? '').trim()
        if (words && !cramped) {
          const short = words.length > 26 ? `${words.slice(0, 25).trimEnd()}…` : words
          const right = x < w - 160
          halo(c, short, right ? x + 9 : x - 9, yy, p.ink, p, 11.5, 650, right ? 'left' : 'right')
        }
        if (!mk.pending) grips[`${mk.key}:n`] = { x, y: yy }
        continue
      }
      const my = this.y(mk.price)
      if (my == null || my < top - 2 || my > bot + 2) continue
      const yy = Math.round(my) + 0.5
      c.save()
      if (mk.pending) {
        c.strokeStyle = p.ink
        c.lineWidth = 1.5
        c.setLineDash([2, 3])
        c.beginPath()
        c.moveTo(0, yy)
        c.lineTo(w, yy)
        c.stroke()
        c.setLineDash([])
        c.globalAlpha = 0.1
        c.beginPath()
        c.arc(hx, yy, 17, 0, Math.PI * 2)
        c.fillStyle = p.ink
        c.fill()
        c.globalAlpha = 1
        c.beginPath()
        c.arc(hx, yy, 4.5, 0, Math.PI * 2)
        c.fillStyle = p.ink
        c.fill()
      } else if (mk.both) {
        c.strokeStyle = p.agent
        c.lineWidth = 1.5
        c.beginPath()
        c.moveTo(0, yy + 2)
        c.lineTo(hx - 12, yy + 2)
        c.stroke()
        c.strokeStyle = p.ink
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(0, yy)
        c.lineTo(hx - 16, yy)
        c.stroke()
        c.beginPath()
        c.arc(hx - 12, yy, 4.5, 0, Math.PI * 2)
        c.fillStyle = p.ink
        c.fill()
        c.beginPath()
        c.arc(hx + 1, yy, 4.2, 0, Math.PI * 2)
        c.fillStyle = p.paper
        c.fill()
        c.strokeStyle = p.agent
        c.lineWidth = 1.8
        c.stroke()
      } else {
        c.strokeStyle = p.ink
        c.lineWidth = 1.5
        c.beginPath()
        c.moveTo(0, yy)
        c.lineTo(hx - 4, yy)
        c.stroke()
        c.beginPath()
        c.arc(hx, yy, 4.5, 0, Math.PI * 2)
        c.fillStyle = p.ink
        c.fill()
      }
      c.restore()
      if (!mk.pending) grips[`${mk.key}:p`] = { x: null, y: my }
    }
    c.restore()
    this.onMarks(grips)

    // Your lines, each with its pill at the right: the pill is what you hold to drag it.
    const pills: { y: number; text: string; fill: string; color: string; grip: boolean; its: boolean }[] = []
    for (const ln of sc.lines) {
      const ly = this.y(ln.price)
      if (ly == null) continue
      const col = ln.its ? p.agent : ln.k === 'stop' ? p.down : ln.k === 'target' ? p.up : p.ink
      c.save()
      c.strokeStyle = col
      c.lineWidth = ln.k === 'entry' ? 1 : 1.5
      if (ln.k !== 'entry') c.setLineDash(ln.its ? [2, 4] : [5, 4])
      c.beginPath()
      c.moveTo(0, ly)
      c.lineTo(w, ly)
      c.stroke()
      c.restore()
      pills.push({ y: ly, text: ln.label, fill: col, color: ln.k === 'entry' && !ln.its ? p.onInk : '#FFFFFF', grip: !!ln.drag, its: !!ln.its })
      if (ln.drag) handles[ln.k] = ly
    }
    // Its practice trade's pills stand in a column of their own, beside yours: two trades on one market, a few cents
    // apart, never stack their words on each other.
    const column = (list: typeof pills, x: number) => {
      list.sort((a, b) => a.y - b.y)
      for (let i = 1; i < list.length; i++) if (list[i].y - list[i - 1].y < PILL_GAP) list[i].y = list[i - 1].y + PILL_GAP
      let edge = x
      for (const q of list) {
        const box = pill(c, q.text, x, q.y, q.fill, q.color, p, 'left', q.grip)
        edge = Math.max(edge, box.x + box.w)
      }
      return edge
    }
    const ownPills = pills.filter(q => !q.its)
    const edge = column(ownPills, L - 2)
    column(
      pills.filter(q => q.its),
      ownPills.length ? edge + 8 : L - 2,
    )

    // You: the dot where you got in.
    if (sc.you) {
      const x = sc.you.ts != null ? this.barX(sc.you.ts) : this.chart.timeScale().logicalToCoordinate((this.bars.length - 1) as Logical)
      const yy = this.y(sc.you.price)
      if (x != null && yy != null) {
        c.beginPath()
        c.arc(x, yy, 5.2, 0, Math.PI * 2)
        c.fillStyle = p.ink
        c.fill()
        c.lineWidth = 1.8
        c.strokeStyle = p.paper
        c.stroke()
      }
    }

    // The live price, across from the live candle.
    const last = this.bars[this.bars.length - 1]
    if (last) {
      const ly = this.y(last.close)
      const lx = this.chart.timeScale().logicalToCoordinate((this.bars.length - 1) as Logical)
      if (ly != null && ly >= top - 4 && ly <= bot + 4) {
        c.save()
        c.strokeStyle = p.ink
        c.lineWidth = 1
        c.setLineDash([1.2, 3])
        c.beginPath()
        c.moveTo(lx != null && lx < w ? lx + 4 : 0, Math.round(ly) + 0.5)
        c.lineTo(w, Math.round(ly) + 0.5)
        c.stroke()
        c.restore()
      }
    }

    if (sc.bare) this.drawReading(c, top, bot)
    else this.drawMachine(c, w, m)
    this.onLines(handles)
  }

  /** Its reading ring: on the last candle's close, moving with it, so you can see which market it is watching. */
  private drawReading(c: CanvasRenderingContext2D, top: number, bot: number) {
    const last = this.bars[this.bars.length - 1]
    if (!last || !this.chart) return
    const y = this.y(last.close)
    const x = this.chart.timeScale().logicalToCoordinate((this.bars.length - 1) as Logical)
    if (y == null || x == null || y < top - 2 || y > bot + 2) return
    const p = this.pal
    c.save()
    c.beginPath()
    c.arc(x, y, 6.5, 0, Math.PI * 2)
    c.fillStyle = p.paper
    c.fill()
    c.strokeStyle = p.agent
    c.lineWidth = 2.4
    c.stroke()
    c.restore()
  }

  /** The rail along the top, and the head that rides it, its arm and its pen. */
  private drawMachine(c: CanvasRenderingContext2D, w: number, m: MState) {
    const p = this.pal
    const sc = this.sc
    c.save()
    c.strokeStyle = p.ink
    c.lineWidth = 1
    c.beginPath()
    c.moveTo(L - 6, RAIL_Y + 0.5)
    c.lineTo(w - 2, RAIL_Y + 0.5)
    c.stroke()
    c.globalAlpha = 0.22
    for (let x = L + 12; x <= w - 4; x += 12) {
      c.beginPath()
      c.moveTo(Math.round(x) + 0.5, RAIL_Y - 3)
      c.lineTo(Math.round(x) + 0.5, RAIL_Y)
      c.stroke()
    }
    c.restore()

    // A measurement it is making: a bar from one price to the other.
    if (m.ruler) {
      const r = m.ruler
      const rx = this.fxX(r.fx, w)
      const col = r.tone === 'down' ? p.down : r.tone === 'up' ? p.up : r.tone === 'agent' ? p.agent : p.ink
      const ya = this.y(r.a)
      const yb = this.y(r.b)
      if (ya != null && yb != null) {
        c.save()
        c.strokeStyle = col
        c.lineWidth = 1.4
        c.lineCap = 'round'
        c.lineJoin = 'round'
        c.beginPath()
        c.moveTo(rx - 5, ya)
        c.lineTo(rx + 5, ya)
        c.stroke()
        c.setLineDash(r.open ? [4, 3] : [])
        c.beginPath()
        c.moveTo(rx, ya)
        c.lineTo(rx, yb)
        c.stroke()
        c.setLineDash([])
        if (r.k >= 1) {
          c.beginPath()
          if (!r.open) {
            c.moveTo(rx - 5, yb)
            c.lineTo(rx + 5, yb)
          } else if (yb > ya) {
            c.moveTo(rx - 5, yb - 6)
            c.lineTo(rx, yb)
            c.lineTo(rx + 5, yb - 6)
          } else {
            c.moveTo(rx - 5, yb + 6)
            c.lineTo(rx, yb)
            c.lineTo(rx + 5, yb + 6)
          }
          c.lineWidth = 1.6
          c.stroke()
        }
        c.restore()
      }
    }

    // The head: a carriage on the rail, a stem, the face. Then the arm down to its pen.
    const hx = this.fxX(clamp(m.fx, -0.2, 1), w)
    c.fillStyle = p.ink
    c.beginPath()
    c.roundRect(hx - 7, RAIL_Y - 3, 14, 6, 2)
    c.fill()
    c.fillRect(hx - 1, RAIL_Y + 3, 2, HEAD_TOP - RAIL_Y - 3)
    drawHead(c, hx, HEAD_TOP, eyeOf(m, sc.eye), p, sc.still ? 0 : performance.now())
    const raised = HEAD_BOT + 9
    const hy = m.p == null ? raised : (this.y(m.p) ?? raised)
    if (hy - 7 > HEAD_BOT + 2) {
      c.save()
      c.strokeStyle = p.ink3
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(Math.round(hx) + 0.5, HEAD_BOT)
      c.lineTo(Math.round(hx) + 0.5, hy - 6.5)
      c.stroke()
      c.restore()
    }
    c.beginPath()
    c.arc(hx, hy, 6, 0, Math.PI * 2)
    c.fillStyle = p.paper
    c.fill()
    c.strokeStyle = p.agent
    c.lineWidth = m.pen ? 3.4 : 2.4
    c.stroke()
    if (m.pen) {
      c.beginPath()
      c.arc(hx, hy, 2, 0, Math.PI * 2)
      c.fillStyle = p.agent
      c.fill()
    }
    if (m.tag) {
      const left = hx > w - 130
      halo(c, m.tag, left ? hx - 13 : hx + 13, hy, p.ink, p, 12, 700, left ? 'right' : 'left')
    }
  }
}

/* ------------------------------------------------------------------------------------------------------------ */

const tick = (t: Time, type: number) => {
  const d = new Date((t as number) * 1000)
  if (type === 0) return String(d.getFullYear())
  if (type === 1) return d.toLocaleDateString('en-GB', { month: 'short' })
  if (type === 2) return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}
const stamp = (t: Time) => new Date((t as number) * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** A price step the scale can count in: four significant figures. */
const minMoveOf = (p: number) => Math.max(1e-10, 10 ** (Math.floor(Math.log10(Math.max(p, 1e-12))) - 3))

type Api = { chart: IChartApi; series: ISeriesApi<'Candlestick'>; ink: Ink; host: HTMLDivElement }

/** Prices on the axis, leaving out any number a label would half cover. */
const formatOf = (ink: Ink) => ({ type: 'custom' as const, formatter: axisPx, tickmarksFormatter: (ps: number[]) => ps.map(v => (ink.covers(v) ? '' : axisPx(v))), minMove: ink.minMove })

export function NChart(props: Props) {
  if (props.runback) {
    const { eye: _eye, ...rest } = props // eslint-disable-line @typescript-eslint/no-unused-vars
    return <TradeChart {...rest} />
  }
  return <LiveChart {...props} />
}

/** Puts a mark's handle on its place: at the right edge (x null), or centred on its point; hidden off the chart. */
function placeGrip(g: HTMLDivElement | null, q: { x: number | null; y: number } | undefined) {
  if (!g) return
  if (!q) {
    g.style.visibility = 'hidden'
    return
  }
  g.style.visibility = 'visible'
  const ty = Math.round(q.y - g.offsetHeight / 2)
  g.style.transform = q.x == null ? `translateY(${ty}px)` : `translate(${Math.round(q.x - g.offsetWidth / 2)}px, ${ty}px)`
}

/** What a handle holds, for a screen reader. */
function gripWords(mk: YourMark, part: GripPart): string {
  const at = axisPx(partAt(mk, part).price)
  if (part === 'lo' || part === 'hi') return `Your zone's ${part === 'hi' ? 'top' : 'bottom'} edge at ${at}. Drag to move it, tap to remove the zone.`
  if (part === 'a' || part === 'b') return `Your line's ${part === 'a' ? 'first' : 'second'} point at ${at}. Drag to move it, tap to remove the line.`
  if (part === 'n') return `Your note at ${at}: ${mk.text ?? ''}. Drag to move it, tap to remove it.`
  return `Your mark at ${at}. Drag to move it, tap to remove it.`
}

function LiveChart({ marketId, tf, live, levels, machine, lines = [], you = null, onDrag, onDragEnd, marks = null, liq = null, pic = null, sheet = false, className = '', eye, bare = false, yours = [], marking = false, onPend, onMoveMark, onMoveMarkEnd, onTapMark }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const legend = useRef<HTMLDivElement>(null)
  const grips = useRef<Partial<Record<LineKey, HTMLDivElement | null>>>({})
  const markGrips = useRef<Record<string, HTMLDivElement | null>>({})
  // Where the last frame put each handle, so a handle that mounts between frames takes its place at once.
  const gripsAt = useRef<Record<string, { x: number | null; y: number }>>({})
  const api = useRef<Api | null>(null)
  const [ready, setReady] = useState(false)
  const [sz, setSz] = useState({ w: 0, h: 0 })
  const [atNow, setAtNow] = useState(true)
  const [drag, setDrag] = useState<LineKey | null>(null)
  const [tsH, setTsH] = useState(26)
  const [axisW, setAxisW] = useState(56)
  const hid = useCovered(box, sheet, sz.h)
  const q = useCandles(marketId, tf, 30_000, true)
  const tone = useCandleTone()
  const small = sz.w > 0 && sz.w < 520
  const [still, setStill] = useState(false)
  const bottom = Math.max(12, hid > 0 ? hid - tsH + 14 : 12)

  // The scene the canvas draws, kept current on every render (the machine's frames don't need React).
  const shown = useLevelsShown()
  const scene: Scene = { levels: shown ? levels : [], lines, liq, pic, you, marks, eye, drag, bottom, atNow, small, still, bare, yours }
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  useEffect(() => {
    const a = api.current
    if (!a) return
    a.ink.sc = sceneRef.current
    a.ink.request()
  })

  // Make the chart once.
  useEffect(() => {
    let dead = false
    let off = () => {}
    setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    import('lightweight-charts').then(({ createChart, CandlestickSeries, CrosshairMode, LineStyle, ColorType }) => {
      const el = host.current
      if (dead || !el) return
      const pal = readPal()
      const narrow = el.clientWidth < 520
      let inkNow: Ink | null = null
      const chart = createChart(el, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: pal.paper }, textColor: pal.ink3, fontFamily: pal.font, fontSize: 11, attributionLogo: false },
        grid: { vertLines: { visible: false }, horzLines: { color: pal.line2 } },
        rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.16, bottom: 0.06 } },
        timeScale: { borderVisible: false, rightOffset: narrow ? 5 : 8, barSpacing: narrow ? 6 : 8, minBarSpacing: 1.2, timeVisible: true, secondsVisible: false, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: tick },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: { color: pal.ink3, width: 1, style: LineStyle.Dashed, labelBackgroundColor: pal.ink },
          horzLine: { color: pal.ink3, width: 1, style: LineStyle.Dashed, labelBackgroundColor: pal.ink },
        },
        localization: { timeFormatter: stamp },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
        handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true },
        kineticScroll: { touch: true, mouse: false },
      })
      const series = chart.addSeries(CandlestickSeries, {
        ...candleColours(pal, tone),
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: 'custom', formatter: axisPx, tickmarksFormatter: (ps: number[]) => ps.map(v => (inkNow?.covers(v) ? '' : axisPx(v))), minMove: 0.0001 },
      })
      const ink = new Ink(pal, sceneRef.current)
      inkNow = ink
      ink.onLabels = () => series.applyOptions({ priceFormat: formatOf(ink) })
      series.attachPrimitive(ink)
      const a: Api = { chart, series, ink, host: el }
      api.current = a

      // Your marks' handles follow their marks: at the right edge, or on the point they hold.
      ink.onMarks = at => {
        gripsAt.current = at
        for (const [k, g] of Object.entries(markGrips.current)) placeGrip(g, at[k])
      }
      // Your lines' handles follow their lines, frame by frame.
      ink.onLines = ys => {
        for (const k of ['stop', 'target', 'entry'] as LineKey[]) {
          const g = grips.current[k]
          if (!g) continue
          const yy = ys[k]
          if (yy == null) {
            g.style.visibility = 'hidden'
            continue
          }
          g.style.visibility = 'visible'
          g.style.transform = `translateY(${Math.round(yy - g.offsetHeight / 2)}px)`
        }
      }

      // Read a candle out under the crosshair.
      chart.subscribeCrosshairMove(param => {
        const lg = legend.current
        if (!lg) return
        const d = param.time && param.point ? (param.seriesData.get(series) as Bar | undefined) : undefined
        if (!d || d.open == null) {
          lg.style.opacity = '0'
          return
        }
        const ch = ((d.close - d.open) / d.open) * 100
        const set = (k: string, v: string) => {
          const n = lg.querySelector<HTMLElement>(`[data-v="${k}"]`)
          if (n) n.textContent = v
        }
        set('o', axisPx(d.open))
        set('h', axisPx(d.high))
        set('l', axisPx(d.low))
        set('c', axisPx(d.close))
        set('ch', `${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(2)}%`)
        const chEl = lg.querySelector<HTMLElement>('[data-v="ch"]')
        if (chEl) chEl.style.color = ch >= 0 ? 'var(--up)' : 'var(--down)'
        lg.style.opacity = '1'
      })

      // Back at now or not, for the Now button.
      const onRange = () => {
        const r = chart.timeScale().getVisibleLogicalRange()
        if (!r) return
        const now = r.to >= ink.bars.length - 1.5
        setAtNow(v => (v === now ? v : now))
      }
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)

      // Two taps, or a double click, fit the chart back to now.
      const fit = () => {
        chart.timeScale().resetTimeScale()
        series.priceScale().applyOptions({ autoScale: true })
      }
      let lastTap = 0
      let tx = 0
      let ty = 0
      let downAt = 0
      let dx = 0
      let dy = 0
      const pd = (e: PointerEvent) => {
        downAt = e.timeStamp
        dx = e.clientX
        dy = e.clientY
      }
      const pu = (e: PointerEvent) => {
        if (e.pointerType !== 'touch' || e.timeStamp - downAt > 260 || Math.hypot(e.clientX - dx, e.clientY - dy) > 10) return
        if (e.timeStamp - lastTap < 320 && Math.hypot(e.clientX - tx, e.clientY - ty) < 32) {
          fit()
          lastTap = 0
        } else {
          lastTap = e.timeStamp
          tx = e.clientX
          ty = e.clientY
        }
      }
      el.addEventListener('dblclick', fit)
      el.addEventListener('pointerdown', pd, { passive: true })
      el.addEventListener('pointerup', pu, { passive: true })

      // Night colours, when they change.
      const mo = new MutationObserver(() => {
        const np = readPal()
        ink.pal = np
        chart.applyOptions({
          layout: { background: { type: ColorType.Solid, color: np.paper }, textColor: np.ink3 },
          grid: { horzLines: { color: np.line2 } },
          crosshair: { vertLine: { color: np.ink3, labelBackgroundColor: np.ink }, horzLine: { color: np.ink3, labelBackgroundColor: np.ink } },
        })
        series.applyOptions(candleColours(np, toneNow()))
        ink.request()
      })
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-night'] })

      off = () => {
        mo.disconnect()
        el.removeEventListener('dblclick', fit)
        el.removeEventListener('pointerdown', pd)
        el.removeEventListener('pointerup', pu)
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange)
        api.current = null
        chart.remove()
      }
      setTsH(chart.timeScale().height() || 26)
      setReady(true)
    })
    return () => {
      dead = true
      off()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Its size, for the margins and the handles.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width)
      const h = Math.round(e.contentRect.height)
      setSz(s => (s.w === w && s.h === h ? s : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The price area: under the machine's head at the top, clear of a sheet at the bottom.
  useEffect(() => {
    const a = api.current
    if (!a || !sz.h) return
    const pane = Math.max(80, sz.h - tsH)
    a.series.priceScale().applyOptions({ scaleMargins: { top: Math.min(0.4, (bare ? BARE_TOP + 8 : TOP_ROOM) / pane), bottom: Math.min(0.6, bottom / pane) } })
    setAxisW(a.chart.priceScale('right').width() || 56)
  }, [ready, sz.h, tsH, bottom, bare])

  useEffect(() => {
    const a = api.current
    if (a) a.series.applyOptions(candleColours(a.ink.pal, tone))
  }, [tone, ready])

  // Candles: the whole set on a new market or candle size, else only the newest ones change (the view stays).
  const keyRef = useRef('')
  useEffect(() => {
    const a = api.current
    const data = q.data
    if (!a) return
    if (!data?.length) {
      // Another market or candle size with nothing to draw yet: the last one's candles go at once, so its price
      // never sits under this market's lines while the new candles load.
      if (keyRef.current !== `${marketId}:${tf}` && a.ink.bars.length) {
        a.series.setData([])
        a.ink.bars = []
        keyRef.current = ''
        a.ink.request()
      }
      return
    }
    const bars: Bar[] = []
    for (const c of data) {
      const t = sec(c.ts)
      if (bars.length && t <= bars[bars.length - 1].time) continue
      bars.push({ time: t, open: c.o, high: c.h, low: c.l, close: c.c })
    }
    if (!bars.length) return
    const key = `${marketId}:${tf}`
    const old = a.ink.bars
    const fresh = keyRef.current !== key
    if (fresh || !old.length || bars[0].time < old[0].time || bars[bars.length - 1].time < old[old.length - 1].time) {
      a.ink.minMove = minMoveOf(bars[bars.length - 1].close)
      a.series.applyOptions({ priceFormat: formatOf(a.ink) })
      a.series.setData(bars)
      a.ink.bars = bars
      if (fresh) {
        a.chart.timeScale().resetTimeScale()
        a.series.priceScale().applyOptions({ autoScale: true })
      }
      keyRef.current = key
    } else {
      const lastT = old[old.length - 1].time
      for (const b of bars) {
        if (b.time < lastT) continue
        a.series.update(b)
        if (b.time === old[old.length - 1].time) old[old.length - 1] = b
        else old.push(b)
      }
    }
    applyLive()
  }, [q.data, marketId, tf, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // A market opens wide enough to show where price touched its levels, so you can count the rings yourself
  // (as wide as candles stay readable: 4 px each on a phone, 5 on a desktop). Once per market and candle size.
  const fitted = useRef('')
  useEffect(() => {
    const a = api.current
    const key = `${marketId}:${tf}`
    if (!a || !levels.length || keyRef.current !== key || fitted.current === key) return
    const bars = a.ink.bars
    if (bars.length < 10) return
    fitted.current = key
    let first = bars.length - 1
    for (const l of levels) for (const t of l.at) {
      const i = barIndex(bars, t)
      if (i != null) first = Math.min(first, i)
    }
    const span = Math.floor(a.chart.timeScale().width() / (small ? 4 : 5))
    const from = Math.max(first - 3, bars.length - span)
    const r = a.chart.timeScale().getVisibleLogicalRange()
    if (r && from >= r.from) return
    a.chart.timeScale().setVisibleLogicalRange({ from, to: bars.length - 1 + (small ? 5 : 8) })
  }, [levels, ready, q.data, marketId, tf, small])

  // The live price moves the live candle (a new one when its time comes).
  const applyLive = () => {
    const a = api.current
    if (!a || live == null || !(live > 0)) return
    const bars = a.ink.bars
    const last = bars[bars.length - 1]
    if (!last || keyRef.current !== `${marketId}:${tf}`) return
    const step = TF_MS[tf] / 1000
    const bucket = (Math.floor(Date.now() / 1000 / step) * step) as UTCTimestamp
    const b: Bar =
      bucket > last.time && bucket - last.time <= step * 2
        ? { time: bucket, open: last.close, high: Math.max(last.close, live), low: Math.min(last.close, live), close: live }
        : { ...last, high: Math.max(last.high, live), low: Math.min(last.low, live), close: live }
    a.series.update(b)
    if (b.time === last.time) bars[bars.length - 1] = b
    else bars.push(b)
  }
  useEffect(applyLive, [live]) // eslint-disable-line react-hooks/exhaustive-deps

  // The machine draws on this chart: it reads the scale from here, and every frame it moves redraws the layer.
  useEffect(() => {
    const a = api.current
    if (!a || !machine) return
    a.ink.machine = machine
    const paneW = () => a.chart.timeScale().width()
    const paneH = () => Math.max(80, a.host.clientHeight - (a.chart.timeScale().height() || 26))
    machine.geo = {
      get w() {
        return a.ink.nowX(paneW()) - L
      },
      y: (p: number) => a.series.priceToCoordinate(p) ?? 0,
      inv: (y: number) => a.series.coordinateToPrice(y) ?? 0,
      railY: HEAD_BOT + 9 - RAISED,
      markFx: (i: number) => (markX(L, i) - L) / Math.max(1, a.ink.nowX(paneW()) - L),
      get top() {
        return sceneRef.current.bare ? BARE_TOP : TOP_ROOM
      },
      get bot() {
        return paneH() - sceneRef.current.bottom
      },
    }
    a.ink.request()
    return machine.subscribe(() => a.ink.request())
  }, [machine, ready])

  // Its eye: a blink every six seconds or so while it watches; the dashes turn while it reads; a pulse when it asks.
  useEffect(() => {
    const a = api.current
    if (!a || still) return
    let raf = 0
    let to = 0
    const loop = () => {
      const e = eyeOf(machine?.s ?? IDLE, sceneRef.current.eye)
      const ph = (performance.now() % 5900) / 5900
      if (e === 'reading' || e === 'asking' || (ph > 0.962 && ph < 0.996)) {
        a.ink.request()
        raf = requestAnimationFrame(loop)
      } else {
        const wait = (ph < 0.962 ? 0.962 - ph : 1.962 - ph) * 5900
        to = window.setTimeout(() => (raf = requestAnimationFrame(loop)), Math.min(wait, 400))
      }
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(to)
    }
  }, [ready, still, machine])

  // Dragging your stop or take profit by its pill (or anywhere along its line on a desktop).
  const held = useRef<{ k: LineKey; id: number; auto: boolean } | null>(null)
  const grab = (k: LineKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    const a = api.current
    if (!a) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const auto = a.series.priceScale().options().autoScale
    held.current = { k, id: e.pointerId, auto }
    a.series.priceScale().applyOptions({ autoScale: false })
    setDrag(k)
  }
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = held.current
    const a = api.current
    if (!d || !a || e.pointerId !== d.id) return
    const r = a.host.getBoundingClientRect()
    const price = a.series.coordinateToPrice(e.clientY - r.top)
    if (price != null && price > 0) onDrag?.(d.k, price)
  }
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = held.current
    if (!d || e.pointerId !== d.id) return
    held.current = null
    setDrag(null)
    if (d.auto) api.current?.series.priceScale().applyOptions({ autoScale: true })
    onDragEnd?.(d.k)
  }

  // Marking: where a finger (or the pointer) is on the chart: its price, its candle's time, and the wick it is
  // on, if it's within 10 px of one. It follows while held.
  const pend = useRef<{ id: number; from: ChartPoint } | null>(null)
  const pointAt = (clientX: number, clientY: number): ChartPoint | null => {
    const a = api.current
    if (!a) return null
    const r = a.host.getBoundingClientRect()
    const yy = clientY - r.top
    const price = a.series.coordinateToPrice(yy)
    if (price == null || !(price > 0)) return null
    const bs = a.ink.bars
    const n = bs.length
    const lg = a.chart.timeScale().coordinateToLogical(clientX - r.left)
    let t: number | null = null
    let wick: number | null = null
    if (lg != null && n) {
      const i = Math.round(lg)
      const step = n > 1 ? bs[n - 1].time - bs[n - 2].time : 60
      t = i < 0 ? bs[0].time + i * step : i > n - 1 ? bs[n - 1].time + (i - (n - 1)) * step : bs[i].time
      if (i >= 0 && i < n) {
        const hy = a.series.priceToCoordinate(bs[i].high)
        const ly = a.series.priceToCoordinate(bs[i].low)
        if (hy != null && Math.abs(hy - yy) <= 10) wick = bs[i].high
        else if (ly != null && Math.abs(ly - yy) <= 10) wick = bs[i].low
      }
    }
    return { price, t, wick }
  }
  // A mark's handle: drag to move it, tap to ask about removing it.
  const mHeld = useRef<{ key: string; part: GripPart; id: number; x: number; y: number; moved: boolean; auto: boolean } | null>(null)
  const mGrab = (key: string, part: GripPart) => (e: React.PointerEvent<HTMLDivElement>) => {
    const a = api.current
    if (!a) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const auto = a.series.priceScale().options().autoScale
    mHeld.current = { key, part, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, auto }
    a.series.priceScale().applyOptions({ autoScale: false })
  }
  const mMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = mHeld.current
    if (!d || e.pointerId !== d.id) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
    d.moved = true
    const at = pointAt(e.clientX, e.clientY)
    if (at) onMoveMark?.(d.key, d.part, at)
  }
  const mUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = mHeld.current
    if (!d || e.pointerId !== d.id) return
    mHeld.current = null
    if (d.auto) api.current?.series.priceScale().applyOptions({ autoScale: true })
    if (d.moved) onMoveMarkEnd?.(d.key)
    else onTapMark?.(d.key)
  }

  const handleH = small ? 36 : 18
  const bs = api.current?.ink.bars
  const lastClose = (bs && bs.length ? bs[bs.length - 1].close : null) ?? live ?? 0
  return (
    <div ref={box} data-trade-chart data-chart="lw" className={`relative w-full select-none ${className}`}>
      <div ref={host} className="absolute inset-0 isolate" role="img" aria-label="Price chart with your agent's levels and your trade. Drag to move back in time, pinch or scroll to zoom, double-tap to fit." />
      <div
        ref={legend}
        aria-hidden
        className="absolute pointer-events-none flex items-center gap-2 text-[11.5px] font-semibold num whitespace-nowrap"
        style={{ left: L, top: RAIL_Y + 8, opacity: 0, transition: 'opacity .12s', color: 'var(--ink)', textShadow: '0 0 3px var(--paper), 0 0 3px var(--paper), 0 0 2px var(--paper)' }}
        data-legend
      >
        {(['o', 'h', 'l', 'c'] as const).map(k => (
          <span key={k}>
            <span style={{ color: 'var(--ink-3)' }}>{k.toUpperCase()}</span> <span data-v={k} />
          </span>
        ))}
        <span data-v="ch" />
      </div>
      {lines
        .filter(l => l.drag)
        .map(l => (
          <div
            key={l.k}
            ref={el => {
              grips.current[l.k] = el
            }}
            data-handle={l.k}
            role="slider"
            tabIndex={0}
            aria-label={`${l.k === 'stop' ? 'Stop loss' : 'Take profit'}. Drag, or use the arrow keys, to move it.`}
            aria-valuenow={Math.round(l.price * 1e4) / 1e4}
            className="absolute hx-handle outline-none rounded-full focus-visible:ring-2"
            style={{ top: 0, left: 0, right: small ? '34%' : axisW, height: handleH, visibility: 'hidden', touchAction: 'none', cursor: drag === l.k ? 'grabbing' : 'ns-resize' }}
            onPointerDown={grab(l.k)}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onKeyDown={e => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              onDrag?.(l.k, l.price + (e.key === 'ArrowUp' ? 1 : -1) * lastClose * (e.shiftKey ? 0.01 : 0.001))
            }}
            onKeyUp={e => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') onDragEnd?.(l.k)
            }}
          />
        ))}
      {marking && (
        <div
          className="absolute inset-0"
          style={{ touchAction: 'none', cursor: 'crosshair' }}
          data-marking
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            const at = pointAt(e.clientX, e.clientY)
            pend.current = at ? { id: e.pointerId, from: at } : null
            if (at) onPend?.(at, 'down', at)
          }}
          onPointerMove={e => {
            const d = pend.current
            if (!d || d.id !== e.pointerId) return
            const at = pointAt(e.clientX, e.clientY)
            if (at) onPend?.(at, 'move', d.from)
          }}
          onPointerUp={() => (pend.current = null)}
          onPointerCancel={() => (pend.current = null)}
        />
      )}
      {yours
        .filter(mk => !mk.pending)
        .flatMap(mk =>
          partsOf(mk).map(part => {
            const key = `${mk.key}:${part}`
            const point = part === 'a' || part === 'b' || part === 'n'
            const at = partAt(mk, part)
            return (
              <div
                key={key}
                ref={el => {
                  markGrips.current[key] = el
                  placeGrip(el, gripsAt.current[key])
                }}
                data-mark-handle={mk.key}
                data-part={part}
                role="slider"
                tabIndex={0}
                aria-label={gripWords(mk, part)}
                aria-valuenow={Math.round(at.price * 1e4) / 1e4}
                className="absolute outline-none rounded-full focus-visible:ring-2"
                style={point ? { top: 0, left: 0, width: 40, height: 40, visibility: 'hidden', touchAction: 'none', cursor: 'move' } : { top: 0, right: axisW, width: 44, height: 32, visibility: 'hidden', touchAction: 'none', cursor: 'ns-resize' }}
                onPointerDown={mGrab(mk.key, part)}
                onPointerMove={mMove}
                onPointerUp={mUp}
                onPointerCancel={mUp}
                onKeyDown={e => {
                  if (e.key === 'Delete' || e.key === 'Backspace') return onTapMark?.(mk.key)
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    onMoveMark?.(mk.key, part, { price: at.price + (e.key === 'ArrowUp' ? 1 : -1) * lastClose * (e.shiftKey ? 0.01 : 0.001), t: at.t, wick: null })
                  } else if (point && at.t != null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                    // Points on a candle move a candle at a time.
                    e.preventDefault()
                    const n = bs?.length ?? 0
                    const step = bs && n > 1 ? bs[n - 1].time - bs[n - 2].time : 3600
                    onMoveMark?.(mk.key, part, { price: at.price, t: at.t + (e.key === 'ArrowRight' ? 1 : -1) * step, wick: null })
                  }
                }}
                onKeyUp={e => {
                  if (e.key.startsWith('Arrow')) onMoveMarkEnd?.(mk.key)
                }}
              />
            )
          }),
        )}
      {ready && !atNow && (
        <button
          type="button"
          onClick={() => {
            const a = api.current
            if (!a) return
            a.chart.timeScale().scrollToRealTime()
            a.series.priceScale().applyOptions({ autoScale: true })
          }}
          className="press absolute h-8 pl-3 pr-2 rounded-full text-[13px] font-semibold flex items-center gap-1 shadow-[0_2px_10px_rgba(11,11,12,.16)]"
          style={{ right: axisW + 8, bottom: (hid > 0 ? hid : tsH) + 10, background: 'var(--ink)', color: 'var(--on-ink)' }}
          data-chart-now
        >
          Now
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 3l4 4-4 4" />
          </svg>
        </button>
      )}
      {!q.data?.length && (
        <div className="absolute inset-0">
          <ChartSkeleton />
        </div>
      )}
    </div>
  )
}

function toneNow(): CandleTone {
  try {
    return localStorage.getItem(TONE_KEY) === 'colour' ? 'colour' : 'ink'
  } catch {
    return 'ink'
  }
}
