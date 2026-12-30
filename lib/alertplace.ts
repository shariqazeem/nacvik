/** Where a price alert stands on what you drew, and where each alert leads. Pure: the page shows it and the server keeps it by the same rule. */

export type AlertKind = 'level' | 'zone' | 'trend'
/** Where: a price, or the two points of a line (their moments in seconds). A zone is watched at the edge price comes to first. */
export type AlertPlace = { kind: AlertKind; price: number; price2?: number | null; t1?: number | null; t2?: number | null }
export type PriceAlert = {
  id: number
  symbol: string
  kind: AlertKind
  price: number
  price2: number | null
  t1: number | null
  t2: number | null
  /** Which way price has to go to get there. '?': its line was moved while no price could be read, and the engine finds out. */
  side: 'up' | 'down' | '?'
  /** Where price was when you asked. */
  was: number
  at: number
  until: number
}
/** A mark, as far as an alert goes: whichever kind it is, with its prices and moments. */
export type Spot = { kind: string; price: number; price2?: number | null; t1?: number | null; t2?: number | null }

const chartOf = (symbol: string) => `/trade?m=${encodeURIComponent(`pac-${symbol}`)}`
/** Where a tap on an alert leads: that market, with your line chosen. */
export const alertUrl = (symbol: string, price: number) => `${chartOf(symbol)}&line=${Number(price.toPrecision(8))}`
/** One on an indicator's signal: that market at its candle size, with the indicator on and chosen. */
export const studyUrl = (symbol: string, key: string) => `${chartOf(symbol)}&study=${encodeURIComponent(key)}`

/** An alert on a strategy you typed goes by the candles it's read on, a print of your words, and one of what was read in them (lib/typedalerts.ts). */
export type TypedKey = `typed.${'15m' | '1h' | '4h' | '1d'}.${string}`
export const typedKey = (v: unknown): TypedKey | null => (typeof v === 'string' && /^typed\.(15m|1h|4h|1d)\.[\w-]{16}$/.test(v) ? (v as TypedKey) : null)
export const typedTf = (key: TypedKey) => key.split('.')[1] as '15m' | '1h' | '4h' | '1d'
/** The same words on the same candles, however they were read: with no pair named they mean other pairs on another day, and your own rules can change. You never have two alerts on them. */
export const sameWords = (a: TypedKey, b: TypedKey) => a.slice(0, -8) === b.slice(0, -8)
/** When it came up: that market, at its candles. */
export const typedUrl = (symbol: string, key: TypedKey) => `${chartOf(symbol)}&typed=${key}`
/** The strategy itself: your words as they were read, and their last 30 days. */
export const wordsUrl = (key: TypedKey) => `/agent/words?again=${key}`

/** By any spelling: marks are kept as KBONK, and the exchange writes kBONK, which is how an alert keeps it. */
export const sameMarket = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()

const near = (a: number, b: number | null | undefined) => b != null && Math.abs(a / b - 1) < 1e-7

/**
 * Where an alert on this mark stands, with price where it is now. A zone's is the edge price comes to first: none while price
 * is inside it. None for a Fib or a note.
 */
export function placeOf(m: Spot, price: number | null): AlertPlace | null {
  if (m.kind === 'level') return { kind: 'level', price: m.price }
  // In time order, as the mark is kept once it's saved: moved, its points can change places.
  if (m.kind === 'trend' && m.price2 != null && m.t1 != null && m.t2 != null) return m.t1 < m.t2 ? { kind: 'trend', price: m.price, price2: m.price2, t1: m.t1, t2: m.t2 } : { kind: 'trend', price: m.price2, price2: m.price, t1: m.t2, t2: m.t1 }
  if (m.kind !== 'zone' || m.price2 == null || price == null) return null
  const [lo, hi] = [Math.min(m.price, m.price2), Math.max(m.price, m.price2)]
  return price > hi ? { kind: 'zone', price: hi } : price < lo ? { kind: 'zone', price: lo } : null
}

/** The same place. A mark's number changes when it's moved or goes along to an account; where it stands doesn't. */
export const samePlace = (a: AlertPlace, b: AlertPlace) =>
  a.kind === b.kind && near(a.price, b.price) && (a.t1 ?? null) === (b.t1 ?? null) && (a.t2 ?? null) === (b.t2 ?? null) && (a.price2 == null ? b.price2 == null : near(a.price2, b.price2))

/** Whether it stands on this mark: at a level's price, at either edge of a zone, on both points of a line. */
export function standsOn(a: AlertPlace, m: Spot): boolean {
  if (a.kind !== m.kind) return false
  if (a.kind === 'zone') return near(a.price, m.price) || near(a.price, m.price2)
  const place = placeOf(m, null)
  return place != null && samePlace(a, place)
}

/** The alert that stands on this mark, if one does. */
export const alertOn = (list: readonly PriceAlert[], m: Spot): PriceAlert | null => list.find(a => standsOn(a, m)) ?? null

/** The alerts that stand on none of these lines. */
export const strays = (alerts: readonly PriceAlert[], drawn: readonly (Spot & { symbol: string })[]): PriceAlert[] => alerts.filter(a => !drawn.some(m => sameMarket(m.symbol, a.symbol) && standsOn(a, m)))
