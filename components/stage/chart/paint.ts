import type { Candle } from '@/lib/markets/types'
import type { View } from './camera'
import { clamp } from './scale'
import type { Look, OnChart } from './types'

/** The things the chart draws with, on a 2D canvas. Straight edges land on whole pixels of the screen, so they stay sharp. */

const TAU = Math.PI * 2

export type Pen = {
  g: CanvasRenderingContext2D
  /** Pixels of the screen for each pixel of the page. */
  dpr: number
  look: Look
  phone: boolean
}

const snap = (p: Pen, z: number) => Math.round(z * p.dpr) / p.dpr

/** A line along the time scale. */
export function across(p: Pen, x0: number, x1: number, y: number, color: string, w = 1, a = 1) {
  if (x1 <= x0 || a <= 0.004) return
  p.g.globalAlpha = a
  p.g.fillStyle = color
  const high = Math.max(1, Math.round(w * p.dpr)) / p.dpr
  p.g.fillRect(x0, snap(p, y - high / 2), x1 - x0, high)
  p.g.globalAlpha = 1
}
/** A line along the price scale. */
export function upright(p: Pen, x: number, y0: number, y1: number, color: string, w = 1, a = 1) {
  if (a <= 0.004) return
  p.g.globalAlpha = a
  p.g.fillStyle = color
  const wide = Math.max(1, Math.round(w * p.dpr)) / p.dpr
  p.g.fillRect(snap(p, x - wide / 2), Math.min(y0, y1), wide, Math.abs(y1 - y0))
  p.g.globalAlpha = 1
}
/** A dotted line along the time scale. */
export function dotted(p: Pen, x0: number, x1: number, y: number, color: string, w = 1.5, a = 1, gap = 4) {
  if (x1 <= x0 || a <= 0.004) return
  const { g } = p
  g.globalAlpha = a
  g.strokeStyle = color
  g.lineWidth = w
  g.lineCap = 'round'
  g.setLineDash([0.01, gap])
  g.beginPath()
  g.moveTo(x0, snap(p, y))
  g.lineTo(x1, snap(p, y))
  g.stroke()
  g.setLineDash([])
  g.lineCap = 'butt'
  g.globalAlpha = 1
}
export function slanted(p: Pen, x0: number, y0: number, x1: number, y1: number, color: string, w = 1.75, a = 1, dash = false) {
  if (a <= 0.004) return
  const { g } = p
  g.globalAlpha = a
  g.strokeStyle = color
  g.lineWidth = w
  if (dash) g.setLineDash([3, 4])
  g.beginPath()
  g.moveTo(x0, y0)
  g.lineTo(x1, y1)
  g.stroke()
  g.setLineDash([])
  g.globalAlpha = 1
}
export function disc(p: Pen, x: number, y: number, r: number, color: string, a = 1) {
  if (a <= 0.004 || r <= 0) return
  p.g.globalAlpha = a
  p.g.fillStyle = color
  p.g.beginPath()
  p.g.arc(x, y, r, 0, TAU)
  p.g.fill()
  p.g.globalAlpha = 1
}
/** A small ring with paper inside. `r` is its outer edge. */
export function ringlet(p: Pen, x: number, y: number, r: number, w: number, color: string, a = 1) {
  if (a <= 0.004) return
  const { g } = p
  g.globalAlpha = a
  g.fillStyle = p.look.paper
  g.strokeStyle = color
  g.lineWidth = w
  g.beginPath()
  g.arc(x, y, Math.max(0.1, r - w / 2), 0, TAU)
  g.fill()
  g.stroke()
  g.globalAlpha = 1
}
/** Where a trade went in, or came out. Yours is a dot, its practice a ring, and its trade with your money the ring with the dot in it. */
export function endMark(p: Pen, t: Pick<OnChart, 'by' | 'real'>, x: number, y: number, a = 1, size = 1) {
  const s = (p.phone ? 0.86 : 1) * size
  if (t.by === 'you') {
    disc(p, x, y, 8.5 * s, p.look.paper, a)
    disc(p, x, y, 5.5 * s, p.look.ink, a)
  } else if (t.real) {
    ringlet(p, x, y, 9 * s, 2.8 * s, p.look.agent, a)
    disc(p, x, y, 3.3 * s, p.look.ink, a)
  } else ringlet(p, x, y, 7 * s, 3 * s, p.look.agent, a)
}

