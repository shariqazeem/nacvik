import type { OnChart } from '@/components/stage/chart'
import type { PastRun } from '@/lib/agent/backtest'
import { PAST_TO_JUDGE, PRACTICE_TO_READY } from '@/lib/agent/readiness'
import { MIN_TRADES } from '@/lib/agent/least'
import type { STATES } from '@/lib/agent/ready'
import { aloneOf, chartBy, onlyIts, type ChartKey } from '@/lib/agent/chartsetup'
import { SETUPS, setupBy, tradesOf, type SetupKey, type SetupTrade, type SetupView } from '@/lib/agent/setups'
import { andList, usd } from '@/lib/client/format'
import { monthOf } from '../after/month'
import { count, fewWords } from '../past/words'

/**
 * The setups your agent can trade: the ones it comes with, one from an indicator on your chart, your own words, your own
 * trades, and one somebody passed on to you. What each is called, what it says of itself, what it did on the last 30 days, and what pressing the button does.
 * Facts only: nothing here is sorted or picked by its result. Pure.
 */

export type Key = SetupKey | 'words' | 'trades' | 'theirs'

/** What one did there, in the one shape they all have here. */
export type Did = Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'days' | 'markets' | 'marginUsd' | 'leverage' | 'held'> & { list: SetupTrade[] }
/** Where its result stands: here, being worked out, not to be had just now, or there's nothing to try yet. */
export type Stands = 'here' | 'trying' | 'failed' | 'none'

export type Choice = {
  key: Key
  name: string
  /** On one from a chart, what has to agree with it: "EMA 21/50". */
  plus?: string
  /** All of it, as it was said. */
  words: string
  /** Shorter, for a phone with little room. */
  says: string
  did: Did | null
  stands: Stands
  /** In place of a result: how many of the trades it needs are there. */
  note: string | null
  /** Your agent goes by it now, with practice money or with yours. */
  on: boolean
}

/** One of yours, and how far its result is. */
type Tried = { did: Did | null; stands: Stands }
export type Yours = {
  /** What your agent goes by now, or null while it has only the basics. */
  on: Key | null
  /** The last test of that one, with your own rules laid over it. Null where nobody has read it. */
  now: Tried | null
  /** What you typed last, when it isn't word for word one of the setups. */
  words: (Tried & { text: string }) | null
  /** The strategy from your trades. `says`: what it says of itself, once it's written. */
  trades: Tried & { have: number; held: boolean; reading: boolean; says: string | null }
  theirs: (Tried & { name: string; says: string | null }) | null
}
/** One from an indicator on a chart: the one you came here with, or the one it goes by. */
export type FromChart = { key: ChartKey; view: SetupView | null; stands: Stands }
/** The part of a key that says it's one of those. */
export const chartKeyOf = (key: string | null | undefined): ChartKey | null => (chartBy(key) ? (key as ChartKey) : null)
/** One from a chart comes on the pair it's from, and on any pair. What you tapped is about the first. When others on the chart have to agree, its signal without them stands between the two. */
export const waysOf = (key: ChartKey | null): ChartKey[] => (key ? [onlyIts(key, true), ...(chartBy(key)!.with ? [onlyIts(aloneOf(key), true)] : []), onlyIts(key, false)] : [])
/** Where one from a chart is traded. Null for the others: their words say it. */
export const whereOf = (key: string): string | null => ((s: ReturnType<typeof chartBy>) => (s ? (s.only ? s.on : 'any pair') : null))(chartBy(key))

export const NOBODYS: Yours = { on: null, now: null, words: null, trades: { did: null, stands: 'none', have: 0, held: false, reading: false, says: null }, theirs: null }

const NOTHING = { did: null, stands: 'none' } as const
const TYPE = { words: 'Say it the way you’d tell a friend: when to go in, your stop, your take profit. It reads that back as rules and shows you their last 30 days.', says: 'Say it the way you’d tell a friend.' }
const LEARN = { words: 'After five real trades your agent writes a setup from them: how you go in, your size, your stop. It makes a rule against what loses, once that’s more than luck.', says: 'After five trades it writes your setup.' }

/** What one is called, wherever a page names it. */
const MINE = { trades: 'From your trades', words: 'Your own words' } as const

