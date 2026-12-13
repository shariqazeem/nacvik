'use client'

import { motion } from 'framer-motion'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import { px } from '@/lib/client/format'
import { useCandles } from '@/components/venue/Chart'
import { HaloText } from './bits'

/**
 * The shared chart. Ink is you: the candles, your entry, your stop and your liquidation, in your own
 * numbers. Magenta is your agent: the levels it reads, a ring on every candle that touched them, and its
 * own trades. Both draw on the same paper, so you see the two of you looking at the same market.
 */

export type Level = { price: number; tone: 'liq' | 'stop' | 'target' | 'entry'; label?: string; who?: 'you' | 'agent' }
export type AgentLine = { price: number; label: string; at: number[] }
export type Mark = { at: number; price: number; who: 'you' | 'agent' }

const V = { ink: 'var(--ink)', pencil: 'var(--ink-3)', down: 'var(--down)', up: 'var(--up)', agent: 'var(--agent)', paper: 'var(--paper)', line: 'var(--line-2)' }
const TONE: Record<Level['tone'], string> = { liq: V.down, stop: V.down, target: V.up, entry: V.ink }

export function Chart({ market, tf, live, levels = [], agent = [], marks = [], agentKey = '', className = '', quiet = false }: { market: string; tf: Tf; live: number | null; levels?: Level[]; agent?: AgentLine[]; marks?: Mark[]; agentKey?: string; className?: string; quiet?: boolean }) {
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
  const raw = useCandles(market, tf).data

  const f = useMemo(() => {
    if (!size || !raw?.length) return null
    const { w, h } = size
    const R = quiet ? 0 : w < 520 ? 60 : 72
    const T = 12
    const B = quiet ? 4 : 22
    const plotW = Math.max(40, w - R)
    const plotH = Math.max(40, h - T - B)
    const step = w < 520 ? 5.6 : 7.4
    const n = Math.max(12, Math.min(raw.length, Math.floor(plotW / step)))
    const cs = raw.slice(-n).map(c => ({ ...c }))
    if (live != null) {
      const k = cs[cs.length - 1]
      k.c = live
      k.h = Math.max(k.h, live)
      k.l = Math.min(k.l, live)
    }
    const last = cs[cs.length - 1].c
    let lo = Math.min(...cs.map(c => c.l))
    let hi = Math.max(...cs.map(c => c.h))
    const near = (p: number) => Math.abs(p - last) / last < 0.12
    for (const l of levels) if (near(l.price)) ((lo = Math.min(lo, l.price)), (hi = Math.max(hi, l.price)))
    for (const a of agent) if (near(a.price)) ((lo = Math.min(lo, a.price)), (hi = Math.max(hi, a.price)))
    const span = hi - lo
    const pad = span * 0.09 || last * 0.01
    const offBelow = levels.some(l => !near(l.price) && l.price < last)
    const offAbove = levels.some(l => !near(l.price) && l.price > last)
    lo -= pad + (offBelow ? span * 0.14 : 0)
    hi += pad + (offAbove ? span * 0.14 : 0)
    const sx = plotW / n
    const y = (p: number) => T + ((hi - p) / (hi - lo)) * plotH
    const cy = (p: number) => Math.min(T + plotH, Math.max(T, y(p)))
    const xAt = (ms: number) => {
      const i = cs.findIndex(c => c.ts > ms) - 1
      const idx = i < 0 ? (ms >= cs[cs.length - 1].ts ? cs.length - 1 : -1) : i
      return idx < 0 ? null : idx * sx + sx / 2
    }
    const times = [0.12, 0.42, 0.72].map(q => cs[Math.min(cs.length - 1, Math.floor(q * cs.length))])
    return { w, h, R, T, B, plotW, plotH, sx, cs, last, lo, hi, y, cy, xAt, times }
  }, [size, raw, live, levels, agent, quiet])

  // Labels are spread apart so a stop and a liquidation a few pixels apart never print over each other.
  const lay = useMemo(() => {
    if (!f) return null
    const pills = levels.map((l, k) => ({ k: `l${k}`, y: f.y(l.price) }))
    // Its levels say their price on the edge too, kept apart from yours and the live price.
    agent.forEach((a, k) => {
      if (a.price >= f.lo && a.price <= f.hi && !levels.some(l => Math.abs(f.y(l.price) - f.y(a.price)) < 6)) pills.push({ k: `a${k}`, y: f.y(a.price) })
    })
    if (live != null) pills.push({ k: 'live', y: f.y(live) })
    // A label sits over its own line; when another of your lines runs just above, it goes under instead.
    const tags = levels.map((l, k) => {
      const yy = f.cy(l.price)
      const crowded = levels.some((o, j) => j !== k && f.cy(o.price) < yy && yy - f.cy(o.price) < 26)
      return { k: `l${k}`, y: yy + (crowded ? 15 : -7) }
    })
    return { pill: spread(pills, 22, f.T + 10, f.T + f.plotH - 10), tag: new Map(tags.map(t => [t.k, t.y])) }
  }, [f, levels, agent, live])

  return (
    <div ref={box} className={`relative ${className}`} role="img" aria-label="Price chart with your lines and your agent’s levels">
      {f && (
        <svg width={f.w} height={f.h} className="absolute inset-0 select-none" style={{ overflow: 'visible' }}>
          <defs>
            <clipPath id={`p${uid}`}>
              <rect x={0} y={f.T - 4} width={f.plotW} height={f.plotH + 8} />
            </clipPath>
          </defs>
          {!quiet &&
            f.times.map((c, i) => (
              <text key={i} x={(f.cs.indexOf(c) + 0.5) * f.sx} y={f.h - 5} fontSize={11} textAnchor="middle" className="num" style={{ fill: V.pencil }}>
                {timeLabel(c.ts, tf)}
              </text>
            ))}

          <g clipPath={`url(#p${uid})`} className="hx-print" key={`c-${market}${tf}`}>
            {f.cs.map((c, i) => {
              const x = i * f.sx + f.sx / 2
              const bw = Math.max(1.6, f.sx * 0.6)
              const up = c.c >= c.o
              return (
                <g key={c.ts}>
                  <line x1={x} x2={x} y1={f.y(c.h)} y2={f.y(c.l)} strokeWidth={1} style={{ stroke: V.ink }} />
                  <rect x={x - bw / 2} y={f.y(Math.max(c.o, c.c))} width={bw} height={Math.max(1, Math.abs(f.y(c.o) - f.y(c.c)))} strokeWidth={up ? 1 : 0} style={{ fill: up ? V.paper : V.ink, stroke: V.ink }} />
                </g>
              )
            })}
          </g>

          {agent.length > 0 && (
            <g key={`a-${agentKey}`}>
              {agent.map((a, k) => {
                if (a.price < f.lo || a.price > f.hi) return null
                const yy = f.y(a.price)
                const below = a.price < f.last
                const clash = levels.some(l => Math.abs(f.cy(l.price) - yy) < 24)
                return (
                  <g key={k}>
                    <path d={`M0 ${yy} H${f.plotW}`} pathLength={1} strokeWidth={1.8} strokeLinecap="round" className="hx-draw" style={{ stroke: V.agent, animationDelay: `${0.5 + k * 0.25}s`, opacity: 0.55 }} />
                    {a.at.map((t, j) => {
                      const x = f.xAt(t + 30 * 60_000)
                      return x == null || x < 6 ? null : <circle key={j} cx={x} cy={yy} r={3.8} strokeWidth={2} className="hx-pop" style={{ fill: V.paper, stroke: V.agent, animationDelay: `${0.9 + k * 0.25 + j * 0.07}s` }} />
                    })}
                    {!quiet && !clash && (
                      <HaloText x={18} y={below ? yy + 16 : yy - 8} fontSize={12} fontWeight={700} className="num hx-pop" halo={4} paper={V.paper} style={{ fill: V.agent, animationDelay: `${1.2 + k * 0.25}s` }}>
                        {a.label}
                      </HaloText>
                    )}
                    {!quiet && lay?.pill.has(`a${k}`) && (
                      <g transform={`translate(${f.plotW + 5} ${lay.pill.get(`a${k}`)!})`} data-agent-pill>
                        {/* The pop scales the inner group, so it never replaces the move to the edge. */}
                        <g className="hx-pop" style={{ animationDelay: `${1.2 + k * 0.25}s` }}>
                          <rect x={0.75} y={-9.25} width={f.R - 8.5} height={18.5} rx={9.25} strokeWidth={1.5} style={{ fill: V.paper, stroke: V.agent }} />
                          <text x={(f.R - 7) / 2} y={0.5} dominantBaseline="central" textAnchor="middle" fontSize={11} fontWeight={700} className="num" style={{ fill: V.agent }}>
                            {px(a.price)}
                          </text>
                        </g>
                      </g>
                    )}
                  </g>
                )
              })}
            </g>
          )}

          {levels.map((l, k) => {
            const inView = l.price >= f.lo && l.price <= f.hi
            const yy = f.cy(l.price)
            const col = l.who === 'agent' ? V.agent : TONE[l.tone]
            const text = l.label ? (inView ? l.label : `${l.label.split(' $')[0]} ${l.price < f.lo ? '↓' : '↑'}`) : null
            const ty = (lay?.tag.get(`l${k}`) ?? yy - 7) - yy
            return (
              <motion.g key={`${l.tone}${k}`} initial={false} animate={{ y: yy }} transition={{ type: 'spring', stiffness: 240, damping: 30 }}>
                <line x1={inView ? 0 : f.plotW - 28} x2={f.plotW} y1={0} y2={0} strokeWidth={l.tone === 'liq' ? 1.8 : 1.4} strokeDasharray={l.tone === 'stop' || l.tone === 'target' ? '6 4' : undefined} style={{ stroke: col }} />
                {text && (
                  <HaloText x={inView ? 8 : f.plotW - 34} textAnchor={inView ? 'start' : 'end'} y={inView ? ty : 4} fontSize={12} fontWeight={700} className="num" halo={5} paper={V.paper} style={{ fill: col }}>
                    {text}
                  </HaloText>
                )}
                {!quiet && (
                  <g transform={`translate(${f.plotW + 5} ${(lay?.pill.get(`l${k}`) ?? yy) - yy})`}>
                    <rect x={0} y={-10} width={f.R - 7} height={20} rx={10} style={{ fill: col }} />
                    <text x={(f.R - 7) / 2} y={0.5} dominantBaseline="central" textAnchor="middle" fontSize={11} fontWeight={700} className="num" style={{ fill: V.paper }}>
                      {px(l.price)}
                    </text>
                  </g>
                )}
              </motion.g>
            )
          })}

          {marks.map((m, k) => {
            const x = f.xAt(m.at * 1000)
            if (x == null || m.price < f.lo || m.price > f.hi) return null
            return m.who === 'agent' ? <circle key={k} cx={x} cy={f.y(m.price)} r={6} strokeWidth={3} style={{ fill: V.paper, stroke: V.agent }} /> : <circle key={k} cx={x} cy={f.y(m.price)} r={5} strokeWidth={2} style={{ fill: V.ink, stroke: V.paper }} />
          })}

          {live != null && (
            <motion.g initial={false} animate={{ y: f.y(live) }} transition={{ duration: 0.3, ease: 'easeOut' }}>
              <line x1={(f.cs.length - 1) * f.sx + f.sx / 2} x2={f.plotW} y1={0} y2={0} strokeDasharray="2 3" style={{ stroke: V.ink }} />
              <circle cx={(f.cs.length - 1) * f.sx + f.sx / 2} cy={0} r={3.2} style={{ fill: V.ink }} />
              <circle cx={(f.cs.length - 1) * f.sx + f.sx / 2} cy={0} r={3.2} className="hx-breathe" style={{ fill: V.ink }} />
              {!quiet && (
                <g transform={`translate(${f.plotW + 5} ${(lay?.pill.get('live') ?? f.y(live)) - f.y(live)})`}>
                  <rect x={0} y={-11} width={f.R - 7} height={22} rx={11} style={{ fill: V.ink }} />
                  <text x={(f.R - 7) / 2} y={0.5} dominantBaseline="central" textAnchor="middle" fontSize={11.5} fontWeight={700} className="num" style={{ fill: V.paper }}>
                    {px(live)}
                  </text>
                </g>
              )}
            </motion.g>
          )}
        </svg>
      )}
    </div>
  )
}

function spread(items: { k: string; y: number }[], gap: number, top: number, bottom: number): Map<string, number> {
  const a = [...items].sort((p, q) => p.y - q.y).map(x => ({ ...x, y: Math.min(bottom, Math.max(top, x.y)) }))
  for (let i = 1; i < a.length; i++) if (a[i].y - a[i - 1].y < gap) a[i].y = a[i - 1].y + gap
  if (a.length && a[a.length - 1].y > bottom) {
    a[a.length - 1].y = bottom
    for (let i = a.length - 2; i >= 0; i--) if (a[i + 1].y - a[i].y < gap) a[i].y = a[i + 1].y - gap
  }
  return new Map(a.map(x => [x.k, x.y]))
}

function timeLabel(ms: number, tf: Tf): string {
  const d = new Date(ms)
  if (tf === '1d') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  if (tf === '4h' || tf === '1h') return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${String(d.getHours()).padStart(2, '0')}:00`
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
