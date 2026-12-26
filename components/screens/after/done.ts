import type { LoopIn } from '@/components/stage'
import { priceWords, type OnChart } from '@/components/stage/chart'
import type { Closed } from '@/components/venue/store'
import { pathBetween } from '@/lib/agent/path'
import type { FirstTrade } from '@/lib/course/first'
import { keptEven, widened } from '@/lib/course/kept'
import type { Candle } from '@/lib/markets/types'
import { TAKER_FEE, type Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { dayIn } from '../past/words'
import { away } from '../trade/open'

/** A trade that's over, whoever's money was in it: what it made, how it ended, and what your agent sees in it. Pure. */
export type Done = {
  /** The same trade, before and after its fill has been read. */
  key: string
  symbol: string
  side: Side
  margin: number
  lev: number
  entry: number
  exit: number
  stop: number | null
  target: number | null
  /** Milliseconds. An account that didn't say when it opened: null. */
  openedAt: number | null
  closedAt: number
  pnl: number
  /** `gone`: it has left your account, and nothing says yet what closed it. */
  how: 'stop' | 'target' | 'liquidated' | 'you' | 'day' | 'gone'
  /** Both fees, and what holding it cost or paid. */
  fees: number
  held: number
  /** Its fill has been read: before that, the result is worked out from the last price. */
  sure: boolean
  /** Its own page, once it has one. */
  id: number | null
  /** What you did with its stop while it was open: further away, closer, or to where it went in and past it. */
  moved: 'away' | 'closer' | 'even' | null
}

/** What the account noted about its stop (lib/live/realtrades.ts). */
type Noted = { widened?: boolean; tightened?: boolean; breakeven?: boolean } | null
const movedOf = (c: Noted): Done['moved'] => (c?.widened ? 'away' : c?.breakeven ? 'even' : c?.tightened ? 'closer' : null)

/** Yours, with real USDC in it. `c` is what the page saw as it left the account, `lesson` what its fill said. */
export function doneOf(c: Closed, lesson: PositionView | null, fee: number): Done {
  const l = lesson?.pnl != null ? lesson : null
  const exit = l?.exit ?? c.exit ?? c.entry
  // Nobody has said how it ended yet: the line it closed at does, when it was that close to one.
  const near = (at: number | null) => at != null && away(exit, at) < 0.004
  // Only your agent's trades have a rule that closes them.
  const how = l?.reason && l.reason !== 'rule' ? (l.reason === 'manual' ? 'you' : l.reason) : c.how === 'you' ? 'you' : near(c.target) ? 'target' : near(c.stop) ? 'stop' : 'gone'
  const size = c.margin * c.lev
  return {
    key: `${c.symbol}:${c.side}:${c.at}`,
    symbol: c.symbol,
    side: c.side,
    margin: l?.margin ?? c.margin,
    lev: l?.leverage ?? c.lev,
    entry: l?.entry ?? c.entry,
    exit,
    stop: l?.stop ?? c.stop,
    target: l?.target ?? c.target,
    openedAt: l ? l.opened_at * 1000 : c.openedAt ? c.openedAt * 1000 : null,
    closedAt: (l?.closed_at ?? c.at) * 1000,
    pnl: l?.pnl ?? c.pnl,
    how,
    fees: l ? l.fee_open + (l.fee_close ?? 0) : size * fee * (1 + exit / c.entry),
    held: l?.funding ?? 0,
    sure: l != null,
    id: l?.id ?? null,
    moved: movedOf(l?.context as Noted),
  }
}

/** One of a practice day. */
export function doneIn(t: FirstTrade): Done {
  const exit = t.exit ?? t.entry
  const size = t.margin * t.lev
  return { key: `day:${t.at}`, symbol: t.symbol, side: t.side, margin: t.margin, lev: t.lev, entry: t.entry, exit, stop: t.stop, target: t.target, openedAt: t.at, closedAt: t.closedAt ?? t.at, pnl: t.pnl ?? 0, how: t.how === 'hand' ? 'you' : t.how === 'now' ? 'day' : (t.how ?? 'you'), fees: size * TAKER_FEE * (1 + exit / t.entry), held: 0, sure: true, id: null, moved: widened(t) ? 'away' : t.stop === t.firstStop ? null : keptEven(t) ? 'even' : 'closer' }
}

const ENDED: Record<Done['how'], string> = { stop: 'It hit your stop.', target: 'It hit your target.', liquidated: 'Leverage closed it out.', you: 'You closed it.', day: 'The day ran out.', gone: 'It has closed.' }
export const endWords = (d: Pick<Done, 'how'>) => ENDED[d.how]

/** "1 h 56 min", "3 days": how long it was open. */
export function longWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  return `${Math.round(h / 24)} days`
}