/** A trade's way: a wire over the candles, with a little paper on both sides so it stands off them. */
export function wire(p: Pen, pts: [number, number][], color: string | CanvasGradient, w: number, a = 1, halo = 2) {
  if (pts.length < 2 || a <= 0.004) return
  const { g } = p
  g.lineJoin = g.lineCap = 'round'
  g.beginPath()
  g.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1])
  g.globalAlpha = a
  if (halo) {
    g.strokeStyle = p.look.paper
    g.lineWidth = w + halo
    g.stroke()
  }
  g.strokeStyle = color
  g.lineWidth = w
  g.stroke()
  g.lineCap = 'butt'
  g.globalAlpha = 1
}

export type Type = { size?: number; weight?: number; color: string; align?: CanvasTextAlign; a?: number; halo?: number }
let asked = ''
let kept = ''
const setFont = (p: Pen, size: number, weight: number) => {
  const f = `${weight} ${size}px ${p.look.font}`
  // Whatever else is painted on this canvas may have set its own font in between.
  if (f === asked && p.g.font === kept) return
  p.g.font = asked = f
  kept = p.g.font
  // Letters stand where they belong and not on whole pixels, whatever style the canvas had when its font was set.
  if ('textRendering' in p.g) p.g.textRendering = 'geometricPrecision'
  if ('wordSpacing' in p.g) p.g.wordSpacing = '1px'
}
export function words(p: Pen, s: string, x: number, y: number, { size = 13, weight = 450, color, align = 'left', a = 1, halo = 0 }: Type) {
  if (!s || a <= 0.004) return
  const { g } = p
  setFont(p, size, weight)
  g.globalAlpha = a
  g.textAlign = align
  g.textBaseline = 'middle'
  if (halo) {
    g.strokeStyle = p.look.paper
    g.lineWidth = halo
    g.lineJoin = 'round'
    g.strokeText(s, x, y + 0.5)
  }
  g.fillStyle = color
  g.fillText(s, x, y + 0.5)
  g.globalAlpha = 1
}
const widths = new Map<string, number>()
export function wide(p: Pen, s: string, size = 13, weight = 450): number {
  const key = `${weight}/${size}/${s}`
  let w = widths.get(key)
  if (w == null) {
    setFont(p, size, weight)
    w = p.g.measureText(s).width
    if (widths.size > 600) widths.clear()
    widths.set(key, w)
  }
  return w
}
const isFigure = (c: string) => c >= '0' && c <= '9'
/** A price that moves, ending at x: every figure has the same room, so nothing shifts while it counts. */
export function figures(p: Pen, s: string, x: number, y: number, o: Omit<Type, 'align'>) {
  if ((o.a ?? 1) <= 0.004) return
  const room = wide(p, '0', o.size, o.weight)
  for (let i = s.length - 1; i >= 0; i--) {
    const w = isFigure(s[i]) ? room : wide(p, s[i], o.size, o.weight)
    words(p, s[i], x - w / 2, y, { ...o, align: 'center' })
    x -= w
  }
}
/** How much room it takes, whatever its figures are. */
export const roomFor = (p: Pen, s: string, size: number, weight: number) => [...s].reduce((sum, c) => sum + wide(p, isFigure(c) ? '0' : c, size, weight), 0)
/** The page's font can arrive after the first picture: what was measured before is wrong then. */
export const remeasure = () => widths.clear()

