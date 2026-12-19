'use client'

import { motion } from 'framer-motion'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Candle, Tf } from '@/lib/markets/types'
import { px } from '@/lib/client/format'

/**
 * The venue chart: ink candles and your lines (liquidation, stop, take profit), plus your
 * agent's view in magenta: the levels it is watching, drawn left to right, with a hollow ring on every
 * candle that touched them. Ink is you, magenta is your agent, green and red-orange are only money.
 */

/** The last good candles for each market and size, kept for this tab so a slow answer never empties the chart. */
const kept = new Map<string, Candle[]>()
const keptKey = (market: string, tf: Tf) => `nv-candles:${market}:${tf}`
function lastGood(market: string, tf: Tf): Candle[] | undefined {
  const k = keptKey(market, tf)
  const m = kept.get(k)
  if (m) return m
  if (typeof window === 'undefined') return undefined
  try {
    const raw = window.sessionStorage.getItem(k)
    if (!raw) return undefined
    const list = JSON.parse(raw) as Candle[]
    if (Array.isArray(list) && list.length) return kept.set(k, list), list
  } catch {}
  return undefined
}
function keep(market: string, tf: Tf, list: Candle[]) {
  const k = keptKey(market, tf)
  kept.set(k, list)
  try {
    window.sessionStorage.setItem(k, JSON.stringify(list))
  } catch {}
}

/**
 * One request per market and candle size: the 500 candles a chart you can move back in time needs. Every screen
 * that wants the last 160 reads the same answer, so opening a market asks Pacifica once, not once per screen.
 */
export function candlesQuery(market: string, tf: Tf) {
  return {
    queryKey: ['venue-candles', market, tf],
    queryFn: async (): Promise<Candle[]> => {
      try {
        const r = await fetch(`/api/candles?id=${encodeURIComponent(market)}&tf=${tf}&all=1`, { signal: AbortSignal.timeout(12_000) })
        if (!r.ok) throw new Error('No candles')
        const list = ((await r.json()) as { candles: Candle[] }).candles.slice(-500)
        if (list.length) keep(market, tf, list)
        return list
      } catch (e) {
        // The venue didn't answer: keep drawing the last candles and ask again quietly.
        const last = lastGood(market, tf)
        if (last) return last
        throw e
      }
    },
    placeholderData: () => lastGood(market, tf),
    // One upstream failure is at most four requests: now, then 1 s, 3 s and 9 s later.
    retry: 3,
    retryDelay: (n: number) => 1000 * 3 ** n,
    staleTime: 20_000,
  }
}

const last160 = (list: Candle[]) => list.slice(-160)

/** `deep`: all 500 candles, for a chart you can move back in time; otherwise the last 160. */
export function useCandles(market: string, tf: Tf, refreshMs = 30_000, deep = false) {
  return useQuery({
    ...candlesQuery(market, tf),
    select: deep ? undefined : last160,
    // A market with nothing drawn yet asks again every 3 s until it has candles; after that, every refreshMs.
    refetchInterval: q => (q.state.status === 'error' ? (q.state.data?.length ? 30_000 : 3_000) : refreshMs),
  })
}

export type Level = { price: number; tone: 'liq' | 'stop' | 'target' | 'entry'; label?: string }
export type Zone = { from: number; to: number; tone: 'liq' | 'risk' | 'win' }
export type Mark = { at: number; price: number; who: 'you' | 'agent'; kind: 'in' | 'out' }
export type AgentLine = { price: number; label: string; at: number[] }

const INK = '#0B0B0C'
const DOWN = '#C8401C'
const UP = '#12805A'
const AGENT = '#D21DBE'
const TONE: Record<Level['tone'], string> = { liq: DOWN, stop: DOWN, target: UP, entry: INK }