/** The same for one of a practice day. Its prices went by faster than they came, so these hours are theirs and not yours. */
export function ranWords(from: number, to: number): string {
  const [a, b] = [dayIn(from / 1000), dayIn(to / 1000)]
  return `${longWords(to - from)} ${a !== b ? `from ${a}` : a === 'today' ? 'earlier today' : `of ${a}`}`
}

const share = (a: number, b: number) => `${(away(a, b) * 100).toFixed(1)}%`
/** What it takes from the trade, with its values: how far its lines were, and its leverage, with the level its stop was behind. */
export function learnedFrom(d: Done, levels: number[]): string[] {
  const lines = [d.stop != null ? `Stop ${share(d.entry, d.stop)} away` : 'No stop', d.target != null ? `target ${share(d.entry, d.target)}` : null].filter(x => x != null).join(', ')
  const dir = d.side === 'long' ? 1 : -1
  const level = d.stop == null ? undefined : levels.find(l => dir * (l - d.stop!) > 0 && dir * (d.entry - l) > 0 && away(l, d.stop!) < 0.0045)
  return [lines, `${d.lev}×, ${level != null ? `just past ${priceWords(level)}, a level` : `${d.side} ${d.symbol}`}`]
}

/** What it noticed about your stop while the trade was open, a line at a time. */
export const movedWords = (d: Pick<Done, 'moved' | 'side'>): string[] =>
  d.moved === 'away' ? ['You moved the stop further away', 'It won’t copy that'] : d.moved === 'even' ? [`You moved the stop ${d.side === 'long' ? 'up' : 'down'} once you were ahead`] : d.moved === 'closer' ? ['You moved the stop closer'] : []

/** When nobody has said when it was opened, its way is what's sure: from one price straight to the other, where it closed. */
const beganAt = (d: Done) => d.openedAt ?? d.closedAt

/** The trade as the chart draws it once it's over. */
export const pastOf = (d: Done): OnChart => ({ kind: 'past', by: 'you', id: d.key, side: d.side, entry: d.entry, stop: d.stop, target: d.target, exit: d.exit, openedAt: beganAt(d), closedAt: d.closedAt })

/** It ended less than two candles ago. */
export const justEnded = (d: Done, now: number, tf: number) => now - d.closedAt < tf * 2
/**
 * The stretch of time the chart looks at, an hour and a half at least. A trade that had only just ended when its page came up
 * stays with the price as that goes on (`now`), so nothing glides away while you read. Later it's shown where it was.
 */
export const windowOf = (d: Done, now: number | null, tf: number): [number, number] => [
  d.openedAt ?? d.closedAt - 3_600_000,
  Math.max(d.closedAt, (d.openedAt ?? 0) + 5_400_000, now == null ? 0 : (Math.floor(now / tf) + 1) * tf),
]

/** The strand it leaves in the ring: bent the way price went while it was open, from the candles on the screen. */
export const strandOf = (d: Done, id: LoopIn['id'], candles: Candle[] | null, ms: number): LoopIn => {
  const openedAt = beganAt(d)
  return { id, by: 'you', path: pathBetween({ side: d.side, entry: d.entry, exit: d.exit, stop: d.stop, openedAt, closedAt: d.closedAt }, candles ?? [], ms), opened: openedAt, closed: d.closedAt }
}
