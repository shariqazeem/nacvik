'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { px, usd } from '@/lib/client/format'
import { levels } from '@/lib/ta/structure'
import { type Candle, type Tf } from '@/lib/markets/types'
import { fromView, heldWithoutStop, indexAt, lessonOf, money, movesOf, pickTf, realChartLessons, summaryOf, windowOf, type Move, type ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import { useWide } from '@/components/venue/lib'
import { Dot, Ex, Ring, signed, tone } from './bits'
import { useHx } from './state'
import { Marks } from './Ready'

/**
 * The replay: a closed trade played back on its own real candles, in under nine seconds. The lights go
 * down (the kit's ink stage), the chart draws up to the entry, your dot lands, the stop and take profit are
 * set, the bars run to the exit while the result rides along, and each of the five moves gets its verdict.
 * A stopped trade's chart runs on: what holding it without the stop would be worth now. Then the lights
 * come up on the lesson: what you learned, what your agent learned, and what it cost against what you'd
 * chosen. Skippable, never looping; with reduced motion it is the lesson card alone.
 */

const DAY = 86_400_000

/** "Fri 8 AM", or "Fri 8:35 AM" on the short frames, in your own time zone. */
const stamp = (ms: number, tf: Tf) => {
  const d = new Date(ms)
  const h = d.getHours()
  const m = tf === '5m' || tf === '15m' ? `:${String(d.getMinutes()).padStart(2, '0')}` : ''
  return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${h % 12 || 12}${m} ${h < 12 ? 'AM' : 'PM'}`
}

/** A closed trade of yours, as the replay reads it. */
export const replayOf = (p: PositionView) => fromView(p)

/**
 * Lessons on real SOL charts: trades on the last 24 days of real hourly candles, labelled Example, with no
 * money. The window ends at today's 00:00 UTC, so the lessons stay the same all day.
 */
export function useLessons(enabled = true) {
  const day = Math.floor(Date.now() / DAY) * DAY
  const q = useQuery({
    queryKey: ['replay-lessons', day],
    enabled,
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=pac-SOL&tf=1h&from=${day - 24 * DAY}&to=${day}`, { signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    staleTime: 60 * 60_000,
    retry: 2,
  })
  const lessons = useMemo(() => (q.data ? realChartLessons('SOL', 'pac-SOL', q.data, 3).sort((a, b) => b.closedAt - a.closedAt) : []), [q.data])
  return { lessons, loading: enabled && q.isLoading, failed: q.isError }
}

