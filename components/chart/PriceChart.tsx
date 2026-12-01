'use client'

import { motion } from 'framer-motion'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Candle, Tf } from '@/lib/markets/types'
import { px } from '@/lib/client/format'

/** Candles for a market and timeframe, refreshed while the chart is on screen. */
export function useCandles(market: string, tf: Tf, refreshMs = 30_000) {
  return useQuery({
    queryKey: ['candles', market, tf],
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(market)}&tf=${tf}`)
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles.slice(-160)
    },
    refetchInterval: refreshMs,
    staleTime: 20_000,
  })
}

/**
 * The trade chart: real candles in ink on paper (hollow when price rose, solid when it fell), so green
 * and red-orange are left to mean only your profit, your loss and your liquidation. What you're about
 * to do is drawn on it: the liquidation line and the zone it would take, your stop and what it risks,
 * your take profit. You are ink dots; your agent is magenta rings. Lines glide when a number changes,
 * so tapping 5× → 20× shows the liquidation line walking up to the price.
 */

export type ChartLevel = { price: number; tone: 'liq' | 'stop' | 'target' | 'entry' | 'agent'; label?: string; tag?: boolean }
export type ChartZone = { from: number; to: number; tone: 'liq' | 'risk' | 'win' }
export type ChartMark = { at: number; price: number; who: 'you' | 'agent'; kind: 'in' | 'out' }

const INK = '#0B0B0C'
const PENCIL = '#8D8D94'
const DOWN = '#C8401C'
const UP = '#12805A'
const AGENT = '#D21DBE'
const TONE: Record<ChartLevel['tone'], string> = { liq: DOWN, stop: DOWN, target: UP, entry: INK, agent: AGENT }

export function PriceChart({
  market,
  tf,
  live,
  levels = [],
  zone = null,
  marks = [],
  axis = true,
  className = '',
  label = 'Price chart',
}: {
  market: string
  tf: Tf
  live: number | null
  levels?: ChartLevel[]
  zone?: ChartZone | null
  marks?: ChartMark[]
  axis?: boolean
  className?: string
  label?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const q = useCandles(market, tf)
  const raw = q.data as Candle[] | undefined

  const frame = useMemo(() => {
    if (!size || !raw?.length) return null
    const { w, h } = size
    const R = w < 520 ? 60 : 70
    const T = 12
    const B = axis ? 24 : 8
    const plotW = Math.max(40, w - R)
    const plotH = Math.max(40, h - T - B)
    const step = w < 520 ? 5.2 : 6.4
    const n = Math.max(12, Math.min(raw.length, Math.floor(plotW / step)))
    const cs = raw.slice(-n).map(c => ({ ...c }))
    // The newest candle breathes with the live price.
    if (live != null && cs.length) {
      const k = cs[cs.length - 1]
      k.c = live
      k.h = Math.max(k.h, live)
      k.l = Math.min(k.l, live)
    }
    const last = cs[cs.length - 1].c
    let lo = Math.min(...cs.map(c => c.l))
    let hi = Math.max(...cs.map(c => c.h))
    // Bring what you're about to do into view when it's near enough to matter; pin it to the edge if not.
    const near = (p: number) => Math.abs(p - last) / last < 0.14
    for (const l of levels) if (near(l.price)) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    if (zone) for (const p of [zone.from, zone.to]) if (near(p)) ((lo = Math.min(lo, p)), (hi = Math.max(hi, p)))
    const pad = (hi - lo) * 0.08 || last * 0.01
    lo -= pad
    hi += pad
    const sx = plotW / n
    const y = (p: number) => T + ((hi - p) / (hi - lo)) * plotH
    const clampY = (p: number) => Math.min(T + plotH, Math.max(T, y(p)))
    const xAt = (ms: number) => {
      const i = cs.findIndex(c => c.ts > ms) - 1
      const idx = i < 0 ? (ms >= cs[cs.length - 1].ts ? cs.length - 1 : -1) : i
      return idx < 0 ? null : idx * sx + sx / 2
    }
    const ticks = niceTicks(lo, hi, h < 260 ? 3 : 4)
    const times = [0.12, 0.37, 0.62, 0.87].map(f => cs[Math.min(cs.length - 1, Math.floor(f * cs.length))])
    return { w, h, R, T, B, plotW, plotH, sx, cs, last, lo, hi, y, clampY, xAt, ticks, times }
  }, [size, raw, live, levels, zone, axis])

  return (
    <div ref={box} className={`relative ${className}`} role="img" aria-label={label}>
      {!frame ? (
        <div className="absolute inset-0 rounded-[18px] bg-paper-2 animate-pulse" />
      ) : (
        <svg width={frame.w} height={frame.h} className="absolute inset-0 select-none" style={{ overflow: 'visible' }}>
          <defs>
            <clipPath id={`p${uid}`}>
              <rect x={0} y={frame.T} width={frame.plotW} height={frame.plotH} />
            </clipPath>
          </defs>

          {/* price grid, very quiet; an axis label gives way to any price tag sitting on it */}
          {frame.ticks.map(t => (
            <g key={t}>
              <line x1={0} x2={frame.plotW} y1={frame.y(t)} y2={frame.y(t)} stroke="#EFEFEC" />
              {axis && ![...levels.filter(l => l.tag !== false).map(l => frame.clampY(l.price)), ...(live != null ? [frame.y(live)] : [])].some(yy => Math.abs(yy - frame.y(t)) < 16) && (
                <text x={frame.plotW + 8} y={frame.y(t)} dominantBaseline="central" fontSize={11} fill={PENCIL} className="num">
                  {px(t)}
                </text>
              )}
            </g>
          ))}
          {axis &&
            frame.times.map((c, i) => (
              <text key={i} x={(frame.cs.indexOf(c) + 0.5) * frame.sx} y={frame.h - 6} fontSize={11} fill={PENCIL} textAnchor="middle" className="num">
                {timeLabel(c.ts, tf)}
              </text>
            ))}

          {/* the zone you'd lose (to your stop, or to liquidation) */}
          {/* (clipped by a wrapper: a clip on the moving rect itself would move with it) */}
          {zone && (
            <g clipPath={`url(#p${uid})`}>
            <motion.rect
              x={0}
              width={frame.plotW}
              initial={false}
              animate={{ y: Math.min(frame.clampY(zone.from), frame.clampY(zone.to)), height: Math.abs(frame.clampY(zone.from) - frame.clampY(zone.to)) }}
              transition={{ type: 'spring', stiffness: 260, damping: 32 }}
              fill={zone.tone === 'win' ? UP : DOWN}
              fillOpacity={zone.tone === 'liq' ? 0.09 : 0.07}
            />
            </g>
          )}

          {/* candles */}
          <g clipPath={`url(#p${uid})`}>
            {frame.cs.map((c, i) => {
              const x = i * frame.sx + frame.sx / 2
              const bw = Math.max(1.4, frame.sx * 0.62)
              const up = c.c >= c.o
              const top = frame.y(Math.max(c.o, c.c))
              const bh = Math.max(1, Math.abs(frame.y(c.o) - frame.y(c.c)))
              return (
                <g key={c.ts}>
                  <line x1={x} x2={x} y1={frame.y(c.h)} y2={frame.y(c.l)} stroke={INK} strokeWidth={1} />
                  <rect x={x - bw / 2} y={top} width={bw} height={bh} fill={up ? '#FFFFFF' : INK} stroke={INK} strokeWidth={up ? 1 : 0} />
                </g>
              )
            })}
          </g>

          {/* lines: liquidation, stop, take profit, entry, the agent's */}
          {levels.map((l, k) => {
            const inView = l.price >= frame.lo && l.price <= frame.hi
            const yy = frame.clampY(l.price)
            const col = TONE[l.tone]
            return (
              <motion.g key={`${l.tone}${k}`} initial={false} animate={{ y: yy }} transition={{ type: 'spring', stiffness: 260, damping: 32 }}>
                <line x1={0} x2={frame.plotW} y1={0} y2={0} stroke={col} strokeWidth={l.tone === 'liq' ? 1.6 : 1.3} strokeDasharray={l.tone === 'stop' || l.tone === 'target' || l.tone === 'agent' ? '5 4' : undefined} opacity={inView ? 1 : 0.55} />
                {l.label && (
                  <text x={6} y={l.price < frame.last ? -6 : 15} fontSize={12} fontWeight={700} fill={col} style={{ paintOrder: 'stroke', stroke: '#FFFFFF', strokeWidth: 3 }}>
                    {inView ? l.label : `${l.label} ${l.price < frame.lo ? '↓' : '↑'}`}
                  </text>
                )}
                {l.tag !== false && (
                  <g transform={`translate(${frame.plotW + 4} 0)`}>
                    <rect x={0} y={-10} width={frame.R - 6} height={20} rx={10} fill={col} />
                    <text x={(frame.R - 6) / 2} y={0} dominantBaseline="central" textAnchor="middle" fontSize={11} fontWeight={700} fill="#FFFFFF" className="num">
                      {px(l.price)}
                    </text>
                  </g>
                )}
              </motion.g>
            )
          })}

          {/* your trades (ink dots) and your agent's (magenta rings) */}
          {marks.map((m, k) => {
            const x = frame.xAt(m.at * 1000)
            if (x == null || m.price < frame.lo || m.price > frame.hi) return null
            return m.who === 'agent' ? (
              <circle key={k} cx={x} cy={frame.y(m.price)} r={m.kind === 'in' ? 5.5 : 4} fill="#FFFFFF" stroke={AGENT} strokeWidth={2.4} />
            ) : (
              <circle key={k} cx={x} cy={frame.y(m.price)} r={m.kind === 'in' ? 4.5 : 3.5} fill={INK} stroke="#FFFFFF" strokeWidth={1.5} />
            )
          })}

          {/* the live price */}
          {live != null && (
            <motion.g initial={false} animate={{ y: frame.y(live) }} transition={{ duration: 0.3, ease: 'easeOut' }}>
              <line x1={(frame.cs.length - 1) * frame.sx + frame.sx / 2} x2={frame.plotW} y1={0} y2={0} stroke={INK} strokeDasharray="2 3" />
              <g transform={`translate(${frame.plotW + 4} 0)`}>
                <rect x={0} y={-11} width={frame.R - 6} height={22} rx={11} fill={INK} />
                <text x={(frame.R - 6) / 2} y={0} dominantBaseline="central" textAnchor="middle" fontSize={11.5} fontWeight={700} fill="#FFFFFF" className="num">
                  {px(live)}
                </text>
              </g>
            </motion.g>
          )}
        </svg>
      )}
    </div>
  )
}

function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo
  if (!(span > 0)) return []
  const raw = span / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw
  const out: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(Number(t.toPrecision(10)))
  return out.slice(0, count + 1)
}

function timeLabel(ms: number, tf: Tf): string {
  const d = new Date(ms)
  if (tf === '1d') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  if (tf === '4h') return d.toLocaleDateString('en-US', { weekday: 'short' })
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
