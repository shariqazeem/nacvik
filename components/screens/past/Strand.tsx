import { useMemo } from 'react'

/**
 * One trade as a line: it starts where it opened, on the thin line, and ends where it closed. Up is money made, and its
 * stop is always the same distance down, so a trade on SOL and one on PEPE read the same way. The path is the one your
 * agent's ring is wound from (lib/agent/path.ts): its result over time in units of what it risked, 0 at the open.
 *
 * It starts on a mark that says whose it is: your dot, its practice's ring, or the ring with your dot in it for one it
 * made with your money. One of somebody who passed their agent to you is a person's too: a dot, a little lighter than yours.
 */

export type By = 'you' | 'practice' | 'real' | 'giver'

const W = 100
const H = 84
const FROM = 7
const TO = 90
/** Where the thin line runs, and one unit of risk, in pixels. */
const LINE = 54
const UNIT = 19

/** Past its risk a win still rises, but less and less: a big one stays under the day written over it, and doesn't flatten the rest. A trade with no stop, the same way down. */
const high = (r: number) => (r > 1 ? 1 + 0.8 * (1 - Math.exp(-(r - 1) / 1.4)) : r < -1.2 ? -1.2 - 0.25 * (1 - Math.exp((r + 1.2) / 2)) : r)

/** Wire bends, it doesn't fold: each point leans towards its neighbours a little. Where it opened and closed stay exact. */
const bend = (p: number[]) => p.map((v, i) => (i && i < p.length - 1 ? (p[i - 1] + 2 * v + p[i + 1]) / 4 : v))

const r2 = (x: number) => Math.round(x * 100) / 100

export function wire(path: number[]): { d: string; end: [number, number] } {
  const p = path.length > 2 ? bend(bend(path)) : path
  const pts = p.map((r, i): [number, number] => [r2(FROM + ((TO - FROM) * i) / Math.max(1, p.length - 1)), r2(LINE - high(r) * UNIT)])
  // How steep it runs through each point: level at a top, and nowhere so steep that it shoots past the next one.
  const steep = pts.map(([, y], i) => {
    const [from, to] = [y - (pts[i - 1]?.[1] ?? y), (pts[i + 1]?.[1] ?? y) - y]
    if (!i || i === pts.length - 1) return (from + to) / 2
    return from * to <= 0 ? 0 : Math.sign(to) * Math.min(Math.abs(from + to) / 2, 3 * Math.abs(from), 3 * Math.abs(to))
  })
  let d = `M${pts[0][0]} ${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const [b, c] = [pts[i], pts[i + 1]]
    const third = (c[0] - b[0]) / 3
    d += `C${r2(b[0] + third)} ${r2(b[1] + steep[i] / 3)} ${r2(c[0] - third)} ${r2(c[1] - steep[i + 1] / 3)} ${c[0]} ${c[1]}`
  }
  return { d, end: pts[pts.length - 1] }
}

/** A round mark that stays round however wide the strand is: a line of no length with round ends. */
const dot = (x: number, y: number) => `M${x} ${y}h.001`

/** `path` is null for one that hasn't been shown yet: only where it opened. */
export function Strand({ path, by, open = false }: { path: number[] | null; by: By; open?: boolean }) {
  const w = useMemo(() => path && wire(path), [path])
  return (
    <svg className="strand" data-by={by} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      {w && <path className="run" d={w.d} />}
      {w && open && <path className="now" d={dot(w.end[0], w.end[1])} />}
      <path className="mark" d={dot(FROM, LINE)} />
      {(by === 'practice' || by === 'real') && <path className="hole" d={dot(FROM, LINE)} />}
      {by === 'real' && <path className="mine" d={dot(FROM, LINE)} />}
    </svg>
  )
}