/** All of them, in the order they stand in: the one from your chart, yours once they say something, then the ones it comes with. */
export function choicesOf(setups: SetupView[] | undefined, failed: boolean, o: Yours, charts: FromChart[] = []): Choice[] {
  /** The one it goes by was tried with your own rules over it: that's the result that counts for you. */
  const tried = (key: Key, t: Tried): Pick<Choice, 'did' | 'stands' | 'on'> => ({ ...(o.on === key && o.now?.did ? o.now : t), on: o.on === key })
  const comes = (s: Pick<Choice, 'key' | 'name' | 'plus' | 'words' | 'says'>, v: SetupView | null | undefined, stands: Stands): Choice => ({
    ...{ key: s.key, name: s.name, ...(s.plus && { plus: s.plus }), words: s.words, says: s.says, note: null },
    ...tried(s.key, v?.run ? { did: { ...v.run, list: tradesOf(v.run) }, stands: 'here' } : { did: null, stands }),
  })
  const its = SETUPS.map(s => comes(s, setups?.find(x => x.key === s.key), failed ? 'failed' : 'trying'))
  const chart = charts.map(c => comes(setupBy(c.key)!, c.view, c.stands))
  const { trades, words, theirs } = o
  const learned = trades.have >= MIN_TRADES && (o.on === 'trades' || trades.says != null || trades.stands !== 'none')
  const fromTrades: Choice = learned
    ? { key: 'trades', name: MINE.trades, words: trades.says ?? 'How you trade: where you go in, your size, your stop. It makes a rule against what loses, once that’s more than luck.', says: trades.says ?? 'How you trade.', note: null, ...tried('trades', trades) }
    : { key: 'trades', name: MINE.trades, ...(trades.reading ? { words: 'It’s reading your past trades.', says: 'It’s reading your past trades.' } : trades.held ? { words: 'It learns when your trade closes.', says: 'It learns when your trade closes.' } : LEARN), note: `${Math.min(trades.have, MIN_TRADES)} of ${MIN_TRADES}`, ...NOTHING, on: false }
  const typed: Choice = words
    ? { key: 'words', name: MINE.words, words: `“${words.text}”`, says: `“${words.text}”`, note: null, ...tried('words', words) }
    : { key: 'words', name: MINE.words, ...TYPE, note: null, ...NOTHING, on: false }
  const passed: Choice[] = theirs ? [{ key: 'theirs', name: `${theirs.name}’s`, words: theirs.says ?? `What ${theirs.name} trades by.`, says: theirs.says ?? `What ${theirs.name} trades by.`, note: null, ...tried('theirs', theirs) }] : []
  return [...chart, ...(learned ? [fromTrades] : []), ...(words ? [typed] : []), ...passed, ...its, ...(words ? [] : [typed]), ...(learned ? [] : [fromTrades])]
}

/** The one the page opens on: what its address says, what your agent goes by, or the first. */
export const choiceOf = (all: Choice[], asked: string | null): Choice => all.find(c => c.key === asked) ?? all.find(c => c.on) ?? all[0]

/** What your agent goes by now, from what the server says of it. Null while it has only the basics. */
export const keyOf = (o: { whose: 'trades' | 'words' | 'theirs' | 'basics'; setup?: SetupKey | null }): Key | null => (o.whose === 'basics' ? null : o.whose === 'words' ? (o.setup ?? 'words') : o.whose)
export const nameOf = (key: Key | null, from?: string | null): string => (key == null ? 'The basics' : key === 'theirs' ? `${from ?? 'Someone'}’s` : key === 'trades' || key === 'words' ? MINE[key] : setupBy(key)!.name)
/** By the ring: where it stands, and on what. */
export function doingOf(its: (typeof STATES)[number], key: Key | null, from?: string | null): string {
  if (key == null) return 'Pick how it trades'
  const what = key === 'trades' ? 'your own setup' : key === 'words' ? 'your own words' : key === 'theirs' ? `${from ?? 'someone'}’s setup` : setupBy(key)!.name
  return `${its === 'Trading' ? 'Trades' : its === 'Ready' ? 'Ready on' : 'Practises'} ${what}`
}

// ---- the picture ----

/** Its trades on one market, oldest first, as the chart draws them. */
export const drawnOn = (d: Did | null, symbol: string): OnChart[] => (d ? monthOf({ list: d.list.filter(t => t.symbol === symbol) }) : [])

/** The market it's shown on: the one you tapped, the one you're on, SOL, or where it traded most. One with nothing to see only when you tapped it. */
export function marketOf(d: Did | null, tapped: string | null, on: string): string {
  if (!d?.markets.length) return tapped ?? on
  if (tapped && d.markets.includes(tapped)) return tapped
  const n = (s: string) => d.list.filter(t => t.symbol === s).length
  const seen = [on, 'SOL'].find(s => d.markets.includes(s) && n(s) > 0)
  return seen ?? [...d.markets].sort((a, b) => n(b) - n(a))[0]
}

const cash = (x: number) => usd(x).replace(/\.00$/, '')
const cents = (x: number) => Math.round(x * 100) / 100

