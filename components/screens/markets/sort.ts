import type { Market } from '@/lib/markets/types'

/** Every market in a table: what a column sorts by. Pure. */

export type By = 'name' | 'price' | 'day' | 'volume' | 'funding' | 'lev'
export type Order = { by: By; down: boolean }

/** The columns, with their words. `down`: which way a first press sorts: the biggest first, but names from A. */
export const COLUMNS = [
  { by: 'name', words: 'Market', down: false },
  { by: 'price', words: 'Price', down: true },
  { by: 'day', words: 'Day', down: true },
  { by: 'volume', words: 'Volume', down: true },
  { by: 'funding', words: 'Funding, an hour', down: true },
  { by: 'lev', words: 'Up to', down: true },
] as const satisfies readonly { by: By; words: string; down: boolean }[]

/** On a phone there's room for one number beside the price: the one it's sorted by. */
export const ORDERS = [
  { key: 'traded', words: 'Most traded', order: { by: 'volume', down: true } },
  { key: 'up', words: 'Up most', order: { by: 'day', down: true } },
  { key: 'down', words: 'Down most', order: { by: 'day', down: false } },
  { key: 'funding', words: 'Funding', order: { by: 'funding', down: true } },
  { key: 'lev', words: 'Leverage', order: { by: 'lev', down: true } },
  { key: 'name', words: 'A to Z', order: { by: 'name', down: false } },
] as const satisfies readonly { key: string; words: string; order: Order }[]
export type OrderKey = (typeof ORDERS)[number]['key']
export const keyOf = (o: Order): OrderKey | null => ORDERS.find(x => x.order.by === o.by && x.order.down === o.down)?.key ?? null

const WORTH: Record<Exclude<By, 'name'>, (m: Market) => number | null | undefined> = {
  price: m => m.price,
  day: m => m.change24h,
  volume: m => m.volume24h,
  funding: m => m.funding,
  lev: m => m.maxLeverage,
}

/**
 * The table's own list. What you typed comes closest first (`find`), until you sort it by something else. The one whose
 * symbol it is stays on top all the same: Enter opens the first.
 */
export function inOrder(some: Market[], order: Order, typed: string): Market[] {
  const named = typed.trim().toLowerCase()
  if (!named) return sorted(some, order)
  const all = order.by === 'volume' && order.down ? some : sorted(some, order)
  const is = (m: Market) => m.symbol.toLowerCase() === named
  return [...all.filter(is), ...all.filter(m => !is(m))]
}

/** In that order. What isn't known comes last, whichever way it goes, and what's equal by how much it's traded. */
export function sorted(list: Market[], { by, down }: Order): Market[] {
  const traded = (a: Market, b: Market) => (b.volume24h ?? 0) - (a.volume24h ?? 0)
  if (by === 'name') return [...list].sort((a, b) => (down ? -1 : 1) * a.symbol.localeCompare(b.symbol))
  const of = WORTH[by]
  return [...list].sort((a, b) => {
    const x = of(a)
    const y = of(b)
    if (x == null || y == null) return x == null && y == null ? traded(a, b) : x == null ? 1 : -1
    return (down ? y - x : x - y) || traded(a, b)
  })
}