/** All the trade's numbers for one screen: its candles, where each part is, its moves and its lesson. */
export function useReplayData(t: ReplayTrade | null) {
  const tf: Tf = t?.example ? t.example.tf : pickTf(t ? t.closedAt - t.openedAt : 3600)
  const w = t && !t.example ? windowOf(t, tf, Date.now()) : null
  const q = useQuery({
    queryKey: ['replay-candles', t?.marketId, tf, w?.from, w?.to],
    enabled: Boolean(t && !t.example && w),
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(t!.marketId)}&tf=${tf}&from=${w!.from}&to=${w!.to}`, { signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    staleTime: 10 * 60_000,
    retry: 2,
  })
  const candles = t?.example ? t.example.candles : (q.data ?? null)
  return useMemo(() => {
    if (!t || !candles || candles.length < 4) return { t, tf, candles: null, failed: q.isError, ready: false as const }
    const iIn = indexAt(candles, t.openedAt * 1000, tf)
    const iOut = Math.max(iIn, indexAt(candles, t.closedAt * 1000, tf))
    // The level your agent would have drawn: the nearest one under a long (over a short) that held twice before the entry.
    let level = t.example?.level ?? null
    if (level == null && iIn > 24) {
      const lv = levels(candles.slice(0, iIn + 1)).filter(l => l.touches >= 2 && Math.abs(l.price - t.entry) / t.entry < 0.03)
      const pick = t.side === 'long' ? lv.filter(l => l.price <= t.entry).sort((a, b) => b.price - a.price)[0] : lv.filter(l => l.price >= t.entry).sort((a, b) => a.price - b.price)[0]
      level = pick?.price ?? null
    }
    const moves = movesOf(t, candles, tf)
    const held = heldWithoutStop(t, candles, tf)
    return { t, tf, candles, failed: false, ready: true as const, iIn, iOut, level, moves, held, summary: summaryOf(moves) }
  }, [t, candles, tf, q.isError])
}

export type Ready = Extract<ReturnType<typeof useReplayData>, { ready: true }>

/** The candle a trade is in while it plays, and the price it has reached: from the entry, close by close, to the exit. */
export type Live = { i: number; price: number; from: number }

/** Spread right-hand labels so none sits on another. */
function spread<T extends { y: number }>(ls: T[], gap = 15): T[] {
  const s = [...ls].sort((a, b) => a.y - b.y)
  for (let i = 1; i < s.length; i++) if (s[i].y - s[i - 1].y < gap) s[i] = { ...s[i], y: s[i - 1].y + gap }
  return s
}

/**
 * The trade on its chart, drawn up to `until` (a candle index, fractional while it plays).
 * `play` is the replay itself, with labels and the Set up · Open · Closed line; `card` is the lesson's
 * still; `thumb` is a row's picture in Replays.
 */
export function ReplayChart({
  d,
  until,
  height,
  variant = 'play',
  stage,
  live,
  range,
  onStopDrag,
  bare = false,
}: {
  d: Ready
  until?: number
  height: number
  variant?: 'play' | 'card' | 'thumb'
  stage?: { entered: boolean; exited: boolean }
  live?: Live | null
  /** A fixed price range, so the chart holds still while the stop moves. */
  range?: { lo: number; hi: number }
  /** When set, the stop is a handle: drag it (or use the arrow keys) and this gets the new price. */
  onStopDrag?: (price: number) => void
  /** The replay without its Set up · Open · Closed line: the times only. */
  bare?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(variant === 'thumb' ? 104 : 360)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || 360))
    ro.observe(el)
    setW(el.clientWidth || 360)
    return () => ro.disconnect()
  }, [])
  const { t, candles: cs, iIn, iOut, level, moves } = d
  const play = variant === 'play'
  const thumb = variant === 'thumb'
  const u = until ?? cs.length - 1
  const L = thumb ? 4 : 8
  const R = play ? 104 : variant === 'card' ? 88 : 4
  const T = play ? 30 : thumb ? 6 : 14
  const B = play ? (bare ? 24 : 64) : thumb ? 6 : 12
  const n = cs.length
  const xw = (W - L - R) / n
  const x = (i: number) => L + (i + 0.5) * xw
  const lo0 = Math.min(...cs.map(c => c.l))
  const hi0 = Math.max(...cs.map(c => c.h))
  const span = hi0 - lo0 || hi0 * 0.01
  const inRange = (p: number | null): p is number => p != null && p > lo0 - span * 0.6 && p < hi0 + span * 0.6
  const lines = !thumb
  const ps = [lo0, hi0, t.entry, ...(lines && inRange(t.stop) ? [t.stop] : []), ...(lines && inRange(t.target) ? [t.target] : [])]
  const lo = range ? range.lo : Math.min(...ps)
  const hi = range ? range.hi : Math.max(...ps)
  const pad = (hi - lo) * 0.06
  const y = (p: number) => T + ((hi + pad - p) / (hi - lo + 2 * pad)) * (height - T - B)
  const priceAtY = (Y: number) => hi + pad - ((Y - T) / (height - T - B)) * (hi - lo + 2 * pad)
  const dragging = useRef(false)
  const svgRef = useRef<SVGSVGElement>(null)
  const pointerY = (e: React.PointerEvent) => e.clientY - (svgRef.current?.getBoundingClientRect().top ?? 0)
  const bw = Math.max(thumb ? 1 : 1.4, Math.min(9, xw * 0.62))
  const shown = Math.floor(u)
  // While it plays, the replay says when the entry and the exit land (a trade inside one candle still gets its open part).
  const entered = stage ? stage.entered : u >= iIn
  const out = stage ? stage.exited : u >= iOut
  const wait = moves.find(m => m.key === 'wait')
  const iBest = wait ? indexAt(cs, wait.ms, d.tf) : -1
  // The level's earlier touches, each a ring, at least four candles apart.
  const touches: number[] = []
  if (level != null && !thumb)
    for (let i = 0; i < iIn; i++) {
      const c = cs[i]
      if (Math.abs((t.side === 'long' ? c.l : c.h) - level) / level < 0.0035 && (!touches.length || i - touches[touches.length - 1] >= 4)) touches.push(i)
    }
  const xIn = x(iIn)
  const xOut = x(iOut)
  const exitY = t.exit != null ? y(t.exit) : y(t.entry)
  const result = t.pnl >= 0 ? 'var(--up)' : 'var(--down)'
  const filled = out && t.exit != null ? (t.reason === 'stop' ? 'stop' : t.reason === 'target' ? 'tp' : null) : null
  const right = play
    ? spread(
        [
          ...(entered && inRange(t.target) ? [{ k: 'tp', y: y(t.target) + 4, text: filled === 'tp' ? `Take profit filled` : `Take profit ${px(t.target)}`, color: 'var(--up)', bold: filled === 'tp' }] : []),
          ...(entered && inRange(t.stop) && !onStopDrag ? [{ k: 'stop', y: y(t.stop) + 4, text: filled === 'stop' ? `Stop filled` : `Stop ${px(t.stop)}`, color: 'var(--down)', bold: filled === 'stop' }] : []),
          ...(out && t.exit != null && !filled ? [{ k: 'out', y: exitY + 4, text: `Out ${px(t.exit)}`, color: 'var(--ink)', bold: true }] : []),
          ...(level != null && u >= 0 ? [{ k: 'level', y: y(level) + 4, text: `The level ${px(level)}`, color: 'var(--agent)', bold: false }] : []),
        ],
        15,
      )
    : []
  const part = !entered ? 0 : !out ? 1 : 2
  return (
    <div ref={box} className="w-full" style={{ height }} data-replay-chart={variant}>
      <svg
        ref={svgRef}
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={`${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} on its real candles`}
        className="block"
        style={onStopDrag ? { touchAction: 'pan-x' } : undefined}
        onPointerDown={
          onStopDrag && t.stop != null
            ? e => {
                if (Math.abs(pointerY(e) - y(t.stop!)) > 26) return
                dragging.current = true
                ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)
                onStopDrag(priceAtY(pointerY(e)))
              }
            : undefined
        }
        onPointerMove={onStopDrag ? e => dragging.current && onStopDrag(priceAtY(pointerY(e))) : undefined}
        onPointerUp={onStopDrag ? () => (dragging.current = false) : undefined}
        onPointerCancel={onStopDrag ? () => (dragging.current = false) : undefined}
      >
        {level != null && !thumb && (
          <g opacity={entered || !play ? 1 : Math.min(1, Math.max(0, u / Math.max(1, iIn)))}>
            <line x1={L} x2={W - R + (play ? 0 : 8)} y1={y(level)} y2={y(level)} stroke="var(--agent)" strokeWidth={1.4} strokeDasharray="4 4" />
            {touches
              .filter(i => i <= shown)
              .map(i => (
                <circle key={i} cx={x(i)} cy={y(level)} r={play ? 4.4 : 3.6} fill="var(--paper)" stroke="var(--agent)" strokeWidth={1.8} />
              ))}
          </g>
        )}
        {cs.map((c0, i) => {
          // While the trade is open, the candle it's in grows with the price; the ones after it wait.
          const growing = live && !out ? (i > live.i ? null : i === live.i ? live : undefined) : undefined
          if (growing === null || (!(live && !out) && i > shown)) return null
          const c = growing ? { ...c0, c: growing.price, h: Math.max(c0.o, growing.price, growing.from), l: Math.min(c0.o, growing.price, growing.from) } : c0
          const after = i > iOut
          const up = c.c >= c.o
          const col = after ? 'var(--ink-3)' : 'var(--ink)'
          const top = y(Math.max(c.o, c.c))
          const bot = y(Math.min(c.o, c.c))
          return (
            <g key={c.ts} opacity={after ? 0.5 : 1}>
              <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeWidth={thumb ? 0.8 : 1} />
              <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(thumb ? 0.8 : 1, bot - top)} fill={up ? 'var(--paper)' : col} stroke={col} strokeWidth={thumb ? 0.8 : 1} />
            </g>
          )
        })}
        {entered && lines && inRange(t.stop) && <line x1={xIn} x2={W - R + (play ? 0 : 8)} y1={y(t.stop)} y2={y(t.stop)} stroke="var(--down)" strokeWidth={play ? 1.5 : 1.2} />}
        {entered && lines && inRange(t.target) && <line x1={xIn} x2={W - R + (play ? 0 : 8)} y1={y(t.target)} y2={y(t.target)} stroke="var(--up)" strokeWidth={play ? 1.5 : 1.2} />}
        {thumb && t.exit != null && <line x1={xIn} x2={xOut} y1={y(t.entry)} y2={exitY} stroke={result} strokeWidth={1.8} strokeLinecap="round" />}
        {!thumb && wait?.verdict === 'cost' && iBest >= 0 && u >= iBest && (
          <ellipse cx={x(iBest)} cy={y(t.side === 'long' ? cs[iBest].h : cs[iBest].l)} rx={Math.max(10, xw * 1.8)} ry={play ? 15 : 11} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
        )}
        {entered && (
          <g>
            <circle cx={xIn} cy={y(t.entry)} r={thumb ? 3 : play ? 5.5 : 4.5} fill="var(--ink)" stroke="var(--paper)" strokeWidth={thumb ? 1.2 : 2} />
            {play && (
              <text x={Math.min(xIn + 9, W - R - 80)} y={y(t.entry) - 11} fontSize={12.5} fontWeight={700} fill="var(--ink)" stroke="var(--paper)" strokeWidth={4} paintOrder="stroke" className="num">
                {t.example ? 'In' : t.who === 'agent' ? 'It' : 'You'} · {px(t.entry)}
              </text>
            )}
          </g>
        )}
        {out && t.exit != null && <circle cx={xOut} cy={exitY} r={thumb ? 2.6 : play ? 6.5 : 5} fill="var(--paper)" stroke={result} strokeWidth={thumb ? 1.6 : 2.4} />}
        {variant === 'card' && t.exit != null && (
          <text x={W - R + 12} y={exitY + 6} fontSize={17} fontWeight={800} fill={result} className="num wide">
            {signed(t.pnl)}
          </text>
        )}
        {right.map(l => (
          <text key={l.k} x={W - R + 7} y={l.y} fontSize={12} fontWeight={l.bold ? 700 : 600} fill={l.color} className="num">
            {l.text}
          </text>
        ))}
        {onStopDrag && t.stop != null && (
          <g
            role="slider"
            tabIndex={0}
            aria-label="Your stop"
            aria-valuenow={Math.round(t.stop * 100) / 100}
            aria-valuetext={`Stop ${px(t.stop)}`}
            onKeyDown={e => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              onStopDrag(t.stop! * (e.key === 'ArrowUp' ? 1.001 : 0.999))
            }}
            style={{ cursor: 'ns-resize', outline: 'none' }}
            data-stop-handle
          >
            <text x={W - 36} y={y(t.stop) + 4} textAnchor="end" fontSize={12} fontWeight={700} fill="var(--down)" stroke="var(--paper)" strokeWidth={4} paintOrder="stroke" className="num">
              Stop {px(t.stop)}
            </text>
            <circle cx={W - 16} cy={y(t.stop)} r={14} fill="var(--paper)" stroke="var(--down)" strokeWidth={2} />
            <path d={`M${W - 21} ${y(t.stop) - 3} l5 -5 l5 5 M${W - 21} ${y(t.stop) + 3} l5 5 l5 -5`} fill="none" stroke="var(--down)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        )}
        {play && (
          <g className="num">
            <g fontSize={11.5} fill="var(--ink-3)">
              <text x={x(0)} y={height - (bare ? 6 : 46)}>
                {stamp(cs[0].ts, d.tf)}
              </text>
              <text x={xIn} y={height - (bare ? 6 : 46)} textAnchor={xIn - x(0) < 120 ? 'start' : 'middle'}>
                {stamp(cs[iIn].ts, d.tf)}
              </text>
            </g>
            {!bare && <line x1={x(0)} x2={x(n - 1)} y1={height - 31} y2={height - 31} stroke="var(--line)" strokeWidth={2} />}
            {!bare && <line x1={x(0)} x2={u < 0 ? x(0) : x(Math.min(u, n - 1))} y1={height - 31} y2={height - 31} stroke="var(--ink)" strokeWidth={2} />}
            {!bare && [x(0), xIn, xOut].map((xx, i) => (
              <line key={i} x1={xx} x2={xx} y1={height - 36} y2={height - 26} stroke={part >= i ? 'var(--ink)' : 'var(--ink-3)'} strokeWidth={1.5} />
            ))}
            {!bare && (
              [
                [0, x(0), 'Set up'],
                [1, xIn, 'Open'],
                [2, Math.max(xOut, xIn + 50), 'Closed'],
              ] as const
            ).map(([i, xx, s]) => (
              <text key={s} x={xx} y={height - 9} fontSize={12.5} fontWeight={part === i ? 700 : 500} fill={part === i ? 'var(--ink)' : 'var(--ink-3)'}>
                {s}
              </text>
            ))}
          </g>
        )}
      </svg>
    </div>
  )
}

/**
 * The timeline of one replay, in ms. "The replay." for 0.8 s; the chart draws to the entry by 1.9 s; the
 * entry, then the stop, each get their caption; the trade runs for 1.6–2.8 s however many candles it
 * lasted; the exit holds; a stopped trade's chart runs on. Under nine seconds in all.
 */
export function plan(d: Ready, fast = false) {
  const bars = Math.max(1, d.iOut - d.iIn)
  const pre = fast ? 0 : 800
  const set = fast ? 1100 : 1900
  const stop = fast ? 1500 : 2700
  const run = fast ? 1800 : 3300
  const per = (fast ? Math.min(1900, Math.max(1300, bars * 110)) : Math.min(2800, Math.max(1600, bars * 140))) / bars
  const out = run + bars * per
  const tail = d.held ? (fast ? 900 : 1000) : 0
  const tailAt = out + (fast ? 450 : 800)
  return { pre, set, stop, run, per, out, tail, tailAt, lights: d.held ? tailAt + tail + (fast ? 300 : 1150) : out + (fast ? 500 : 1300) }
}
export type Plan = ReturnType<typeof plan>

/** Where the replay is at time ms: entered and exited, the candle the trade is in, and what it's worth. */
export function frameAt(d: Ready, p: Plan, ms: number) {
  const t = d.t
  const dirn = t.side === 'long' ? 1 : -1
  const worth = (price: number) => (t.size * dirn * (price - t.entry)) / t.entry - t.fees / 2
  const entered = ms >= p.set
  const exited = ms >= p.out
  // The open part is one path: the entry, each candle's close, the exit. Each candle on it grows in turn.
  const segs = d.iOut > d.iIn ? d.iOut - d.iIn + 1 : 1
  const exitPx = t.exit ?? d.candles[d.iOut].c
  const live: Live | null = !entered || exited ? null : (() => {
    const f = Math.max(0, Math.min(0.9999, (ms - p.run) / Math.max(1, p.out - p.run))) * segs
    const seg = Math.floor(f)
    const i = d.iIn + seg
    const from = seg === 0 ? t.entry : d.candles[i - 1].c
    const to = i >= d.iOut ? exitPx : d.candles[i].c
    return { i, from, price: from + (to - from) * (f - seg) }
  })()
  const until = live ? live.i : untilAt(d, p, ms)
  // The result riding along with that price; at the exit, the trade's real result, fees in.
  const riding = !entered ? null : exited ? t.pnl : worth(live?.price ?? t.entry)
  return { entered, exited, live, until, riding, segs }
}

/** The candle the replay has reached at time ms, fractional while it moves. */
function untilAt(d: Ready, p: Plan, ms: number): number {
  if (ms < p.pre) return -1
  if (ms < p.set) return ((ms - p.pre) / (p.set - p.pre)) * (d.iIn - 0.01)
  if (ms < p.run) return d.iIn
  if (ms < p.out) return d.iIn + Math.min(d.iOut - d.iIn, (ms - p.run) / p.per)
  if (ms < p.tailAt || !d.held) return d.iOut
  return Math.min(d.candles.length - 1, d.iOut + Math.min(1, (ms - p.tailAt) / Math.max(1, p.tail)) * (d.candles.length - 1 - d.iOut))
}

export function useReducedMotion() {
  const [r, setR] = useState(false)
  useEffect(() => setR(window.matchMedia('(prefers-reduced-motion: reduce)').matches), [])
  return r
}

/** The one replay on screen, over everything. Opened from Replays, a trade that just closed, or a lesson on a real chart. */
export function ReplayOverlay() {
  const h = useHx()
  const { v } = h
  const ref = h.replay
  const lessons = useLessons(ref?.kind === 'lesson')
  const t: ReplayTrade | null = useMemo(() => {
    if (!ref) return null
    if (ref.kind === 'lesson') {
      const l = lessons.lessons.find(x => x.key === ref.key) ?? null
      return l && ref.call ? { ...l, who: 'agent', call: true } : l
    }
    // Ids are unique across trades and calls: your closed trades (its real ones among them), then its calls.
    const p = (v.me?.you.closed ?? []).find(x => x.id === ref.id)
    if (p) return fromView(p)
    const c = (v.me?.agent.closed ?? []).find(x => x.id === ref.id)
    const tc = c ? fromView(c) : null
    return tc ? { ...tc, who: 'agent', call: true } : null
  }, [ref, lessons.lessons, v.me])
  const d = useReplayData(t)
  const close = () => h.setReplay(null)
  useEffect(() => {
    if (!ref) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', k)
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', k)
      document.body.style.overflow = was
    }
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const failed = d.failed || (ref?.kind === 'trade' && !t) || (ref?.kind === 'lesson' && (lessons.failed || (!lessons.loading && !t)))
  return (
    <AnimatePresence>
      {ref && (
        <motion.div key={ref.kind === 'trade' ? `t${ref.id}` : ref.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} className="fixed inset-0 z-[80]" data-replay role="dialog" aria-modal aria-label="Replay">
          {d.ready ? <Player d={d} onClose={close} fresh={ref.kind === 'trade' && Boolean(ref.fresh)} /> : <Waiting failed={Boolean(failed)} onClose={close} />}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Waiting({ failed, onClose }: { failed: boolean; onClose: () => void }) {
  return (
    <div className="hx-ink absolute inset-0 flex flex-col items-center justify-center gap-5 px-8 text-center">
      <p className="wide text-[40px] lg:text-[56px] leading-none">{failed ? 'No replay yet.' : 'The replay.'}</p>
      {failed ? (
        <>
          <p className="text-[15px] max-w-[300px]" style={{ color: 'var(--ink-2)' }}>
            The candles for this trade didn’t load. Try again in a moment.
          </p>
          <button type="button" onClick={onClose} className="press h-11 px-6 rounded-full text-[15px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }}>
            Close
          </button>
        </>
      ) : (
        <span className="skel block h-[3px] w-[120px]" />
      )}
    </div>
  )
}

function Player({ d, onClose, fresh }: { d: Ready; onClose: () => void; fresh: boolean }) {
  const h = useHx()
  const wide = useWide()
  const reduced = useReducedMotion()
  const p = useMemo(() => plan(d), [d])
  const [ms, setMs] = useState(0)
  const [run, setRun] = useState(0)
  useEffect(() => {
    if (reduced) return setMs(p.lights + 1)
    let raf = 0
    const t0 = performance.now()
    const tick = () => {
      const e = performance.now() - t0
      setMs(e)
      if (e < p.lights) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [p, reduced, run])
  const lit = ms >= p.lights
  const t = d.t
  const { entered, exited, live, until, riding, segs } = frameAt(d, p, ms)
  const iWait = d.moves.find(m => m.key === 'wait')
  const waitAt = iWait && iWait.verdict === 'cost' ? p.run + ((Math.max(0, indexAt(d.candles, iWait.ms, d.tf) - d.iIn) + 0.5) / segs) * (p.out - p.run) : p.run + (p.out - p.run) * 0.4
  const atMove = (m: Move) => (m.key === 'setup' ? p.pre + 150 : m.key === 'entry' ? p.set : m.key === 'stop' ? p.stop : m.key === 'wait' ? Math.max(p.run, Math.min(p.out - 500, waitAt)) : p.out)
  const current = [...d.moves].reverse().find(m => ms >= atMove(m)) ?? null
  const thirdAct = d.held && ms >= p.tailAt + p.tail * 0.6
  const [head, tail] = t.call ? ['Its call', 'no money'] : t.example ? [t.example.title, 'on a real chart'] : [t.who === 'agent' ? 'Its trade' : 'Your trade', 'replay']
  const sentence = `${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} with ${money(t.margin)} at ${t.leverage}×${t.stop != null ? `, stop ${((Math.abs(t.entry - t.stop) / t.entry) * 100).toFixed(1).replace(/\.0$/, '')}%` : ''}.`
  return (
    <div className="absolute inset-0">
      <div className="hx-ink absolute inset-0 overflow-y-auto" data-replay-night>
        <div className="mx-auto max-w-[860px] min-h-full px-5 lg:px-8 pt-[max(14px,env(safe-area-inset-top))] pb-8 lg:pb-16 flex flex-col">
          <div className="flex items-center justify-between gap-3 h-11">
            <span className="text-[14px] font-semibold flex items-center gap-2">
              {head}
              <span className="font-medium" style={{ color: 'var(--ink-3)' }}>
                · {tail}
              </span>
              {(t.example || h.example) && <Ex />}
            </span>
            <button type="button" onClick={() => setMs(p.lights + 1)} className="press h-10 px-3 -mr-3 text-[15px] font-semibold" style={{ color: 'var(--ink-2)' }} data-replay-skip>
              Skip
            </button>
          </div>
          <AnimatePresence>
            {ms < p.pre && (
              <motion.p key="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} className="wide text-[44px] lg:text-[64px] leading-none fixed left-0 right-0 top-[40%] text-center pointer-events-none">
                The replay.
              </motion.p>
            )}
          </AnimatePresence>
          <div className="lg:my-auto" style={{ opacity: ms < p.pre ? 0 : 1, transition: 'opacity .3s ease' }}>
            <p className="sent text-[23px] lg:text-[30px] leading-[1.2] mt-3 [text-wrap:balance]" data-replay-sentence>
              {sentence}
            </p>
            <div className="wide num text-[46px] lg:text-[60px] leading-[1.05] mt-1.5 h-[50px] lg:h-[64px] flex items-baseline gap-3" style={{ opacity: riding == null ? 0 : 1, transition: 'opacity .2s ease' }} data-replay-result>
              <span style={{ color: tone(riding) }}>{signed(riding ?? 0)}</span>
              {t.call && (
                <span className="text-[15px] font-semibold tracking-normal" style={{ color: 'var(--ink-3)' }}>
                  no money
                </span>
              )}
            </div>
            <div className="mt-2">
              <ReplayChart d={d} until={until} height={wide ? 460 : 350} variant="play" stage={{ entered, exited }} live={live} />
            </div>
            <div className="mt-3 pt-4 min-h-[112px]" style={{ borderTop: '1px solid var(--line)' }} data-replay-caption aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                {thirdAct && d.held ? (
                  <motion.div key="held" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
                    <p className="text-[13.5px] font-semibold" style={{ color: 'var(--ink-3)' }}>
                      Held without a stop
                    </p>
                    <p className="wide text-[30px] lg:text-[36px] leading-tight mt-1 num" style={{ color: tone(d.held.pnl) }}>
                      {signed(d.held.pnl)} now
                    </p>
                    <p className="text-[15px] mt-1" style={{ color: 'var(--ink-2)' }}>
                      {t.call
                        ? d.held.worse
                          ? `${t.symbol} kept going. Its stop kept the call to ${usd(-t.pnl)}.`
                          : `${t.symbol} came back. Its stop still capped the worst case.`
                        : d.held.worse
                          ? t.example
                            ? `${t.symbol} kept going. The stop kept it to ${usd(-t.pnl)}.`
                            : `${t.symbol} kept going. The stop took ${usd(-t.pnl)}.`
                          : `${t.symbol} came back. The stop still capped what this trade could cost.`}
                    </p>
                  </motion.div>
                ) : current ? (
                  <motion.div key={current.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
                        {t.who === 'agent' && !t.example ? <Ring size={9} /> : <Dot size={8} />}
                        <span>
                          <span style={{ color: 'var(--ink)' }}>
                            {d.moves.indexOf(current) + 1}. {current.name}
                          </span>{' '}
                          · {stamp(current.ms, d.tf)}
                        </span>
                      </p>
                      <p className="text-[19px] lg:text-[22px] leading-snug mt-1.5 font-semibold [text-wrap:pretty]">{current.line}</p>
                    </div>
                    <Verdict m={current} />
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
      <AnimatePresence>
        {lit && (
          <motion.div key="lit" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : 0.3 }} className="absolute inset-0 overflow-y-auto" style={{ background: 'var(--paper)' }} data-replay-lesson>
            <LessonCard d={d} fresh={fresh} onAgain={() => (setMs(0), setRun(x => x + 1))} onClose={onClose} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Verdict({ m }: { m: Move }) {
  return (
    <span className="shrink-0 text-[14.5px] font-semibold num whitespace-nowrap pt-[1px]" style={{ color: m.verdict === 'cost' ? 'var(--down)' : m.verdict === 'right' ? 'var(--ink)' : 'var(--ink-3)' }}>
      {m.verdict === 'cost' ? (m.cost ? `Cost ${usd(m.cost)}` : 'Cost') : m.verdict === 'right' ? 'Right' : 'Noted'}
    </span>
  )
}

/**
 * The beat after a close that just happened: where it left your agent. When the close counted toward the next
 * step (one of your first five trades, one of its first five calls, one of the first three real trades you said
 * yes to), "One close closer." over the mark that landed. Otherwise it still learned, and says so.
 */
function Closer({ its, call }: { its: boolean; call: boolean }) {
  const h = useHx()
  const r = h.ready
  const g = h.gates
  const mine = h.learned?.trades ?? 0
  const counted = call ? (g?.calls ?? 99) <= 5 && r.step === 1 : its ? r.step === 2 && (g?.approved ?? 99) <= 3 : mine > 0 && mine <= 5
  return (
    <div className="mt-6 pt-5" style={{ borderTop: '1px solid var(--line)' }} data-closer={counted ? 'counted' : 'learned'}>
      <div className="flex items-center justify-between gap-x-4 gap-y-2.5 flex-wrap">
        <span className="sent text-[21px] lg:text-[24px] leading-tight">{counted ? 'One close closer.' : 'It learned from this one.'}</span>
        <Marks r={r} size="md" />
      </div>
      <p className="text-[14.5px] mt-1.5 num font-medium" style={{ color: 'var(--ink-2)' }}>
        {r.mode} · {r.next}.
      </p>
    </div>
  )
}

/** Lights up: the lesson, on paper again. */
export function LessonCard({ d, fresh, onAgain, onClose }: { d: Ready; fresh: boolean; onAgain: () => void; onClose: () => void }) {
  const h = useHx()
  const { v } = h
  const t = d.t
  const strategy = h.learned?.strategy?.lines?.map(l => ({ key: l.key, text: l.text })) ?? null
  const read = h.learned?.trades ?? v.me?.you.stats.trades ?? 0
  const need = h.learned?.needed ?? 0
  const progress = t.example ? null : !h.learned?.strategy && need > 0 ? `${need} more of your trades, then it writes your strategy.` : read > 0 ? `It has read ${read} of your trades.` : null
  const l = lessonOf(t, d.moves, d.held, strategy, progress)
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  // Its trades and its calls speak in its voice; an example shown as a call too.
  const its = t.who === 'agent' && (!t.example || Boolean(t.call))
  return (
    <div className="mx-auto max-w-[680px] min-h-full px-5 lg:px-8 pt-[max(14px,env(safe-area-inset-top))] flex flex-col" data-lesson>
      <div className="flex items-center justify-between gap-3 h-11">
        <span className="text-[14px] font-semibold flex items-center gap-2 min-w-0">
          <span className="truncate">
            {t.call ? 'Its call' : t.example ? t.example.title : 'Lesson'}{' '}
            <span className="font-medium" style={{ color: 'var(--ink-3)' }}>
              {t.call ? (
                <>
                  · <b style={{ color: tone(t.pnl) }}>{signed(t.pnl)}</b> no money
                </>
              ) : t.example ? (
                `· real ${t.symbol} candles`
              ) : (
                <>
                  · from a <b style={{ color: tone(t.pnl) }}>{signed(t.pnl)}</b> trade
                </>
              )}
            </span>
          </span>
          {(t.example || h.example) && <Ex />}
        </span>
        <button type="button" onClick={onClose} className="press h-10 px-3 -mr-3 text-[15px] font-medium shrink-0" style={{ color: 'var(--ink-2)' }} data-lesson-close>
          Close
        </button>
      </div>
      <div className="mt-1 py-1" style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
        <ReplayChart d={d} height={150} variant="card" />
      </div>
      {d.held && (
        <div className="mt-4 grid gap-2" data-held-bars>
          {[
            { n: t.pnl, k: its ? 'the stop it chose' : 'the stop you chose', soft: false },
            { n: d.held.pnl, k: 'held without a stop, now', soft: true },
          ].map((b, _, all) => {
            const max = Math.max(...all.map(x => Math.abs(x.n)), 0.01)
            return (
              <div key={b.k} className="flex items-center gap-3">
                <span className="w-[36%] shrink-0 flex">
                  <span className="h-[10px] rounded-full" style={{ width: `${Math.max(8, (Math.abs(b.n) / max) * 100)}%`, background: b.n < 0 ? 'var(--down)' : 'var(--up)', opacity: b.soft ? 0.35 : 1 }} />
                </span>
                <span className="text-[14px] num leading-snug min-w-0">
                  <b className="font-semibold" style={{ color: tone(b.n) }}>
                    {signed(b.n)}
                  </b>{' '}
                  <span style={{ color: 'var(--ink-2)' }}>{b.k}</span>
                </span>
              </div>
            )
          })}
        </div>
      )}
      <div className="mt-6" data-you-learned>
        <div className="text-[14px] font-semibold flex items-center gap-2">
          {its ? <Ring size={10} /> : <Dot size={8} />} {its ? (t.call ? 'From its call' : 'From its trade') : 'You learned'}
        </div>
        <p className="wide text-[30px] lg:text-[38px] leading-[1.04] mt-2 [text-wrap:balance]">{l.you}</p>
      </div>
      {/* On its own call there is nothing new for it to learn: it shows the rule in its strategy, when one matches. */}
      {(!t.call || l.rule) && (
        <div className="mt-6 pt-5" style={{ borderTop: '1px solid var(--line)' }} data-agent-learned>
          <div className="text-[14px] font-semibold flex items-center gap-2" style={{ color: 'var(--agent-ink)' }}>
            <Ring size={10} /> {t.call ? 'The rule in its strategy' : t.example || stranger ? 'Your agent would learn' : 'Your agent learned'}
          </div>
          <p className="sent text-[21px] lg:text-[24px] leading-[1.22] mt-2 [text-wrap:pretty]">{l.agent}</p>
          {(t.call ? 'Written from your trades.' : l.agentSub) && (
            <p className="text-[14px] mt-1.5" style={{ color: 'var(--ink-3)' }}>
              {t.call ? 'Written from your trades.' : l.agentSub}
            </p>
          )}
        </div>
      )}
      {fresh && !t.example && !stranger && !h.example && <Closer its={its} call={Boolean(t.call)} />}
      <div className="mt-6" data-moves>
        {d.moves.map((m, i) => (
          <div key={m.key} className="flex items-start gap-3 py-2.5 text-[14.5px] leading-snug" style={{ borderTop: '1px solid var(--line)' }}>
            <span className="w-[78px] shrink-0 font-semibold">
              {i + 1}. {m.name}
            </span>
            <span className="flex-1 min-w-0" style={{ color: 'var(--ink-2)' }}>
              {m.line}
            </span>
            <Verdict m={m} />
          </div>
        ))}
        <div className="pt-3.5" style={{ borderTop: '1px solid var(--line)' }}>
          <p className="sent text-[19px] leading-snug" data-summary>
            {d.summary}
          </p>
          <p className="text-[14.5px] mt-1 num" style={{ color: 'var(--ink-2)' }} data-price>
            {l.price}
          </p>
        </div>
      </div>
      {t.example && (
        <p className="text-[12.5px] mt-5" style={{ color: 'var(--ink-3)' }}>
          {t.call ? `An example of a call, on real ${t.symbol} candles` : `An example on real ${t.symbol} candles`}: a {t.side} with {money(t.margin)} at {t.leverage}×. No money, nobody’s trade.
        </p>
      )}
      <div className="flex-1" />
      <div className="sticky bottom-0 mt-6 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] grid grid-cols-[auto_minmax(0,1fr)] gap-2.5" style={{ background: 'var(--paper)' }}>
        <button type="button" onClick={onAgain} className="press h-[54px] px-5 rounded-[16px] text-[16px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }} data-watch-again>
          Watch again
        </button>
        {stranger ? (
          <button type="button" onClick={() => (onClose(), v.connect())} className="press h-[54px] rounded-[16px] text-[16px] font-semibold flex items-center justify-center gap-2" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-lesson-connect>
            Connect your wallet
          </button>
        ) : (
          <button type="button" onClick={onClose} className="press h-[54px] rounded-[16px] text-[16px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-lesson-done>
            {fresh ? 'Write the next trade' : 'Done'}
          </button>
        )}
      </div>
    </div>
  )
}