export function Chart({
  market,
  tf,
  live,
  levels = [],
  zone = null,
  marks = [],
  agent = [],
  agentKey = '',
  className = '',
  label = 'Price chart',
}: {
  market: string
  tf: Tf
  live: number | null
  levels?: Level[]
  zone?: Zone | null
  marks?: Mark[]
  agent?: AgentLine[]
  /** Changes when the agent's view should draw itself again. */
  agentKey?: string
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
  const raw = q.data

  const frame = useMemo(() => {
    if (!size || !raw?.length) return null
    const { w, h } = size
    const R = w < 520 ? 58 : 70
    const T = 10
    const B = 22
    const plotW = Math.max(40, w - R)
    const plotH = Math.max(40, h - T - B)
    const step = w < 520 ? 5.4 : 6.6
    const n = Math.max(12, Math.min(raw.length, Math.floor(plotW / step)))
    const cs = raw.slice(-n).map(c => ({ ...c }))
    if (live != null && cs.length) {
      const k = cs[cs.length - 1]
      k.c = live
      k.h = Math.max(k.h, live)
      k.l = Math.min(k.l, live)
    }
    const last = cs[cs.length - 1].c
    let lo = Math.min(...cs.map(c => c.l))
    let hi = Math.max(...cs.map(c => c.h))
    const near = (p: number) => Math.abs(p - last) / last < 0.14
    for (const l of levels) if (near(l.price)) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    for (const a of agent) if (near(a.price)) ((lo = Math.min(lo, a.price)), (hi = Math.max(hi, a.price)))
    if (zone) for (const p of [zone.from, zone.to]) if (near(p)) ((lo = Math.min(lo, p)), (hi = Math.max(hi, p)))
    // A level too far away to draw (a liquidation 17% down) gets its own band at the edge, clear of your stop.
    const span = hi - lo
    const pad = span * 0.08 || last * 0.01
    const offBelow = levels.some(l => !near(l.price) && l.price < last)
    const offAbove = levels.some(l => !near(l.price) && l.price > last)
    lo -= pad + (offBelow ? span * 0.16 : 0)
    hi += pad + (offAbove ? span * 0.16 : 0)
    const sx = plotW / n
    const y = (p: number) => T + ((hi - p) / (hi - lo)) * plotH
    const clampY = (p: number) => Math.min(T + plotH, Math.max(T, y(p)))
    const xAt = (ms: number) => {
      const i = cs.findIndex(c => c.ts > ms) - 1
      const idx = i < 0 ? (ms >= cs[cs.length - 1].ts ? cs.length - 1 : -1) : i
      return idx < 0 ? null : idx * sx + sx / 2
    }
    const ticks = niceTicks(lo, hi, h < 260 ? 3 : 4)
    const times = [0.14, 0.42, 0.7].map(f => cs[Math.min(cs.length - 1, Math.floor(f * cs.length))])
    return { w, h, R, T, B, plotW, plotH, sx, cs, last, lo, hi, y, clampY, xAt, ticks, times }
  }, [size, raw, live, levels, zone, agent])

  // Labels never sit on top of each other: price pills in the gutter and line labels on the plot are spread apart.
  const layout = useMemo(() => {
    if (!frame) return null
    // Ordered by where each price really is (a liquidation far below stays the lowest), then kept inside the plot.
    const pills = levels.map((l, k) => ({ k: `l${k}`, y: frame.y(l.price) }))
    if (live != null) pills.push({ k: 'live', y: frame.y(live) })
    // A label sits over its line, or under it when another of your lines runs just above (a stop and a liquidation 3px apart).
    const tags = levels.map((l, k) => {
      const yy = frame.clampY(l.price)
      const crowded = levels.some((o, j) => j !== k && frame.clampY(o.price) <= yy && yy - frame.clampY(o.price) < 17 && (frame.clampY(o.price) < yy || j < k))
      return { k: `l${k}`, y: yy + (crowded || l.price >= frame.last ? 15 : -6) }
    })
    return { pill: spread(pills, 22, frame.T + 10, frame.T + frame.plotH - 10), tag: spread(tags, 16, frame.T + 11, frame.T + frame.plotH + 12) }
  }, [frame, levels, live])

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

          {frame.ticks.map(t => (
            <g key={t}>
              <line x1={0} x2={frame.plotW} y1={frame.y(t)} y2={frame.y(t)} stroke="#F0F0ED" />
              {![...(layout ? [...layout.pill.values()] : levels.map(l => frame.clampY(l.price)))].some(yy => Math.abs(yy - frame.y(t)) < 16) && (
                <text x={frame.plotW + 8} y={frame.y(t)} dominantBaseline="central" fontSize={11} style={{ fill: 'var(--ink-3)' }} className="num">
                  {px(t)}
                </text>
              )}
            </g>
          ))}
          {frame.times.map((c, i) => (
            <text key={i} x={(frame.cs.indexOf(c) + 0.5) * frame.sx} y={frame.h - 5} fontSize={11} style={{ fill: 'var(--ink-3)' }} textAnchor="middle" className="num">
              {timeLabel(c.ts, tf)}
            </text>
          ))}

          {zone && (
            <g clipPath={`url(#p${uid})`}>
              {/* the trade's box sits to the right, where the trade lives, like a position drawn on a venue chart */}
              <motion.rect
                x={Math.max(0, frame.plotW * 0.7)}
                width={frame.plotW * 0.3}
                rx={3}
                initial={false}
                animate={{ y: Math.min(frame.clampY(zone.from), frame.clampY(zone.to)), height: Math.abs(frame.clampY(zone.from) - frame.clampY(zone.to)) }}
                transition={{ type: 'spring', stiffness: 260, damping: 32 }}
                fill={zone.tone === 'win' ? UP : DOWN}
                fillOpacity={0}
                stroke={zone.tone === 'win' ? UP : DOWN}
                strokeWidth={1}
              />
            </g>
          )}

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

          {/* your agent's view: the levels it watches, drawn left to right, a ring on every touch */}
          {agent.length > 0 && (
            <g key={agentKey} className="dr-print">
              {agent.map((a, k) => {
                if (a.price < frame.lo || a.price > frame.hi) return null
                const yy = frame.y(a.price)
                // its name goes under the line unless one of your lines sits right there
                const below = a.price < frame.last && !levels.some(l => frame.clampY(l.price) > yy && frame.clampY(l.price) - yy < 22)
                return (
                  <g key={k}>
                    <line x1={0} x2={frame.plotW} y1={yy} y2={yy} stroke={AGENT} strokeWidth={1.8} strokeDasharray="0.1 5" strokeLinecap="round" />
                    {a.at.map((t, j) => {
                      const x = frame.xAt(t + 30 * 60_000)
                      return x == null || x < 6 ? null : <circle key={j} cx={x} cy={yy} r={3.6} fill="#FFFFFF" stroke={AGENT} strokeWidth={1.9} className="dr-pop" style={{ animationDelay: `${0.35 + j * 0.06}s` }} />
                    })}
                    {(live == null || Math.abs(frame.y(live) - yy) > 12) && <circle cx={frame.plotW - 2} cy={yy} r={5.2} fill="#FFFFFF" stroke={AGENT} strokeWidth={2.6} />}
                    {!(frame.plotW < 420 && levels.some((l, j) => (l.label && Math.abs((layout?.tag.get(`l${j}`) ?? frame.clampY(l.price)) - (below ? yy + 15 : yy - 7)) < 15) || Math.abs(frame.clampY(l.price) - ((below ? yy + 15 : yy - 7) - 4)) < 8)) && <text x={frame.plotW - 14} y={below ? yy + 15 : yy - 7} textAnchor="end" fontSize={11.5} fontWeight={700} fill={AGENT} style={{ paintOrder: 'stroke', stroke: '#FFFFFF', strokeWidth: 3.5 }}>
                      {a.label}
                    </text>}
                  </g>
                )
              })}
            </g>
          )}

          {levels.map((l, k) => {
            const inView = l.price >= frame.lo && l.price <= frame.hi
            const yy = frame.clampY(l.price)
            const col = TONE[l.tone]
            return (
              <motion.g key={`${l.tone}${k}`} initial={false} animate={{ y: yy }} transition={{ type: 'spring', stiffness: 260, damping: 32 }}>
                <line x1={inView ? 0 : frame.plotW - 26} x2={frame.plotW} y1={0} y2={0} stroke={col} strokeWidth={l.tone === 'liq' ? 1.6 : 1.3} strokeDasharray={l.tone === 'stop' || l.tone === 'target' ? '5 4' : undefined} opacity={inView ? 1 : 0.7} />
                {l.label &&
                  (() => {
                    const text = inView ? l.label : `${l.label} ${l.price < frame.lo ? '↓' : '↑'}`
                    const ty = (layout?.tag.get(`l${k}`) ?? yy + (l.price < frame.last ? -6 : 15)) - yy
                    // a paper chip behind the words, so a dotted agent line never runs through them
                    return (
                      <g>
                        <rect x={2} y={ty - 11.5} width={text.length * 6.5 + 9} height={15.5} rx={4} fill="#FFFFFF" fillOpacity={0.94} />
                        <text x={6} y={ty} fontSize={12} fontWeight={700} fill={col}>
                          {text}
                        </text>
                      </g>
                    )
                  })()}
                <g transform={`translate(${frame.plotW + 4} ${(layout?.pill.get(`l${k}`) ?? yy) - yy})`}>
                  <rect x={0} y={-10} width={frame.R - 6} height={20} rx={10} fill={col} />
                  <text x={(frame.R - 6) / 2} y={0} dominantBaseline="central" textAnchor="middle" fontSize={11} fontWeight={700} fill="#FFFFFF" className="num">
                    {px(l.price)}
                  </text>
                </g>
              </motion.g>
            )
          })}

          {marks.map((m, k) => {
            const x = frame.xAt(m.at * 1000)
            if (x == null || m.price < frame.lo || m.price > frame.hi) return null
            return m.who === 'agent' ? (
              <circle key={k} cx={x} cy={frame.y(m.price)} r={m.kind === 'in' ? 5.5 : 4} fill="#FFFFFF" stroke={AGENT} strokeWidth={2.4} />
            ) : (
              <circle key={k} cx={x} cy={frame.y(m.price)} r={m.kind === 'in' ? 4.5 : 3.5} fill={INK} stroke="#FFFFFF" strokeWidth={1.5} />
            )
          })}

          {live != null && (
            <motion.g initial={false} animate={{ y: frame.y(live) }} transition={{ duration: 0.3, ease: 'easeOut' }}>
              <line x1={(frame.cs.length - 1) * frame.sx + frame.sx / 2} x2={frame.plotW} y1={0} y2={0} stroke={INK} strokeDasharray="2 3" />
              <circle cx={(frame.cs.length - 1) * frame.sx + frame.sx / 2} cy={0} r={3} fill={INK} />
              <circle cx={(frame.cs.length - 1) * frame.sx + frame.sx / 2} cy={0} r={3} fill={INK} className="dr-breathe" />
              <g transform={`translate(${frame.plotW + 4} ${(layout?.pill.get('live') ?? frame.y(live)) - frame.y(live)})`}>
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

/** Spreads labels so no two are closer than `gap`, keeping them inside [top, bottom] and as near their lines as they can be. */
function spread(items: { k: string; y: number }[], gap: number, top: number, bottom: number): Map<string, number> {
  const a = [...items].sort((p, q) => p.y - q.y).map(x => ({ ...x, y: Math.min(bottom, Math.max(top, x.y)) }))
  for (let i = 1; i < a.length; i++) if (a[i].y - a[i - 1].y < gap) a[i].y = a[i - 1].y + gap
  if (a.length && a[a.length - 1].y > bottom) {
    a[a.length - 1].y = bottom
    for (let i = a.length - 2; i >= 0; i--) if (a[i + 1].y - a[i].y < gap) a[i].y = a[i + 1].y - gap
  }
  return new Map(a.map(x => [x.k, x.y]))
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
  if (tf === '4h' || tf === '1h') return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${String(d.getHours()).padStart(2, '0')}:00`
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
