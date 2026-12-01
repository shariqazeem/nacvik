'use client'

import { motion, useReducedMotion } from 'framer-motion'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { px } from '@/lib/client/format'

/**
 * A Hard Day on a chart. Every hour of the day has its slot from the start, so nothing slides sideways as
 * the day plays: the hours before the open in pencil, the day's candles in ink as they arrive (each one
 * grows from its open), and the hours still to come left empty. Blind, the axis reads in percent from the
 * open. At the reveal the shape stays exactly where it is and only the labels become real prices.
 */

export type DayCandle = { o: number; h: number; l: number; c: number }
export type DayLevel = { price: number; tone: 'liq' | 'stop' | 'target' | 'entry' | 'agent'; label?: string; tag?: boolean; pulse?: boolean; labelAt?: 'start' | 'end' }
export type DayMark = { i: number; price: number; who: 'you' | 'agent'; kind: 'in' | 'out' | 'liq' }

const INK = '#0B0B0C'
const PENCIL = '#8D8D94'
const CONTEXT = '#BDBDC2'
const DOWN = '#C8401C'
const UP = '#12805A'
const AGENT = '#D21DBE'
const TONE: Record<DayLevel['tone'], string> = { liq: DOWN, stop: DOWN, target: UP, entry: INK, agent: AGENT }

