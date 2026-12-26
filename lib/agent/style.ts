/**
 * How you analyse, read from the marks you draw: the tool you use most (levels, zones or lines), how wide you
 * draw your zones, and on which pairs. Your agent draws its own levels the same way on every pair, and when you
 * draw zones it trades a dip into one of its zones the way you mark yours: the zone's half-width is how close
 * price must come (lib/agent/market-read.ts). Pure, no imports, so the screens use it too.
 */

export type StyleTool = 'level' | 'zone' | 'trend'
export type MarkStyle = {
  /** The tool you draw most: at least 2 marks of it, and more than of any other. */
  tool: StyleTool | null
  counts: Record<StyleTool | 'fib' | 'note', number>
  /** Half your usual zone's width, as a share of its price (0.003 is a zone 0.6% wide). Null without zones. */
  zoneHalf: number | null
  symbols: string[]
  marks: number
}

/** A mark removed within an hour of drawing it was a slip, not how you analyse. */
export const SLIP_MS = 3_600_000
export const ZONE_HALF_MIN = 0.001
export const ZONE_HALF_MAX = 0.015

type StyleMark = { symbol: string; kind: StyleTool | 'fib' | 'note'; price: number; price2: number | null; at: number; gone?: number | null }

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const n = s.length
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null
}

export function styleOf(marks: StyleMark[]): MarkStyle {
  const kept = marks.filter(m => m.gone == null || m.gone - m.at >= SLIP_MS)
  const counts = { level: 0, zone: 0, trend: 0, fib: 0, note: 0 }
  for (const m of kept) counts[m.kind]++
  const tools: StyleTool[] = ['zone', 'level', 'trend']
  const top = tools.reduce((a, b) => (counts[b] > counts[a] ? b : a))
  const tool = counts[top] >= 2 && tools.every(t => t === top || counts[t] < counts[top]) ? top : null
  const halves = kept
    .filter(m => m.kind === 'zone' && m.price2 != null && m.price > 0 && m.price2 > 0)
    .map(m => Math.abs(m.price - (m.price2 as number)) / ((m.price + (m.price2 as number)) / 2) / 2)
  const h = median(halves)
  return {
    tool,
    counts,
    zoneHalf: h == null ? null : Math.round(Math.min(ZONE_HALF_MAX, Math.max(ZONE_HALF_MIN, h)) * 10_000) / 10_000,
    symbols: [...new Set(kept.map(m => m.symbol))],
    marks: kept.length,
  }
}

/** The zone half-width its reads use: only when zones are how you analyse. */
export const zoneHalfOf = (s: MarkStyle | null | undefined): number | null => (s?.tool === 'zone' ? s.zoneHalf : null)

/** "0.6% wide". */
export const zoneWidthWords = (half: number) => `${+(half * 200).toFixed(1)}% wide`
