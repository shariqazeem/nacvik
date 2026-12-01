'use client'

import { useEffect, useRef, useState } from 'react'
import { usd } from '@/lib/client/format'

/**
 * You and your agent, side by side: two lines from the same $1,000 practice USDC over the same
 * stretch of live prices. You are the ink line ending in a dot; your agent is the magenta line ending
 * in a hollow ring, the mark's own shapes. Each line steps when a trade closes, and its last point
 * moves with whatever is still open, so the race is live.
 */

export type RacePoint = { at: number; pnl: number }

function series(points: RacePoint[], from: number, to: number, openPnl: number) {
  const out: { t: number; v: number }[] = [{ t: from, v: 0 }]
  let v = 0
  for (const p of [...points].filter(p => p.at >= from).sort((a, b) => a.at - b.at)) {
    out.push({ t: p.at, v })
    v += p.pnl
    out.push({ t: p.at, v })
  }
  out.push({ t: to, v: v + openPnl })
  return out
}

export function Race({
  you,
  agent,
  from,
  to,
  youOpen = 0,
  agentOpen = 0,
  className = '',
  labels = true,
  big = false,
}: {
  you: RacePoint[]
  agent: RacePoint[]
  from: number
  to: number
  youOpen?: number
  agentOpen?: number
  className?: string
  labels?: boolean
  big?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [h, setH] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      setW(Math.round(e.contentRect.width))
      setH(Math.round(e.contentRect.height))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  to = Math.max(to, from + 60)
  const a = series(agent, from, to, agentOpen)
  const y0 = series(you, from, to, youOpen)
  const all = [...a, ...y0].map(p => p.v)
  // A flat start sits in the middle, not pinned to the top.
  const lo = Math.min(-0.5, ...all)
  const hi = Math.max(0.5, ...all)
  const span = hi - lo || 1
  const R = labels ? (big ? 150 : 112) : 12
  const T = 14
  const B = 14
  const plotW = Math.max(10, w - R)
  const plotH = Math.max(10, h - T - B)
  const x = (t: number) => ((t - from) / Math.max(1, to - from)) * plotW
  const y = (v: number) => T + ((hi - v) / span) * plotH
  const path = (s: { t: number; v: number }[]) => s.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
  const endA = a[a.length - 1].v
  const endY = y0[y0.length - 1].v
  // Keep the two end labels from sitting on each other.
  let la = y(endA)
  let ly = y(endY)
  const gap = big ? 46 : 34
  if (Math.abs(la - ly) < gap) {
    const mid = (la + ly) / 2
    const up = endA >= endY
    la = mid + (up ? -gap / 2 : gap / 2)
    ly = mid + (up ? gap / 2 : -gap / 2)
  }
  const fs = big ? 22 : 15

  return (
    <div ref={box} className={`relative ${className}`} role="img" aria-label={`Your agent ${usd(endA, { sign: true })}, you ${usd(endY, { sign: true })}, from the same $1,000`}>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} className="absolute inset-0" style={{ overflow: 'visible' }}>
          <line x1={0} x2={plotW} y1={y(0)} y2={y(0)} stroke="#D9D9D6" strokeDasharray="2 4" />
          <path d={path(y0)} fill="none" stroke="#0B0B0C" strokeWidth={big ? 2.6 : 2} strokeLinejoin="round" />
          <path d={path(a)} fill="none" stroke="#D21DBE" strokeWidth={big ? 2.6 : 2} strokeLinejoin="round" />
          <circle cx={x(to)} cy={y(endY)} r={big ? 5.5 : 4.2} fill="#0B0B0C" />
          <circle cx={x(to)} cy={y(endA)} r={big ? 7 : 5.4} fill="#FFFFFF" stroke="#D21DBE" strokeWidth={big ? 3 : 2.4} />
          {labels && (
            <>
              <g transform={`translate(${plotW + 14} ${la})`}>
                <text y={-fs * 0.55} fontSize={big ? 14 : 12} fontWeight={600} fill="#3F3F46">
                  Your agent
                </text>
                <text y={fs * 0.62} fontSize={fs} fontWeight={800} fill={Math.abs(endA) < 0.005 ? '#3F3F46' : endA > 0 ? '#12805A' : '#C8401C'} className="num">
                  {usd(endA, { sign: true })}
                </text>
              </g>
              <g transform={`translate(${plotW + 14} ${ly})`}>
                <text y={-fs * 0.55} fontSize={big ? 14 : 12} fontWeight={600} fill="#3F3F46">
                  You
                </text>
                <text y={fs * 0.62} fontSize={fs} fontWeight={800} fill={Math.abs(endY) < 0.005 ? '#3F3F46' : endY > 0 ? '#12805A' : '#C8401C'} className="num">
                  {usd(endY, { sign: true })}
                </text>
              </g>
            </>
          )}
        </svg>
      )}
    </div>
  )
}
