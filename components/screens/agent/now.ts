import { sayOf } from '@/components/screens/rules/rules'
import type { Strategy } from '@/lib/agent/learn'
import { LIQ_WINDOW, LUCK_ODDS, MIN_TRADES, PAST_TO_JUDGE, PRACTICE_TO_READY, type Readiness } from '@/lib/agent/readiness'
import { sentences, usd } from '@/lib/client/format'
import type { SizeView } from '@/lib/live/earned'
import { OPEN_SLIP } from '@/lib/live/limits'
import { TAKER_FEE, type Side } from '@/lib/practice/math'
import { priceWords } from '@/components/stage/chart/scale'
import type { Sum } from '../past/trades'
import { count } from '../past/words'

/**
 * What your agent's own page says, from what your account says: one sentence on where it stands, one under it, and what it
 * may do with your money. The picture beside them (your trades, its practice, the ring) shows the rest. Pure.
 */

/** `odds`: the sentence is about luck, and this, its end, opens what that means. `record`: the line under it is what its practice made. */
export type Lead = { words: string; odds?: string; sub: string | null; record?: boolean }

const odds = (pot: number) => `1 time in ${Math.floor(pot).toLocaleString('en-US')}`
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

/** What it made on the ones it won and lost on the others: why 23 of 41 can be good. */
export const each = (s: Pick<Sum, 'won' | 'lost' | 'win' | 'loss'>) => (s.won && s.lost ? `${s.won} won ${usd(s.win)} each, ${s.lost} lost ${usd(s.loss)} each` : null)

/** What luck has to do with it, in one sentence. */
export const luckWords = (pot: number) => `If every trade were a coin flip, at most 1 agent in ${Math.floor(pot).toLocaleString('en-US')} would get this far.`

/**
 * Before it has rules: what it does meanwhile, and how many more trades of yours it needs. `shown`: it practises what you
 * showed it, in the lessons or with practice money. Those trades aren't the ones it writes rules from.
 */
export function aboutNew(o: { yours: number; need: number; held: boolean; reading: boolean; shown: boolean }): string {
  if (o.reading) return 'It’s reading your past trades.'
  if (o.held) return 'It learns when your trade closes.'
  if (!o.yours && !o.shown) return `It learns from your trades. After ${o.need === MIN_TRADES ? 'five' : o.need} it writes your rules and practises by them.`
  const then = o.yours ? `${count(o.need, 'more trade')} and` : `After ${o.need === MIN_TRADES ? 'five' : o.need} real trades`
  return `It practises ${o.shown ? 'what you showed it' : 'the basics for now'}. ${then} it writes your rules.`
}

/** What holds it back, besides luck: one thing, the one that takes longest to mend. */
function holds(r: Readiness, given: boolean): { words: string; sub: string } | null {
  const { past, luck, practice } = r
  if (past != null && past.trades >= PAST_TO_JUDGE && past.pnl < 0)
    return { words: `Its rules lost ${usd(-past.pnl)} on the last ${past.days} days.`, sub: given ? 'It keeps practising. You can change your words any time.' : 'It keeps practising, and your next trades rewrite them.' }
  if (luck.liquidated) return { words: 'Leverage closed out one of its practice trades.', sub: `It’s ready with none of those in its last ${LIQ_WINDOW}.` }
  if (practice.n < PRACTICE_TO_READY) return { words: `${count(PRACTICE_TO_READY - practice.n, 'more practice trade')}.`, sub: `It’s ready after ${PRACTICE_TO_READY} at the soonest.` }
  const open = r.checks.find(c => c.key === 'past' && !c.ok)
  if (open) return open.sv === 'couldn’t test' ? { words: 'It couldn’t try its rules on the last 30 days.', sub: 'It tries again by itself.' } : { words: 'It’s trying its rules on the last 30 days.', sub: 'That takes about a minute.' }
  return null
}

/** Learning, with rules of its own to practise by. `wasReady`: when it last said it was, in seconds. */
export function aboutLearning(o: { r: Readiness; sum: Sum; given: boolean; visitor: boolean; pausedUntil: number | null; wasReady: number | null }): Lead {
  const { r, sum, given } = o
  const { pot } = r.luck
  const no = holds(r, given)
  const paused = o.pausedUntil ? 'It practises again at 00:00 UTC. Today’s share of Claude is used up.' : null
  const was = o.wasReady ? `It was ready on ${day(o.wasReady)}.` : null
  if (pot >= LUCK_ODDS && no) return { words: no.words, sub: paused ?? was ?? no.sub }
  // Past prices already say no: that's said whatever else is open, under what the picture shows.
  const also = no && r.past != null && no.words.startsWith('Its rules lost') ? no.words : r.luck.liquidated ? no!.words : null
  const sub = paused ?? also ?? was
  if (pot >= 2) return { words: 'Luck does as well', odds: odds(pot), sub: sub ?? each(sum), record: !sub }
  if (!r.practice.n) return { words: o.visitor ? 'It has your rules. With a wallet it practises by them.' : given ? 'It practises your words from now on.' : 'It has your rules. It practises by them from now on.', sub }
  return { words: 'Luck still does as well.', sub: sub ?? each(sum), record: !sub }
}