/** Eases a number to its new value over a few hundred milliseconds (instantly with reduced motion). */
function useEased(target: number, ms = 360): number {
  const reduce = useReducedMotion()
  const [v, setV] = useState(target)
  const from = useRef(target)
  const raf = useRef(0)
  useEffect(() => {
    if (reduce || !Number.isFinite(from.current)) {
      from.current = target
      setV(target)
      return
    }
    const a = from.current
    const t0 = performance.now()
    cancelAnimationFrame(raf.current)
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms)
      const e = 1 - Math.pow(1 - k, 3)
      const x = a + (target - a) * e
      from.current = x
      setV(x)
      if (k < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [target, ms, reduce])
  return v
}

export function DayChart({
  candles,
  before,
  hours,
  levels = [],
  zone = null,
  band = null,
  marks = [],
  real = null,
  className = '',
  label,
}: {
  /** Blind prices (the open is 100): the hours before the open, then the day so far. */
  candles: DayCandle[]
  before: number
  hours: number
  levels?: DayLevel[]
  zone?: { from: number; to: number; tone: 'liq' | 'risk' } | null
  /** The corridor: the room between the two liquidation lines at the chosen leverage. */
  band?: { lo: number; hi: number; label?: string } | null
  marks?: DayMark[]
  /** At the reveal: the real price at the open, and each candle's time (unix seconds), for real labels. */
  real?: { open: number; ts: number[] } | null
  className?: string
  label: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const reduce = useReducedMotion()
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const shown = candles.length
  const last = candles[shown - 1]?.c ?? 100
  // The price range: what's on screen, plus what you're about to do when it's near enough to matter.
  const target = useMemo(() => {
    let lo = Math.min(...candles.map(c => c.l), 100)
    let hi = Math.max(...candles.map(c => c.h), 100)
    const near = (p: number) => Math.abs(p - last) / last < 0.3
    for (const l of levels) if (near(l.price)) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    if (band) for (const p of [band.lo, band.hi]) if (near(p)) ((lo = Math.min(lo, p)), (hi = Math.max(hi, p)))
    const pad = (hi - lo) * 0.08 || 1
    return { lo: lo - pad, hi: hi + pad }
  }, [candles, levels, band, last])
  const lo = useEased(target.lo)
  const hi = useEased(target.hi)

  const f = useMemo(() => {
    if (!size) return null
    const { w, h } = size
    const R = w < 520 ? 56 : 66
    const T = 14
    const B = 24
    const plotW = Math.max(40, w - R)
    const plotH = Math.max(40, h - T - B)
    const slots = before + hours
    const sx = plotW / slots
    const y = (p: number) => T + ((hi - p) / (hi - lo || 1)) * plotH
    const clampY = (p: number) => Math.min(T + plotH, Math.max(T, y(p)))
    const x = (i: number) => i * sx + sx / 2
    return { w, h, R, T, B, plotW, plotH, sx, y, clampY, x, slots }
  }, [size, before, hours, lo, hi])

  const ticks = useMemo(() => niceTicks(lo, hi, size && size.h < 260 ? 3 : 4, real ? real.open / 100 : null), [lo, hi, size, real])
  const label$ = (p: number) => (real ? px((p / 100) * real.open) : pctLabel(p))
  const nowX = f ? f.x(shown - 1) : 0
  const dayLeft = Math.max(0, before + hours - shown)

  return (
    <div ref={box} className={`relative ${className}`} role="img" aria-label={label}>
      {!f ? (
        <div className="absolute inset-0 rounded-[18px] bg-paper-2 animate-pulse" />
      ) : (
        <svg width={f.w} height={f.h} className="absolute inset-0 select-none" style={{ overflow: 'visible' }}>
          <defs>
            <clipPath id={`d${uid}`}>
              <rect x={0} y={f.T} width={f.plotW} height={f.plotH} />
            </clipPath>
          </defs>

          {/* the price grid, quiet; a label gives way to a price tag sitting on it */}
          {ticks.map(t => (
            <g key={t}>
              <line x1={0} x2={f.plotW} y1={f.y(t)} y2={f.y(t)} stroke={Math.abs(t - 100) < 1e-9 && !real ? '#E4E4E0' : '#F0F0ED'} strokeDasharray={Math.abs(t - 100) < 1e-9 && !real ? '3 3' : undefined} />
              {![...levels.filter(l => l.tag !== false).map(l => f.clampY(l.price)), f.y(last)].some(yy => Math.abs(yy - f.y(t)) < 15) && (
                <motion.text key={real ? 'r' : 'b'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }} x={f.plotW + 8} y={f.y(t)} dominantBaseline="central" fontSize={11} fill={PENCIL} className="num">
                  {label$(t)}
                </motion.text>
              )}
            </g>
          ))}

          {/* the open: where the hours before end and the day begins */}
          <line x1={before * f.sx} x2={before * f.sx} y1={f.T} y2={f.T + f.plotH} stroke="#E4E4E0" />
          <text x={before * f.sx + 5} y={f.T + 11} fontSize={10.5} fontWeight={600} fill={PENCIL}>
            {real ? dateLabel(real.ts[before - 1]) : 'the open'}
          </text>
          {/* time along the bottom: hours from the open, or the real clock at the reveal */}
          {[12, 24].filter(hh => hh < hours).map(hh => (
            <text key={hh} x={f.x(before + hh - 1)} y={f.h - 6} fontSize={11} fill={PENCIL} textAnchor="middle" className="num">
              {real ? clockLabel(real.ts[before + hh - 1]) : `${hh}h`}
            </text>
          ))}

          {/* the corridor: the room you have before liquidation, either way */}
          {band && (
            <g clipPath={`url(#d${uid})`}>
              <motion.rect
                x={before * f.sx}
                width={f.plotW - before * f.sx}
                initial={false}
                animate={{ y: f.clampY(band.hi), height: Math.max(0, f.clampY(band.lo) - f.clampY(band.hi)) }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 30 }}
                fill="#F4F4F1"
              />
              {band.label && (
                <motion.text initial={false} animate={{ y: (f.clampY(band.hi) + f.y(last)) / 2 }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 30 }} x={before * f.sx + 10} dominantBaseline="central" fontSize={12} fontWeight={700} fill="#A1A1A8">
                  {band.label}
                </motion.text>
              )}
            </g>
          )}

          {/* what a trade stands to lose: to its stop, or to liquidation */}
          {zone && (
            <g clipPath={`url(#d${uid})`}>
              <motion.rect
                x={nowX}
                width={Math.max(0, f.plotW - nowX)}
                initial={false}
                animate={{ y: Math.min(f.clampY(zone.from), f.clampY(zone.to)), height: Math.abs(f.clampY(zone.from) - f.clampY(zone.to)) }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 32 }}
                fill={DOWN}
                fillOpacity={zone.tone === 'liq' ? 0.08 : 0.06}
              />
            </g>
          )}

          {/* candles: pencil before the open, ink for the day; the newest grows from its open */}
          <g clipPath={`url(#d${uid})`}>
            {candles.map((c, i) => {
              const xx = f.x(i)
              const bw = Math.max(1.5, f.sx * 0.62)
              const up = c.c >= c.o
              const col = i < before ? CONTEXT : INK
              const top = f.y(Math.max(c.o, c.c))
              const bh = Math.max(1, Math.abs(f.y(c.o) - f.y(c.c)))
              const fresh = i === shown - 1 && i >= before && !real
              return (
                <g key={i}>
                  <motion.line x1={xx} x2={xx} initial={fresh && !reduce ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.3 }} y1={f.y(c.h)} y2={f.y(c.l)} stroke={col} strokeWidth={1} />
                  {fresh && !reduce ? (
                    <motion.rect key={`fresh${i}`} x={xx - bw / 2} width={bw} initial={{ y: f.y(c.o), height: 0 }} animate={{ y: top, height: bh }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }} fill={up ? '#FFFFFF' : col} stroke={col} strokeWidth={up ? 1 : 0} />
                  ) : (
                    <rect x={xx - bw / 2} y={top} width={bw} height={bh} fill={up ? '#FFFFFF' : col} stroke={col} strokeWidth={up ? 1 : 0} />
                  )}
                </g>
              )
            })}
          </g>

          {/* now, and how much of the day is left (in the time row, at the day's end) */}
          {!real && dayLeft > 0 && (
            <g>
              <line x1={nowX} x2={nowX} y1={f.T} y2={f.T + f.plotH} stroke={INK} strokeOpacity={0.18} strokeDasharray="2 3" />
              <text x={f.plotW} y={f.h - 6} fontSize={11} fontWeight={600} fill={INK} textAnchor="end" className="num">
                {dayLeft === hours ? `${hours}h to play` : `${dayLeft}h to go`}
              </text>
            </g>
          )}

          {/* lines: liquidation, stop, take profit, entry */}
          {levels.map((l, k) => {
            const inView = l.price >= lo && l.price <= hi
            const yy = f.clampY(l.price)
            const col = TONE[l.tone]
            return (
              <motion.g key={`${l.tone}${k}`} initial={false} animate={{ y: yy }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 30 }}>
                <line x1={before * f.sx} x2={f.plotW} y1={0} y2={0} stroke={col} strokeWidth={l.tone === 'liq' ? 1.6 : 1.3} strokeDasharray={l.tone === 'stop' || l.tone === 'target' ? '5 4' : l.tone === 'entry' ? '2 3' : undefined} opacity={inView ? 1 : 0.55}>
                  {l.pulse && !reduce && <animate attributeName="stroke-opacity" values="1;0.35;1" dur="1.1s" repeatCount="indefinite" />}
                </line>
                {l.label && (
                  <text x={l.labelAt === 'end' ? f.plotW - 6 : before * f.sx + 6} textAnchor={l.labelAt === 'end' ? 'end' : 'start'} y={l.price < last ? 15 : -6} fontSize={11.5} fontWeight={700} fill={col} style={{ paintOrder: 'stroke', stroke: '#FFFFFF', strokeWidth: 3 }}>
                    {inView ? l.label : `${l.label} ${l.price < lo ? '↓' : '↑'}`}
                  </text>
                )}
                {l.tag !== false && (
                  <g transform={`translate(${f.plotW + 4} 0)`}>
                    <rect x={0} y={-10} width={f.R - 6} height={20} rx={10} fill={col} />
                    <text x={(f.R - 6) / 2} y={0} dominantBaseline="central" textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#FFFFFF" className="num">
                      {label$(l.price)}
                    </text>
                  </g>
                )}
              </motion.g>
            )
          })}

          {/* your trades (ink dots) and your agent's (magenta rings) */}
          {marks.map((m, k) => {
            const xx = f.x(before + m.i)
            if (m.price < lo || m.price > hi) return null
            if (m.kind === 'liq')
              return (
                <motion.g key={k} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }} style={{ transformOrigin: `${xx}px ${f.y(m.price)}px` }}>
                  <path d={`M${xx - 4.5},${f.y(m.price) - 4.5} l9,9 M${xx + 4.5},${f.y(m.price) - 4.5} l-9,9`} stroke="#FFFFFF" strokeWidth={4.6} strokeLinecap="round" />
                  <path d={`M${xx - 4.5},${f.y(m.price) - 4.5} l9,9 M${xx + 4.5},${f.y(m.price) - 4.5} l-9,9`} stroke={m.who === 'agent' ? AGENT : DOWN} strokeWidth={2.4} strokeLinecap="round" />
                </motion.g>
              )
            return m.who === 'agent' ? (
              <circle key={k} cx={xx} cy={f.y(m.price)} r={m.kind === 'in' ? 5 : 3.8} fill="#FFFFFF" stroke={AGENT} strokeWidth={2.2} />
            ) : (
              <motion.circle key={k} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 22 }} cx={xx} cy={f.y(m.price)} r={m.kind === 'in' ? 4.5 : 3.5} fill={INK} stroke="#FFFFFF" strokeWidth={1.5} />
            )
          })}

          {/* the price now */}
          <motion.g initial={false} animate={{ y: f.y(last) }} transition={reduce ? { duration: 0 } : { duration: 0.28, ease: 'easeOut' }}>
            <line x1={nowX} x2={f.plotW} y1={0} y2={0} stroke={INK} strokeDasharray="2 3" />
            <g transform={`translate(${f.plotW + 4} 0)`}>
              <rect x={0} y={-11} width={f.R - 6} height={22} rx={11} fill={INK} />
              <text x={(f.R - 6) / 2} y={0} dominantBaseline="central" textAnchor="middle" fontSize={11} fontWeight={700} fill="#FFFFFF" className="num">
                {label$(last)}
              </text>
            </g>
          </motion.g>
        </svg>
      )}
    </div>
  )
}

