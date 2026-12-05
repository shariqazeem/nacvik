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
 * liquidation price as a double rule. The ends of the stop's and the take profit's slopes are handles: drag one
 * (or focus it and use the arrow keys) and the dollars follow.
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

export type Handle = 'stop' | 'target'

/** A label on the right of the picture: which line it belongs to, where it wants to sit, and its height. */
type Block = { k: 'target' | 'stop' | 'liq'; top: number; h: number }

/**
 * The labels laid out top to bottom: each where it wants to be, moved down just enough to clear the one above
 * it, then back up from the bottom edge if the last ones ran off it. Returns each label's top.
 */
function layout(blocks: Block[], minY: number, maxY: number, gap = 3): Partial<Record<Block['k'], number>> {
  const out = blocks.map(b => ({ ...b })).sort((a, b) => a.top - b.top)
  for (let i = 0; i < out.length; i++) {
    const floor = i === 0 ? minY : out[i - 1].top + out[i - 1].h + gap
    if (out[i].top < floor) out[i].top = floor
  }
  let ceil = maxY
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].top + out[i].h > ceil) out[i].top = ceil - out[i].h
    ceil = out[i].top - gap
  }
  return Object.fromEntries(out.map(b => [b.k, b.top]))
}

/** A handle's grip: a ring with an up and a down chevron, `y` off its line when it makes room for the other. */
function Grip({ x, y, color, paper }: { x: number; y: number; color: string; paper: string }) {
  return (
    <>
      <circle cx={x} cy={y} r={14} fill={paper} stroke={color} strokeWidth={2.4} />
      <path d={`M${x - 4.5} ${y - 3} l4.5 -4.5 l4.5 4.5 M${x - 4.5} ${y + 3} l4.5 4.5 l4.5 -4.5`} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </>
  )
}

const short = (n: number) => usd(n).replace(/\.00$/, '')

/**
 * Where a handle answers a finger: 24 px either side of its line, cut short of the entry line (`toEntry` is the
 * entry line's offset from the handle's), so the stop's strip and the take profit's never overlap.
 */
