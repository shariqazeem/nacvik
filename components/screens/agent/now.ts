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

/** `odds`: how often luck does as well, as it stands in one of the two lines: a tap on it opens what that means. */
export type Lead = { words: string; sub: string | null; odds?: string }

export const odds = (pot: number) => `1 time in ${Math.floor(pot).toLocaleString('en-US')}`
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

/** What it made on the ones it won and lost on the others: why 23 of 41 can be good. */
export const each = (s: Pick<Sum, 'won' | 'lost' | 'win' | 'loss'>) => (s.won && s.lost ? `${s.won} won ${usd(s.win)} each, ${s.lost} lost ${usd(s.loss)} each` : null)

/** What luck has to do with it, in one sentence. */
export const luckWords = (pot: number) => `If every trade were a coin flip, at most 1 agent in ${Math.floor(pot).toLocaleString('en-US')} would get this far.`

/**
 * Before it has rules: what it does meanwhile, and how many more trades of yours it needs. `shown`: it practises what you
 * showed it, with practice money. Those trades aren't the ones it writes rules from.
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

/** What its practice does at this moment: the trades it has open, what keeps it from the next one, or what it waits for. Null when nobody can say. */
export function doingNow(o: { open: { symbol: string; side: Side; entry: number; pnl: number }[]; held: string | null; near: string | null }): string | null {
  const [p, ...more] = o.open
  if (!p) return o.held ?? o.near
  const so = `${usd(o.open.reduce((s, x) => s + x.pnl, 0), { sign: true })} so far`
  return !more.length ? `It ${did(p)} ${p.symbol} at ${priceWords(p.entry)}, ${so}.` : more.length === 1 ? `It’s in ${p.symbol} and ${more[0].symbol}, ${so}.` : `It has ${o.open.length} practice trades open, ${so}.`
}

/** Why it can't use your money yet, in the one line under what it's doing. */
function notYet(r: Readiness): Pick<Lead, 'sub' | 'odds'> {
  const { past, luck, practice } = r
  const no = (why: string) => ({ sub: `It can’t use your money yet: ${why}.` })
  if (past != null && past.trades >= PAST_TO_JUDGE && past.pnl < 0) return no(`its rules lost ${usd(-past.pnl)} on the last ${past.days} days`)
  if (luck.liquidated) return no('leverage closed out one of its practice trades')
  if (!practice.n) return { sub: 'It practises this from now on. It can use your money once its results beat luck.' }
  if (luck.pot < 2) return { sub: 'Its results don’t beat luck yet. Once they do, it can use your money.' }
  if (luck.pot < LUCK_ODDS) return { sub: `Luck does as well ${odds(luck.pot)}. It can use your money at 1 in ${LUCK_ODDS}.`, odds: odds(luck.pot) }
  if (practice.n < PRACTICE_TO_READY) return { sub: `It can use your money after ${count(PRACTICE_TO_READY - practice.n, 'more practice trade')} at the soonest.` }
  return no(r.checks.find(c => c.key === 'past')?.sv === 'couldn’t test' ? 'it couldn’t try its rules on the last 30 days' : 'it’s trying its rules on the last 30 days')
}

/** Learning, with a setup to practise: what it does right now, how it does against luck, and when it could use your money. `wasReady`: when it last said it was, in seconds. */
export function aboutLearning(o: { r: Readiness; given: boolean; pausedUntil: number | null; wasReady: number | null; /** What it does right now (`doingNow`). */ doing?: string | null }): Lead {
  const { r, given } = o
  if (o.doing) return { words: o.doing, ...(o.pausedUntil ? { sub: 'It opens no more today: its share of Claude is used up.' } : notYet(r)) }
  const { pot } = r.luck
  const no = holds(r, given)
  const paused = o.pausedUntil ? 'It practises again at 00:00 UTC. Today’s share of Claude is used up.' : null
  const was = o.wasReady ? `It was ready on ${day(o.wasReady)}.` : null
  if (pot >= LUCK_ODDS && no) return { words: no.words, sub: paused ?? was ?? no.sub }
  // Past prices already say no: that's said whatever else is open, under how its practice does.
  const also = no && r.past != null && no.words.startsWith('Its rules lost') ? no.words : r.luck.liquidated ? no!.words : null
  const sub = paused ?? also ?? was
  if (!r.practice.n) return { words: 'It practises this from now on.', sub: sub ?? 'Practice money, live prices. It can use yours once its results beat luck.' }
  if (pot < 2) return { words: 'No better than luck yet.', sub: sub ?? `It can use your money once luck does as well only 1 time in ${LUCK_ODDS}.` }
  return sub ? { words: 'Its results could still be luck.', sub } : { words: 'Its results could still be luck.', odds: odds(pot), sub: `Luck does as well ${odds(pot)}. It can use your money at 1 in ${LUCK_ODDS}.` }
}

export const aboutReady = (o: { pot: number }): Lead => ({ words: 'Its results beat luck.', odds: odds(o.pot), sub: `Luck does as well only ${odds(o.pot)}.` })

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
export function aboutTrading(o: { open: Its[]; ask: { symbol: string; side: Side; why: string } | null; funded: boolean; stopped: boolean; strategy: Strategy | null; asks: boolean; /** What it waits for on the pair that's nearest. */ near?: string | null }): { words: string; sub: string | null } {
  const { open, ask } = o
  if (!o.funded) return { words: 'There’s no USDC for it to trade with.', sub: null }
  if (ask) return { words: `It wants to ${ask.side === 'long' ? 'buy' : 'short'} ${ask.symbol}.`, sub: `${begin(firstOf(ask.why))}.` }
  if (open.length > 1) return { words: `It has ${open.length} trades open.`, sub: null }
  if (open.length) return { words: `It ${did(open[0])} ${open[0].symbol} at ${priceWords(open[0].entry)}${open[0].stop != null ? `, with its stop at ${priceWords(open[0].stop)}` : ''}.`, sub: open[0].why ? `${begin(firstOf(open[0].why))}.` : null }
  if (o.stopped) return { words: 'Its day has ended at its loss limit.', sub: 'It trades again at 00:00 UTC.' }
  if (o.near) return { words: o.near, sub: o.asks ? 'It asks you before it goes in.' : null }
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
