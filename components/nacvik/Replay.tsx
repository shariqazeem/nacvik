'use client'

import { WhatIf } from './WhatIf'
import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { px, usd } from '@/lib/client/format'
import { levels } from '@/lib/ta/structure'
import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import { feeRate } from '@/lib/client/real'
import { samplesBetween } from '@/lib/client/samples'
import { fillForward, fromView, heldWithoutStop, indexAt, lessonOf, money, movesOf, pickTf, realChartLessons, windowOf, type Move, type ReplayTrade } from '@/lib/client/replay'
import { beatsOf, type Beats, type Pt } from '@/lib/course/beats'
import { debriefOf, usualLeverage, type Debrief, type DebriefTrade, type LessonTag } from '@/lib/course/debrief'
import { useWide } from '@/components/venue/lib'
import { cx, Dot, Ex, HaloText, Ring, signed, tone } from './bits'
import { useHx } from './state'
import { Safe } from './Safe'
import { DebriefBlock, RuleMark, useDebrief } from './Debrief'

/**
 * The replay: a closed trade played back on its own real candles in three beats, run by your agent's machine on
 * the ink page. Set up: the candles up to the entry, and the levels that stood then, drawn. The move: the one
 * move that decided the trade, ringed and ruled, then its version of that move in magenta. The path: your trade
 * in ink with the result counting, its version beside it in magenta dashes, no money, then the gap between the
 * two, ruled. A tap pauses, the Set up · Open · Closed bar scrubs, every line holds at least two seconds. Then
 * the lights come up on the same three lines every close ends in. With reduced motion: three still frames.
 */

const DAY = 86_400_000

/** "Fri 8 AM", or "Fri 8:35 AM" on the short frames, in your own time zone. */
const stamp = (ms: number, tf: Frame) => {
  const d = new Date(ms)
  const h = d.getHours()
  const m = tf === '1m' || tf === '5m' || tf === '15m' ? `:${String(d.getMinutes()).padStart(2, '0')}` : ''
  return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${h % 12 || 12}${m} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * Lessons on real SOL charts: trades on the last 24 days of real hourly candles, labelled Example, with no
 * money. The window ends at today's 00:00 UTC, so the lessons stay the same all day.
 */
export function useLessons(enabled = true, perKind = 3) {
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
    retry: 4,
    retryDelay: (n: number) => Math.min(8_000, 1_000 * 2 ** n),
  })
  const lessons = useMemo(() => (q.data ? realChartLessons('SOL', 'pac-SOL', q.data, perKind).sort((a, b) => b.closedAt - a.closedAt) : []), [q.data, perKind])
  return { lessons, loading: enabled && q.isLoading, failed: q.isError }
}

