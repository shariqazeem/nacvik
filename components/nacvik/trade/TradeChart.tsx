'use client'

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Tf } from '@/lib/markets/types'
import type { Candle } from '@/lib/markets/types'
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
 */

export type LineKey = 'stop' | 'target' | 'entry'
export type ChartLine = { k: LineKey; price: number; label: string; drag?: boolean }
export type YouMark = { price: number; ts: number | null }
export type RunbackView = { rb: Runback; side: 'long' | 'short'; entry: number; exit: number; stop: number | null; openedAt: number; closedAt: number }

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
  cs: Candle[]
  top: number
  bot: number
  axisX: number
  x0: number
  nowX: number
  step: number
  lo: number
  hi: number
  y: (p: number) => number
  inv: (y: number) => number
  x: (i: number) => number
  fxToX: (fx: number) => number
  tsToFx: (ts: number) => number | null
  last: number
  small: boolean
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

const NONE = () => () => {}
function useMachine(m: Machine | null): MState {
  return useSyncExternalStore(
    m ? fn => m.subscribe(fn) : NONE,
    () => (m ? m.s : IDLE),
    () => IDLE,
  )
}

/** The candles, drawn once per geometry: the machine's frames don't redraw them. */
const Candles = memo(function Candles({ g }: { g: Geom }) {
  const bw = Math.max(1.6, g.step * 0.62)
  return (
    <g data-candles>
      {g.cs.map((c, i) => {
        const up = c.c >= c.o
        const x = g.x(i)
        const yo = g.y(Math.max(c.o, c.c))
        const yc = g.y(Math.min(c.o, c.c))
        return (
          <g key={c.ts}>
            <line x1={x} x2={x} y1={g.y(c.h)} y2={g.y(c.l)} stroke={INK} strokeWidth={1} />
            <rect x={x - bw / 2} y={yo} width={bw} height={Math.max(1, yc - yo)} fill={up ? PAPER : INK} stroke={INK} strokeWidth={1} />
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
  className = '',
}: {
  marks?: Marks | null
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
  const q = useCandles(marketId, tf)
  const m = useMachine(machine)
  const [drag, setDrag] = useState<LineKey | null>(null)
  const frozen = useRef<{ lo: number; hi: number } | null>(null)
  const svg = useRef<SVGSVGElement>(null)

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
    const n = Math.max(24, Math.min(raw.length, Math.floor((nowX - x0) / (small ? 6.2 : 8))))
    const cs = raw.slice(-n)
    const last = live ?? cs[cs.length - 1].c
    let lo = Math.min(...cs.map(c => c.l), last)
    let hi = Math.max(...cs.map(c => c.h), last)
    const span0 = hi - lo || last * 0.01
    for (const l of lines) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    for (const l of levels) if (l.price > lo - span0 * 0.3 && l.price < hi + span0 * 0.3) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    const pad = (hi - lo) * 0.09
    lo -= pad
    hi += pad
    if (frozen.current) ({ lo, hi } = frozen.current)
    const top = 34
    const bot = h - 22
    const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
    const inv = (yy: number) => hi - ((yy - top) / (bot - top)) * (hi - lo)
    const step = (nowX - x0) / (cs.length - 0.5)
    const x = (i: number) => x0 + step * (i + 0.5)
    const xFirst = x(0)
    const xLast = x(cs.length - 1)
    const fxToX = (fx: number) => xFirst + fx * (xLast - xFirst)
    const tsToFx = (ts: number) => {
      const i = cs.findIndex(c => c.ts === ts)
      return i < 0 ? null : cs.length > 1 ? i / (cs.length - 1) : 1
    }
    return { w, h, cs, top, bot, axisX, x0, nowX: xLast, step, lo, hi, y, inv, x, fxToX, tsToFx, last, small }
  }, [q.data, sz, live, linePrices, levelPrices, drag]) // eslint-disable-line react-hooks/exhaustive-deps

  // The machine reads the chart's scale for its timing and its moves.
  useEffect(() => {
    if (machine && g) machine.geo = { w: g.nowX - g.fxToX(0), y: g.y, inv: g.inv, railY: RAIL_Y, markFx: i => (markX(g, i) - g.fxToX(0)) / Math.max(1, g.fxToX(1) - g.fxToX(0)) }
  }, [machine, g])

  const move = (e: React.PointerEvent) => {
    if (!drag || !g || !svg.current || !onDrag) return
    const r = svg.current.getBoundingClientRect()
    onDrag(drag, g.inv(Math.max(g.top - 10, Math.min(g.bot + 10, e.clientY - r.top))))
  }
  const end = () => {
    if (!drag) return
    const was = drag
    frozen.current = null
    setDrag(null)
    onDragEnd?.(was)
  }
  const grab = (k: LineKey) => (e: React.PointerEvent) => {
    if (!g) return
    svg.current?.setPointerCapture(e.pointerId)
    frozen.current = { lo: g.lo, hi: g.hi }
    setDrag(k)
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

  const laid = g && !runback ? layPills(g, levels, m, lines) : []
  return (
    <div ref={box} data-trade-chart className={`relative w-full select-none ${className}`}>
      {g && !runback && (
        <svg ref={svg} width={g.w} height={g.h} className="absolute inset-0 overflow-visible touch-pan-y" onPointerMove={move} onPointerUp={end} onPointerCancel={end} role="img" aria-label="Price chart with your agent's levels and your trade">
          <Grid g={g} avoid={laid.map(q => q.at)} />
          <Candles g={g} />
          <Levels g={g} levels={levels} m={m} lines={lines} />
          <Lines g={g} lines={lines} levels={levels} drag={drag} grab={grab} keys={keys} />
          <LivePrice g={g} />
          {you && <YouDot g={g} you={you} />}
          <Pills g={g} laid={laid} />
          <Arm g={g} m={m} marks={marks ?? null} />
        </svg>
      )}
      {g && runback && <RunbackChart w={g.w} h={g.h} small={g.small} v={runback} m={m} fmt={fmt} />}
      {!g && <ChartSkeleton />}
    </div>
  )
}

function Grid({ g, avoid }: { g: Geom; avoid: number[] }) {
  const step = niceStep(g.hi - g.lo, g.small ? 4 : 6)
  const ticks: number[] = []
  for (let p = Math.ceil(g.lo / step) * step; p <= g.hi; p += step) ticks.push(p)
  const times = g.small ? [0.12, 0.5, 0.86] : [0.08, 0.3, 0.52, 0.74]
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
      {times.map(fr => {
        const i = Math.round(fr * (g.cs.length - 1))
        const c = g.cs[i]
        if (!c) return null
        const span = g.cs[g.cs.length - 1].ts - g.cs[0].ts
        const label = new Date(c.ts).toLocaleString('en-US', span > 6 * 86_400_000 ? { month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric' })
        return (
          <text key={fr} x={g.x(i)} y={g.h - 5} fontSize={11} fill={INK3} textAnchor="middle">
            {label}
          </text>
        )
      })}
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

function LivePrice({ g }: { g: Geom }) {
  const yy = g.y(g.last)
  return <line x1={g.nowX + g.step * 0.4} x2={g.axisX} y1={yy} y2={yy} stroke={INK} strokeWidth={1} strokeDasharray="1.2 3" style={{ transition: 'all .6s ease' }} />
}

function YouDot({ g, you }: { g: Geom; you: YouMark }) {
  const f = you.ts != null ? g.cs.findIndex((c, i) => c.ts <= you.ts! && (g.cs[i + 1]?.ts ?? Infinity) > you.ts!) : -1
  const cx = f >= 0 ? g.x(f) : g.nowX
  return <circle cx={cx} cy={g.y(you.price)} r={5.2} fill={INK} stroke={PAPER} strokeWidth={1.8} data-you-dot />
}

type Pill = { k: string; y: number; text: string; fill: string; stroke: string; color: string; fixed?: boolean }
const PILL_H = 18

/** Where each pill sits on the price scale: the live price fixed, the rest stacked clear of each other. */
function layPills(g: Geom, levels: MLevel[], m: MState, lines: ChartLine[]) {
  const items: Pill[] = [{ k: 'live', y: g.y(g.last), text: axisPx(g.last), fill: INK, stroke: INK, color: 'var(--on-ink)', fixed: true }]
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
/** The thirteen graduations at the start of the rail, 5 · 5 · 3: your trades, its calls, your yeses. */
export type Marks = { you: number; calls: number; yes: number }
const markX = (g: Geom, i: number) => g.fxToX(0) - 6 + 10 + i * 9 + (i >= 10 ? 16 : i >= 5 ? 8 : 0)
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
          const x = Math.round(markX(g, i)) + 0.5
          const on = earned(marks, i)
          return on ? (
            <line key={i} x1={x} x2={x} y1={RAIL_Y - 8} y2={RAIL_Y} stroke={INK} strokeWidth={1.8} className={m.ink === i ? 'hx-ink' : undefined} data-mark="ink" />
          ) : (
            <line key={i} x1={x} x2={x} y1={RAIL_Y - 8} y2={RAIL_Y} stroke={INK3} strokeWidth={1} opacity={0.5} data-mark="pencil" />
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
                <line x1={rx} x2={rx} y1={ya} y2={yb} stroke={c} strokeWidth={1.4} />
                {ruler.k >= 1 && <line x1={rx - 5} x2={rx + 5} y1={yb} y2={yb} stroke={c} strokeWidth={1.4} />}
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
function RunbackChart({ w, h, small, v, m, fmt }: { w: number; h: number; small: boolean; v: RunbackView; m: MState; fmt: (p: number) => string }) {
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
        {rb.heldMs < 180_000 ? 'Your trade, second by second' : 'Your trade, minute by minute'}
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
      {/* the machine, on its rail, tracing */}
      <line x1={4} x2={axisX - 2} y1={RAIL_Y} y2={RAIL_Y} stroke={INK} strokeWidth={1} />
      {ticksRail.map((x, i) => (
        <line key={x} x1={x + 0.5} x2={x + 0.5} y1={RAIL_Y - (i % 5 === 0 ? 5 : 3)} y2={RAIL_Y} stroke={INK} strokeWidth={1} opacity={i % 5 === 0 ? 0.9 : 0.35} />
      ))}
      <rect x={head.x - 12} y={RAIL_Y - 5.5} width={24} height={11} rx={2.5} fill={INK} />
      <rect x={head.x - 7} y={RAIL_Y - 1.2} width={14} height={2.4} rx={1.2} fill={PAPER} opacity={0.9} />
      <rect x={head.x - 2.6} y={RAIL_Y + 5} width={5.2} height={6} fill={INK} />
      <line x1={head.x} x2={head.x} y1={RAIL_Y + 11} y2={head.y - 8} stroke={INK3} strokeWidth={1} />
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
