/**
 * What price did at a mark. Each time it came to the mark, it either turned (left on the side it came from) or
 * went through (left on the other side). A level is a band as wide as an hour's usual range allows, a zone is its
 * own band, and a line's band moves with the line. The chart's answers use it on what the chart shows, and How
 * you analyse uses it from the moment you drew each mark: whether your marks hold after you draw them.
 * Pure, no imports.
 */
export type Bar = { ts: number; h: number; l: number; c: number }
/** The band at a candle's time (ms), or null where the mark isn't drawn yet. */
export type Band = (ts: number) => readonly [number, number] | null
export type Held = { came: number; turned: number; through: number; now: boolean }

/** How close counts as touching a level: a third of an hour's usual range, between 0.3% and 1.2%. */
export function touchTol(hourly: readonly Bar[]): number {
  const cs = hourly.slice(-48)
  if (cs.length < 6) return 0.006
  const atr = cs.reduce((a, c) => a + (c.h - c.l) / c.c, 0) / cs.length
  return Math.min(0.012, Math.max(0.003, atr / 3))
}

export const levelBand =
  (p: number, tol: number): Band =>
  () => [p * (1 - tol), p * (1 + tol)]
export const zoneBand =
  (a: number, b: number): Band =>
  () => [Math.min(a, b), Math.max(a, b)]
/** A line's band from its first point on, given its price at a moment in seconds. */
export const lineBand =
  (at: (sec: number) => number | null, first: number, tol: number): Band =>
  ts => {
    if (ts / 1000 < first) return null
    const p = at(ts / 1000)
    return p == null ? null : [p * (1 - tol), p * (1 + tol)]
  }

/**
 * A visit starts at a candle touching the band and ends at the first candle clear of it by `away` (a share of
 * price), so an hour that steps just outside and back is still the same visit. It counts when its first candle
 * opens at or after `from` (ms). A visit whose start can't be placed (it opens the candles, or a line's first
 * point) isn't counted, so came is always turned, went through and there now added up.
 */
export function heldOf(bars: readonly Bar[], band: Band, o: { from?: number; away?: number } = {}): Held {
  const from = o.from ?? -Infinity
  const away = o.away ?? 0
  const r: Held = { came: 0, turned: 0, through: 0, now: false }
  let side = 0 // where price was before: 1 above, -1 below, 0 not known
  let visit: { counted: boolean; from: number } | null = null
  for (const b of bars) {
    const z = band(b.ts)
    if (!z) {
      side = 0
      visit = null
      continue
    }
    const [lo, hi] = z
    if (visit) {
      const up = b.l > hi * (1 + away)
      if (!up && !(b.h < lo * (1 - away))) continue
      const s = up ? 1 : -1
      if (visit.counted && visit.from) (s === visit.from ? r.turned++ : r.through++)
      visit = null
      side = s
    } else if (b.l <= hi && b.h >= lo) {
      visit = { counted: b.ts >= from && side !== 0, from: side }
      if (visit.counted) r.came++
    } else side = b.l > hi ? 1 : -1 // a candle that doesn't touch lies wholly above or below
  }
  if (visit?.counted) r.now = true
  return r
}

export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** "it turned twice and went through once", "it turned every time", "it went through, and it's there now". */
export function heldWords(h: Held): string {
  const all = (n: number) => (h.came === n && !h.now ? (n === 1 ? '' : n === 2 ? ' both times' : ' every time') : ` ${times(n)}`)
  const w =
    h.turned && h.through
      ? `it turned ${times(h.turned)} and went through ${times(h.through)}`
      : h.turned
        ? `it turned${all(h.turned)}`
        : h.through
          ? `it went through${all(h.through)}`
          : ''
  return h.now ? (w ? `${w}, and it’s there now` : 'it’s there now') : w
}
