import type { Eye } from '../kit/Face'

/**
 * What the chart draws with: the page's own tokens (read when it mounts and again when night colours change), the
 * page's own font, and the agent's head, drawn exactly as the Face component draws it so it is one body everywhere.
 */
export type Pal = {
  paper: string
  panel: string
  ink: string
  ink2: string
  ink3: string
  line: string
  line2: string
  agent: string
  up: string
  down: string
  onInk: string
  pencil: string
  font: string
  night: boolean
}

export function readPal(): Pal {
  const root = getComputedStyle(document.documentElement)
  const v = (k: string, d: string) => root.getPropertyValue(k).trim() || d
  const night = document.documentElement.dataset.night === '1'
  return {
    paper: v('--paper', '#FFFFFF'),
    panel: v('--panel', '#F6F6F4'),
    ink: v('--ink', '#0B0B0C'),
    ink2: v('--ink-2', '#3F3F46'),
    ink3: v('--ink-3', '#707077'),
    line: v('--line', '#E6E6E3'),
    line2: v('--line-2', '#EFEFEC'),
    agent: v('--agent', '#D21DBE'),
    up: v('--up', '#12805A'),
    down: v('--down', '#C8401C'),
    onInk: v('--on-ink', '#FFFFFF'),
    pencil: night ? '#55555C' : '#A3A39E',
    font: getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif',
    night,
  }
}

export const font = (p: Pal, px: number, w = 600) => `${w} ${px}px ${p.font}`

/** The rail runs along the top of the chart; the head hangs under it. */
export const RAIL_Y = 12
export const HEAD_W = 28
export const HEAD_H = 19
export const HEAD_TOP = RAIL_Y + 4
export const HEAD_BOT = HEAD_TOP + HEAD_H
/** The price area starts under the head and its pen. */
export const TOP_ROOM = HEAD_BOT + 14

/** Where graduation i (0–12) sits on the rail: 5 dots, 5 rings, 3 pairs, a gap between the groups. */
export const markX = (x0: number, i: number) => x0 + 6 + (i < 5 ? i * 10 : i < 10 ? 10 + i * 10 : 118 + (i - 10) * 15)
export const MARKS_END = (x0: number) => markX(x0, 12) + 12

/** The head: a rounded block of ink line, the ink dot (you) and the magenta ring (it), whose state is the truth. */
export function drawHead(c: CanvasRenderingContext2D, cx: number, top: number, eye: Eye, p: Pal, t: number, scale = 1) {
  const w = HEAD_W * scale
  const h = HEAD_H * scale
  c.save()
  c.beginPath()
  c.roundRect(cx - w / 2, top, w, h, 7 * scale)
  c.fillStyle = p.paper
  c.fill()
  c.lineWidth = 2 * scale
  c.strokeStyle = p.ink
  c.stroke()
  const ey = top + h / 2
  // A blink every ~6 s while it watches: the eyes close for a moment.
  const ph = (t % 5900) / 5900
  const shut = (eye === 'watching' || eye === 'own') && ph > 0.968 && ph < 0.99
  c.translate(0, ey)
  c.scale(1, shut ? 0.14 : 1)
  c.translate(0, -ey)
  c.beginPath()
  c.arc(cx - 5.2 * scale, ey, 3.1 * scale, 0, Math.PI * 2)
  c.fillStyle = eye === 'off' ? p.ink3 : p.ink
  c.fill()
  const rx = cx + 5 * scale
  let rr = 3.65 * scale
  if (eye === 'asking') rr *= 1 + 0.17 * (0.5 + 0.5 * Math.sin(t / 240))
  c.beginPath()
  c.arc(rx, ey, rr, 0, Math.PI * 2)
  c.strokeStyle = eye === 'off' ? p.ink3 : p.agent
  c.lineWidth = (eye === 'drawing' ? 2.8 : 2.2) * scale
  if (eye === 'reading') {
    c.setLineDash([2.5 * scale, 2 * scale])
    c.lineDashOffset = -t / 70
  }
  c.stroke()
  c.setLineDash([])
  if (eye === 'learning' || eye === 'own') {
    c.beginPath()
    c.arc(rx, ey, 1.4 * scale, 0, Math.PI * 2)
    c.fillStyle = p.agent
    c.fill()
  }
  c.restore()
}

/** Text with a paper halo, so it reads over candles and lines. */
export function halo(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, p: Pal, px = 11.5, w = 700, align: CanvasTextAlign = 'left') {
  c.save()
  c.font = font(p, px, w)
  c.textAlign = align
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  c.lineWidth = 4
  c.strokeStyle = p.paper
  c.strokeText(text, x, y)
  c.fillStyle = color
  c.fillText(text, x, y)
  c.restore()
}

/** A filled pill with its words, for a line you can hold and drag (or read). Returns its box. */
export function pill(c: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, color: string, p: Pal, align: 'left' | 'right' = 'left', grip = false) {
  c.save()
  c.font = font(p, 11.5, 700)
  const tw = c.measureText(text).width
  const padL = grip ? 20 : 9
  const w = Math.ceil(tw + padL + 9)
  const h = 22
  const bx = align === 'left' ? x : x - w
  const by = y - h / 2
  c.beginPath()
  c.roundRect(bx, by, w, h, h / 2)
  c.fillStyle = fill
  c.fill()
  if (grip) {
    // Two short bars: the handle you hold.
    c.strokeStyle = color
    c.globalAlpha = 0.85
    c.lineWidth = 1.4
    c.lineCap = 'round'
    for (const d of [-2.5, 2.5]) {
      c.beginPath()
      c.moveTo(bx + 8, y + d)
      c.lineTo(bx + 14, y + d)
      c.stroke()
    }
    c.globalAlpha = 1
  }
  c.fillStyle = color
  c.textBaseline = 'middle'
  c.fillText(text, bx + padL, y + 0.5)
  c.restore()
  return { x: bx, y: by, w, h }
}