function strip(toEntry: number): { y: number; height: number } {
  const top = toEntry < 0 ? Math.max(-24, toEntry + 3) : -24
  const bottom = toEntry > 0 ? Math.min(24, toEntry - 3) : 24
  return bottom - top >= 12 ? { y: top, height: bottom - top } : { y: -6, height: 12 }
}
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
  onDragTarget,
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
  /** Makes the take profit a handle, the same way. */
  onDragTarget?: (price: number) => void
  /** Once, when a handle is let go (or its arrow key released). */
  onDragEnd?: (handle: Handle) => void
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
  // The handle being dragged, if any.
  const [drag, setDrag] = useState<Handle | null>(null)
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
  const handler = (k: Handle) => (k === 'stop' ? onDragStop : onDragTarget)
  const move = (e: React.PointerEvent) => {
    const to = drag ? handler(drag) : undefined
    if (!drag || !f || !svg.current || !to) return
    const r = svg.current.getBoundingClientRect()
    to(f.inv(Math.max(f.top - 14, Math.min(f.bot + 22, e.clientY - r.top))))
  }
  const end = () => {
    if (!drag) return
    const was = drag
    frozen.current = null
    setDrag(null)
    onDragEnd?.(was)
  }
  const grab = (k: Handle) => (e: React.PointerEvent) => {
    if (!f) return
    svg.current?.setPointerCapture(e.pointerId)
    frozen.current = { lo: f.lo, hi: f.hi }
    setDrag(k)
    setTouched(true)
    e.preventDefault()
  }
  // The arrow keys move a focused handle a tenth of a percent of the price (a whole percent with Shift); your
  // agent hears once, when the key comes up.
  const keys = (k: Handle, at: number) => ({
    onKeyDown: (e: React.KeyboardEvent) => {
      const to = handler(k)
      if (!to || !f || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      e.preventDefault()
      to(at + (e.key === 'ArrowUp' ? 1 : -1) * f.last * (e.shiftKey ? 0.01 : 0.001))
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') onDragEnd?.(k)
    },
  })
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
              const hx = xe - 15
              const y0 = f.y(fan.holding ? fan.from : f.last)
              const yS = fan.stop != null ? f.y(fan.stop) : null
              const yT = fan.target != null && fan.targetUsd != null ? f.y(fan.target) : null
              const yL = fan.liq != null ? (f.liqIn ? f.y(fan.liq) : fan.side === 'long' ? f.h - 19 : 22) : null
              const long = fan.side === 'long'
              const t = drag ? 'none' : `all .45s ${EASE}`
              const tt = drag ? 'none' : `transform .45s ${EASE}`
              // The labels: each on the far side of its line from the entry (the liquidation's away from the
              // stop), then pushed apart wherever two would overlap, so no number ever sits on another.
              const H = big + 13
              const blocks: Block[] = []
              if (yT != null) blocks.push({ k: 'target', h: H, top: yT < y0 ? yT - 7 - H : yT + 7 })
              if (yS != null) blocks.push({ k: 'stop', h: H, top: yS > y0 ? yS + 7 : yS - 7 - H })
              if (yL != null) blocks.push({ k: 'liq', h: 13, top: (f.liqIn ? long : !long) ? yL + 6 : yL - 17 })
              const at = layout(blocks, 16, f.h - 16)
              // The two handles keep a finger's width apart; the one being dragged stays under the finger.
              let gT = 0
              let gS = 0
              if (yT != null && yS != null && onDragTarget && onDragStop && Math.abs(yT - yS) < 31) {
                const push = 31 - Math.abs(yT - yS)
                const share = drag === 'stop' ? 1 : drag === 'target' ? 0 : 0.5
                const dir = yT < yS ? -1 : 1
                gT = dir * push * share
                gS = -dir * push * (1 - share)
              }
              // A block's two lines: the dollars next to its line, the caption on the outside.
              const lines = (k: 'target' | 'stop', yl: number) => {
                const top = at[k] ?? yl
                const above = top < yl
                return { usd: (above ? top + H - 3 : top + big - 3) - yl, cap: (above ? top + 11 : top + H - 1) - yl }
              }
              // Text stands left of the handles; the liquidation's too, where a handle shares its height.
              const tx = (handle: boolean) => (handle ? hx - 20 : xe)
              const grips = [yT != null && onDragTarget ? yT + gT : null, yS != null && onDragStop ? yS + gS : null]
              const liqTop = at.liq ?? 0
              const liqX = tx(grips.some(g => g != null && liqTop < g + 16 && liqTop + 13 > g - 16))
              return (
                <g>
                  <line x1={f.nowX} x2={xe} y1={y0} y2={y0} stroke={INK} strokeWidth={1} strokeDasharray="2 3" />
                  {yT != null &&
                    (() => {
                      const l = lines('target', yT)
                      return (
                        <g>
                          <line x1={f.nowX} x2={xe} y1={y0} y2={yT} stroke={UP} strokeWidth={1.8} strokeLinecap="round" style={{ transition: t }} />
                          <g style={{ transform: `translateY(${yT}px)`, transition: tt }}>
                            <line x1={xe - 22} x2={xe} y1={0} y2={0} stroke={UP} strokeWidth={1.8} />
                            <text x={tx(Boolean(onDragTarget))} y={l.usd} textAnchor="end" fill={UP} className="wide num" fontSize={big} data-target-usd style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                              {signed(fan.targetUsd!)}
                            </text>
                            <text x={tx(Boolean(onDragTarget))} y={l.cap} textAnchor="end" fill={UP} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4 }}>
                              Take profit {px(fan.target!)}
                            </text>
                            {onDragTarget && (
                              <g
                                data-handle="target"
                                role="slider"
                                tabIndex={0}
                                aria-label="Take profit. Drag, or use the arrow keys, to move it."
                                aria-valuenow={Math.round(fan.target! * 100) / 100}
                                aria-valuetext={`Take profit ${px(fan.target!)}, ${signed(fan.targetUsd!)}`}
                                className="hx-handle"
                                style={{ cursor: drag === 'target' ? 'grabbing' : 'grab', touchAction: 'none' }}
                                onPointerDown={grab('target')}
                                {...keys('target', fan.target!)}
                              >
                                <rect x={f.nowX} {...strip(y0 - yT)} width={xe - f.nowX + 6} fill="transparent" />
                                <Grip x={hx} y={gT} color={UP} paper={PAPER} />
                              </g>
                            )}
                          </g>
                        </g>
                      )
                    })()}
                  {yL != null && (
                    <g style={{ transform: `translateY(${yL}px)`, transition: drag ? 'none' : `transform .55s ${EASE}` }}>
                      <line x1={f.nowX} x2={xe} y1={0} y2={0} stroke={DOWN} strokeWidth={1.2} />
                      <line x1={f.nowX} x2={xe} y1={3.5} y2={3.5} stroke={DOWN} strokeWidth={1.2} />
                      <text x={liqX} y={liqTop + 11 - yL} textAnchor="end" fill={DOWN} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                        Liquidation {px(fan.liq!)} · all {short(fan.margin)}
                        {f.liqIn ? '' : long ? ' ↓' : ' ↑'}
                      </text>
                    </g>
                  )}
                  {yS != null &&
                    (() => {
                      const l = lines('stop', yS)
                      return (
                        <g>
                          <line x1={f.nowX} x2={xe} y1={y0} y2={yS} stroke={DOWN} strokeWidth={1.8} strokeLinecap="round" style={{ transition: t }} />
                          <g style={{ transform: `translateY(${yS}px)`, transition: tt }}>
                            <line x1={xe - 22} x2={xe} y1={0} y2={0} stroke={DOWN} strokeWidth={1.8} />
                            <text x={tx(Boolean(onDragStop))} y={l.usd} textAnchor="end" fill={DOWN} className="wide num" fontSize={big} data-stop-usd style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 5 }}>
                              {signed(-fan.stopUsd)}
                            </text>
                            <text x={tx(Boolean(onDragStop))} y={l.cap} textAnchor="end" fill={DOWN} className="num" fontSize={11} fontWeight={600} style={{ paintOrder: 'stroke', stroke: PAPER, strokeWidth: 4 }}>
                              Stop {px(fan.stop!)}
                            </text>
                            {onDragStop && (
                              <g
                                data-handle="stop"
                                role="slider"
                                tabIndex={0}
                                aria-label="Stop loss. Drag, or use the arrow keys, to move it."
                                aria-valuenow={Math.round(fan.stop! * 100) / 100}
                                aria-valuetext={`Stop ${px(fan.stop!)}, ${signed(-fan.stopUsd)}`}
                                className="hx-handle"
                                style={{ cursor: drag === 'stop' ? 'grabbing' : 'grab', touchAction: 'none' }}
                                onPointerDown={grab('stop')}
                                {...keys('stop', fan.stop!)}
                              >
                                <rect x={f.nowX} {...strip(y0 - yS)} width={xe - f.nowX + 6} fill="transparent" />
                                <Grip x={hx} y={gS} color={DOWN} paper={PAPER} />
                              </g>
                            )}
                          </g>
                        </g>
                      )
                    })()}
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
