'use client'

import { useEffect, useRef } from 'react'
import type { RingIn } from '@/components/stage'
import { Coil, linear } from '@/components/stage/ring/coil'
import { Ring } from '@/components/stage/ring/ring'
import { flat } from '@/components/stage/wire'

/**
 * Somebody's ring, small and still, where there are many side by side. The stage has the one that moves; these are drawn
 * once each by the same code, all by one canvas that's never on the page, and every one of them keeps its picture.
 */

type Look = { ink: string; agent: string; line: string }
type Job = { to: HTMLCanvasElement; ring: RingIn }

let glass: Coil | null = null
const jobs: Job[] = []
let next = 0

/** One a frame, so a page full of them never holds up a scroll. */
function soon() {
  if (next) return
  next = requestAnimationFrame(() => {
    next = 0
    const job = jobs.shift()
    if (job?.to.isConnected) paint(job)
    if (jobs.length) soon()
  })
}
function ask(job: Job) {
  const had = jobs.findIndex(j => j.to === job.to)
  if (had >= 0) jobs.splice(had, 1)
  jobs.push(job)
  soon()
}

function paint({ to, ring }: Job) {
  const s = getComputedStyle(to)
  const look: Look = { ink: s.getPropertyValue('--ink').trim(), agent: s.getPropertyValue('--agent').trim(), line: s.getPropertyValue('--line').trim() }
  const R = (to.parentElement!.clientHeight / 2) * 0.86
  if (!look.ink || R < 8) return
  const now = performance.now()
  const colours = { ink: linear(look.ink), agent: linear(look.agent), quiet: linear(look.line) }
  const night = colours.ink[0] > 0.4
  const one = new Ring()
  one.wear(ring, now, true)
  const f = one.frame({ x: 0, y: 0, R, a: 1, phone: false, chart: 0, touched: -1e9, colours, dot: null }, 0, now)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const half = f.at.reach + 26 + 44 * Math.min(1, Math.max(0.22, R / 150))
  glass ??= new Coil(document.createElement('canvas'), () => {})
  const c = to.getContext('2d')
  if (!c) return
  const size = (px: number) => {
    to.width = to.height = Math.round(px * dpr)
    to.style.width = to.style.height = `${px}px`
  }
  if (!glass.ok) {
    size(half * 2)
    c.scale(dpr, dpr)
    c.translate(half, half)
    flat({ g: c, look }, f, night)
    if (ring.trading) {
      c.fillStyle = look.ink
      c.beginPath()
      c.arc(0, 0, R * 0.46, 0, Math.PI * 2)
      c.fill()
    }
    return
  }
  glass.window(0, 0, half, dpr, true)
  // One that trades has its trader's dot in it, as the stage puts it there (../../stage/stage.ts, paintRing).
  const you = ring.trading ? { x: 0, y: 0, z: f.at.thick * -0.6 + R * 0.46 * 0.19, r: R * 0.46, tilt: f.at.tilt, a: 1 } : null
  glass.draw(f.wires, you, {
    ...{ shadow: night ? 0.5 : 0.17, dx: 0.3, dy: 0.85, ground: -f.at.thick - R * 0.03, soft: Math.min(1.1, Math.max(0.2, R / 190)) },
    ...{ puck: colours.ink, paper: [0, Math.tan(f.at.tilt), R * 1.4], detail: 'ring' },
  })
  size(glass.size)
  c.drawImage(glass.canvas, 0, 0)
}

export function SmallRing({ ring }: { ring: RingIn }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const to = canvas.current
    if (!to) return
    const again = () => ask({ to, ring })
    again()
    // Its colours are the page's, and its size is its place's.
    const night = new MutationObserver(again)
    night.observe(document.documentElement, { attributes: true, attributeFilter: ['data-night'] })
    const size = new ResizeObserver(again)
    size.observe(to.parentElement!)
    return () => {
      night.disconnect()
      size.disconnect()
      const k = jobs.findIndex(j => j.to === to)
      if (k >= 0) jobs.splice(k, 1)
    }
  }, [ring])
  return (
    <span className="small-ring" aria-hidden>
      <canvas ref={canvas} />
    </span>
  )
}