/** All the trade's numbers for one screen: its candles, where each part is, its moves and its lesson. */
export function useReplayData(t: ReplayTrade | null) {
  const tf: Frame = t?.example ? t.example.tf : pickTf(t ? t.closedAt - t.openedAt : 3600)
  // Now is taken once per opened trade, so the window and its request hold still while it plays. Taken on every
  // render, a trade that closed minutes ago got a new window each minute and the replay started over.
  const ident = t ? [t.marketId, t.openedAt, t.closedAt].join(':') : ''
  const openedNow = useMemo(() => Date.now(), [ident]) // eslint-disable-line react-hooks/exhaustive-deps
  const w = t && !t.example ? windowOf(t, tf, openedNow) : null
  const q = useQuery({
    queryKey: ['replay-candles', t?.marketId, tf, w?.from, w?.to],
    enabled: Boolean(t && !t.example && w),
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(t!.marketId)}&tf=${tf}&from=${w!.from}&to=${w!.to}`, { signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    staleTime: 10 * 60_000,
    retry: 4,
    retryDelay: (n: number) => Math.min(8_000, 1_000 * 2 ** n),
  })
  // The feed skips a candle now and then: a missing one is the last close carried forward, so no path has a hole.
  const filled = useMemo(() => (q.data && w ? fillForward(q.data, tf, w.to).candles : null), [q.data, w?.to, tf]) // eslint-disable-line react-hooks/exhaustive-deps
  const candles = t?.example ? t.example.candles : filled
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
    return { t, tf, candles, failed: false, ready: true as const, iIn, iOut, level, moves, held }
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
  tag = null,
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
  /** The lesson's figure on the chart (lib/course/debrief.ts lessonShort), shown once the exit has drawn. */
  tag?: LessonTag | null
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
        {/* On a card, each line says what it is, in the margin, unless the result or the lesson's figure is there. */}
        {variant === 'card' &&
          entered &&
          [
            { k: 'stop', p: t.stop, text: 'Stop', color: 'var(--down)' },
            { k: 'tp', p: t.target, text: 'Take profit', color: 'var(--up)' },
          ].map(l =>
            inRange(l.p) && !(tag && Math.abs(tag.price - l.p) < 1e-9) && !(out && t.exit != null && Math.abs(y(l.p) - exitY) < 18) ? (
              <text key={l.k} x={W - R + 7} y={y(l.p) + 4} fontSize={11.5} fontWeight={600} fill={l.color} className="num" data-card-line={l.k}>
                {l.text}
              </text>
            ) : null,
          )}
        {!thumb && wait?.verdict === 'cost' && iBest >= 0 && u >= iBest && (
          <ellipse cx={x(iBest)} cy={y(t.side === 'long' ? cs[iBest].h : cs[iBest].l)} rx={Math.max(10, xw * 1.8)} ry={play ? 15 : 11} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
        )}
        {entered && (
          <g>
            <circle cx={xIn} cy={y(t.entry)} r={thumb ? 3 : play ? 5.5 : 4.5} fill="var(--ink)" stroke="var(--paper)" strokeWidth={thumb ? 1.2 : 2} />
            {play && (
              <HaloText x={Math.min(xIn + 9, W - R - 80)} y={y(t.entry) - 11} fontSize={12.5} fontWeight={700} fill="var(--ink)" halo={4} className="num">
                {t.example ? 'In' : t.who === 'agent' ? 'It' : 'You'} · {px(t.entry)}
              </HaloText>
            )}
          </g>
        )}
        {out && t.exit != null && <circle cx={xOut} cy={exitY} r={thumb ? 2.6 : play ? 6.5 : 5} fill="var(--paper)" stroke={result} strokeWidth={thumb ? 1.6 : 2.4} />}
        {/* The result, once the replay reaches the exit: never ahead of it. */}
        {variant === 'card' && out && t.exit != null && (
          <text x={W - R + 12} y={exitY + 6} fontSize={17} fontWeight={800} fill={result} className="num wide">
            {signed(t.pnl)}
          </text>
        )}
        {tag && !thumb && (() => {
          const col = tag.tone === 'down' ? 'var(--down)' : tag.tone === 'up' ? 'var(--up)' : tag.tone === 'agent' ? 'var(--agent)' : 'var(--ink)'
          const top = T + 4
          const bottom = height - B - 4
          const ty = Math.min(bottom, Math.max(top, y(tag.price)))
          const off = ty !== y(tag.price)
          const atEntry = tag.at === 'entry'
          const atExit = tag.at === 'exit' && t.exit != null
          const isStop = t.stop != null && Math.abs(tag.price - t.stop) < 1e-9
          const isLevel = level != null && Math.abs(tag.price - level) < 1e-9
          const text = off ? `${ty === bottom ? '↓' : '↑'} ${tag.text}` : tag.text
          // A figure at the exit waits for the exit; one on a line arrives with the entry, as the line does.
          if (atExit ? !out : !entered) return null
          if (atEntry)
            return (
              <HaloText x={Math.min(xIn + 10, W - R - 90)} y={y(t.entry) + 22} fontSize={12.5} fontWeight={700} fill={col} halo={4} className="num k-tagin" data-lesson-tag>
                {text}
              </HaloText>
            )
          if (atExit)
            return (
              <HaloText x={Math.max(L + 90, xOut - 12)} y={exitY - 14} textAnchor="end" fontSize={12.5} fontWeight={700} fill={col} halo={4} className="num k-tagin" data-lesson-tag>
                {text}
              </HaloText>
            )
          return (
            <g className="k-tagin" data-lesson-tag>
              {!isStop && !isLevel && <line x1={L} x2={W - R + (play ? 0 : 8)} y1={ty} y2={ty} stroke={col} strokeWidth={1.3} strokeDasharray="5 4" />}
              <HaloText x={W - R - 6} y={tag.price < t.entry ? (ty + 15 > bottom + 4 ? ty - 7 : ty + 15) : ty - 16 < top ? ty + 15 : ty - 7} textAnchor="end" fontSize={12.5} fontWeight={700} fill={col} halo={4} className="num">
                {text}
              </HaloText>
            </g>
          )
        })()}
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
            <HaloText x={W - 36} y={y(t.stop) + 4} textAnchor="end" fontSize={12} fontWeight={700} fill="var(--down)" halo={4} className="num">
              Stop {px(t.stop)}
            </HaloText>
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

export function useReducedMotion() {
  const [r, setR] = useState(false)
  useEffect(() => setR(window.matchMedia('(prefers-reduced-motion: reduce)').matches), [])
  return r
}

/** The one replay on screen, over everything. Opened from Learn, a trade that just closed, or a lesson on a real chart. */
export function ReplayOverlay() {
  const h = useHx()
  const { v } = h
  const ref = h.replay
  const lessons = useLessons(ref?.kind === 'lesson')
  const found = useMemo<{ t: ReplayTrade | null; p: PositionView | null }>(() => {
    if (!ref) return { t: null, p: null }
    if (ref.kind === 'lesson') {
      const l = lessons.lessons.find(x => x.key === ref.key) ?? null
      return { t: l && ref.call ? { ...l, who: 'agent', call: true } : l, p: null }
    }
    // Ids are unique across trades and calls: your closed trades (its real ones among them), then its calls.
    const p = (v.me?.you.closed ?? []).find(x => x.id === ref.id)
    if (p) return { t: fromView(p), p }
    const c = (v.me?.agent.closed ?? []).find(x => x.id === ref.id)
    const tc = c ? fromView(c) : null
    return { t: tc ? { ...tc, who: 'agent', call: true } : null, p: null }
  }, [ref, lessons.lessons, v.me])
  const t = found.t
  const d = useReplayData(t)
  const close = () => h.setReplay(null)
  useEffect(() => {
    if (!ref) return
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = was
    }
  }, [ref])
  const failed = d.failed || (ref?.kind === 'trade' && !t) || (ref?.kind === 'lesson' && (lessons.failed || (!lessons.loading && !t)))
  return (
    <AnimatePresence>
      {ref && (
        <motion.div key={ref.kind === 'trade' ? `t${ref.id}` : ref.key} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ duration: 0.28, ease: [0.3, 0.7, 0.2, 1] }} className="fixed inset-0 z-[80]" data-replay role="dialog" aria-modal aria-label="Replay">
          {d.ready ? (
            <Safe reset={ref.kind === 'trade' ? `t${ref.id}` : ref.key} fallback={<Waiting failed broke onClose={close} />}>
              {d.t.who === 'agent' || d.t.call ? (
                <Player d={d} lesson={found.p} onClose={close} fresh={ref.kind === 'trade' && Boolean(ref.fresh)} />
              ) : (
                // Your trades, and lessons on real charts: What if, the replay rebuilt as something you do.
                <WhatIf d={d} onClose={close} />
              )}
            </Safe>
          ) : (
            <Waiting failed={Boolean(failed)} onClose={close} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Waiting({ failed, broke = false, onClose }: { failed: boolean; /** The replay itself failed to play, not its candles. */ broke?: boolean; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="hx-ink absolute inset-0 flex flex-col items-center justify-center gap-5 px-8 text-center">
      <p className="wide text-[40px] lg:text-[56px] leading-none">{failed ? 'No replay yet.' : 'The replay.'}</p>
      {failed ? (
        <>
          <p className="text-[15px] max-w-[300px]" style={{ color: 'var(--ink-2)' }}>
            {broke ? 'This replay didn’t play. Your trade and its result are as they were.' : 'The candles for this trade didn’t load. Try again in a moment.'}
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

// ---- the three beats, as a timeline ------------------------------------------------------------------

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2)
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** Every moment of the replay, in ms from the start. Each line it says holds at least two seconds. */
function timeline(b: Beats) {
  const lv = Math.min(2, b.setup.levels.length)
  const read: [number, number] = [300, 1500]
  const draws: [number, number][] = lv === 0 ? [] : lv === 1 ? [[1650, 2410]] : [[1650, 2410], [2480, 2980]]
  const b1 = lv === 2 ? 3300 : 2800
  const land = b1 - 340
  const s2 = b1
  const ringAt = s2 + 420
  const ruleAt = s2 + 940
  const mineAt = s2 + 2100
  const b2 = b.mine ? mineAt + 2100 : s2 + 3000
  const s3 = b2
  const pathMs = 3200
  const cmpAt = s3 + pathMs
  const end = cmpAt + 2300
  return { read, draws, b1, land, s2, ringAt, ruleAt, mineAt, b2, s3, pathMs, cmpAt, end }
}
type TL = ReturnType<typeof timeline>

/** The price along a path at a moment, between its two nearest points; null before it starts. */
function pathAt(pts: Pt[], ms: number): Pt | null {
  if (!pts.length || ms < pts[0].ms) return null
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i]
    if (b.ms >= ms) {
      const a = pts[i - 1]
      const k = b.ms > a.ms ? (ms - a.ms) / (b.ms - a.ms) : 1
      return { ms, p: a.p + (b.p - a.p) * k }
    }
  }
  return pts[pts.length - 1]
}

type Say = { key: string; verb: string; text: string; mine?: boolean }

/** Everything on screen at time ms: what is drawn, where the machine is, the line it says and the two results. */
function stateAt(ms: number, d: Ready, b: Beats, tl: TL, rate: number) {
  const t = d.t
  const cs = d.candles
  const bar = FRAME_MS[d.tf]
  const t0 = cs[0].ts
  const t1 = cs[cs.length - 1].ts + bar
  const open = t.openedAt * 1000
  const close = t.closedAt * 1000
  const mine = b.mine
  const minePath = mine && mine.path.length > 1 ? mine.path : null
  const pathEnd = Math.min(t1, Math.max(close, minePath ? mine!.exit!.ms : 0))
  const dirn = t.side === 'long' ? 1 : -1
  // The chart's own clock: how far along the candles are drawn.
  const reveal =
    ms < tl.read[0]
      ? t0
      : ms < tl.read[1]
        ? lerp(t0, open, (ms - tl.read[0]) / (tl.read[1] - tl.read[0]))
        : ms < tl.s3
          ? open
          : ms < tl.cmpAt
            ? lerp(open, pathEnd, (ms - tl.s3) / tl.pathMs)
            : lerp(pathEnd, t1, clamp01((ms - tl.cmpAt) / 900))
  const clock = Math.min(reveal, pathEnd)
  const inPath = ms >= tl.s3
  const entered = ms >= tl.land
  const exited = inPath && clock >= close
  const head = inPath ? pathAt(b.path, Math.min(clock, close)) : null
  const worth = (p: number) => (t.size * dirn * (p - t.entry)) / t.entry - t.fees / 2
  const riding = !inPath ? null : exited ? t.pnl : worth(head?.p ?? t.entry)
  // Its version, on the same clock.
  let mineRiding: number | null = null
  let mineHead: Pt | null = null
  if (inPath && mine) {
    if (mine.kind === 'skip' || (mine.kind === 'level' && !mine.fill)) mineRiding = 0
    else if (mine.kind === 'lev') mineRiding = exited ? mine.pnl : riding == null ? null : riding * (mine.scale ?? 1)
    else if (mine.kind !== 'same' && mine.fill && mine.exit && clock >= mine.fill.ms) {
      // A stop it never reached rides your own path to your own exit.
      if (mine.path.length < 2) mineRiding = exited ? mine.pnl : riding
      else {
        mineHead = pathAt(mine.path, Math.min(clock, mine.exit.ms))
        mineRiding = clock >= mine.exit.ms ? mine.pnl : mineHead ? (t.size * dirn * (mineHead.p - mine.fill.p)) / mine.fill.p - t.size * rate : null
      }
    }
  }
  // The machine: where the carriage is on the clock, the ring's price (null: up by the rail), how far it has dropped, pen down.
  let carriage = t1
  let ringP: number | null = null
  let drop = 0
  let pen = false
  const levelK = b.setup.levels.map(() => 0)
  if (ms >= tl.read[0] && ms < tl.read[1]) carriage = reveal
  else if (ms >= tl.read[1]) carriage = open
  tl.draws.forEach(([a, z], i) => {
    const lv = b.setup.levels[i]
    if (ms >= z) levelK[i] = 1
    if (ms >= a - 160 && ms < a) carriage = lerp(open, t0, ease((ms - (a - 160)) / 160))
    else if (ms >= a && ms < z) {
      const k = clamp01((ms - a - 110) / (z - a - 110))
      ringP = lv.price
      drop = clamp01((ms - a) / 110)
      pen = k > 0
      carriage = lerp(t0, open, k)
      levelK[i] = k
    }
  })
  const dec = b.deciding
  let ringK = 0
  let rulerK = 0
  let mineK = 0
  let cmpK = 0
  if (ms >= tl.s2 && ms < tl.b2) {
    const k = clamp01((ms - tl.s2) / 420)
    carriage = lerp(open, dec.ms, ease(k))
    ringP = dec.p
    drop = ease(k)
    ringK = clamp01((ms - tl.ringAt) / 480)
    pen = ms >= tl.ringAt && ms < tl.ringAt + 480
    if (dec.ruler && ms >= tl.ruleAt) {
      rulerK = clamp01((ms - tl.ruleAt) / 420)
      carriage = dec.ruler.ms
      ringP = lerp(dec.ruler.a, dec.ruler.b, ease(rulerK))
      pen = rulerK < 1
    }
    if (mine && ms >= tl.mineAt) {
      const k2 = clamp01((ms - tl.mineAt) / 300)
      const draw = clamp01((ms - tl.mineAt - 300) / 760)
      ringP = mine.mark.p
      drop = 1
      carriage = mine.mark.line ? lerp(open, t1, draw) : open
      pen = k2 >= 1 && draw < 1
      mineK = draw
    }
  } else if (ms >= tl.b2) {
    ringK = 1
    rulerK = dec.ruler ? 1 : 0
    mineK = mine ? 1 : 0
  }
  if (inPath && ms < tl.cmpAt) {
    carriage = clock
    if (mineHead) ((ringP = mineHead.p), (drop = 1), (pen = true))
  }
  if (ms >= tl.cmpAt) {
    cmpK = clamp01((ms - tl.cmpAt) / 420)
    const c = compareOf(d, b)
    if (c && ms < tl.end - 400) ((carriage = pathEnd), (ringP = lerp(c.a, c.b, ease(cmpK))), (drop = 1), (pen = cmpK < 1))
  }
  // The line.
  const lv = b.setup.levels.length
  const drawing = tl.draws.some(([a, z]) => ms >= a && ms < z)
  const say: Say | null =
    ms < 600
      ? null
      : ms < tl.s2
        ? { key: 'setup', verb: drawing ? 'Draws' : lv && ms >= tl.draws[0][0] ? 'Draws' : 'Reads', text: b.setup.line }
        : ms < (mine ? tl.mineAt : tl.b2)
          ? { key: 'move', verb: 'Measures', text: dec.line }
          : ms < tl.b2
            ? { key: 'mine', verb: 'Compares', text: mine!.say, mine: true }
            : ms < tl.cmpAt
              ? { key: 'path', verb: 'Runs it back', text: pathLine(t, b) }
              : { key: 'cmp', verb: mine ? 'Compares' : 'Notes', text: mine ? mine.compare : (d.moves.find(m => m.key === 'exit')?.line ?? ''), mine: Boolean(mine && mine.kind !== 'same') }
  const part: 0 | 1 | 2 = !entered || !inPath ? (entered ? 1 : 0) : exited ? 2 : 1
  return { ms, reveal, clock, inPath, entered, exited, head, riding, mineRiding, mineHead, carriage, ringP, drop, pen, levelK, ringK, rulerK, mineK, cmpK, say, part, pathEnd, t0, t1 }
}
type BeatState = ReturnType<typeof stateAt>

/** The gap the machine rules at the end: your exit to its exit; for no trade, the move it didn't take. */
function compareOf(d: Ready, b: Beats): { a: number; b: number; label: string } | null {
  const t = d.t
  const m = b.mine
  const exit = t.exit ?? t.entry
  if (!m || m.kind === 'same' || m.kind === 'lev') return null
  if (m.exit && m.pnl != null && m.path.length > 1) return { a: exit, b: m.exit.p, label: `${usd(Math.abs(m.pnl - t.pnl))} apart` }
  // A stop it never reached: what it changed is the most the trade could lose, from the entry to that stop.
  if (m.kind === 'stop') return { a: t.entry, b: m.mark.p, label: 'its stop' }
  return { a: t.entry, b: exit, label: `${signed(t.pnl)} not taken` }
}

function pathLine(t: ReplayTrade, b: Beats): string {
  const m = b.mine
  const S = t.example && !t.call ? 'The trade' : 'Your trade'
  if (!m) return t.call ? 'Its practice trade, on live prices. Practice money.' : 'Its trade, as it ran.'
  const nm = t.example ? '' : ', no money'
  if (m.kind === 'same') return `${S}, as it ran.`
  if (m.kind === 'lev') return `${S} at ${t.leverage}×. Mine at ${Math.round((m.scale ?? 1) * t.leverage)}×${nm}.`
  if (m.kind === 'skip') return `${S} in ink. Mine: no trade.`
  if (m.kind === 'level' && !m.fill) return `${S} in ink. Mine waits at ${px(m.mark.p)}.`
  return `${S} in ink. Mine in magenta${nm}.`
}

// ---- the player ----------------------------------------------------------------------------------------

/** A trade of the replay shaped for the debrief, for lessons with no record behind them (examples, its trades). */
export function asDebrief(t: ReplayTrade): DebriefTrade {
  return {
    id: t.id ?? -1,
    symbol: t.symbol,
    side: t.side,
    leverage: t.leverage,
    margin: t.margin,
    size: t.size,
    entry: t.entry,
    exit: t.exit,
    stop: t.stop,
    target: t.target,
    pnl: t.pnl,
    fees: t.fees,
    opened_at: t.openedAt,
    closed_at: t.closedAt,
    reason: t.reason,
    context: t.ctx ?? { atLevel: t.atLevel, chased: t.chased, withTrend: t.withTrend, move1h: t.move1h },
  }
}

function Player({ d, lesson, onClose, fresh }: { d: Ready; lesson: PositionView | null; onClose: () => void; fresh: boolean }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const reduced = useReducedMotion()
  const t = d.t
  const rate = feeRate(v.real)
  const yours = !t.example && t.who === 'you' && !t.call
  const deb = useDebrief(yours ? lesson : null, { example: h.example })
  const generic = useMemo(() => {
    const dt = asDebrief(t)
    return { d: debriefOf(dt, { n: 99, earlier: [], all: [dt], rules: [], feeRate: rate }), t: dt }
  }, [t, rate])
  const what = deb?.d.what ?? generic.d.what
  const closed = v.me?.you.closed
  const usual = useMemo(() => usualLeverage((closed ?? []).filter(x => x.opened_at < t.openedAt)), [closed, t.openedAt])
  const samples = useMemo(() => (t.example ? [] : samplesBetween(t.marketId, t.openedAt * 1000 - 60_000, t.closedAt * 1000 + 2000).map(s => ({ ms: s.t, p: s.p }))), [t])
  const b = useMemo(() => beatsOf(t, what, d.candles, d.tf, { usual: yours ? usual : null, feeRate: rate, samples, level: t.example?.level ?? null, moves: d.moves }), [t, what, d, usual, yours, rate, samples])
  const tl = useMemo(() => timeline(b), [b])

  const [ms, setMs] = useState(0)
  const [paused, setPaused] = useState(false)
  const [run, setRun] = useState(0)
  const [still, setStill] = useState(0)
  const [lit, setLit] = useState(false)
  const pausedRef = useRef(false)
  const scrub = useRef<{ was: boolean } | null>(null)
  pausedRef.current = paused
  const stills = [tl.b1 - 20, tl.b2 - 20, tl.end - 20]

  useEffect(() => {
    if (reduced) return setMs(stills[still])
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      // Real time, frame by frame; a long gap (a hidden tab coming back) is a pause, never a jump.
      const dt = now - last > 400 ? 16 : now - last
      last = now
      if (!pausedRef.current && !scrub.current) setMs(m => (m >= tl.end ? m : Math.min(tl.end, m + dt)))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [reduced, tl.end, run, still]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reduced && ms >= tl.end) setLit(true)
  }, [ms, tl.end, reduced])

  const toggle = useCallback(() => {
    if (reduced || lit) return
    setPaused(p => !p)
  }, [reduced, lit])
  const beatStarts = [0, tl.s2, tl.s3, tl.cmpAt]
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      if (lit) return
      if (e.key === ' ') return (e.preventDefault(), toggle())
      if (e.key === 'ArrowRight') return setMs(m => beatStarts.find(x => x > m + 50) ?? tl.end)
      if (e.key === 'ArrowLeft') return setMs(m => [...beatStarts].reverse().find(x => x < m - 400) ?? 0)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const s = stateAt(ms, d, b, tl, rate)
  // The bar scrubs on the chart's own clock: before the entry is the set up, the Open mark holds the deciding move.
  const open = t.openedAt * 1000
  const toMs = (c: number) => {
    if (c < open - (open - s.t0) * 0.03) return lerp(tl.read[0], tl.read[1], clamp01((c - s.t0) / Math.max(1, open - s.t0)))
    if (c < open + (s.pathEnd - open) * 0.05) return tl.b2 - 40
    if (c <= s.pathEnd) return tl.s3 + tl.pathMs * clamp01((c - open) / Math.max(1, s.pathEnd - open))
    return tl.end - 40
  }
  const onScrub = (c: number, phase: 'start' | 'move' | 'end') => {
    if (phase === 'start') scrub.current = { was: !pausedRef.current }
    if (phase !== 'end') setMs(Math.min(tl.end - 40, toMs(c)))
    if (phase === 'end') {
      const was = scrub.current?.was ?? true
      scrub.current = null
      setPaused(!was)
    }
  }

  const [head, tail] = t.call ? ['Its practice', 'practice money'] : t.example ? [t.example.title, 'on a real chart'] : [t.who === 'agent' ? 'Its trade' : 'Your trade', 'replay']
  const sentence = `${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} with ${money(t.margin)} at ${t.leverage}×${t.stop != null ? `, stop ${((Math.abs(t.entry - t.stop) / t.entry) * 100).toFixed(1).replace(/\.0$/, '')}%` : ''}.`
  const m = b.mine
  const mineWord = !m || m.kind === 'same' ? null : s.mineRiding == null ? (m.kind === 'level' ? `Mine waits at ${px(m.mark.p)}` : null) : m.kind === 'skip' || (m.kind === 'level' && !m.fill) ? 'Mine: no trade · $0' : `Mine ${signed(s.mineRiding)}`
  return (
    <div className="absolute inset-0">
      <div className="hx-ink absolute inset-0 overflow-y-auto" data-replay-night>
        <div className="mx-auto max-w-[860px] min-h-full px-5 lg:px-8 pt-[max(14px,env(safe-area-inset-top))] pb-8 lg:pb-14 flex flex-col">
          <div className="flex items-center justify-between gap-3 h-11">
            <span className="text-[14px] font-semibold flex items-center gap-2 min-w-0">
              <span className="truncate">{head}</span>
              <span className={cx('font-medium shrink-0', t.example && 'hidden sm:inline')} style={{ color: 'var(--ink-3)' }}>
                · {tail}
              </span>
              {(t.example || h.example) && <Ex />}
            </span>
            <span className="flex items-center gap-1 shrink-0">
              {!reduced && (
                <button type="button" onClick={toggle} className="press h-10 px-3 text-[15px] font-semibold flex items-center gap-1.5" style={{ color: paused ? 'var(--ink)' : 'var(--ink-2)' }} aria-label={paused ? 'Play' : 'Pause'} data-replay-pause>
                  {paused ? <PlayGlyph /> : <PauseGlyph />}
                  {paused ? 'Play' : ''}
                </button>
              )}
              <button type="button" onClick={() => (setMs(tl.end), setLit(true))} className="press h-10 px-3 -mr-3 text-[15px] font-semibold" style={{ color: 'var(--ink-2)' }} data-replay-skip>
                Skip
              </button>
            </span>
          </div>
          <div className="lg:my-auto" onClick={e => !(e.target as HTMLElement).closest('button,[data-scrub]') && toggle()} data-replay-stage>
            <p className="sent text-[23px] lg:text-[30px] leading-[1.2] mt-3 [text-wrap:balance]" data-replay-sentence>
              {sentence}
            </p>
            <div className="mt-1.5" style={{ opacity: s.riding == null ? 0 : 1, transition: 'opacity .2s ease' }} data-replay-result>
              <div className="h-[52px] lg:h-[66px] flex items-baseline gap-3">
                <span className="wide num text-[46px] lg:text-[60px] leading-[1.05]" style={{ color: tone(s.riding) }}>
                  {signed(s.riding ?? 0)}
                </span>
                {t.call && (
                  <span className="text-[15px] font-semibold" style={{ color: 'var(--ink-3)' }}>
                    no money
                  </span>
                )}
              </div>
              {b.mine && b.mine.kind !== 'same' && (
                <div className="h-[22px] text-[15px] font-semibold num flex items-center gap-1.5 whitespace-nowrap" data-replay-mine>
                  {mineWord && (
                    <>
                      <Ring size={10} />
                      <span style={{ color: 'var(--agent)' }}>{mineWord}</span>
                      {!t.example && <span style={{ color: 'var(--ink-3)' }}>· no money</span>}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="mt-2">
              <BeatChart d={d} b={b} s={s} height={wide ? 470 : 360} onScrub={reduced ? undefined : onScrub} />
            </div>
            <div className="mt-1 flex items-center justify-between gap-3 text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
              <span className="truncate" data-replay-src>
                {b.src}
              </span>
              {paused && !reduced && <span className="shrink-0">Paused · tap to play</span>}
            </div>
            <div className="mt-3 pt-4 min-h-[118px]" style={{ borderTop: '1px solid var(--line)' }} data-replay-caption aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                {s.say && (
                  <motion.div key={s.say.key} initial={{ y: 6 }} animate={{ y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="flex items-start gap-3">
                    <span className="pt-[7px] shrink-0">
                      <Ring size={11} />
                    </span>
                    <div className="min-w-0">
                      <p className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: s.say.verb === 'Compares' ? 'var(--agent)' : 'var(--ink-3)' }} data-replay-verb>
                        {s.say.verb}
                      </p>
                      <p className="text-[19px] lg:text-[22px] leading-snug mt-1 font-semibold [text-wrap:pretty]" data-replay-line>
                        <MineWords text={s.say.text} on={Boolean(s.say.mine)} />
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {reduced && (
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-[13.5px] font-medium num" style={{ color: 'var(--ink-3)' }}>
                  {['Set up', 'The move', 'The path'][still]} · {still + 1} of 3
                </span>
                <button type="button" onClick={() => (still < 2 ? setStill(x => x + 1) : setLit(true))} className="press h-11 px-6 rounded-full text-[15px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-replay-next>
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <AnimatePresence>
        {lit && (
          <motion.div key="lit" initial={{ y: reduced ? 0 : 24 }} animate={{ y: 0 }} transition={{ duration: reduced ? 0 : 0.26, ease: 'easeOut' }} className="absolute inset-0 overflow-y-auto" style={{ background: 'var(--paper)' }} data-replay-lesson>
            <EndCard d={d} b={b} deb={deb} generic={generic} fresh={fresh} onAgain={() => (setLit(false), setPaused(false), setStill(0), setMs(0), setRun(x => x + 1))} onClose={onClose} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** "Mine:" in magenta, the rest in ink: the agent's version of the move is its mark, never a wash. */
function MineWords({ text, on }: { text: string; on: boolean }) {
  const m = on ? text.match(/^(.*?)(Mine)(:| waits|\s)(.*)$/) : null
  if (!m) return <>{text}</>
  return (
    <>
      {m[1]}
      <span style={{ color: 'var(--agent)' }}>
        {m[2]}
        {m[3]}
      </span>
      {m[4]}
    </>
  )
}

const PauseGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
    <rect x="2.5" y="2" width="3" height="10" rx="1" fill="currentColor" />
    <rect x="8.5" y="2" width="3" height="10" rx="1" fill="currentColor" />
  </svg>
)
const PlayGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
    <path d="M3.5 2.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L4.4 1.7a.6.6 0 0 0-.9.5Z" fill="currentColor" />
  </svg>
)

// ---- the chart the beats play on -----------------------------------------------------------------------

const RAIL = 13
const RAISED_Y = RAIL + 19

/**
 * The trade on its candles, at one moment of the beats: the levels the machine drew, the move it ringed and ruled,
 * its version in magenta, your path in ink, its path in magenta dashes, the machine on its rail, and the
 * Set up · Open · Closed bar, which scrubs. `compact` is the end card's still: no rail, no bar.
 */
function BeatChart({ d, b, s, height, compact = false, onScrub }: { d: Ready; b: Beats; s: BeatState; height: number; compact?: boolean; onScrub?: (clock: number, phase: 'start' | 'move' | 'end') => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(360)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || 360))
    ro.observe(el)
    setW(el.clientWidth || 360)
    return () => ro.disconnect()
  }, [])
  const t = d.t
  const cs = d.candles
  const bar = FRAME_MS[d.tf]
  const open = t.openedAt * 1000
  const close = t.closedAt * 1000
  const exitP = t.exit ?? t.entry
  const mine = b.mine
  const L = 8
  const R = compact ? 110 : 112
  const T = compact ? 12 : 40
  const B = compact ? 12 : 60
  const { t0, t1 } = s
  const plotR = W - R
  const X = (ms: number) => L + ((ms - t0) / Math.max(1, t1 - t0)) * (plotR - L)
  const lo0 = Math.min(...cs.map(c => c.l))
  const hi0 = Math.max(...cs.map(c => c.h))
  const span = hi0 - lo0 || hi0 * 0.01
  const near = (p: number | null | undefined): p is number => p != null && Number.isFinite(p) && p > lo0 - span * 0.6 && p < hi0 + span * 0.6
  const ps = [lo0, hi0, t.entry, exitP, t.stop, t.target, ...b.setup.levels.map(l => l.price), mine?.mark.p, mine?.exit?.p, b.deciding.ruler?.b].filter(near)
  const lo = Math.min(...ps)
  const hi = Math.max(...ps)
  const pad = (hi - lo) * 0.07 || hi * 0.002
  const y = (p: number) => T + ((hi + pad - p) / (hi - lo + 2 * pad)) * (height - T - B)
  const xw = ((plotR - L) * bar) / Math.max(1, t1 - t0)
  const bw = Math.max(1.4, Math.min(9, xw * 0.62))
  const xIn = X(open)
  const xOut = X(close)
  const result = t.pnl >= 0 ? 'var(--up)' : 'var(--down)'
  const toneOf = (k: string) => (k === 'down' ? 'var(--down)' : k === 'up' ? 'var(--up)' : k === 'agent' ? 'var(--agent)' : 'var(--ink)')
  const poly = (pts: Pt[]) => pts.map((q, i) => `${i ? 'L' : 'M'}${X(q.ms).toFixed(1)} ${y(q.p).toFixed(1)}`).join(' ')

  // Your path, up to the clock.
  const youPts = s.inPath ? [...b.path.filter(q => q.ms <= Math.min(s.clock, close)), ...(s.head && !s.exited ? [s.head] : [])] : []
  const minePts = mine && mine.path.length > 1 && s.inPath && mine.fill && s.clock >= mine.fill.ms ? [...mine.path.filter(q => q.ms <= s.clock), ...(s.mineHead ? [s.mineHead] : [])] : []
  const mineIn = mine?.fill && s.inPath && s.clock >= mine.fill.ms
  const mineOut = mine?.exit && mine.path.length > 1 && s.inPath && s.clock >= mine.exit.ms
  const cmp = compareOf(d, b)
  const lvEnd = s.inPath ? X(s.reveal) : xIn
  const mark = mine?.mark
  const filled = s.exited ? (t.reason === 'stop' ? 'stop' : t.reason === 'target' ? 'tp' : null) : null
  const labels = spread(
    [
      ...(s.entered && near(t.target) ? [{ k: 'tp', y: y(t.target) + 4, text: filled === 'tp' ? 'Take profit filled' : `Take profit ${px(t.target)}`, color: 'var(--up)', bold: filled === 'tp' }] : []),
      ...(s.entered && near(t.stop) ? [{ k: 'stop', y: y(t.stop) + 4, text: filled === 'stop' ? 'Stop filled' : `Stop ${px(t.stop)}`, color: 'var(--down)', bold: filled === 'stop' }] : []),
      ...(s.exited && !filled ? [{ k: 'out', y: y(exitP) + 4, text: `Out ${px(exitP)}`, color: 'var(--ink)', bold: true }] : []),
      ...b.setup.levels.map((l, i) => (s.levelK[i] >= 1 ? { k: `lv${i}`, y: y(l.price) + 4, text: `Level ${px(l.price)}`, color: 'var(--agent)', bold: false } : null)).filter(<T,>(x: T | null): x is T => x != null),
      ...(mark && mark.line && s.mineK >= 1 && near(mark.p) ? [{ k: 'mine', y: y(mark.p) + 4, text: mark.label, color: 'var(--agent)', bold: true }] : []),
      ...(mineOut && mine?.exit && mine.pnl != null ? [{ k: 'mineout', y: y(mine.exit.p) + 4, text: `Mine ${signed(mine.pnl)}`, color: 'var(--agent)', bold: true }] : []),
    ],
    15,
  )
  const clockAt = (clientX: number) => {
    const r = box.current?.getBoundingClientRect()
    const x = clientX - (r?.left ?? 0)
    return t0 + clamp01((x - L) / Math.max(1, plotR - L)) * (t1 - t0)
  }
  const dragging = useRef(false)
  return (
    <div ref={box} className="w-full" style={{ height }} data-replay-chart={compact ? 'card' : 'play'}>
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} on its real candles`} className="block">
        {/* the levels the machine drew, as they stood at the entry */}
        {b.setup.levels.map((l, i) =>
          s.levelK[i] > 0 ? (
            <g key={`lv${i}`} data-level>
              <line x1={X(t0)} x2={X(t0) + (lvEnd - X(t0)) * s.levelK[i]} y1={y(l.price)} y2={y(l.price)} stroke="var(--agent)" strokeWidth={1.4} strokeDasharray="4 4" />
              {l.at
                .filter(i2 => i2 < cs.length && X(cs[i2].ts + bar / 2) <= X(t0) + (lvEnd - X(t0)) * s.levelK[i])
                .map(i2 => (
                  <circle key={i2} cx={X(cs[i2].ts + bar / 2)} cy={y(l.price)} r={compact ? 3.4 : 4.2} fill="var(--paper)" stroke="var(--agent)" strokeWidth={1.7} />
                ))}
            </g>
          ) : null,
        )}
        {/* the candles, up to the chart's clock; the one the trade is in grows with its price */}
        {cs.map(c0 => {
          const growing = s.inPath && !s.exited && s.head && c0.ts <= s.clock && s.clock < c0.ts + bar
          if (!growing && c0.ts + bar > s.reveal + 1) return null
          const c = growing ? { ...c0, c: s.head!.p, h: Math.max(c0.o, s.head!.p), l: Math.min(c0.o, s.head!.p) } : c0
          const after = c0.ts > close
          const up = c.c >= c.o
          const col = after ? 'var(--ink-3)' : 'var(--ink)'
          const cx0 = X(c0.ts + bar / 2)
          const top = y(Math.max(c.o, c.c))
          const bot = y(Math.min(c.o, c.c))
          return (
            <g key={c0.ts} opacity={after ? 0.5 : 1}>
              <line x1={cx0} x2={cx0} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeWidth={1} />
              <rect x={cx0 - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} fill={up ? 'var(--paper)' : col} stroke={col} strokeWidth={1} />
            </g>
          )
        })}
        {s.entered && near(t.stop) && <line x1={xIn} x2={plotR + 6} y1={y(t.stop)} y2={y(t.stop)} stroke="var(--down)" strokeWidth={1.5} />}
        {s.entered && near(t.target) && <line x1={xIn} x2={plotR + 6} y1={y(t.target)} y2={y(t.target)} stroke="var(--up)" strokeWidth={1.5} />}
        {/* its one move, in magenta: a price it would use, or a ring where it wouldn't trade */}
        {mark && s.mineK > 0 && near(mark.p) && (mark.line ? <line x1={xIn} x2={xIn + (plotR + 6 - xIn) * s.mineK} y1={y(mark.p)} y2={y(mark.p)} stroke="var(--agent)" strokeWidth={1.7} strokeDasharray="6 4" data-mine-mark /> : <circle cx={xIn} cy={y(t.entry)} r={11} fill="none" stroke="var(--agent)" strokeWidth={1.8} strokeDasharray={mine?.kind === 'skip' ? '3 3' : undefined} opacity={s.mineK} data-mine-mark />)}
        {mark && !mark.line && s.mineK >= 1 && !s.inPath && !compact && (
          <HaloText x={xIn - 14} y={y(t.entry) + 26} textAnchor={xIn > 140 ? 'end' : 'start'} fontSize={12} fontWeight={700} fill="var(--agent)" halo={4} className="num">
            {mark.label}
          </HaloText>
        )}
        {/* the deciding move, ringed, and its ruler */}
        {s.ringK > 0 && (
          <ellipse cx={X(b.deciding.ms)} cy={y(b.deciding.p)} rx={Math.max(compact ? 11 : 16, xw * 2)} ry={compact ? 11 : 16} fill="none" stroke="var(--ink)" strokeWidth={1.6} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - s.ringK} opacity={s.inPath && !compact ? 0.5 : 1} data-deciding />
        )}
        {b.deciding.ruler && s.rulerK > 0 && near(b.deciding.ruler.b) && (() => {
          const r = b.deciding.ruler
          const rx = Math.max(L + 6, X(r.ms) - 18)
          const ya = y(r.a)
          const yb = y(lerp(r.a, r.b, s.rulerK))
          const c = toneOf(r.tone)
          return (
            <g data-ruler opacity={s.inPath && !compact ? 0.55 : 1}>
              <line x1={rx - 5} x2={rx + 5} y1={ya} y2={ya} stroke={c} strokeWidth={1.4} />
              <line x1={rx} x2={rx} y1={ya} y2={yb} stroke={c} strokeWidth={1.4} />
              {s.rulerK >= 1 && <line x1={rx - 5} x2={rx + 5} y1={yb} y2={yb} stroke={c} strokeWidth={1.4} />}
              {s.rulerK >= 1 && !compact && (
                // A wide halo: this label sits over the candles before the entry, and must read as one line.
                <HaloText x={rx - 9} y={(ya + yb) / 2 + 4} textAnchor="end" fontSize={12} fontWeight={700} fill={c} halo={8} className="num">
                  {r.label}
                </HaloText>
              )}
            </g>
          )
        })()}
        {/* your path in ink, its path in magenta dashes */}
        {youPts.length > 1 && <path d={poly(youPts)} fill="none" stroke="var(--ink)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" data-you-path />}
        {minePts.length > 1 && <path d={poly(minePts)} fill="none" stroke="var(--agent)" strokeWidth={1.9} strokeDasharray="5 4" strokeLinejoin="round" data-mine-path />}
        {mineIn && mine?.fill && mine.kind !== 'lev' && <circle cx={X(mine.fill.ms)} cy={y(mine.fill.p)} r={4.4} fill="var(--paper)" stroke="var(--agent)" strokeWidth={1.8} />}
        {mineOut && mine?.exit && <circle cx={X(mine.exit.ms)} cy={y(mine.exit.p)} r={5.6} fill="var(--paper)" stroke="var(--agent)" strokeWidth={2.2} />}
        {s.entered && (
          <g>
            <circle cx={xIn} cy={y(t.entry)} r={compact ? 4.5 : 5.5} fill="var(--ink)" stroke="var(--paper)" strokeWidth={2} />
            {!compact && (
              <HaloText x={Math.min(xIn + 9, plotR - 80)} y={y(t.entry) - 11} fontSize={12.5} fontWeight={700} fill="var(--ink)" halo={4} className="num">
                {t.example && !t.call ? 'In' : t.who === 'agent' ? 'It' : 'You'} · {px(t.entry)}
              </HaloText>
            )}
          </g>
        )}
        {s.exited && <circle cx={xOut} cy={y(exitP)} r={compact ? 5 : 6.5} fill="var(--paper)" stroke={result} strokeWidth={2.4} />}
        {/* the gap between the two, ruled */}
        {cmp && !compact && s.cmpK > 0 && near(cmp.b) && (() => {
          const rx = Math.min(plotR + 2, X(s.pathEnd) + 12)
          const ya = y(cmp.a)
          const yb = y(lerp(cmp.a, cmp.b, s.cmpK))
          return (
            <g data-compare>
              <line x1={rx - 5} x2={rx + 5} y1={ya} y2={ya} stroke="var(--agent)" strokeWidth={1.5} />
              <line x1={rx} x2={rx} y1={ya} y2={yb} stroke="var(--agent)" strokeWidth={1.5} />
              {s.cmpK >= 1 && <line x1={rx - 5} x2={rx + 5} y1={yb} y2={yb} stroke="var(--agent)" strokeWidth={1.5} />}
            </g>
          )
        })()}
        {labels.map(l => (
          <text key={l.k} x={plotR + 9} y={l.y} fontSize={compact ? 11 : 12} fontWeight={l.bold ? 700 : 600} fill={l.color} className="num">
            {l.text}
          </text>
        ))}
        {!compact && <Machine s={s} X={X} y={y} x0={L - 4} x1={plotR + 4} />}
        {!compact && (
          <g className="num">
            <g fontSize={11.5} fill="var(--ink-3)">
              <text x={X(t0)} y={height - 44}>
                {stamp(cs[0].ts, d.tf)}
              </text>
              <text x={xIn} y={height - 44} textAnchor={xIn - X(t0) < 120 ? 'start' : 'middle'}>
                {stamp(open, d.tf)}
              </text>
            </g>
            <line x1={X(t0)} x2={X(t1)} y1={height - 30} y2={height - 30} stroke="var(--line)" strokeWidth={2} />
            <line x1={X(t0)} x2={Math.max(X(t0), X(Math.min(s.reveal, t1)))} y1={height - 30} y2={height - 30} stroke="var(--ink)" strokeWidth={2} />
            {[X(t0), xIn, xOut].map((xx, i) => (
              <line key={i} x1={xx} x2={xx} y1={height - 35} y2={height - 25} stroke={s.part >= i ? 'var(--ink)' : 'var(--ink-3)'} strokeWidth={1.5} />
            ))}
            {(
              [
                [0, X(t0), 'Set up'],
                [1, xIn, 'Open'],
                [2, Math.max(xOut, xIn + 50), 'Closed'],
              ] as const
            ).map(([i, xx, label]) => (
              <text key={label} x={Math.min(xx, plotR + 40)} y={height - 8} fontSize={12.5} fontWeight={s.part === i ? 700 : 500} fill={s.part === i ? 'var(--ink)' : 'var(--ink-3)'}>
                {label}
              </text>
            ))}
            {onScrub && (
              <rect
                x={X(t0) - 8}
                y={height - 50}
                width={X(t1) - X(t0) + 16}
                height={50}
                fill="transparent"
                style={{ cursor: 'ew-resize', touchAction: 'none' }}
                data-scrub
                onPointerDown={e => {
                  dragging.current = true
                  ;(e.currentTarget as SVGRectElement).setPointerCapture(e.pointerId)
                  onScrub(clockAt(e.clientX), 'start')
                }}
                onPointerMove={e => dragging.current && onScrub(clockAt(e.clientX), 'move')}
                onPointerUp={e => {
                  if (!dragging.current) return
                  dragging.current = false
                  onScrub(clockAt(e.clientX), 'end')
                }}
                onPointerCancel={e => {
                  if (!dragging.current) return
                  dragging.current = false
                  onScrub(clockAt(e.clientX), 'end')
                }}
              />
            )}
          </g>
        )}
      </svg>
    </div>
  )
}

