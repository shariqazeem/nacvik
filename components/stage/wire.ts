import type { Wire } from './ring/coil'
import type { By, RingFrame } from './ring/ring'
import { S } from './ring/wind'

/** The ring's light on a wire: its edge, the light on it, and what comes back from below. */
const LIGHT: Record<'day' | 'night', Record<By, [string, string, string]>> = {
  day: { you: ['#303032', '#94959B', '#47484B'], agent: ['#A81894', '#FF62F0', '#DA22C2'] },
  night: { you: ['#9C9CA1', '#FFFFFF', '#D2D2D7'], agent: ['#A83F9F', '#FFA6F7', '#E257D5'] },
}

/** What it takes of the stage's pen. The small rings have no stage (../screens/public/SmallRing.tsx). */
type Ink = { g: CanvasRenderingContext2D; look: { ink: string; agent: string } }

/**
 * The part of a wire that the ring's own canvas doesn't reach. On the chart it's a flat line; near the ring it takes the
 * ring's light, so the two halves are one wire. `cut`: what the ring's canvas draws itself. Without it there's no such
 * canvas, and all of the wire is drawn here. `low`: other wires keep the light off it.
 */
export function beyond({ g, look }: Ink, { wire, by }: RingFrame['far'][number], ring: { x: number; y: number; out: number }, cut: { x: number; y: number; w: number; h: number } | null, night: boolean, low = false) {
  const { pts, a } = wire
  const w = wire.r * 2
  g.save()
  if (cut) {
    g.beginPath()
    g.rect(0, 0, g.canvas.width, g.canvas.height)
    g.rect(cut.x, cut.y, cut.w, cut.h)
    g.clip('evenodd')
  }
  g.globalAlpha = cut ? a : a * (1 - (wire.pale ?? 0))
  g.lineJoin = g.lineCap = 'round'
  const run = (color: string | CanvasGradient, width: number, dx = 0, dy = 0) => {
    g.strokeStyle = color
    g.lineWidth = width
    g.beginPath()
    g.moveTo(pts[0] + dx, pts[1] + dy)
    for (let k = 4; k < S * 4; k += 4) g.lineTo(pts[k] + dx, pts[k + 1] + dy)
    g.stroke()
  }
  const near = cut ? cut.w / 2 : ring.out + 12
  const whole = !cut && !wire.open // all of it is in the ring
  const [edge, light, back] = LIGHT[night ? 'night' : 'day'][by].map(c => {
    if (whole) return c
    const f = g.createRadialGradient(ring.x, ring.y, near, ring.x, ring.y, near + 110)
    f.addColorStop(0, c)
    f.addColorStop(1, `${c}00`)
    return f
  })
  if (!whole) run(by === 'you' ? look.ink : look.agent, w)
  run(edge, w)
  if (!low) {
    run(light, w * 0.34, -w * 0.12, -w * 0.18)
    run(back, w * 0.26, w * 0.12, w * 0.2)
  }
  g.restore()
}

/** Where the ring can't be drawn in the round: all of it, in that same light. What lies higher comes later. */
export function flat(p: Ink, { wires, far, at }: RingFrame, night: boolean) {
  // One that comes from the page lies as high as its end does, in the ring.
  const high = (wire: Wire) => {
    const from = far.some(q => q.wire === wire) ? S - 24 : 0
    let sum = 0
    for (let k = from; k < S; k++) sum += wire.pts[k * 4 + 2]
    return sum / (S - from)
  }
  const laid = wires.map(wire => ({ wire, by: wire.by ?? 'agent', z: high(wire) }))
  for (const w of laid.sort((a, b) => a.z - b.z)) beyond(p, w, at, null, night, w.z < 0)
}
