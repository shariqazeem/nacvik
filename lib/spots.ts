import type { Spot } from './alertplace'

/** Marks as a page sends them, as far as alerts go: checked, and nothing else taken over. */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export function spotOf(v: unknown): Spot | null {
  const m = (v ?? {}) as Partial<Record<keyof Spot, unknown>>
  const price = num(m.price)
  return typeof m.kind === 'string' && price != null && price > 0 ? { kind: m.kind, price, price2: num(m.price2), t1: num(m.t1), t2: num(m.t2) } : null
}
/** All the lines of a browser, each with its market. null when it didn't send any list: then nobody knows what's drawn there. */
export function spotsOf(v: unknown): (Spot & { symbol: string })[] | null {
  if (!Array.isArray(v)) return null
  return v.slice(0, 600).flatMap(m => {
    const spot = spotOf(m)
    return spot && typeof m.symbol === 'string' ? [{ ...spot, symbol: m.symbol }] : []
  })
}
