import type { PastRun } from '@/lib/agent/backtest'

/**
 * What some rules did on the last 30 days of prices, as one line: their total after each trade that closed, from nothing.
 * Lines that stand side by side share one scale, so the higher one made more. Pure.
 */
export type Run = Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'worstDay' | 'days' | 'curve'> & {
  /** When each of them closed, 0 to 1 of the way through the days; null where that isn't known for all of them. */
  at: number[] | null
}

/** `at`: when each trade closed, where that comes without the trades themselves (the example's other values, lib/example). */
type Given = Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'worstDay' | 'days' | 'curve'> & Partial<Pick<PastRun, 'list' | 'from' | 'to'>> & { at?: number[] }

export function runOf(r: Given): Run {
  const { trades, wins, pnl, worstDay, days, curve, list, from, to } = r
  const ends = [...(r.at ?? (list ?? []).filter(t => t.pnl != null && t.exitAt != null).map(t => t.exitAt!))].sort((a, b) => a - b)
  const known = from != null && to != null && to > from && ends.length > 0 && ends.length === curve.length - 1
  return { trades, wins, pnl, worstDay, days, curve, at: known ? ends.map(t => Math.min(1, Math.max(0, (t - from) / (to - from)))) : null }
}

export type Scale = { lo: number; hi: number }
/** One scale for all of them. Where nothing was made is always on it, and two dollars either way are never a mountain. */
export function scaleOf(runs: Run[]): Scale {
  const all = runs.flatMap(r => r.curve)
  const [lo, hi] = [Math.min(0, ...all), Math.max(0, ...all)]
  const more = Math.max(0, 4 - (hi - lo)) / 2
  return { lo: lo - more, hi: hi + more }
}

export type Box = { x0: number; x1: number; y0: number; y1: number }
export const yOf = (v: number, s: Scale, b: Box) => b.y1 - ((v - s.lo) / (s.hi - s.lo)) * (b.y1 - b.y0)

/** Its points. By the days where all of them are known for every line in the picture, else one trade after the other. */
export function pointsOf(r: Run, s: Scale, b: Box, days: boolean): [number, number][] {
  const n = r.curve.length - 1
  const x = (k: number) => b.x0 + k * (b.x1 - b.x0)
  const pts = r.curve.map((v, i): [number, number] => [x(!i ? 0 : days && r.at ? r.at[i - 1] : i / Math.max(1, n)), yOf(v, s, b)])
  const last = pts[pts.length - 1]
  // The days go on after its last trade, and a strategy that found nothing is a flat line.
  if (days || !n) pts.push([b.x1, last[1]])
  return pts
}

const r2 = (x: number) => Math.round(x * 100) / 100
/** Straight from one to the next: as it was. */
export const straight = (pts: [number, number][]) => `M${pts.map(p => `${r2(p[0])} ${r2(p[1])}`).join('L')}`

/** Each point leans towards its neighbours a little, as wire does. Where it begins and ends stays exact. */
export const lean = (pts: [number, number][]) => pts.map(([x, y], i): [number, number] => [x, i && i < pts.length - 1 ? (pts[i - 1][1] + 2 * y + pts[i + 1][1]) / 4 : y])

/** A curve through them that never goes further than they do, and never back (Fritsch and Carlson's). */
export function curved(pts: [number, number][]): string {
  // Two that closed at once are one place.
  const p = pts.filter((q, i) => !i || q[0] - pts[i - 1][0] > 0.01 || i === pts.length - 1)
  const n = p.length
  if (n < 3) return straight(p)
  const h = p.slice(1).map((q, i) => Math.max(0.01, q[0] - p[i][0]))
  const d = h.map((w, i) => (p[i + 1][1] - p[i][1]) / w)
  const m = p.map((_, i) => (!i ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i])))
  let out = `M${r2(p[0][0])} ${r2(p[0][1])}`
  for (let i = 0; i < n - 1; i++) {
    const w = h[i] / 3
    out += `C${r2(p[i][0] + w)} ${r2(p[i][1] + m[i] * w)} ${r2(p[i + 1][0] - w)} ${r2(p[i + 1][1] - m[i + 1] * w)} ${r2(p[i + 1][0])} ${r2(p[i + 1][1])}`
  }
  return out
}