export const aboutReady = (o: { pot: number; sum: Sum }): Lead => ({ words: 'Luck does as well', odds: odds(o.pot), sub: each(o.sum), record: true })

/** When it last said it was ready, if it stopped being since. */
export function wasReady(events: { at: number; kind: string }[]): number | null {
  const last = events.findIndex(e => e.kind === 'agent_says_ready' || e.kind === 'agent_not_ready')
  return last >= 0 && events[last].kind === 'agent_not_ready' ? (events.slice(last).find(e => e.kind === 'agent_says_ready')?.at ?? null) : null
}

/** `why`: its reason, as it wrote it with the order. */
export type Its = { symbol: string; side: Side; entry: number; stop?: number | null; why?: string | null }
const did = (t: Pick<Its, 'side'>) => (t.side === 'long' ? 'bought' : 'shorted')
const begin = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** The first sentence of a reason, without its full stop. */
export const firstOf = (s: string) => (sentences(s)[0] ?? '').trim().replace(/\.$/, '')

/** While it trades: what it's doing, or what it waits for. */
export function aboutTrading(o: { open: Its[]; ask: { symbol: string; side: Side; why: string } | null; funded: boolean; stopped: boolean; strategy: Strategy | null; asks: boolean }): { words: string; sub: string | null } {
  const { open, ask } = o
  if (!o.funded) return { words: 'There’s no USDC for it to trade with.', sub: null }
  if (ask) return { words: `It wants to ${ask.side === 'long' ? 'buy' : 'short'} ${ask.symbol}.`, sub: `${begin(firstOf(ask.why))}.` }
  if (open.length > 1) return { words: `It has ${open.length} trades open.`, sub: null }
  if (open.length) return { words: `It ${did(open[0])} ${open[0].symbol} at ${priceWords(open[0].entry)}${open[0].stop != null ? `, with its stop at ${priceWords(open[0].stop)}` : ''}.`, sub: open[0].why ? `${begin(firstOf(open[0].why))}.` : null }
  if (o.stopped) return { words: 'Its day has ended at its loss limit.', sub: 'It trades again at 00:00 UTC.' }
  const goes = o.strategy ? sayOf('entry', o.strategy).join('') : null
  return { words: goes ?? 'It waits for a trade that fits your rules.', sub: o.asks ? 'Nothing fits yet. It asks you when one does.' : 'Nothing fits yet.' }
}

/** What it may do with your money, short enough to stand over the button. */
export type May = {
  /** Its size a trade; null when only your own limits apply. */
  tradeUsd: number | null
  lev: number
  /** What one of its trades may lose at its stop, by your own limits; null when nobody has read an account. */
  riskUsd: number | null
  dayUsd: number
}
const dollars = (x: number) => `$${Number.isInteger(x) ? x.toLocaleString('en-US') : x.toFixed(2)}`
/** What a full-size trade loses at a stop 1% away, the closest most have, with the fees both ways and the slippage it allows. */
const atOnePercent = (size: number) => size * (0.01 + OPEN_SLIP + 2 * TAKER_FEE)
/** On a small account your own limit bites before its size does, and that's the number that counts. */
const byRisk = (m: May) => m.riskUsd != null && (m.tradeUsd == null || m.riskUsd < atOnePercent(m.tradeUsd * m.lev))
/** `start`: it hasn't earned a bigger size yet. */
export function termsOf(m: May, start: boolean): string[] {
  const size = byRisk(m) ? `Risks ${dollars(m.riskUsd!)} a trade` : m.tradeUsd != null ? `${dollars(m.tradeUsd)} a trade${start ? ' to start' : ''}` : 'Your size a trade'
  return [size, `${m.lev}× at most`, `Its day ends at −${dollars(m.dayUsd)}`]
}
/** Where its size comes from, for a tap on it: what it has done with your money, and what earns the next one (lib/live/earned.ts). */
export function sizeWhy(m: May, size: SizeView): string | null {
  if (byRisk(m)) return 'Your own limit comes first: a share of your balance at its stop. It’s in your account.'
  // It has just changed: that, then what's next.
  return [size.run === 0 ? size.words.last : null, size.words.next].filter(Boolean).join(' ') || size.words.last
}

/** Which way they went, where that says something. */
export function sidesOf(ts: { side: Side; pnl: number }[]): { words: string; pnl: number | null }[] {
  const [long, short] = (['long', 'short'] as const).map(k => ts.filter(t => t.side === k))
  const made = (l: { pnl: number }[]) => Math.round(l.reduce((s, t) => s + t.pnl, 0) * 100) / 100
  if (long.length && short.length)
    return [
      { words: count(long.length, 'long'), pnl: made(long) },
      { words: count(short.length, 'short'), pnl: made(short) },
    ]
  return ts.length > 1 ? [{ words: long.length ? 'all longs' : 'all shorts', pnl: null }] : []
}
