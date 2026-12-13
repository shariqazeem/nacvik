'use client'

import { memo, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { TF_MS, type Candle, type Tf } from '@/lib/markets/types'
import { useCandles } from '@/components/venue/Chart'
import type { AgentRead } from '@/components/venue/lib'
import type { Runback } from '@/lib/client/runback'
import { HaloText } from '../bits'
import { IDLE, RAISED, type Machine, type MLevel, type MState } from './machine'

/**
 * The trade chart, as a venue draws it: real candles to the edge, a price scale on the right with a pill for
 * every price that matters (the live price, your stop and take profit, your agent's levels), and lines across
 * for each. Your agent's machine works on top of it: the levels are there because it drew them.
 *
 * When a trade closes, the same chart becomes that trade, point by point, and the machine traces it back.
 *
 * You move it as on any venue: drag (or one finger sideways) to go back in time, pinch or the wheel to zoom,
 * double-tap to fit, hover or press and hold for a crosshair. The machine rides a rail fixed to the chart, so it
 * stays where it is while the candles move under it.
 */

export type LineKey = 'stop' | 'target' | 'entry'
export type ChartLine = { k: LineKey; price: number; label: string; drag?: boolean }
export type YouMark = { price: number; ts: number | null }
/** Where this leverage closes you out: drawn while you decide, and while a trade is open. */
export type LiqMark = { price: number; lev: number; side: 'long' | 'short'; dist: number }
/** `every`: readings from five-minute candles (the example close) instead of this page's own, every 2 s. */
export type RunbackView = { rb: Runback; side: 'long' | 'short'; entry: number; exit: number; stop: number | null; openedAt: number; closedAt: number; every?: '5m' }

const AG = 'var(--agent)'
const INK = 'var(--ink)'
const INK3 = 'var(--ink-3)'
const PAPER = 'var(--paper)'
const UP = 'var(--up)'
const DOWN = 'var(--down)'
const LINE = 'var(--line)'
const RAIL_Y = 10

/** A tick label for the price scale: as many decimals as the price needs, no dollar sign. */
export function axisPx(p: number) {
  if (p >= 10_000) return Math.round(p).toLocaleString('en-US')
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 1 })
  if (p >= 10) return p.toFixed(2)
  if (p >= 1) return p.toFixed(3)
  return Number(p.toPrecision(4)).toString()
}

function niceStep(span: number, want = 4) {
  const raw = span / want
  const mag = 10 ** Math.floor(Math.log10(raw))
  const n = raw / mag
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag
}

/** Pills on the price scale, pushed apart so none covers another. The live price never moves. */
function stack<T extends { y: number; fixed?: boolean }>(items: T[], h: number, minY: number, maxY: number): (T & { at: number })[] {
  const out = items.map(i => ({ ...i, at: i.y })).sort((a, b) => a.y - b.y)
  const gap = h + 2
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1]
      const b = out[i]
      if (b.at - a.at < gap) {
        const need = gap - (b.at - a.at)
        if (b.fixed && !a.fixed) a.at -= need
        else if (a.fixed && !b.fixed) b.at += need
        else ((a.at -= need / 2), (b.at += need / 2))
      }
    }
    for (const o of out) o.at = Math.max(minY + h / 2, Math.min(maxY - h / 2, o.at))
  }
  return out
}

type Geom = {
  w: number
  h: number
  /** The candles drawn: the ones in view, and one either side so a pan never shows a gap. */
  cs: Candle[]
  /** Where cs[0] sits in the full list. */
  a: number
  top: number
  bot: number
  axisX: number
  x0: number
  /** The right end of the frame: where the latest candle sits when you're at now. */
  nowX: number
  /** Where the latest candle is drawn, or null once you've moved back past it. */
  lastX: number | null
  step: number
  lo: number
  hi: number
  y: (p: number) => number
  inv: (y: number) => number
  x: (i: number) => number
  /** The machine's frame: 0 at the left of the chart, 1 at the right, wherever the candles have moved. */
  fxToX: (fx: number) => number
  tsToFx: (ts: number) => number | null
  last: number
  small: boolean
  tf: Tf
  /** The view: candles across, candles back from now, out of how many. */
  n: number
  off: number
  total: number
  atNow: boolean
}

