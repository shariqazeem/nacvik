'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import { px, usd } from '@/lib/client/format'
import { useCandles } from '@/components/venue/Chart'
import type { AgentRead } from '@/components/venue/lib'
import { signed } from './bits'

/**
 * The picture of a trade. Time runs left to right and stops at NOW. Left of now is what the market did:
 * real candles, with your agent's levels and a ring wherever price touched them. Right of now is what can
 * happen to this trade, in your own dollars: the stop as a red slope, the take profit in green, and the
 * liquidation price as a double rule. The end of the stop's slope is a handle: drag it and the dollars follow.
 */

export type Fan = {
  who: 'you' | 'agent'
  side: 'long' | 'short'
  /** The price the lines start from: the live price for a draft, the entry for an open trade. */
  from: number
  stop: number | null
  stopUsd: number
  target: number | null
  targetUsd: number | null
  liq: number | null
  margin: number
  holding: boolean
}

const short = (n: number) => usd(n).replace(/\.00$/, '')
const EASE = 'cubic-bezier(.3,.7,.2,1)'

export function Picture({
  marketId,
  tf = '1h',
  live,
  read,
  fan,
  nowPct,
  quiet = false,
  who,
  onDragStop,
  onDragEnd,
  invite = false,
  className = '',
}: {
  marketId: string
  tf?: Tf
  live: number | null
  read: AgentRead | null
  fan: Fan | null
  nowPct?: number
  quiet?: boolean
  who?: 'you' | 'agent'
  /** Makes the stop a handle. Called with the price under the finger while it moves. */
  onDragStop?: (price: number) => void
  onDragEnd?: () => void
  /** A soft ring on the handle until it's first touched. */
  invite?: boolean
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [sz, setSz] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([x]) => setSz({ w: Math.round(x.contentRect.width), h: Math.round(x.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const q = useCandles(marketId, tf)
  const [drag, setDrag] = useState(false)
  const [touched, setTouched] = useState(false)
  // While you drag, the scale holds still, so the line follows the finger and nothing else moves.
  const frozen = useRef<{ lo: number; hi: number } | null>(null)

  const f = useMemo(() => {
    const raw = q.data
    if (!sz || !raw?.length) return null
    const { w, h } = sz
    const nowX = Math.round((w * (nowPct ?? (w < 520 ? 60 : 68))) / 100)
    const n = Math.max(30, Math.min(raw.length, Math.floor((nowX - 8) / (w < 520 ? 4.6 : 6.6))))
    const cs = raw.slice(-n)
    const last = live ?? cs[cs.length - 1].c
    let lo = Math.min(...cs.map(c => c.l), last)
    let hi = Math.max(...cs.map(c => c.h), last)
    for (const p of [fan?.stop, fan?.target, fan?.from]) if (p != null) ((lo = Math.min(lo, p)), (hi = Math.max(hi, p)))
    const span = hi - lo || last * 0.01
    // The liquidation price joins the scale only when it is close enough to matter on this picture.
    const liqIn = fan?.liq != null && fan.liq > lo - span * 0.35 && fan.liq < hi + span * 0.35
    if (liqIn && fan?.liq != null) ((lo = Math.min(lo, fan.liq)), (hi = Math.max(hi, fan.liq)))
    const pad = (hi - lo) * 0.12
    lo -= pad
    hi += pad
    if (frozen.current) ({ lo, hi } = frozen.current)
    const top = 26
    const bot = h - 30
    const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
    const inv = (yy: number) => hi - ((yy - top) / (bot - top)) * (hi - lo)
    const step = (nowX - 10) / n
    const x = (i: number) => 4 + step * (i + 0.5)
    const xOfTs = (ts: number) => {
      const i = cs.findIndex(c => c.ts === ts)
      return i < 0 ? null : x(i)
    }
    return { w, h, cs, y, inv, x, xOfTs, nowX, last, step, liqIn, top, bot, lo, hi }
  }, [q.data, sz, live, fan?.stop, fan?.target, fan?.from, fan?.liq, nowPct, drag]) // eslint-disable-line react-hooks/exhaustive-deps

  const INK = 'var(--ink)'
  const DOWN = 'var(--down)'
  const UP = 'var(--up)'
  const AG = 'var(--agent)'
  const PAPER = 'var(--paper)'
  const move = (e: React.PointerEvent) => {
    if (!drag || !f || !svg.current || !onDragStop) return
    const r = svg.current.getBoundingClientRect()
    onDragStop(f.inv(Math.max(f.top - 14, Math.min(f.bot + 22, e.clientY - r.top))))
  }
  const end = () => {
    if (!drag) return
    frozen.current = null
    setDrag(false)
    onDragEnd?.()
  }
  const small = (sz?.w ?? 0) < 520
  const big = small ? 19 : 23

  return (
    <div ref={box} data-picture className={`relative w-full select-none ${className}`}>
      {f && (
        <svg ref={svg} width={f.w} height={f.h} className="absolute inset-0 overflow-visible touch-pan-y" onPointerMove={move} onPointerUp={end} onPointerCancel={end} role="img" aria-label="Price so far, and what this trade can do next, in dollars">
          {/* what happened */}
          <g key={`${marketId}-${tf}-${f.cs.length}`} className="hx-print">
            {f.cs.map((c, i) => {
              const up = c.c >= c.o
              const bw = Math.max(1.6, f.step * 0.56)
              const yo = f.y(Math.max(c.o, c.c))
              const yc = f.y(Math.min(c.o, c.c))
              return (
                <g key={c.ts} opacity={quiet ? 0.5 : 1}>
                  <line x1={f.x(i)} x2={f.x(i)} y1={f.y(c.h)} y2={f.y(c.l)} stroke={INK} strokeWidth={1} />
                  <rect x={f.x(i) - bw / 2} y={yo} width={bw} height={Math.max(1, yc - yo)} fill={up ? PAPER : INK} stroke={INK} strokeWidth={1} />
                </g>
              )
            })}
          </g>

          {/* your agent's levels: its read of this chart */}
          {read &&
            (() => {
              const levels = [read.resistance, read.support]
              const ys = levels.map(l => (l ? f.y(l.price) : null))
              const yLive = f.y(f.last)
              // Labels placed so far: the next one keeps off them, as it keeps off the other level's line.
              const placed: { x0: number; x1: number; a: number; b: number }[] = []
              return levels.map((l, k) => {
                if (!l) return null
                const yy = ys[k]!
                if (yy < 8 || yy > f.h - 8) return null
                // The label looks for clear paper: its own side of the line first (resistance is the upper
                // line, so up is away from the other one), then the other, sliding right until no candle, the
                // candle-size buttons, the live price, the other level's line or its label sits under it.
                const full = `Agent · ${px(l.price)} · ${l.was} ${l.touches}×`
                const brief = `${px(l.price)} · ${l.touches}×`
                const spot = (() => {
                  const sides = k === 0 ? [true, false] : [false, true]
                  for (const label of [full, brief]) {
                    const tw = label.length * 6.6 + 6
                    for (const up of sides) {
                      const a = up ? yy - 20 : yy + 5
                      const b = up ? yy - 4 : yy + 20
                      if (a < 14 || b > f.h - 16) continue
                      if (ys.some((y, j) => j !== k && y != null && y > a - 3 && y < b + 3)) continue
                      for (let x0 = 6; x0 + tw < f.nowX - 6; x0 += 24) {
                        if (a < 30 && x0 < 176) continue
                        if (x0 + tw > f.nowX - 74 && yLive + 12 > a && yLive - 12 < b) continue
                        if (placed.some(q => q.x0 < x0 + tw && x0 < q.x1 && q.a < b && a < q.b)) continue
                        const hit = f.cs.some((c, i) => f.x(i) > x0 - 3 && f.x(i) < x0 + tw + 3 && f.y(c.h) < b && f.y(c.l) > a)
                        if (!hit) {
                          placed.push({ x0, x1: x0 + tw, a, b })
                          return { x: x0, y: up ? yy - 7 : yy + 16, label }
                        }
                      }
                    }
                  }
                  // Nowhere clear: on its own side, away from the other level, over the candles (the paper halo keeps it readable).
                  const label = f.nowX < 560 ? brief : full
                  const up = k === 0
                  placed.push({ x0: 6, x1: 6 + label.length * 6.6 + 6, a: up ? yy - 20 : yy + 5, b: up ? yy - 4 : yy + 20 })
                  return { x: 6, y: up ? yy - 7 : yy + 16, label }
                })()
                return (
                  <g key={`${marketId}-${k}-${l.price.toFixed(4)}`}>
                    <line x1={0} x2={f.nowX} y1={yy} y2={yy} stroke={AG} strokeWidth={1.5} strokeDasharray="1.5 4" strokeLinecap="round" />
                    {l.at.map((ts, j) => {
                      const cx = f.xOfTs(ts)
                      return cx == null ? null : <circle key={ts} cx={cx} cy={yy} r={3.4} fill={PAPER} stroke={AG} strokeWidth={1.8} className="hx-pop" style={{ animationDelay: `${0.5 + k * 0.25 + j * 0.07}s` }} />
                    })}
                    {!quiet && (
                      <text x={spot.x} y={spot.y} fill="var(--agent)" fontSize={12.5} fontWeight={600} className="num" data-level-label style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4 }}>
                        {spot.label}
                      </text>
                    )}
                  </g>
                )
              })
            })()}

          {/* now */}
          <line x1={f.nowX} x2={f.nowX} y1={0} y2={f.h - 14} stroke={INK} strokeWidth={1.5} />
          <text x={f.nowX - 7} y={11} textAnchor="end" fill="var(--ink-3)" className="cap" fontSize={11}>
            Earlier
          </text>
          <text x={f.nowX + 8} y={11} fill={INK} className="cap" fontSize={11}>
            {fan ? (fan.holding ? 'What can happen' : fan.who === 'agent' ? 'If it opens' : 'If you open it') : 'Next'}
          </text>

          {/* what could happen, in your dollars */}
          {fan &&
            (() => {
              const xe = f.w - 6
              const y0 = f.y(fan.holding ? fan.from : f.last)
              const yS = fan.stop != null ? f.y(fan.stop) : null
              const yT = fan.target != null ? f.y(fan.target) : null
              const yL = fan.liq != null ? (f.liqIn ? f.y(fan.liq) : fan.side === 'long' ? f.h - 19 : 22) : null
              const long = fan.side === 'long'
              // The stop's dollars sit on the far side of the slope from the liquidation rule, so the two never collide.
              const near = yL != null && yS != null && Math.abs(yL - yS) < 46
              const stopBelow = yS != null && (long ? !near : near)
              const t = drag ? 'none' : `all .45s ${EASE}`
              const tt = drag ? 'none' : `transform .45s ${EASE}`
              const hx = xe - 15
              return (
                <g>
                  <line x1={f.nowX} x2={xe} y1={y0} y2={y0} stroke={INK} strokeWidth={1} strokeDasharray="2 3" />
                  {yT != null && fan.targetUsd != null && (
                    <g>
                      <line x1={f.nowX} x2={xe} y1={y0} y2={yT} stroke={UP} strokeWidth={1.8} strokeLinecap="round" style={{ transition: t }} />
                      <g style={{ transform: `translateY(${yT}px)`, transition: tt }}>
                        <line x1={xe - 22} x2={xe} y1={0} y2={0} stroke={UP} strokeWidth={1.8} />
                        <text x={xe} y={yT < y0 ? -9 : 22} textAnchor="end" fill={UP} className="wide num" fontSize={big} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                          {signed(fan.targetUsd)}
                        </text>
                        <text x={xe} y={yT < y0 ? -9 - big : 36} textAnchor="end" fill={UP} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4 }}>
                          Take profit {px(fan.target!)}
                        </text>
                      </g>
                    </g>
                  )}
                  {yL != null && (
                    <g style={{ transform: `translateY(${yL}px)`, transition: drag ? 'none' : `transform .55s ${EASE}` }}>
                      <line x1={f.nowX} x2={xe} y1={0} y2={0} stroke={DOWN} strokeWidth={1.2} />
                      <line x1={f.nowX} x2={xe} y1={3.5} y2={3.5} stroke={DOWN} strokeWidth={1.2} />
                      <text x={xe} y={f.liqIn ? (long ? 17 : -6) : long ? -6 : 17} textAnchor="end" fill={DOWN} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                        Liquidation {px(fan.liq!)} · all {short(fan.margin)}
                        {f.liqIn ? '' : long ? ' ↓' : ' ↑'}
                      </text>
                    </g>
                  )}
                  {yS != null && (
                    <g>
                      <line x1={f.nowX} x2={xe} y1={y0} y2={yS} stroke={DOWN} strokeWidth={1.8} strokeLinecap="round" style={{ transition: t }} />
                      <g style={{ transform: `translateY(${yS}px)`, transition: tt }}>
                        <line x1={xe - 22} x2={xe} y1={0} y2={0} stroke={DOWN} strokeWidth={1.8} />
                        <text x={onDragStop ? hx - 20 : xe} y={stopBelow ? 22 : -9} textAnchor="end" fill={DOWN} className="wide num" fontSize={big} data-stop-usd style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                          {signed(-fan.stopUsd)}
                        </text>
                        <text x={onDragStop ? hx - 20 : xe} y={stopBelow ? 36 : -9 - big} textAnchor="end" fill={DOWN} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4 }}>
                          Stop {px(fan.stop!)}
                        </text>
                        {onDragStop && (
                          <g
                            data-handle="stop"
                            role="slider"
                            aria-label="Stop loss. Drag to move it."
                            aria-valuenow={Math.round(fan.stop! * 100) / 100}
                            style={{ cursor: drag ? 'grabbing' : 'grab', touchAction: 'none' }}
                            onPointerDown={e => {
                              svg.current?.setPointerCapture(e.pointerId)
                              frozen.current = { lo: f.lo, hi: f.hi }
                              setDrag(true)
                              setTouched(true)
                              e.preventDefault()
                            }}
                          >
                            <rect x={f.nowX} y={-24} width={xe - f.nowX + 6} height={48} fill="transparent" />
                            <circle cx={hx} cy={0} r={14} fill={PAPER} stroke={DOWN} strokeWidth={2.4} />
                            <path d={`M${hx - 4.5} -3 l4.5 -4.5 l4.5 4.5 M${hx - 4.5} 3 l4.5 4.5 l4.5 -4.5`} fill="none" stroke={DOWN} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                          </g>
                        )}
                      </g>
                    </g>
                  )}
                </g>
              )
            })()}

          {/* the live price, on the needle: your dot, or your agent's ring */}
          <g style={{ transform: `translateY(${f.y(f.last)}px)`, transition: drag ? 'none' : 'transform .6s ease' }}>
            {(who ?? fan?.who) === 'agent' ? (
              <>
                <circle cx={f.nowX} cy={0} r={8} fill="none" stroke={AG} strokeWidth={1.2} className="hx-breathe" />
                <circle cx={f.nowX} cy={0} r={5.5} fill={PAPER} stroke={AG} strokeWidth={3} />
              </>
            ) : (
              <>
                <circle cx={f.nowX} cy={0} r={8} fill={INK} opacity={0.18} className="hx-breathe" />
                <circle cx={f.nowX} cy={0} r={5.5} fill={INK} />
              </>
            )}
            <g transform={`translate(${f.nowX - 10} 0)`}>
              <rect x={-62} y={-11} width={62} height={22} rx={11} fill={INK} />
              <text x={-31} y={4} textAnchor="middle" fill="var(--on-ink)" fontSize={12} fontWeight={700} className="num" data-live>
                {px(f.last)}
              </text>
            </g>
          </g>

          {/* when */}
          {[0.08, 0.5].map(fr => {
            const c = f.cs[Math.floor(fr * (f.cs.length - 1))]
            return (
              <text key={fr} x={f.x(Math.floor(fr * (f.cs.length - 1)))} y={f.h - 2} fontSize={11} fill="var(--ink-3)">
                {new Date(c.ts).toLocaleString('en-US', tf === '1d' ? { month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric' })}
              </text>
            )
          })}
          <text x={f.nowX} y={f.h - 2} fontSize={11} fill={INK} fontWeight={600} textAnchor="middle">
            Now
          </text>
        </svg>
      )}
      {!f && (
        <div className="absolute inset-0 pt-8 pb-9 pr-[40%] flex items-stretch gap-[3px] skel-q" aria-hidden data-skeleton>
          {Array.from({ length: 28 }).map((_, i) => {
            const mid = 50 + Math.sin(i * 0.5) * 20 + (((i * 37) % 11) - 5)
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
      )}
    </div>
  )
}