/** A small arrow: what it belongs to is further that way, off the chart. */
export function further(p: Pen, x: number, y: number, up: boolean, color: string, a = 1) {
  if (a <= 0.004) return
  const { g } = p
  const s = up ? -1 : 1
  g.globalAlpha = a
  g.strokeStyle = color
  g.lineWidth = 1.6
  g.lineCap = g.lineJoin = 'round'
  g.beginPath()
  g.moveTo(x - 3.5, y - 1.75 * s)
  g.lineTo(x, y + 1.75 * s)
  g.lineTo(x + 3.5, y - 1.75 * s)
  g.stroke()
  g.lineCap = 'butt'
  g.globalAlpha = 1
}

/**
 * A candle's measures in whole pixels of the screen. Its body and its wick share a middle, so what's left on both sides is
 * the same. Under 3 pixels a candle the wick gets thinner too, or there'd be no telling it from the body.
 */
export function measures(step: number, dpr: number) {
  const body = clamp(step * 0.62, 1, 13)
  const wick = Math.max(1, Math.round(clamp(body / 5, Math.min(1, step * 0.3), 1.5) * dpr))
  return { body: wick + 2 * Math.max(0, Math.round((body * dpr - wick) / 2)), wick }
}

/**
 * Candles, from place `from` to place `to`. Up is hollow and down is solid, or green and red. `x`: the middle of one,
 * when it isn't the view's own (candles of another size, on their way out). `edge`: how much is there near the sides.
 * `tip`: where the newest candle's close is right now, while it glides there.
 *
 * The few that are nearly gone at the left edge don't count for the range. One that runs out of it is gone by the end of
 * the paper, instead of being cut off there.
 */
export function candles(p: Pen, v: View, cs: Candle[], o: { from: number; to: number; a: number; edge: (x: number) => number; dim?: (i: number) => number; x?: (i: number) => number; step?: number; tip?: number | null }) {
  const { g, dpr, look } = p
  if (o.a <= 0.004) return
  const { body, wick } = measures(o.step ?? v.step, dpr)
  const px = 1 / dpr
  const hollow = !look.colour && body - wick * 2 >= dpr
  const top = v.box.y
  const { lo, hi, box } = v
  const per = box.h / (hi - lo)
  const Y = (price: number) => Math.round((top + box.h - (price - lo) * per) * dpr)
  g.lineWidth = wick * px
  g.fillStyle = g.strokeStyle = look.ink
  let was = -1
  for (let i = Math.max(0, Math.floor(o.from)); i < Math.min(cs.length, Math.ceil(o.to)); i++) {
    const c = cs[i]
    const mid = o.x ? o.x(i) : v.x(i + 0.5)
    const high = Y(c.h)
    const low = Y(c.l)
    const out = Math.max((top * dpr - high) / 40, (low - (top + box.h) * dpr) / (p.phone ? 5 : 12)) / dpr
    const a = o.a * o.edge(mid) * (o.dim ? o.dim(i) : 1) * (1 - clamp(out))
    if (a < 0.01) continue
    if (a !== was) g.globalAlpha = was = a
    const close = o.tip != null && i === cs.length - 1 ? o.tip : c.c
    const up = close >= c.o
    if (look.colour) g.fillStyle = up ? look.up : look.down
    const left = Math.round(mid * dpr - body / 2)
    const w = left + (body - wick) / 2
    const y0 = Y(up ? close : c.o)
    const y1 = Math.max(y0 + wick, Y(up ? c.o : close))
    if (y0 > high) g.fillRect(w * px, high * px, wick * px, (y0 - high) * px)
    if (low > y1) g.fillRect(w * px, y1 * px, wick * px, (low - y1) * px)
    if (hollow && up && y1 - y0 > wick * 2.4) g.strokeRect((left + wick / 2) * px, (y0 + wick / 2) * px, (body - wick) * px, (y1 - y0 - wick) * px)
    else g.fillRect(left * px, y0 * px, body * px, (y1 - y0) * px)
  }
  g.globalAlpha = 1
}