/** The machine over the replay: the rail, the carriage, the arm and its ring, doing the three beats. */
function Machine({ s, X, y, x0, x1 }: { s: BeatState; X: (ms: number) => number; y: (p: number) => number; x0: number; x1: number }) {
  const hx = Math.max(x0 + 12, Math.min(x1 - 12, X(s.carriage)))
  const hy = s.ringP == null || s.drop <= 0 ? RAISED_Y : lerp(RAISED_Y, y(s.ringP), s.drop)
  const ticks: number[] = []
  for (let x = x0 + 12; x <= x1; x += 12) ticks.push(x)
  return (
    <g data-arm aria-hidden>
      <line x1={x0} x2={x1} y1={RAIL} y2={RAIL} stroke="var(--ink)" strokeWidth={1} />
      {ticks.map(x => (
        <line key={x} x1={x + 0.5} x2={x + 0.5} y1={RAIL - 3} y2={RAIL} stroke="var(--ink)" strokeWidth={1} opacity={0.22} />
      ))}
      <rect x={hx - 12} y={RAIL - 5.5} width={24} height={11} rx={2.5} fill="var(--ink)" />
      <rect x={hx - 7} y={RAIL - 1.2} width={14} height={2.4} rx={1.2} fill="var(--paper)" opacity={0.9} />
      <rect x={hx - 2.6} y={RAIL + 5} width={5.2} height={6} fill="var(--ink)" />
      {hy - 8 > RAIL + 11 && <line x1={hx} x2={hx} y1={RAIL + 11} y2={hy - 8} stroke="var(--ink-3)" strokeWidth={1} />}
      <circle cx={hx} cy={hy} r={7.2} fill="var(--paper)" stroke="var(--agent)" strokeWidth={s.pen ? 4.4 : 3.4} />
      {s.pen && <circle cx={hx} cy={hy} r={2.2} fill="var(--agent)" />}
    </g>
  )
}

