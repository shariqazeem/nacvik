import type { Market } from '@/lib/markets/types'

/** Every market in one list: which ones, and in what order. Pure. */

export type Kind = 'all' | Market['category']
export const KINDS = [
  ['all', 'All'],
  ['crypto', 'Crypto'],
  ['meme', 'Memes'],
  ['stock', 'Stocks'],
  ['commodity', 'Gold and others'],
  ['index', 'Indexes'],
  ['fx', 'Currencies'],
] as const satisfies readonly (readonly [Kind, string])[]

/** The most a list shows at once. More than there are today. */
export const MOST = 120

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Its name, where that says more than its symbol: nobody has to read SAMSUNG twice. */
export const nameOf = (m: Market): string | null => (plain(m.name).replace(/ /g, '') === plain(m.symbol) ? null : m.name)

/** How well a market fits what you typed: 0 is its own symbol, null isn't one at all. */
function fits(m: Market, typed: string): number | null {
  const symbol = plain(m.symbol)
  const name = plain(m.name)
  if (symbol === typed) return 0
  if (symbol.startsWith(typed)) return 1
  if (name.split(' ').some((_, i, w) => w.slice(i).join(' ').startsWith(typed))) return 2
  // Two letters are in almost every name.
  if (typed.length > 2 && (symbol.includes(typed) || name.includes(typed))) return 3
  return null
}

/** Those of one kind, or whatever fits what you typed, of any kind. The one traded most comes first. */
export function find(all: Market[], kind: Kind, typed: string): Market[] {
  const words = plain(typed)
  const by = (a: Market, b: Market) => (b.volume24h ?? 0) - (a.volume24h ?? 0)
  const some = all.filter(m => m.kind === 'perp')
  if (!words) return some.filter(m => kind === 'all' || m.category === kind).sort(by).slice(0, MOST)
  return some
    .flatMap(m => {
      const n = fits(m, words)
      return n == null ? [] : [{ m, n }]
    })
    .sort((a, b) => a.n - b.n || by(a.m, b.m))
    .slice(0, MOST)
    .map(x => x.m)
}

/** The kinds that have a market in them, in their order. */
export const kindsOf = (all: Market[]) => KINDS.filter(([k]) => k === 'all' || all.some(m => m.category === k))

/** What most markets pay to hold a trade for an hour. A list only says it where it's something else. */
export function usualFunding(all: Market[]): number | null {
  const n = new Map<number, number>()
  for (const m of all) if (m.funding != null) n.set(m.funding, (n.get(m.funding) ?? 0) + 1)
  let usual: number | null = null
  for (const [f, count] of n) if (usual == null || count > n.get(usual)!) usual = f
  return usual
}

/** "Longs pay 0.0013%", for an hour of holding. */
export const fundingWords = (f: number): string => paid(f).join(' ')
function paid(f: number): string[] {
  const a = Math.abs(f * 100)
  if (a < 0.00005) return ['Nobody pays']
  return [`${f > 0 ? 'Longs' : 'Shorts'} pay`, `${a >= 0.1 ? a.toFixed(2) : Number(a.toFixed(4))}%`]
}

/**
 * What stands beside a market's symbol: its name while you search, so you see why it's there, and otherwise what holding it
 * costs, where that's not what most of them cost. In parts, for a place too narrow for all of it.
 */
export function noteOf(m: Market, typed: string, usual: number | null): string[] {
  if (plain(typed)) return [nameOf(m)].filter(s => s != null)
  return usual != null && m.funding != null && Math.abs(m.funding - usual) > 5e-5 ? paid(m.funding) : []
}