/** What the picture is, for whoever sees it for the first time. */
export function captionOf(c: Pick<Choice, 'did' | 'stands'>, symbol: string): string {
  const { did } = c
  if (!did) return c.stands === 'trying' ? 'Working out the trades it would have made.' : c.stands === 'failed' ? 'Its last 30 days didn’t load. Trying again.' : ''
  if (!did.trades) return `It found no trade like these on ${andList(did.markets)} in the last ${did.days} days.${did.held ? ` ${did.held}` : ''}`
  const here = did.list.filter(t => t.symbol === symbol)
  if (!here.length) return `It found no trade like these on ${symbol}.`
  // On one pair it's what stands beside its name already.
  if (did.markets.length === 1) return here.length === 1 ? `The thread is its one trade on ${symbol}.` : `Every thread is one of its ${here.length} trades on ${symbol}.`
  const made = usd(cents(here.reduce((s, t) => s + (t.pnl ?? 0), 0)), { sign: true })
  return here.length === 1 ? `The thread is its one trade on ${symbol}, ${made}.` : `Every thread is one of its ${here.length} trades on ${symbol}, ${made} together.`
}

/** On a phone the picture's words stand under it, after what it came to: how much of that is on this market. */
export function hereOf(d: Did | null, symbol: string): string | null {
  if (!d?.trades) return null
  const here = d.list.filter(t => t.symbol === symbol)
  return here.length === d.trades ? null : here.length ? `${here.length} of them on ${symbol}, ${usd(cents(here.reduce((s, t) => s + (t.pnl ?? 0), 0)), { sign: true })}.` : `None on ${symbol}.`
}

/** What it came to, in one line. Null while there's nothing to say. `said`: that it's after fees stands beside its name already. */
export const factsOf = (d: Did | null, said = false) => (d?.trades ? `${count(d.trades, 'trade')} of ${cash(d.marginUsd)} at ${d.leverage}×, ${d.wins} won${said ? '' : ', after fees'}.${fewWords(d.trades) ? ` ${fewWords(d.trades)}` : ''}` : null)
/** Beside its name: over what. */
export const whenOf = (c: Pick<Choice, 'did' | 'stands'>) => (c.did ? (c.did.trades ? `${c.did.days} days` : `no trades in ${c.did.days} days`) : c.stands === 'trying' ? 'the last 30 days, in a moment' : null)

// ---- the button ----

export type Act =
  | { does: 'connect'; under: string }
  | { does: 'go'; to: string; words: string }
  /** `sure`: it takes something away from you, so it's asked once more first. */
  | { does: 'give'; under: string; sure: string | null }

/** Too many of its trades lost: with these 30 days it could never use your money (lib/agent/readiness.ts). */
export const loses = (d: Did | null) => d != null && d.trades >= PAST_TO_JUDGE && d.pnl < 0
/** How long the practice it needs takes, at the pace of those 30 days. Null without one. */
export const paceOf = (d: Did | null): string | null => {
  if (!d?.trades) return null
  const days = Math.max(1, Math.ceil((PRACTICE_TO_READY * d.days) / d.trades))
  return days > 90 ? 'for months: it trades rarely' : `${count(days, 'day')} or more`
}

type Now = {
  /** A wallet is signed in. */
  account: boolean
  its: (typeof STATES)[number]
  /** Its live test is under way. */
  testing: boolean
  /** Your real trades so far. */
  closed: number
  /** The practice trades behind what it goes by now: with another setup they count for nothing. */
  practised: number
}
export function actOf(c: Choice, o: Now): Act {
  if (c.on) return { does: 'go', to: '/agent', words: 'See how it’s doing' }
  if (c.key === 'words' && c.stands === 'none') return { does: 'go', to: '/agent/words', words: 'Type your setup' }
  if (c.key === 'trades' && c.stands === 'none') return { does: 'go', to: '/trade', words: o.closed ? 'Trade' : 'Make your first trade' }
  const pace = paceOf(c.did)
  if (!o.account) return { does: 'connect', under: pace && !loses(c.did) ? `Then it practises this, ${pace}` : 'Then your agent practises this' }
  if (o.its === 'Trading') return { does: 'give', under: 'It stops trading your money until it’s ready on this', sure: 'Practise this, and stop trading' }
  if (o.testing) return { does: 'give', under: 'Its live test ends', sure: 'Practise this, and end the test' }
  if (o.its === 'Ready') return { does: 'give', under: 'It’s ready on another one. On this it starts again', sure: 'Practise this, and start again' }
  if (loses(c.did)) return { does: 'give', under: 'Practice money only, while it’s a loss', sure: null }
  return { does: 'give', under: o.practised ? `Its practice starts again, after ${count(o.practised, 'trade')}` : pace ? `Practice money first, ${pace}` : 'With practice money, on live prices', sure: null }
}
