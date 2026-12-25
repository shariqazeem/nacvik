import { LUCK_ODDS } from '@/lib/agent/readiness'
import { clamp, mix } from '@/components/stage/chart/scale'
import { climbOf, wayTo, type ClimbIn } from '@/components/stage/climb'
import type { Rgb } from '@/components/stage/ring/coil'
import { Ring, type RingFrame, type RingIn } from '@/components/stage/ring/ring'
import { S } from '@/components/stage/ring/wind'
import { AGENT, INK } from './card'

/**
 * An agent's climb and its ring as one SVG picture, for a card made on the server, where there's no canvas and no WebGL.
 * Where everything lies comes from the app's own sums (components/stage): its trades, its odds after each one, and one
 * wire a trade. A wire is cut into short pieces, painted from the back to the front, each with a dark edge and a light side.
 */

const LINE = '#DEDEE3'
const FAINT = '#C9C9CF'
/** Two colours that can be told apart once a wire has them. */
const ITS: Rgb = [1, 0, 0]
const YOURS: Rgb = [0, 0, 0]
/** From the side away from the light to the side that faces it. */
const SHADES = {
  agent: ['#7F1073', AGENT, '#F683EA'],
  ink: ['#000000', '#2B2B31', '#8B8B95'],
} as const
/** How many pieces a wire is cut into, and how many points to each side say how high a piece lies: wires that touch don't take turns. */
const CUTS = 24
const TURNS = (S - 1) / CUTS
const AROUND = 14

export type Picture = {
  svg: string
  /** Where its words go: over the line that means Ready, under the one where luck does just as well, and under the ring. */
  ready: number
  luck: number
  under: { x: number; y: number }
}

export function pictureOf({ ring, climb }: { ring: RingIn; climb: ClimbIn }, { w, h, room, x, reach, top, foot }: { w: number; h: number; room: { x: number; w: number; y0: number; y1: number }; x: number; reach: number; top: number; foot: number }): Picture {
  const c = climbOf(climb, room, false)
  // The ring stands as high as its practice has got.
  const y = clamp(c.height, top + reach, foot - reach)
  const it = new Ring()
  it.wear(ring, 0, true)
  // The wire leaves its last trade for the ring.
  const trades = c.all.filter(q => q.id != null)
  const end = trades[trades.length - 1]
  const before = trades[trades.length - 2] ?? c.start
  if (end) it.tie({ key: 'climb', by: end.by, id: end.id!, line: () => [[before.x, before.y], [end.x, end.y]] }, true)
  const frame = (R: number) => it.frame({ x, y, R, a: 1, phone: false, chart: 0, touched: -1e9, colours: { ink: YOURS, agent: ITS, quiet: YOURS }, dot: null }, 0, 1000)
  const f = frame((reach * 100) / frame(100).at.reach)

  const rows = [1, 5, 10, LUCK_ODDS].map(pot => {
    const at = Math.round(mix(room.y1, room.y0, wayTo(pot)))
    return `<rect x="${room.x}" y="${at}" width="${room.w}" height="${pot === LUCK_ODDS ? 3 : 2}" fill="${pot === LUCK_ODDS ? INK : LINE}"/>`
  })
  const from = c.yours[c.yours.length - 1] ?? c.its[0]
  const way = c.its.length ? `<path d="M${n1(from.x)} ${n1(from.y)}${c.its.map(q => `L${n1(q.x)} ${n1(q.y)}`).join('')}" fill="none" stroke="${AGENT}" stroke-width="${n1(mix(4, 2.6, c.beads))}" stroke-opacity="${n1(mix(1, 0.5, c.beads))}" stroke-linejoin="round" stroke-linecap="round"/>` : ''
  const marks = c.all.map((q, i) => {
    if (q.by === 'you') return q.id != null ? disc(q.x, q.y, c.r * 1.05) : ringlet(q.x, q.y, c.r, 2, FAINT)
    const r = i === c.all.length - 1 ? Math.max(c.bead, 7) : c.bead * c.beads
    return r > 0.8 ? ringlet(q.x, q.y, r, Math.max(2, r * 0.52), AGENT) : ''
  })
  // You stand where it began, until it trades: then you're in it.
  const you = ring.trading ? '' : disc(room.x + 13, c.start.y, 13)
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<defs><filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${n1(f.at.R * 0.075)}"/></filter>` +
      `<radialGradient id="y" cx="0.34" cy="0.26" r="0.8"><stop offset="0" stop-color="#3A3A41"/><stop offset="0.7" stop-color="${INK}"/></radialGradient></defs>` +
      `${rows.join('')}${way}${wound(f, !!ring.trading)}${marks.join('')}${you}</svg>`,
    ready: room.y0,
    luck: c.foot,
    under: { x: x - reach, y: y + reach },
  }
}