function useSize() {
  const box = useRef<HTMLDivElement>(null)
  const [sz, setSz] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width)
      const h = Math.round(e.contentRect.height)
      setSz(s => (s && s.w === w && s.h === h ? s : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { box, sz }
}

/**
 * How much of the chart a sheet covers from below (the phone's ticket), in pixels: the price scale fits the part
 * you can see, so your price, your stop and where you'd be liquidated never sit under the sheet. Read from the
 * sheet's resting place (its offsetTop ignores the slide-in), again when its content or the window resizes.
 */
export function useCovered(box: React.RefObject<HTMLDivElement | null>, on: boolean, h: number) {
  const [hid, setHid] = useState(0)
  useEffect(() => {
    if (!on) {
      setHid(0)
      return
    }
    const sheet = () => document.querySelector<HTMLElement>('[data-ticket-sheet]')
    const measure = () => {
      const el = sheet()
      const b = box.current?.getBoundingClientRect()
      if (!el || !b) return
      const v = Math.max(0, Math.round(b.bottom - el.offsetTop))
      setHid(x => (Math.abs(x - v) < 2 ? x : v))
    }
    measure()
    const id = setTimeout(measure, 60)
    const el = sheet()
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    if (el) ro?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      clearTimeout(id)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [on, box])
  // Never so much that the candles have no room: at least 150 px stay.
  return Math.max(0, Math.min(hid, h - 150))
}

const NONE = () => () => {}
function useMachine(m: Machine | null): MState {
  return useSyncExternalStore(
    m ? fn => m.subscribe(fn) : NONE,
    () => (m ? m.s : IDLE),
    () => IDLE,
  )
}

/** The candles, drawn once per geometry: the machine's frames don't redraw them. Green up, red down, as on every venue. */
const Candles = memo(function Candles({ g }: { g: Geom }) {
  const bw = Math.max(1, Math.round(g.step * 0.68))
  return (
    <g data-candles>
      {g.cs.map((c, i) => {
        const x = g.x(i)
        if (x < -g.step || x > g.axisX + g.step) return null
        const col = c.c >= c.o ? UP : DOWN
        const xr = Math.round(x) + 0.5
        const yo = g.y(Math.max(c.o, c.c))
        const yc = g.y(Math.min(c.o, c.c))
        return (
          <g key={c.ts}>
            <line x1={xr} x2={xr} y1={g.y(c.h)} y2={g.y(c.l)} stroke={col} strokeWidth={1} />
            {g.step >= 2.2 && <rect x={Math.round(x - bw / 2)} y={yo} width={bw} height={Math.max(1, yc - yo)} fill={col} />}
          </g>
        )
      })}
    </g>
  )
})

const levelOf = (l: AgentRead['support'], key: string): MLevel | null => (l ? { key, price: l.price, touches: l.touches, was: l.was, role: l.role, at: l.at } : null)
/** The agent's two levels as the machine knows them. */
export function levelsOf(read: AgentRead | null, marketId: string): MLevel[] {
  if (!read) return []
  return [levelOf(read.resistance, `${marketId}:r:${read.resistance?.price.toFixed(6)}`), levelOf(read.support, `${marketId}:s:${read.support?.price.toFixed(6)}`)].filter((x): x is MLevel => x != null)
}

type View = { n: number | null; off: number }
type Gesture = { kind: 'pend' | 'pan' | 'cross'; x: number; y: number; off: number; moved: boolean; timer: number | null } | { kind: 'pinch'; d: number; n: number; anchor: number | null }
const HOLD_MS = 420
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
/** The fewest candles across, and the most: never thinner than 1.6 px a candle. */
const nRange = (total: number, frame: number): [number, number] => [Math.min(12, total), Math.max(Math.min(12, total), Math.min(total, Math.floor(frame / 1.6)))]

export function TradeChart({
  marketId,
  tf,
  live,
  levels,
  machine,
  lines = [],
  you = null,
  runback = null,
  onDrag,
  onDragEnd,
  fmt,
  marks = null,
  liq = null,
  sheet = false,
  className = '',
  bare = false,
}: {
  /** The desk's chart: no rail, carriage or arm; the run-back keeps only its ring tracing the path. */
  bare?: boolean
  marks?: Marks | null
  liq?: LiqMark | null
  /** A sheet is open over the chart's lower part (the phone's ticket). */
  sheet?: boolean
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
  className?: string
}) {
  const { box, sz } = useSize()
  const hid = useCovered(box, sheet && !runback, sz?.h ?? 0)
  const q = useCandles(marketId, tf, 30_000, true)
  const m = useMachine(machine)
  const [drag, setDrag] = useState<LineKey | null>(null)
  const [view, setView] = useState<View>({ n: null, off: 0 })
  const [cross, setCross] = useState<{ x: number; y: number } | null>(null)
  // Hover brings the crosshair only where a pointer can hover; a finger holds for it instead.
  const hover = useRef(true)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const q = window.matchMedia('(hover: hover)')
    const set = () => void (hover.current = q.matches)
    set()
    q.addEventListener?.('change', set)
    return () => q.removeEventListener?.('change', set)
  }, [])
  const [panning, setPanning] = useState(false)
  const frozen = useRef<{ lo: number; hi: number } | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const clip = `tc${useId().replace(/[^A-Za-z0-9]/g, '')}`

  // A new market or timeframe opens at now, fitted.
  useEffect(() => {
    setView({ n: null, off: 0 })
    setCross(null)
  }, [marketId, tf])

  const linePrices = lines.map(l => l.price).join(',')
  const levelPrices = levels.map(l => l.price).join(',')
  const g = useMemo<Geom | null>(() => {
    const raw = q.data
    if (!sz || !raw?.length || sz.w < 40 || sz.h < 80) return null
    const { w, h } = sz
    const small = w < 560
    const axisW = small ? 52 : 62
    const axisX = w - axisW
    const nowX = axisX - (small ? 16 : 26)
    const x0 = 4
    const frame = nowX - x0
    const total = raw.length
    const [nMin, nMax] = nRange(total, frame)
    const n = clamp(view.n ?? Math.floor(frame / (small ? 6.2 : 8)), nMin, nMax)
    const off = clamp(view.off, 0, Math.max(0, total - n))
    const step = frame / Math.max(1, n - 0.5)
    const gx = (gi: number) => nowX - (total - 1 - off - gi) * step
    const a = clamp(Math.floor(total - 1 - off - frame / step) - 1, 0, total - 1)
    const b = clamp(Math.ceil(total - 1 - off + (axisX - nowX) / step) + 1, a, total - 1)
    const cs = raw.slice(a, b + 1)
    const x = (i: number) => gx(a + i)
    const atNow = off < 0.5
    const last = live ?? raw[total - 1].c
    // The price scale fits the candles in view; at now it also keeps the live price and your lines in.
    const seen = cs.filter((_, i) => x(i) >= x0 - step / 2 && x(i) <= axisX)
    const fit = seen.length ? seen : cs
    let lo = Math.min(...fit.map(c => c.l))
    let hi = Math.max(...fit.map(c => c.h))
    if (atNow) ((lo = Math.min(lo, last)), (hi = Math.max(hi, last)))
    const span0 = hi - lo || last * 0.01
    if (atNow) for (const l of lines) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    for (const l of levels) if (l.price > lo - span0 * 0.3 && l.price < hi + span0 * 0.3) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    const pad = (hi - lo) * 0.09
    lo -= pad
    hi += pad
    if (frozen.current) ({ lo, hi } = frozen.current)
    const top = 34
    const bot = hid > 0 ? h - hid - 12 : h - 22
    const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
    const inv = (yy: number) => hi - ((yy - top) / (bot - top)) * (hi - lo)
    const fxToX = (fx: number) => x0 + fx * frame
    const tsToFx = (ts: number) => {
      const i = cs.findIndex(c => c.ts === ts)
      if (i < 0) return null
      const f = (x(i) - x0) / frame
      return f < -0.02 || f > 1.02 ? null : f
    }
    const lastX = b === total - 1 ? gx(total - 1) : null
    return { w, h, cs, a, top, bot, axisX, x0, nowX, lastX, step, lo, hi, y, inv, x, fxToX, tsToFx, last, small, tf, n, off, total, atNow }
  }, [q.data, sz, live, linePrices, levelPrices, drag, view, tf, hid]) // eslint-disable-line react-hooks/exhaustive-deps
  const gRef = useRef(g)
  gRef.current = g
  const rbRef = useRef(runback)
  rbRef.current = runback

  // The machine reads the chart's scale for its timing and its moves.
  useEffect(() => {
    if (machine && g) machine.geo = { w: g.nowX - g.fxToX(0), y: g.y, inv: g.inv, railY: RAIL_Y, top: g.top, bot: g.bot, markFx: i => (markX(g, i) - g.fxToX(0)) / Math.max(1, g.fxToX(1) - g.fxToX(0)) }
  }, [machine, g])

  /** Zoom to `n2` candles across. At now the latest stays at the right; back in time, the candle under `xp` stays put. */
  const zoomTo = (n2: number, xp: number | null) => {
    const g = gRef.current
    if (!g) return
    const frame = g.nowX - g.x0
    const [nMin, nMax] = nRange(g.total, frame)
    const n = clamp(n2, nMin, nMax)
    if (g.atNow) return setView({ n, off: 0 })
    const at = xp ?? (g.x0 + g.nowX) / 2
    const gi = g.total - 1 - g.off - (g.nowX - at) / g.step
    const step2 = frame / Math.max(1, n - 0.5)
    setView({ n, off: clamp(g.total - 1 - gi - (g.nowX - at) / step2, 0, Math.max(0, g.total - n)) })
  }
  const zoomRef = useRef(zoomTo)
  zoomRef.current = zoomTo

  // The wheel and the trackpad: zoom (or move in time, sideways), as on a desktop venue. On a narrow screen whose
  // page scrolls, a plain wheel scrolls the page, and ⌘, ctrl or a pinch zooms.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const g = gRef.current
      if (!g || rbRef.current) return
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      const pageScrolls = g.small && document.documentElement.scrollHeight > window.innerHeight + 2
      if (!sideways && !e.ctrlKey && !e.metaKey && pageScrolls) return
      e.preventDefault()
      setCross(null)
      if (sideways) return setView(v => ({ n: v.n, off: clamp(g.off - e.deltaX / g.step, 0, Math.max(0, g.total - g.n)) }))
      const r = el.getBoundingClientRect()
      zoomRef.current(g.n * Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [box])

  const ptrs = useRef(new Map<number, { x: number; y: number }>())
  const gest = useRef<Gesture | null>(null)
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null)
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const stopHold = () => {
    const s = gest.current
    if (s && s.kind !== 'pinch' && s.timer != null) (window.clearTimeout(s.timer), (s.timer = null))
  }
  const fit = () => setView({ n: null, off: 0 })
  /** Keep the pointer's moves coming here; a pointer already gone is simply not captured. */
  const capture = (id: number) => {
    try {
      svg.current?.setPointerCapture(id)
    } catch {}
  }

  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gRef.current
    if (!g || drag) return
    const p = local(e)
    ptrs.current.set(e.pointerId, p)
    if (ptrs.current.size === 2) {
      // Two fingers: pinch, around the candle between them (at now, the latest stays at the right).
      stopHold()
      const [p1, p2] = [...ptrs.current.values()]
      const mid = (p1.x + p2.x) / 2
      gest.current = { kind: 'pinch', d: Math.max(24, Math.hypot(p1.x - p2.x, p1.y - p2.y)), n: g.n, anchor: g.atNow ? null : g.total - 1 - g.off - (g.nowX - mid) / g.step }
      setCross(null)
      setPanning(false)
      return
    }
    if (ptrs.current.size > 2) return
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return
      capture(e.pointerId)
      gest.current = { kind: 'pan', x: p.x, y: p.y, off: g.off, moved: false, timer: null }
      setPanning(true)
      setCross(null)
      e.preventDefault()
      return
    }
    // A finger: a sideways move pans, a still hold brings the crosshair, a vertical move is the page's.
    const timer = window.setTimeout(() => {
      const s = gest.current
      if (s && s.kind === 'pend' && !s.moved) {
        s.kind = 'cross'
        setCross({ x: s.x, y: s.y })
        // A tick under the finger, once the page may vibrate (after a first tap), so nothing is blocked.
        if ((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) navigator.vibrate?.(8)
      }
    }, HOLD_MS)
    gest.current = { kind: 'pend', x: p.x, y: p.y, off: g.off, moved: false, timer }
  }

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gRef.current
    if (!g) return
    if (drag) {
      if (!svg.current || !onDrag) return
      const r = svg.current.getBoundingClientRect()
      onDrag(drag, g.inv(Math.max(g.top - 10, Math.min(g.bot + 10, e.clientY - r.top))))
      return
    }
    const p = local(e)
    if (ptrs.current.has(e.pointerId)) ptrs.current.set(e.pointerId, p)
    const s = gest.current
    if (!s) {
      if (e.pointerType === 'mouse' && hover.current) setCross(p)
      return
    }
    if (s.kind === 'pinch') {
      if (ptrs.current.size < 2) return
      const [p1, p2] = [...ptrs.current.values()]
      const frame = g.nowX - g.x0
      const [nMin, nMax] = nRange(g.total, frame)
      const n = clamp(s.n * (s.d / Math.max(24, Math.hypot(p1.x - p2.x, p1.y - p2.y))), nMin, nMax)
      if (s.anchor == null) return setView({ n, off: 0 })
      const step2 = frame / Math.max(1, n - 0.5)
      setView({ n, off: clamp(g.total - 1 - s.anchor - (g.nowX - (p1.x + p2.x) / 2) / step2, 0, Math.max(0, g.total - n)) })
      return
    }
    if (s.kind === 'pend') {
      const dx = p.x - s.x
      const dy = p.y - s.y
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      s.moved = true
      stopHold()
      if (Math.abs(dy) > Math.abs(dx)) return void (gest.current = null)
      s.kind = 'pan'
      setPanning(true)
    }
    if (s.kind === 'pan') {
      if (Math.abs(p.x - s.x) > 3) s.moved = true
      setView(v => ({ n: v.n, off: clamp(s.off + (p.x - s.x) / g.step, 0, Math.max(0, g.total - g.n)) }))
      return
    }
    setCross(p)
  }

  const up = (e: React.PointerEvent<SVGSVGElement>) => {
    if (drag) {
      const was = drag
      frozen.current = null
      setDrag(null)
      onDragEnd?.(was)
      return
    }
    ptrs.current.delete(e.pointerId)
    const s = gest.current
    stopHold()
    if (s?.kind === 'pinch') {
      if (ptrs.current.size === 0) gest.current = null
      return
    }
    if (s && s.kind === 'pend' && !s.moved && e.type === 'pointerup') {
      // A tap; two quick taps fit the chart back to now.
      const p = local(e)
      const t = performance.now()
      const lt = lastTap.current
      if (lt && t - lt.t < 320 && Math.hypot(p.x - lt.x, p.y - lt.y) < 30) ((lastTap.current = null), fit())
      else lastTap.current = { t, ...p }
    }
    if (s?.kind === 'cross' || e.pointerType !== 'mouse') setCross(null)
    gest.current = null
    setPanning(false)
  }

  const grab = (k: LineKey) => (e: React.PointerEvent) => {
    if (!g) return
    e.stopPropagation()
    capture(e.pointerId)
    frozen.current = { lo: g.lo, hi: g.hi }
    setDrag(k)
    setCross(null)
    e.preventDefault()
  }
  const keys = (k: LineKey, at: number) => ({
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!onDrag || !g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      e.preventDefault()
      onDrag(k, at + (e.key === 'ArrowUp' ? 1 : -1) * g.last * (e.shiftKey ? 0.01 : 0.001))
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') onDragEnd?.(k)
    },
  })

  const laid = g && !runback ? layPills(g, levels, m, lines, liq) : []
  return (
    <div ref={box} data-trade-chart className={`relative w-full select-none ${className}`}>
      {g && !runback && (
        <svg
          ref={svg}
          width={g.w}
          height={g.h}
          className="absolute inset-0 overflow-visible touch-pan-y"
          style={{ cursor: drag ? 'ns-resize' : panning ? 'grabbing' : 'crosshair' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={e => e.pointerType === 'mouse' && !gest.current && setCross(null)}
          onDoubleClick={fit}
          role="img"
          aria-label="Price chart with your agent's levels and your trade. Drag to move back in time, pinch or scroll to zoom, double-tap to fit."
        >
          <defs>
            <clipPath id={clip}>
              <rect x={0} y={0} width={g.axisX - 1} height={g.h} />
            </clipPath>
          </defs>
          <Grid g={g} avoid={laid.map(q => q.at)} />
          <g clipPath={`url(#${clip})`}>
            <Candles g={g} />
            {you && <YouDot g={g} you={you} />}
          </g>
          <Levels g={g} levels={levels} m={m} lines={lines} />
          <Lines g={g} lines={lines} levels={levels} drag={drag} grab={grab} keys={keys} />
          {liq && <Liq g={g} liq={liq} busy={!!m.ruler?.key?.startsWith('liq:')} />}
          <LivePrice g={g} />
          <Pills g={g} laid={laid} />
          {!bare && <Arm g={g} m={m} marks={marks ?? null} />}
          {cross && !drag && <Cross g={g} at={cross} />}
        </svg>
      )}
      {g && !runback && (
        <div className="absolute flex items-center gap-1.5" style={{ left: 4, bottom: hid > 0 ? hid + 8 : 24 }} data-chart-zoom>
          <ZoomButton label="Zoom out" onClick={() => zoomTo(g.n * 1.5, null)}>
            <path d="M3 7h8" />
          </ZoomButton>
          <ZoomButton label="Zoom in" onClick={() => zoomTo(g.n / 1.5, null)}>
            <path d="M3 7h8M7 3v8" />
          </ZoomButton>
        </div>
      )}
      {g && !runback && !g.atNow && (
        <button
          type="button"
          onClick={() => setView(v => ({ n: v.n, off: 0 }))}
          className="press absolute h-8 pl-3 pr-2 rounded-full text-[13px] font-semibold flex items-center gap-1 shadow-[0_2px_10px_rgba(11,11,12,.16)]"
          style={{ right: g.w - g.axisX + 6, bottom: hid > 0 ? hid + 8 : 24, background: 'var(--ink)', color: 'var(--on-ink)' }}
          data-chart-now
        >
          Now
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 3l4 4-4 4" />
          </svg>
        </button>
      )}
      {g && runback && <RunbackChart w={g.w} h={g.h} small={g.small} v={runback} m={m} fmt={fmt} bare={bare} />}
      {!g && <ChartSkeleton />}
    </div>
  )
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="press w-8 h-8 rounded-full grid place-items-center" style={{ background: 'color-mix(in srgb, var(--paper) 88%, transparent)', boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' }} data-zoom={label === 'Zoom in' ? 'in' : 'out'}>
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

/** When a candle was, in the words its size needs. */
const whenOf = (tf: Tf, ts: number, spanMs: number) =>
  new Date(ts).toLocaleString('en-US', tf === '1d' || spanMs > 6 * 86_400_000 ? { month: 'short', day: 'numeric' } : spanMs > 30 * 3_600_000 ? { weekday: 'short', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' })

/** The crosshair: the candle under it, its open, high, low and close, and the price where you are. */
function Cross({ g, at }: { g: Geom; at: { x: number; y: number } }) {
  if (!g.cs.length) return null
  const i = clamp(Math.round((at.x - g.x(0)) / g.step), 0, g.cs.length - 1)
  const c = g.cs[i]
  const cx = Math.round(g.x(i)) + 0.5
  if (cx < 0 || cx > g.axisX) return null
  const yy = clamp(at.y, g.top, g.bot)
  const chg = (c.c - c.o) / c.o
  const when = new Date(c.ts).toLocaleString('en-US', g.tf === '1d' ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  const pw = g.w - g.axisX - 5
  const tw = Math.max(70, when.length * 6.4 + 18)
  const sp = ' '
  const move = `${chg >= 0 ? '+' : '−'}${Math.abs(chg * 100).toFixed(2)}%`
  const ohlc = `O ${axisPx(c.o)}${sp}H ${axisPx(c.h)}${sp}L ${axisPx(c.l)}${sp}C ${axisPx(c.c)}${sp}`
  return (
    <g data-cross pointerEvents="none">
      <line x1={cx} x2={cx} y1={g.top - 8} y2={g.bot + 2} stroke={INK} strokeWidth={1} strokeDasharray="3 3" opacity={0.5} />
      <line x1={0} x2={g.axisX} y1={yy} y2={yy} stroke={INK} strokeWidth={1} strokeDasharray="3 3" opacity={0.5} />
      <g transform={`translate(${g.axisX + 3},${yy})`}>
        <rect x={0} y={-PILL_H / 2} width={pw} height={PILL_H} rx={PILL_H / 2} fill={INK} />
        <text x={pw / 2} y={4} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="var(--on-ink)" className="num">
          {axisPx(g.inv(yy))}
        </text>
      </g>
      <g transform={`translate(${clamp(cx, tw / 2 + 2, g.axisX - tw / 2)},${g.h - 9})`}>
        <rect x={-tw / 2} y={-9.5} width={tw} height={19} rx={9.5} fill={INK} />
        <text y={4} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--on-ink)">
          {when}
        </text>
      </g>
      {/* on a plate, so it reads over the levels' words and your lines */}
      <rect x={2} y={g.top - 4} width={Math.min(g.axisX - 6, ohlc.length * 6.55 + 14)} height={22} rx={7} fill={PAPER} stroke={LINE} strokeWidth={1} />
      <text x={9} y={g.top + 11} fontSize={11.5} fontWeight={600} className="num" fill={INK} data-ohlc>
        {ohlc}
        <tspan fill={c.c >= c.o ? UP : DOWN}>{move}</tspan>
      </text>
    </g>
  )
}

function Grid({ g, avoid }: { g: Geom; avoid: number[] }) {
  const step = niceStep(g.hi - g.lo, g.small ? 4 : 6)
  const ticks: number[] = []
  for (let p = Math.ceil(g.lo / step) * step; p <= g.hi; p += step) ticks.push(p)
  // Time labels on whole hours (or days), at least ~100 px apart, on the same candles as they move.
  const tfMs = TF_MS[g.tf] ?? 3_600_000
  const gap = Math.ceil((g.small ? 96 : 116) / g.step)
  const k = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 96, 168, 336, 720].find(n => n >= gap) ?? gap
  const seenFirst = g.cs.find((_, i) => g.x(i) >= 0)?.ts ?? g.cs[0].ts
  const span = g.cs[g.cs.length - 1].ts - seenFirst
  const times = g.cs.flatMap((c, i) => {
    const xx = g.x(i)
    return Math.round(c.ts / tfMs) % k === 0 && xx > 22 && xx < g.axisX - 26 ? [{ i, c, xx }] : []
  })
  return (
    <g data-grid>
      {ticks.map(p => (
        <g key={p}>
          <line x1={0} x2={g.axisX} y1={g.y(p)} y2={g.y(p)} stroke="var(--line-2)" strokeWidth={1} />
          {!avoid.some(a => Math.abs(a - g.y(p)) < 14) && (
            <text x={g.w - 6} y={g.y(p) + 3.8} textAnchor="end" fontSize={11} fill={INK3} className="num" data-tick>
              {axisPx(p)}
            </text>
          )}
        </g>
      ))}
      {times.map(({ c, xx }) => (
        <text key={c.ts} x={xx} y={g.h - 5} fontSize={11} fill={INK3} textAnchor="middle">
          {whenOf(g.tf, c.ts, span)}
        </text>
      ))}
    </g>
  )
}

/** Your agent's levels: each exactly as far as the machine has drawn it, with a ring on every touch it counted. */
/** A line of yours sitting on one of its levels: the level gives way (one pill, one label). */
const onLine = (lines: ChartLine[], p: number) => lines.some(l => l.k !== 'entry' && Math.abs(l.price - p) / p < 0.0004)

/**
 * Where each line's label sits (its baseline): at the left above its line, or below it when another label, or one of
 * its levels' lines, is in the way.
 */
function lineLabelYs(g: Geom, lines: ChartLine[], levels: number[] = []): number[] {
  const placed: number[] = []
  const crossed = (ly: number) => levels.some(p => {
    const y = g.y(p)
    return y > ly - 12 && y < ly + 4
  })
  return lines.map(l => {
    const yy = g.y(l.price)
    let ly = yy - 6
    if (placed.some(p => Math.abs(p - ly) < 13) || ly < g.top + 2 || crossed(ly)) {
      const below = yy + 14
      if (!placed.some(p => Math.abs(p - below) < 13) && !crossed(below)) ly = below
      else if (placed.some(p => Math.abs(p - ly) < 13) || ly < g.top + 2) ly = below
    }
    placed.push(ly)
    return ly
  })
}

function Levels({ g, levels, m, lines }: { g: Geom; levels: MLevel[]; m: MState; lines: ChartLine[] }) {
  const xs = g.fxToX(0)
  // A level's word ("turned 2×") never sits on a line's label or under a line: it moves to the other side of its
  // own line, and when both sides are taken it gives way (its pill on the right still says the price).
  const lys = lineLabelYs(g, lines, levels.map(l => l.price))
  const lineYs = lines.map(l => g.y(l.price))
  const clash = (ty: number) => lys.some(y => Math.abs(y - ty) < 13) || lineYs.some(y => y > ty - 12 && y < ty + 4)
  return (
    <g data-levels>
      {levels.map((l, k) => {
        const d = m.drawn[l.key] ?? 0
        if (d <= 0) return null
        const yy = g.y(l.price)
        if (yy < g.top - 6 || yy > g.bot + 6) return null
        const xe = d >= 1 ? g.axisX : g.fxToX(d)
        const touch = l.at.map(ts => g.tsToFx(ts)).filter((f): f is number => f != null && f <= d)
        const word = l.was === 'held' ? 'held' : l.was === 'turned down' ? 'turned down' : 'turned'
        const above = l.role === 'resistance' || (k === 0 && levels.length > 1)
        const first = above ? yy - 6 : yy + 14
        const other = above ? yy + 14 : yy - 6
        const ty = !clash(first) ? first : !clash(other) ? other : null
        return (
          <g key={l.key}>
            <line x1={xs - 4} x2={xe} y1={yy} y2={yy} stroke={AG} strokeWidth={1.5} strokeDasharray="2 3.5" strokeLinecap="round" />
            {touch.map(f => (
              <circle key={f} cx={g.fxToX(f)} cy={yy} r={3.6} fill={PAPER} stroke={AG} strokeWidth={1.8} className="hx-pop" />
            ))}
            {d >= 1 && ty != null && !onLine(lines, l.price) && (
              <HaloText x={6} y={ty} fill={AG} fontSize={11.5} fontWeight={600} className="num" halo={4} data-level-label>
                {word} {l.touches}×
              </HaloText>
            )}
          </g>
        )
      })}
    </g>
  )
}

const LINE_TONE: Record<LineKey, string> = { stop: DOWN, target: UP, entry: INK }

function Lines({ g, lines, levels, drag, grab, keys }: { g: Geom; lines: ChartLine[]; levels: MLevel[]; drag: LineKey | null; grab: (k: LineKey) => (e: React.PointerEvent) => void; keys: (k: LineKey, at: number) => object }) {
  const lys = lineLabelYs(g, lines, levels.map(l => l.price))
  return (
    <g data-lines>
      {lines.map((l, i) => {
        const yy = g.y(l.price)
        const c = LINE_TONE[l.k]
        const ly = lys[i]
        return (
          <g key={l.k} data-line={l.k}>
            <line x1={0} x2={g.axisX} y1={yy} y2={yy} stroke={c} strokeWidth={l.k === 'entry' ? 1 : 1.5} strokeDasharray={l.k === 'entry' ? undefined : '5 4'} style={{ transition: drag ? 'none' : 'all .35s cubic-bezier(.3,.7,.2,1)' }} />
            <HaloText x={6} y={ly} fill={c} fontSize={11.5} fontWeight={700} className="num" halo={4}>
              {l.label}
            </HaloText>
            {l.drag && (
              <rect
                data-handle={l.k}
                role="slider"
                tabIndex={0}
                aria-label={`${l.k === 'stop' ? 'Stop loss' : 'Take profit'}. Drag, or use the arrow keys, to move it.`}
                aria-valuenow={Math.round(l.price * 1e4) / 1e4}
                x={g.small ? g.w * 0.3 : 0}
                y={yy - 16}
                width={g.w - (g.small ? g.w * 0.3 : 0)}
                height={32}
                fill="transparent"
                className="hx-handle outline-none"
                style={{ cursor: drag === l.k ? 'grabbing' : 'ns-resize', touchAction: 'none' }}
                onPointerDown={grab(l.k)}
                {...keys(l.k, l.price)}
              />
            )}
          </g>
        )
      })}
    </g>
  )
}

/** The live price across: from the latest candle at now, the whole width once you've moved back in time. */
function LivePrice({ g }: { g: Geom }) {
  const yy = g.y(g.last)
  if (yy < g.top - 8 || yy > g.bot + 8) return null
  const x1 = g.lastX != null ? Math.min(g.axisX, g.lastX + g.step * 0.4) : 0
  return <line x1={x1} x2={g.axisX} y1={yy} y2={yy} stroke={INK} strokeWidth={1} strokeDasharray="1.2 3" />
}

const liqInView = (g: Geom, l: LiqMark) => {
  const yy = g.y(l.price)
  return yy >= g.top && yy <= g.bot
}

/**
 * Where this leverage closes you out. In view: a dotted red line, named at the right. Past the edge of the scale
 * (most of the time, below 10×): an arrow at that edge with the price and how far it is. While the machine
 * measures it, the words step aside for its ruler.
 */
function Liq({ g, liq, busy }: { g: Geom; liq: LiqMark; busy: boolean }) {
  const long = liq.side === 'long'
  const yy = g.y(liq.price)
  const pctTxt = `${(liq.dist * 100).toFixed(1)}%`
  const x = g.axisX - 8
  if (liqInView(g, liq))
    return (
      <g data-liq="line">
        <line x1={0} x2={g.axisX} y1={yy} y2={yy} stroke={DOWN} strokeWidth={1.3} strokeDasharray="1 3.2" strokeLinecap="round" />
        {!busy && (
          <HaloText x={x} y={long ? yy + 14 : yy - 6} textAnchor="end" fill={DOWN} fontSize={11.5} fontWeight={700} className="num" halo={4}>
            Liquidation at {liq.lev}×
          </HaloText>
        )}
      </g>
    )
  if (busy) return null
  // The edge it lies past: the bottom for a long, clear of the Now button when it shows; the top for a short, left
  // of where the machine's ring hangs when it's parked.
  const ey = long ? g.bot - 10 - (g.atNow ? 0 : 40) : g.top + 10
  const ax = long ? x - 4 : g.nowX - 20
  return (
    <g data-liq="edge">
      <HaloText x={ax - 10} y={ey + 4} textAnchor="end" fill={DOWN} fontSize={11.5} fontWeight={700} className="num" halo={4}>
        {g.small ? 'Liquidation' : `At ${liq.lev}×, liquidation`} {axisPx(liq.price)} · {pctTxt} {long ? 'below' : 'above'}
      </HaloText>
      <path d={long ? `M${ax - 4} ${ey - 3}l4 5 4-5M${ax} ${ey - 7}v12` : `M${ax - 4} ${ey + 3}l4-5 4 5M${ax} ${ey + 7}v-12`} fill="none" stroke={DOWN} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  )
}

function YouDot({ g, you }: { g: Geom; you: YouMark }) {
  const f = you.ts != null ? g.cs.findIndex((c, i) => c.ts <= you.ts! && (g.cs[i + 1]?.ts ?? Infinity) > you.ts!) : -1
  const cx = f >= 0 ? g.x(f) : g.atNow ? (g.lastX ?? g.nowX) : null
  if (cx == null) return null
  return <circle cx={cx} cy={g.y(you.price)} r={5.2} fill={INK} stroke={PAPER} strokeWidth={1.8} data-you-dot />
}

type Pill = { k: string; y: number; text: string; fill: string; stroke: string; color: string; fixed?: boolean }
const PILL_H = 18

/** Where each pill sits on the price scale: the live price fixed, the rest stacked clear of each other. */
function layPills(g: Geom, levels: MLevel[], m: MState, lines: ChartLine[], liq: LiqMark | null = null) {
  const items: Pill[] = [{ k: 'live', y: g.y(g.last), text: axisPx(g.last), fill: INK, stroke: INK, color: 'var(--on-ink)', fixed: true }]
  if (liq && liqInView(g, liq)) items.push({ k: 'liq', y: g.y(liq.price), text: axisPx(liq.price), fill: PAPER, stroke: DOWN, color: DOWN })
  for (const l of lines) {
    if (l.k === 'entry') continue
    items.push({ k: l.k, y: g.y(l.price), text: axisPx(l.price), fill: l.k === 'stop' ? DOWN : UP, stroke: l.k === 'stop' ? DOWN : UP, color: '#fff' })
  }
  for (const l of levels) {
    if ((m.drawn[l.key] ?? 0) < 1 || onLine(lines, l.price)) continue
    const yy = g.y(l.price)
    if (yy < g.top - 6 || yy > g.bot + 6) continue
    items.push({ k: l.key, y: yy, text: axisPx(l.price), fill: PAPER, stroke: AG, color: AG })
  }
  return stack(items, PILL_H, g.top - 14, g.h - 18)
}

function Pills({ g, laid }: { g: Geom; laid: (Pill & { at: number })[] }) {
  const H = PILL_H
  const x = g.axisX + 3
  const w = g.w - g.axisX - 5
  return (
    <g data-pills>
      {laid.map(p => (
        <g key={p.k} style={{ transform: `translateY(${p.at}px)`, transition: 'transform .45s cubic-bezier(.3,.7,.2,1)' }} data-pill={p.k.includes(':') ? 'level' : p.k}>
          <rect x={x - 1} y={-H / 2 - 1} width={w + 2} height={H + 2} rx={(H + 2) / 2} fill={PAPER} />
          <rect x={x} y={-H / 2} width={w} height={H} rx={H / 2} fill={p.fill} stroke={p.stroke} strokeWidth={1.4} />
          <text x={x + w / 2} y={4} textAnchor="middle" fontSize={11.5} fontWeight={700} fill={p.color} className="num">
            {p.text}
          </text>
        </g>
      ))}
    </g>
  )
}

/**
 * The machine: a rail with ticks along the top, a heavy carriage on it, the arm hanging from the carriage's
 * sleeve, and the agent's ring at the end. Pen down fills the ring's centre.
 */
/**
 * The thirteen graduations at the start of the rail, 5 · 5 · 3, drawn with the marks the agent page draws: a dot
 * for each of your trades, a ring for each of its calls, a dot and a ring for each of your yeses.
 */
export type Marks = { you: number; calls: number; yes: number }
const markX = (g: Geom, i: number) => g.fxToX(0) + 4 + (i < 5 ? i * 9 : i < 10 ? 8 + i * 9 : 106 + (i - 10) * 13)
/** An empty graduation: the pencil grey the agent page uses. */
const PENCIL = '#A3A39E'
const earned = (marks: Marks | null, i: number) => (marks ? (i < 5 ? i < marks.you : i < 10 ? i - 5 < marks.calls : i - 10 < marks.yes) : false)

function Arm({ g, m, marks }: { g: Geom; m: MState; marks: Marks | null }) {
  const hx = g.fxToX(Math.max(-0.2, Math.min(1, m.fx)))
  const hy = m.p == null ? RAIL_Y + RAISED : g.y(m.p)
  const x0 = g.fxToX(0) - 6
  const x1 = g.axisX - 2
  const gradEnd = markX(g, 12) + 12
  const ticks: number[] = []
  for (let x = gradEnd + 12; x <= x1; x += 12) ticks.push(x)
  const ruler = m.ruler
  const tagLeft = hx > g.axisX - 120
  return (
    <g data-arm aria-hidden>
      <line x1={x0} x2={x1} y1={RAIL_Y} y2={RAIL_Y} stroke={INK} strokeWidth={1} />
      {ticks.map(x => (
        <line key={x} x1={x + 0.5} x2={x + 0.5} y1={RAIL_Y - 3} y2={RAIL_Y} stroke={INK} strokeWidth={1} opacity={0.22} />
      ))}
      {/* pencil until earned, ink after, never removed; a loss inks the same */}
      <g data-graduations>
        {Array.from({ length: 13 }, (_, i) => {
          const x = markX(g, i)
          const on = earned(marks, i)
          const cy = RAIL_Y - 6
          const cls = on && m.ink === i ? 'hx-inkmark' : undefined
          const kind = on ? 'ink' : 'pencil'
          if (i < 5) return on ? <circle key={i} cx={x} cy={cy} r={2.7} fill={INK} className={cls} data-mark={kind} /> : <circle key={i} cx={x} cy={cy} r={2.3} fill="none" stroke={PENCIL} strokeWidth={1} data-mark={kind} />
          if (i < 10)
            return on ? <circle key={i} cx={x} cy={cy} r={2.55} fill="none" stroke={AG} strokeWidth={1.5} className={cls} data-mark={kind} /> : <circle key={i} cx={x} cy={cy} r={2.6} fill="none" stroke={PENCIL} strokeWidth={1} strokeDasharray="1 1.3" data-mark={kind} />
          return (
            <g key={i} className={cls} data-mark={kind}>
              {on ? <circle cx={x - 3.1} cy={cy} r={2.2} fill={INK} /> : <circle cx={x - 3.1} cy={cy} r={1.9} fill="none" stroke={PENCIL} strokeWidth={1} />}
              {on ? <circle cx={x + 2.7} cy={cy} r={2.15} fill="none" stroke={AG} strokeWidth={1.3} /> : <circle cx={x + 2.7} cy={cy} r={2.3} fill="none" stroke={PENCIL} strokeWidth={1} strokeDasharray="1 1.3" />}
            </g>
          )
        })}
      </g>
      {ruler && (
        <g data-ruler>
          {(() => {
            const rx = g.fxToX(ruler.fx)
            const c = ruler.tone === 'down' ? DOWN : ruler.tone === 'up' ? UP : ruler.tone === 'agent' ? AG : INK
            const ya = g.y(ruler.a)
            const yb = g.y(ruler.b)
            return (
              <>
                <line x1={rx - 5} x2={rx + 5} y1={ya} y2={ya} stroke={c} strokeWidth={1.4} />
                <line x1={rx} x2={rx} y1={ya} y2={yb} stroke={c} strokeWidth={1.4} strokeDasharray={ruler.open ? '4 3' : undefined} />
                {ruler.k >= 1 && !ruler.open && <line x1={rx - 5} x2={rx + 5} y1={yb} y2={yb} stroke={c} strokeWidth={1.4} />}
                {ruler.k >= 1 && ruler.open && <path d={yb > ya ? `M${rx - 5} ${yb - 6}l5 6 5-6` : `M${rx - 5} ${yb + 6}l5-6 5 6`} fill="none" stroke={c} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
              </>
            )
          })()}
        </g>
      )}
      {/* carriage on the rail, its sleeve, then the arm down to the ring */}
      <rect x={hx - 12} y={RAIL_Y - 5.5} width={24} height={11} rx={2.5} fill={INK} />
      <rect x={hx - 7} y={RAIL_Y - 1.2} width={14} height={2.4} rx={1.2} fill={PAPER} opacity={0.9} />
      <rect x={hx - 2.6} y={RAIL_Y + 5} width={5.2} height={6} fill={INK} />
      {hy - 8 > RAIL_Y + 11 && <line x1={hx} x2={hx} y1={RAIL_Y + 11} y2={hy - 8} stroke={INK3} strokeWidth={1} />}
      <circle cx={hx} cy={hy} r={7.2} fill={PAPER} stroke={AG} strokeWidth={m.pen ? 4.4 : 3.4} />
      {m.pen && <circle cx={hx} cy={hy} r={2.2} fill={AG} />}
      {m.tag && (
        <HaloText x={tagLeft ? hx - 13 : hx + 13} y={hy + 4} textAnchor={tagLeft ? 'end' : 'start'} fill={INK} fontSize={12} fontWeight={700} className="num" halo={5} data-arm-tag>
          {m.tag}
        </HaloText>
      )}
    </g>
  )
}

/**
 * A closed trade, point by point: a little of the price before it (grey), then the path while you were in,
 * traced by the machine in magenta, with its three notes. Too short to have a path: In and Out, and the
 * sentence that says so.
 */
function RunbackChart({ w, h, small, v, m, fmt, bare = false }: { w: number; h: number; small: boolean; v: RunbackView; m: MState; fmt: (p: number) => string; bare?: boolean }) {
  const { rb } = v
  const axisW = small ? 52 : 62
  const axisX = w - axisW
  const top = 46
  const bot = h - 24
  const all = [...rb.before, ...rb.path]
  const t0 = Math.min(v.openedAt - Math.max(rb.heldMs * 0.25, 8000), all[0]?.t ?? v.openedAt)
  const t1 = v.closedAt + Math.max(rb.heldMs * 0.12, 4000)
  const prices = [v.entry, v.exit, ...all.map(s => s.p)]
  let lo = Math.min(...prices)
  let hi = Math.max(...prices)
  if (v.stop != null && Math.abs(v.stop - v.entry) < (hi - lo) * 1.6 + v.entry * 0.002) ((lo = Math.min(lo, v.stop)), (hi = Math.max(hi, v.stop)))
  const minSpan = v.entry * 0.0016
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2
    lo = mid - minSpan / 2
    hi = mid + minSpan / 2
  }
  const pad = (hi - lo) * 0.14
  lo -= pad
  hi += pad
  const X = (t: number) => 10 + ((t - t0) / (t1 - t0)) * (axisX - 34)
  const Y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
  const k = m.trace ?? 0
  // The machine's head rides the path at the traced moment.
  const tNow = v.openedAt + (v.closedAt - v.openedAt) * k
  const pts = rb.short ? [] : rb.path
  let head = { x: X(v.openedAt), y: Y(v.entry) }
  const drawn: string[] = []
  if (pts.length) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      if (a.t > tNow) {
        const b = pts[i - 1]
        if (b) {
          const f = (tNow - b.t) / Math.max(1, a.t - b.t)
          const p = b.p + (a.p - b.p) * f
          head = { x: X(tNow), y: Y(p) }
          drawn.push(`${head.x},${head.y}`)
        }
        break
      }
      head = { x: X(a.t), y: Y(a.p) }
      drawn.push(`${head.x},${head.y}`)
    }
  } else head = { x: X(v.openedAt) + (X(v.closedAt) - X(v.openedAt)) * k, y: Y(v.entry) + (Y(v.exit) - Y(v.entry)) * k }
  const step = niceStep(hi - lo, 3)
  const ticks: number[] = []
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) ticks.push(p)
  const fmtT = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(rb.heldMs < 120_000 ? { second: '2-digit' } : {}) })
  const noteAt = (n: (typeof rb.notes)[number]) => n.t <= tNow + 1
  const ticksRail: number[] = []
  for (let x = 4; x <= axisX - 2; x += 12) ticksRail.push(x)
  return (
    <svg width={w} height={h} className="absolute inset-0 overflow-visible" role="img" aria-label={`Your trade, run back: ${rb.line}`} data-runback>
      <text x={8} y={RAIL_Y + 22} fontSize={11} fontWeight={700} letterSpacing=".06em" fill={INK3} className="cap">
        {v.every === '5m' ? 'Example trade, run back' : rb.heldMs < 180_000 ? 'Your trade, second by second' : 'Your trade, minute by minute'}
      </text>
      {ticks.map(p => (
        <g key={p}>
          <line x1={0} x2={axisX} y1={Y(p)} y2={Y(p)} stroke="var(--line-2)" />
          <text x={w - 6} y={Y(p) + 3.8} textAnchor="end" fontSize={11} fill={INK3} className="num">
            {axisPx(p)}
          </text>
        </g>
      ))}
      <line x1={0} x2={axisX} y1={Y(v.entry)} y2={Y(v.entry)} stroke={INK} strokeWidth={1} strokeDasharray="2 3" opacity={0.6} />
      {v.stop != null && Y(v.stop) > top - 4 && Y(v.stop) < bot + 4 && (
        <g>
          <line x1={0} x2={axisX} y1={Y(v.stop)} y2={Y(v.stop)} stroke={DOWN} strokeWidth={1.4} strokeDasharray="5 4" />
          <HaloText x={axisX - 6} y={Y(v.stop) + 14} textAnchor="end" fill={DOWN} fontSize={11.5} fontWeight={700} className="num" halo={4}>
            Stop {axisPx(v.stop)}
          </HaloText>
        </g>
      )}
      {rb.before.length > 1 && <polyline points={rb.before.map(s => `${X(s.t)},${Y(s.p)}`).join(' ')} fill="none" stroke={INK3} strokeWidth={1.3} strokeLinejoin="round" />}
      {rb.short ? (
        <line x1={X(v.openedAt)} y1={Y(v.entry)} x2={head.x} y2={head.y} stroke={AG} strokeWidth={2} strokeDasharray="2 4" strokeLinecap="round" />
      ) : (
        drawn.length > 1 && <polyline points={drawn.join(' ')} fill="none" stroke={AG} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
      )}
      <circle cx={X(v.openedAt)} cy={Y(v.entry)} r={5.2} fill={INK} stroke={PAPER} strokeWidth={1.8} />
      {rb.notes.map(n => {
        if (!noteAt(n)) return null
        const nx = X(n.t)
        const ny = Y(n.p)
        // "In" sits to the left of its dot, clear of the path that leaves it to the right.
        if (n.kind === 'in' && nx > 76)
          return (
            <HaloText key={n.kind} x={nx - 10} y={ny + 4} textAnchor="end" fill={INK} fontSize={12} fontWeight={700} className="num hx-fade" halo={5} data-note={n.kind}>
              {n.text}
            </HaloText>
          )
        const below = n.kind === 'worst' ? (v.side === 'long' ? true : false) : n.kind === 'in' ? ny < (top + bot) / 2 : ny > (top + bot) / 2
        const anchor = nx > axisX - 110 ? 'end' : nx < 70 ? 'start' : 'middle'
        return (
          <HaloText key={n.kind} x={nx} y={below ? ny + 19 : ny - 11} textAnchor={anchor} fill={INK} fontSize={12} fontWeight={700} className="num hx-fade" halo={5} data-note={n.kind}>
            {n.text}
          </HaloText>
        )
      })}
      {rb.short && k >= 1 && (
        <HaloText x={(X(v.openedAt) + X(v.closedAt)) / 2} y={Math.max(top + 14, Math.min(Y(v.entry), Y(v.exit)) - 30)} textAnchor="middle" fill={INK3} fontSize={12.5} fontWeight={600} halo={5}>
          {rb.line}
        </HaloText>
      )}
      <text x={X(v.openedAt)} y={h - 5} fontSize={11} fill={INK3} textAnchor="middle" className="num">
        {fmtT(v.openedAt)}
      </text>
      <text x={X(v.closedAt)} y={h - 5} fontSize={11} fill={INK3} textAnchor="middle" className="num">
        {fmtT(v.closedAt)}
      </text>
      {/* the machine, on its rail, tracing; on the desk, only its ring traces the path */}
      {!bare && (
        <>
          <line x1={4} x2={axisX - 2} y1={RAIL_Y} y2={RAIL_Y} stroke={INK} strokeWidth={1} />
          {ticksRail.map((x, i) => (
            <line key={x} x1={x + 0.5} x2={x + 0.5} y1={RAIL_Y - (i % 5 === 0 ? 5 : 3)} y2={RAIL_Y} stroke={INK} strokeWidth={1} opacity={i % 5 === 0 ? 0.9 : 0.35} />
          ))}
          <rect x={head.x - 12} y={RAIL_Y - 5.5} width={24} height={11} rx={2.5} fill={INK} />
          <rect x={head.x - 7} y={RAIL_Y - 1.2} width={14} height={2.4} rx={1.2} fill={PAPER} opacity={0.9} />
          <rect x={head.x - 2.6} y={RAIL_Y + 5} width={5.2} height={6} fill={INK} />
          <line x1={head.x} x2={head.x} y1={RAIL_Y + 11} y2={head.y - 8} stroke={INK3} strokeWidth={1} />
        </>
      )}
      <circle cx={head.x} cy={head.y} r={7.2} fill={PAPER} stroke={AG} strokeWidth={m.pen ? 4.4 : 3.4} />
      {m.pen && <circle cx={head.x} cy={head.y} r={2.2} fill={AG} />}
      <circle cx={X(v.closedAt)} cy={Y(v.exit)} r={0} fill="none" />
      <line x1={0} x2={0} y1={0} y2={0} stroke={LINE} />
    </svg>
  )
}

export function ChartSkeleton() {
  return (
    <div className="absolute inset-0 pt-10 pb-7 pr-[64px] flex items-stretch gap-[3px] skel-q" aria-hidden data-skeleton>
      {Array.from({ length: 34 }).map((_, i) => {
        const mid = 50 + Math.sin(i * 0.45) * 22 + (((i * 37) % 11) - 5)
        const body = 7 + ((i * 53) % 13)
        const wick = body + 8 + ((i * 29) % 12)
        return (
          <span key={i} className="relative flex-1">
            <span className="absolute left-1/2 w-px -translate-x-1/2" style={{ top: `${mid - wick / 2}%`, height: `${wick}%`, background: 'var(--line-2)' }} />
            <span className="absolute left-1/2 -translate-x-1/2" style={{ top: `${mid - body / 2}%`, height: `${body}%`, width: 'min(5px, 62%)', background: i % 3 ? 'var(--line-2)' : 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line-2)' }} />
          </span>
        )
      })}
    </div>
  )
}
