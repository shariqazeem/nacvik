'use client'

import { signed } from './bits'
import type { Record2 } from './state'

/** The least the record's paper spans, in dollars. */
const MIN_SPAN = 10

/** Two lines on one paper: your trades in ink, your agent's calls in magenta, from the same start. */
export function Beside({ r, height = 120, names = ['You', 'Practice'], units = ['trade', 'practice trade'] }: { r: Record2; height?: number; names?: [string, string]; units?: [string, string] }) {
  const count = (n: number, u: string) => `${n} ${n === 1 ? u : `${u}s`}`
  const W = 340
  const H = height
  const all = [...r.you.curve, ...r.agent.curve, 0]
  // The paper spans at least $10 (about one stop at the first screen's trade), split around what's there, so a
  // first close of −$0.65 is a small dip and a stopped trade a real drop: the size of a move reads true.
  const pad = Math.max(0, MIN_SPAN - (Math.max(...all) - Math.min(...all))) / 2
  const lo = Math.min(...all) - pad
  const hi = Math.max(...all) + pad
  const span = hi - lo || 1
  const n = Math.max(r.you.curve.length, r.agent.curve.length, 2)
  const X = (i: number, _len: number) => 6 + (i / Math.max(1, n - 1)) * (W - 116)
  const Y = (p: number) => 12 + ((hi - p) / span) * (H - 24)
  const path = (c: number[]) => c.map((p, i) => `${i ? 'L' : 'M'}${X(i, c.length).toFixed(1)} ${Y(p).toFixed(1)}`).join(' ')
  const end = (c: number[]) => ({ x: X(c.length - 1, c.length), y: Y(c[c.length - 1] ?? 0) })
  const ye = end(r.you.curve)
  const ae = end(r.agent.curve)
  const close = Math.abs(ye.y - ae.y) < 30
  const yl = close ? (ye.y > ae.y ? ye.y + 12 : ye.y - 12) : ye.y
  const al = close ? (ye.y > ae.y ? ae.y - 12 : ae.y + 12) : ae.y
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ overflow: 'visible' }} role="img" aria-label={`${names[0]} ${signed(r.you.pnl)} in ${count(r.you.trades, units[0])}; ${names[1]} ${signed(r.agent.pnl)} in ${count(r.agent.trades, units[1])}.`}>
      <line x1={0} x2={W - 110} y1={Y(0)} y2={Y(0)} strokeDasharray="2 4" style={{ stroke: 'var(--ink-3)' }} />
      <path d={path(r.you.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <path d={path(r.agent.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--agent)', animationDelay: '.5s' }} />}
      <circle cx={ye.x} cy={ye.y} r={6} style={{ fill: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <circle cx={ae.x} cy={ae.y} r={5.5} strokeWidth={3.4} style={{ fill: 'var(--paper)', stroke: 'var(--agent)' }} />}
      <g className="num" fontWeight={800}>
        <text x={ye.x + 14} y={yl - 2} fontSize={15} style={{ fill: 'var(--ink)' }}>
          {names[0]} {signed(r.you.pnl)}
        </text>
        <text x={ye.x + 14} y={yl + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
          {count(r.you.trades, units[0])}
        </text>
        {r.agent.curve.length > 1 && (
          <>
            <text x={ae.x + 14} y={al - 2} fontSize={15} style={{ fill: 'var(--agent)' }}>
              {names[1]} {signed(r.agent.pnl)}
            </text>
            <text x={ae.x + 14} y={al + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
              {count(r.agent.trades, units[1])}
            </text>
          </>
        )}
      </g>
    </svg>
  )
}