/** Blind prices read as the move since the open: 100 is 0%, 87.4 is −12.6%. */
export function pctLabel(p: number): string {
  const v = p - 100
  if (Math.abs(v) < 0.05) return '0%'
  return `${v > 0 ? '+' : '−'}${Math.abs(v) >= 10 ? Math.abs(v).toFixed(0) : Math.abs(v).toFixed(1)}%`
}

function niceTicks(lo: number, hi: number, count: number, realPerUnit: number | null): number[] {
  const span = hi - lo
  if (!(span > 0)) return []
  // Blind ticks fall on round percentages; real ticks on round prices.
  const unit = realPerUnit ?? 1
  const raw = (span * unit) / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = ([1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw) / unit
  const origin = realPerUnit ? 0 : 100
  const out: number[] = []
  for (let t = origin + Math.ceil((lo - origin) / step) * step; t <= hi; t += step) out.push(Number(t.toPrecision(10)))
  return out.slice(0, count + 1)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function dateLabel(s: number | undefined): string {
  if (s == null) return ''
  const d = new Date(s * 1000)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2, '0')}:00`
}
function clockLabel(s: number | undefined): string {
  if (s == null) return ''
  const d = new Date(s * 1000)
  return d.getUTCHours() === 0 ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : `${String(d.getUTCHours()).padStart(2, '0')}:00`
}