function Verdict({ m }: { m: Move }) {
  return (
    <span className="shrink-0 text-[14.5px] font-semibold num whitespace-nowrap pt-[1px]" style={{ color: m.verdict === 'cost' ? 'var(--down)' : m.verdict === 'right' ? 'var(--ink)' : 'var(--ink-3)' }}>
      {m.verdict === 'cost' ? (m.cost ? `Cost ${usd(m.cost)}` : 'Cost') : m.verdict === 'right' ? 'Right' : 'Noted'}
    </span>
  )
}

/** The stop you chose against the same trade held without it, priced now. */
function HeldBars({ d, its }: { d: Ready; its: boolean }) {
  const t = d.t
  if (!d.held) return null
  const rows = [
    { n: t.pnl, k: its ? 'the stop it chose' : 'the stop you chose', soft: false },
    { n: d.held.pnl, k: 'held without a stop, now', soft: true },
  ]
  const max = Math.max(...rows.map(x => Math.abs(x.n)), 0.01)
  return (
    <div className="mt-2.5 grid gap-2" data-held-bars>
      {rows.map(r => (
        <div key={r.k} className="flex items-center gap-3">
          <span className="w-[34%] shrink-0 flex">
            <span className="h-[9px] rounded-full" style={{ width: `${Math.max(8, (Math.abs(r.n) / max) * 100)}%`, background: r.n < 0 ? 'var(--down)' : 'var(--up)', opacity: r.soft ? 0.35 : 1 }} />
          </span>
          <span className="text-[13.5px] num leading-snug min-w-0">
            <b className="font-semibold" style={{ color: tone(r.n) }}>
              {signed(r.n)}
            </b>{' '}
            <span style={{ color: 'var(--ink-2)' }}>{r.k}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

/** "All five moves", closed until you open it. The deciding move is marked; the stop bars sit in the Stop move. */
function MovesFold({ d, deciding, its, price }: { d: Ready; deciding: string; its: boolean; price: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-6" data-moves>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="press w-full h-12 flex items-center justify-between text-[15px] font-semibold" style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }} data-moves-fold>
        <span>All five moves</span>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease', color: 'var(--ink-3)' }}>
          <path d="M3 5.2 7 9l4-3.8" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="moves" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
            {d.moves.map((m, i) => (
              <div key={m.key} className="py-2.5" style={{ borderTop: i ? '1px solid var(--line)' : undefined }} data-move={m.key}>
                <div className="flex items-start gap-3 text-[14.5px] leading-snug">
                  <span className="w-[86px] shrink-0 font-semibold">
                    {i + 1}. {m.name}
                  </span>
                  <span className="flex-1 min-w-0" style={{ color: 'var(--ink-2)' }}>
                    {m.line}
                    {m.key === deciding && (
                      <span className="font-semibold" style={{ color: 'var(--ink)' }}>
                        {' '}
                        The move that decided it.
                      </span>
                    )}
                  </span>
                  <Verdict m={m} />
                </div>
                {m.key === 'stop' && deciding !== 'stop' && <HeldBars d={d} its={its} />}
              </div>
            ))}
            <p className="text-[14px] num pt-3 pb-1" style={{ color: 'var(--ink-2)', borderTop: '1px solid var(--line)' }} data-price>
              {price}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Its trades and its practice trades end in its own three lines: what it did, the rule it went by, and what it cost or risked. */
function ItsLines({ l, call }: { l: ReturnType<typeof lessonOf>; call: boolean }) {
  const rows: { mark: ReactNode; k: string; color?: string; text: string; sub?: string | null }[] = [
    { mark: <Ring size={10} />, k: call ? 'Its practice' : 'Its trade', color: 'var(--agent)', text: l.you },
    { mark: <RuleMark size={14} />, k: 'Its rule', text: l.agent, sub: call ? 'Written from your trades.' : l.agentSub },
    { mark: <Dot size={9} />, k: call ? 'Practice money' : 'The price', text: l.price },
  ]
  return (
    <div className="grid gap-1.5" data-its-lines>
      {rows.map((r, i) => (
        <motion.div key={r.k} initial={{ y: -6 }} animate={{ y: 0 }} transition={{ duration: 0.18, ease: 'easeOut', delay: i * 0.35 }} className="grid grid-cols-[20px_1fr] gap-x-1.5 items-start">
          <span className="h-[20px] flex items-center justify-center">{r.mark}</span>
          <p className="text-[14.5px] leading-[1.38] num" style={{ color: 'var(--ink-2)' }}>
            <b className="font-semibold" style={{ color: r.color ?? 'var(--ink)' }}>
              {r.k}
            </b>{' '}
            {r.text}
            {r.sub && <span style={{ color: 'var(--ink-3)' }}> {r.sub}</span>}
          </p>
        </motion.div>
      ))}
    </div>
  )
}

/** Lights up: the same three lines every close ends in, the five moves folded, Watch again and Next trade. */
function EndCard({ d, b, deb, generic, fresh, onAgain, onClose }: { d: Ready; b: Beats; deb: { d: Debrief; n: number; t: DebriefTrade } | null; generic: { d: Debrief; t: DebriefTrade }; fresh: boolean; onAgain: () => void; onClose: () => void }) {
  const h = useHx()
  const { v } = h
  const router = useRouter()
  const path = usePathname()
  const t = d.t
  const rate = feeRate(v.real)
  const strategy = h.learned?.strategy?.lines?.map(l => ({ key: l.key, text: l.text })) ?? null
  const l = lessonOf(t, d.moves, d.held, strategy, null)
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const its = t.who === 'agent' && (!t.example || Boolean(t.call))
  const tl = useMemo(() => timeline(b), [b])
  const still = useMemo(() => stateAt(tl.end, d, b, tl, rate), [d, b, tl, rate])
  const next = () => {
    onClose()
    if (!path.startsWith('/trade')) router.push('/trade')
  }
  return (
    <div className="mx-auto max-w-[680px] min-h-full px-5 lg:px-8 pt-[max(14px,env(safe-area-inset-top))] flex flex-col" data-lesson>
      <div className="flex items-center justify-between gap-3 h-11">
        <span className="text-[14px] font-semibold flex items-center gap-2 min-w-0">
          <span className="truncate">
            {t.call ? 'Its practice' : t.example ? t.example.title : 'Lesson'}{' '}
            <span className="font-medium" style={{ color: 'var(--ink-3)' }}>
              {t.call ? (
                <>
                  · <b style={{ color: tone(t.pnl) }}>{signed(t.pnl)}</b> practice money
                </>
              ) : t.example ? (
                <span className="hidden sm:inline">· real {t.symbol} candles</span>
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
        <BeatChart d={d} b={b} s={still} height={156} compact />
      </div>
      {b.mine && b.mine.kind !== 'same' && (
        <p className="text-[13.5px] mt-2.5 num flex items-start gap-2" style={{ color: 'var(--ink-2)' }} data-mine-compare>
          <span className="pt-[3px]">
            <Ring size={10} />
          </span>
          <span>
            <MineWords text={b.mine.compare} on />
          </span>
        </p>
      )}
      <div className="mt-5">
        {deb ? (
          <DebriefBlock d={deb.d} n={deb.n} t={deb.t} example={h.example} stagger />
        ) : t.example && !t.call ? (
          <DebriefBlock d={{ ...generic.d, label: `Example · ${t.example.title}` }} n={99} t={generic.t} example offer={false} stagger />
        ) : (
          <ItsLines l={l} call={Boolean(t.call)} />
        )}
      </div>
      {d.held && b.deciding.key === 'stop' && <HeldBars d={d} its={its} />}
      <MovesFold d={d} deciding={b.deciding.key} its={its} price={l.price} />
      {t.example && (
        <p className="text-[12.5px] mt-5" style={{ color: 'var(--ink-3)' }}>
          {t.call ? `An example of a practice trade, on real ${t.symbol} candles` : `An example on real ${t.symbol} candles`}: a {t.side} with {money(t.margin)} at {t.leverage}×. No money, nobody’s trade.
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
          <button type="button" onClick={next} className={cx('press h-[54px] rounded-[16px] text-[16px] font-semibold')} style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-lesson-done data-fresh={fresh || undefined}>
            Next trade
          </button>
        )}
      </div>
    </div>
  )
}