/** The ring, with its shadow on the paper, and the trader in it once it trades. */
function wound({ at, wires }: RingFrame, trading: boolean): string {
  const { x, y, R, thick, tilt } = at
  const pieces: { z: number; svg: string }[] = []
  for (const w of wires) {
    const by = w.lin[0] > 0.5 ? 'agent' : 'ink'
    for (let c = 0; c < CUTS; c++) {
      let d = ''
      let [mx, my, mz] = [0, 0, 0]
      const last = Math.min(S - 1, (c + 1) * TURNS + 1)
      const from = c * TURNS
      for (let k = from; k <= last; k++) {
        const [px, py, pz] = [w.pts[k * 4], w.pts[k * 4 + 1], w.pts[k * 4 + 2]]
        d += `${k === from ? 'M' : 'L'}${n1(px)} ${n1(py)}`
        mx += px
        my += py
        mz += pz
      }
      const n = last - from + 1
      const [dx, dy] = [(mx / n - x) / R, (my / n - y) / R]
      let high = mz / n
      if (!w.open) {
        high = 0
        for (let k = from - AROUND; k <= last + AROUND; k++) high += w.pts[((k + S - 1) % (S - 1)) * 4 + 2]
        high /= n + AROUND * 2
      }
      // It leans back, so what's nearer is what's above the lean. Light comes from the upper left.
      const up = clamp(0.5 + (mz / n - dy * R * Math.tan(tilt)) / (thick * 2.4 || 1))
      const light = clamp(0.2 + 0.42 * up - 0.2 * (clamp(dx, -1, 1) + clamp(dy, -1, 1)))
      const [dark, , bright] = SHADES[by]
      pieces.push({
        z: high,
        svg:
          `<path d="${d}" stroke="${blend(dark, '#000000', 0.35)}" stroke-width="${n1(w.r * 2 + 0.9)}"/>` +
          `<path d="${d}" stroke="${shade(by, light)}" stroke-width="${n1(w.r * 1.7)}"/>` +
          `<path d="${d}" stroke="${bright}" stroke-opacity="${n1(0.75 * light)}" stroke-width="${n1(Math.max(0.5, w.r * 0.42))}" transform="translate(${n1(-w.r * 0.32)} ${n1(-w.r * 0.4)})"/>`,
      })
    }
  }
  pieces.sort((a, b) => a.z - b.z)
  const squeeze = Math.cos(tilt)
  return (
    `<g filter="url(#s)"><ellipse cx="${n1(x + R * 0.05)}" cy="${n1(y + R * 0.13)}" rx="${n1(R)}" ry="${n1(R * squeeze)}" fill="none" stroke="#000" stroke-opacity=".2" stroke-width="${n1(Math.max(4, thick * 2))}"/></g>` +
    (trading ? `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(R * 0.46)}" ry="${n1(R * 0.46 * squeeze)}" fill="url(#y)"/>` : '') +
    `<g fill="none" stroke-linejoin="round" stroke-linecap="butt">${pieces.map(p => p.svg).join('')}</g>`
  )
}

const n1 = (n: number) => (Math.round(n * 10) / 10).toString()
const disc = (x: number, y: number, r: number) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${INK}"/>`
const ringlet = (x: number, y: number, r: number, w: number, colour: string) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(Math.max(0.5, r - w / 2))}" fill="#FFFFFF" stroke="${colour}" stroke-width="${n1(w)}"/>`

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const blend = (a: string, b: string, k: number) => {
  const [x, y] = [channels(a), channels(b)]
  return `#${x.map((v, i) => Math.round(mix(v, y[i], k)).toString(16).padStart(2, '0')).join('')}`
}
const shade = (by: keyof typeof SHADES, light: number) => {
  const [dark, plain, bright] = SHADES[by]
  return light < 0.5 ? blend(dark, plain, light * 2) : blend(plain, bright, (light - 0.5) * 2)
}
