import { priceWords, type Tool } from '@/components/stage/chart'
import { FIB, FIB_AT, fibAt, takenBack } from '@/lib/agent/fib'
import { heldOf, levelBand, lineBand, times, zoneBand, type Bar, type Held } from '@/lib/agent/held'
import type { YourLevel } from '@/lib/agent/marks'
import { lineAt, type MarkKind } from '@/lib/client/marks'
import type { Line } from './line'

/** What you drew: for the lines of an order, for what your agent reads, and what's said about it. Pure. */

export type Drawn = { kind: MarkKind; price: number; price2?: number | null; t1?: number | null; t2?: number | null; text?: string | null }

/** The prices of your marks right now (`sec`): a level, both edges of a zone, where a line is by now, every line of a Fib. A note holds nothing. */
export const markPrices = (marks: Drawn[], sec: number): number[] =>
  marks.flatMap(m => (m.kind === 'level' ? [m.price] : m.kind === 'zone' ? [m.price, m.price2 ?? m.price] : m.kind === 'trend' ? [lineAt(m, sec)] : m.kind === 'fib' ? FIB.map(k => fibAt(m, k)) : [])).filter(p => p != null)

/**
 * Your marks as the places it trades (`yourLevels` in lib/agent/marks.ts, which a page can't load: it reads the
 * database). A test holds the two together. Price inside a zone is neither above nor below it.
 */
export const yoursNow = (marks: Drawn[], price: number, sec: number): YourLevel[] =>
  marks.flatMap((m): YourLevel[] => {
    if (m.kind === 'level') return [{ price: m.price, kind: 'level', to: '' }]
    if (m.kind === 'zone' && m.price2 != null) return price > m.price2 ? [{ price: m.price2, kind: 'zone', to: '' }] : price < m.price ? [{ price: m.price, kind: 'zone', to: '' }] : []
    if (m.kind === 'fib') return FIB_AT.map(k => ({ price: fibAt(m, k), kind: 'level', to: '' }))
    const at = m.kind === 'trend' && m.price2 != null ? lineAt(m, sec) : null
    return at == null ? [] : [{ price: at, kind: 'trend', to: '' }]
  })

/** What a line can do for anybody: lib/alerts.ts. */
const HEAR = 'Your phone can tell you when price gets there'
/** What you can draw, and measure: what it's for, and how. `alone`: what it's for while there's no agent of yours to trade at it. */
export const TOOLS: Record<Tool, { title: string; why: string; alone?: string; how: string }> = {
  level: { title: 'A level', why: 'It trades at the levels you draw', alone: HEAR, how: 'Tap the chart' },
  zone: { title: 'A zone', why: 'It trades inside the zones you draw', alone: HEAR, how: 'Drag across the prices' },
  trend: { title: 'A line', why: 'It trades where price meets your line', alone: HEAR, how: 'Tap two points on the chart' },
  fib: { title: 'A Fib', why: 'It trades at its 0.5 and 0.618', alone: 'How much of a move price has taken back', how: 'Drag from the start of a move to its end' },
  measure: { title: 'How far', why: 'And how long it took', how: 'Drag from one place to another' },
  note: { title: 'A note', why: 'It stays on its candle, for you', how: 'Tap a candle' },
}
export const KINDS: readonly (readonly [Tool, string])[] = [
  ['level', 'Level'],
  ['zone', 'Zone'],
  ['trend', 'Line'],
  ['fib', 'Fib'],
  ['measure', 'Measure'],
  ['note', 'Note'],
]

/** "came to it 3 times in 5 days, turned twice and went through once". */
export function cameWords(h: Held, when: string): string {
  if (!h.came) return `Price hasn’t come to it ${when}`
  const each = (n: number) => (n < h.came ? ` ${times(n)}` : n === 1 ? '' : n === 2 ? ' both times' : ' every time')
  const did = [h.turned ? `turned${each(h.turned)}` : '', h.through ? `went through${each(h.through)}` : '', h.now ? 'is there now' : ''].filter(Boolean)
  const last = did.pop()
  return `Price came to it ${times(h.came)} ${when}${did.length ? `, ${did.join(', ')} and ${last}` : ` and ${last}`}`
}

/**
 * What it says about a mark of yours: whether it had the same price, or what price did there in the hours it can see.
 * `now` in seconds. `its`: the prices it found by itself. `price`: the live one.
 */
export function aboutMark(m: Drawn, o: { its: number[]; hourly: readonly Bar[]; tol: number; now: number; price: number | null }): Line {
  const { its, tol } = o
  if (m.kind === 'note') return { title: 'Your note', why: m.text ? `“${m.text}”` : undefined }
  if (m.kind === 'fib') {
    const back = o.price == null ? null : takenBack(m, o.price)
    const up = (m.price2 ?? m.price) >= m.price
    return {
      title: `Your Fib, 0.618 at ${priceWords(fibAt(m, 0.618))}`,
      why: back == null ? undefined : back < 0 ? `Price has gone on, ${up ? 'above' : 'below'} where it ended` : back >= 1 ? 'Price has taken all of the move back' : `Price has taken back ${Math.round(back * 100)}% of the move`,
    }
  }
  const cs = o.hourly.slice(-120)
  const days = Math.max(1, Math.round(cs.length / 24))
  const when = `in ${days === 1 ? 'a day' : `${days} days`}`
  const same = (p: number): string | null => {
    const near = its.find(l => Math.abs(l - p) / p <= tol)
    return near == null ? null : priceWords(near) === priceWords(p) ? 'It has this one too' : `It has ${priceWords(near)}, the same level`
  }
  if (m.kind === 'zone' && m.price2 != null) {
    const [lo, hi] = [Math.min(m.price, m.price2), Math.max(m.price, m.price2)]
    const inside = its.find(l => l >= lo * (1 - tol / 2) && l <= hi * (1 + tol / 2))
    return { title: `Your zone, ${priceWords(lo)} to ${priceWords(hi)}`, why: inside != null ? `Its level at ${priceWords(inside)} is in it` : cs.length ? cameWords(heldOf(cs, zoneBand(lo, hi), { away: tol }), when) : undefined }
  }
  if (m.kind === 'trend') {
    if (m.price2 == null || m.t1 == null || m.t2 == null) return { title: 'Your line' }
    const at = lineAt(m, o.now)
    const from = Math.min(m.t1, m.t2)
    const all = cs.length > 0 && from * 1000 >= cs[0].ts
    return { title: `Your line${at != null ? `, at ${priceWords(at)} now` : ''}`, why: cs.length ? cameWords(heldOf(cs, lineBand(sec => lineAt(m, sec), from, tol), { away: tol }), all ? 'since its first point' : when) : undefined }
  }
  return { title: `Your level at ${priceWords(m.price)}`, why: same(m.price) ?? (cs.length ? cameWords(heldOf(cs, levelBand(m.price, tol), { away: tol }), when) : undefined) }
}
