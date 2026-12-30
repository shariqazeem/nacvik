import { priceWords } from '@/components/stage/chart'
import { decide, waitsFor } from '@/lib/agent/decide'
import type { Strategy } from '@/lib/agent/learn'
import type { MarketRead } from '@/lib/agent/market-read'
import type { Ready } from '@/lib/agent/ready'
import { MIN_TRADES, PRACTICE_TO_READY, type Readiness } from '@/lib/agent/readiness'
import type { Answer, AnswerResult, CoachRule, Proposal } from '@/lib/client/agent'
import { agoWords, sentences } from '@/lib/client/format'
import type { TypedOn } from '@/lib/client/alerts'
import { sameMarket, wordsUrl } from '@/lib/alertplace'
import type { News } from '@/lib/client/newsof'
import type { Check } from '@/lib/course/check'
import { ruleWords } from '@/lib/course/rules'
import type { Side } from '@/lib/practice/math'

/**
 * What stands beside the ring: a few words and why, one thing at a time. Everything here comes from your trades, your
 * rules, or what the market did; when there's nothing of that kind to say, it says less. Pure.
 */

export type Line = {
  title: string
  why?: string
  /** What something made, in its colour, before the reason. */
  made?: number
  /** The rest of the reason, for a laptop only. */
  more?: string
  /** The rule of yours its question keeps: whose it is, which leads to it, and what it says. */
  rule?: { words: string; text: string; href: string }
  /** A small line of its own: the time a question has left. */
  left?: string
  /** It asks about the market you're on, and on a phone the chart starts under all of it. 'said': you've said yes, so what you decided by keeps its place, unseen, and nothing moves under your finger. */
  asks?: 'now' | 'said'
  /** On a phone the chart starts under it, for another reason: it says what you're putting there. */
  room?: boolean
  /** Where it leads, when that isn't your agent's page. `market`: another market, which opens on the chart that's there. */
  href?: string
  market?: string
  /** It's something that happened: a tap on it means you've seen it. */
  news?: boolean
  /** One of your own trades like this order, to watch; or what it asks about somewhere else. */
  watch?: { href: string; words: string; market?: string }
  /** The rule that putting the order away would keep. */
  wait?: string
  /** It's about what you're doing right now, and leads nowhere. */
  still?: boolean
}

/** What it says back to an answer of yours. `id`: about a question that still stands; null once it's settled. */
export type Said = { id: number | null; why: string; more?: string }

/** A sentence as part of a line: no full stop, and a capital where it now begins. */
const plain = (s: string) => s.trim().replace(/\.$/, '')
const begin = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Only the first sentence of a reason. A dot inside a number ends nothing. */
const firstOf = (s: string) => plain(sentences(s)[0] ?? '')
/** The rest of it, unless it speaks of itself: beside "It wants to" that would be two voices. */
const restOf = (s: string) => {
  const rest = plain(sentences(s).slice(1).join(' '))
  return /\b(I|I’\w+|my|me)\b/i.test(rest) ? '' : rest
}
export { agoWords }

type Asked = Pick<Proposal, 'side' | 'symbol' | 'marketId' | 'expiresAt'>
const wants = (p: Pick<Proposal, 'side' | 'symbol'>) => `It wants to ${p.side === 'long' ? 'buy' : 'short'} ${p.symbol}`
const placeOf = (p: Pick<Proposal, 'marketId'>) => ({ href: `/trade?m=${encodeURIComponent(p.marketId)}`, market: p.marketId })

/** The time a question has left, by the second in its last minute. `others`: the markets of the ones that wait after it. */
function leftOf(expiresAt: number, now: number, others: string[] = []): string {
  const s = Math.ceil(expiresAt - now)
  const left = s > 60 ? `${Math.ceil(s / 60)} min left` : s > 0 ? `${s} s left` : 'It’s over'
  return !others.length ? left : `${left}. ${others.length > 2 ? `${others.length} more wait` : `${others.join(' and ')} ${others.length > 1 ? 'wait' : 'waits'} too`}`
}

/** What it asks about another market, with the time it has left. */
export function aboutElsewhere(p: Asked, now: number, others?: string[]): Line {
  return { title: wants(p), why: 'On another market', left: leftOf(p.expiresAt, now, others), ...placeOf(p) }
}
/** The same in one line, while you look at a trade that's over. It comes before anything that can wait. */
export const askWaits = (p: Asked, now: number) => ({ words: `${wants(p)}, ${leftOf(p.expiresAt, now)}`, ...placeOf(p) })

/** A notice brought you here: a strategy you typed came up on this market. It leads to your words, and to what they did on the last 30 days. Null when it hasn't come up here. */
export function aboutCame(a: TypedOn | null, symbol: string, now: number): Line | null {
  const its = a?.came.find(c => sameMarket(c.on, symbol))
  return its ? { title: 'Your setup came up', why: `Going ${its.side} by your rules, ${agoWords(its.at, now)}`, href: wordsUrl(a!.key) } : null
}

/** With nothing else going on: what it said to your last answer, what's new since you were here, or what comes next. */
export function aboutNow(o: { ready: Ready; readiness: Readiness | null; news: News | null; said?: Said | null; stranger: boolean; /** Your account or your trades haven't come, and still may in a moment: it says something once, when both have. */ wait?: boolean; /** Your trades and what it made of them haven't come: they may be none, or hundreds. */ unread?: boolean; /** Your past ones are being read, for the first time: nobody knows how many there are. */ reading?: boolean; /** Its own day has ended, or there's no USDC in your account: then it doesn't trade, whatever it's set to. */ ended?: boolean; empty?: boolean; /** Its practice trade on this very market, and what it makes now. */ practice?: { side: Side; symbol: string; pnl: number } | null; /** What it waits for on this market (lib/agent/nearest.ts). `soon`: that's still being worked out, and until then it says nothing. */ waits?: string | null; soon?: boolean; /** Where it would take over what's on your chart, when that's something it can trade. */ offers?: string | null; address: (t: { by: 'you' | 'agent'; id: number }) => string }): Line {
  const { ready: r, news, offers } = o
  /** With nothing on, an indicator on the chart is the shortest way to give it something. */
  const offer = offers ? { why: 'It can trade this setup for you', href: offers } : null
  if (o.said && o.said.id == null) return { title: r.mode, why: o.said.why, more: o.said.more }
  if (o.wait) return { title: 'Your agent' }
  if (o.stranger && r.state !== 'trading') return { title: 'Your agent', ...(offer ?? { why: 'Pick how it trades' }) }
  if (o.practice) return { title: `It ${o.practice.side === 'long' ? 'bought' : 'shorted'} ${o.practice.symbol}`, made: o.practice.pnl, why: 'in practice money' }
  if (news?.kind === 'closed') return { title: r.mode, why: news.words, href: o.address({ by: news.by, id: news.trade.id }), news: true }
  if (news?.kind === 'practised') return { title: r.mode, why: news.words }
  if (r.state === 'trading') return { title: r.mode, why: o.empty ? 'There’s no USDC for it to trade with' : o.ended ? 'Its day ended at its loss limit. It trades again at 00:00 UTC' : (o.waits ?? (r.asks ? 'It asks you before each trade' : 'It trades on its own')) }
  if (o.unread) return { title: 'Your agent' }
  if (r.state === 'ready') return { title: r.mode, why: 'Its practice beat luck' }
  if (o.waits) return { title: r.mode, why: o.waits }
  if (o.soon) return { title: r.mode }
  const open = o.readiness?.checks.find(c => !c.ok)?.key
  if (open === 'practised') return { title: r.mode, why: `${Math.min(o.readiness!.practice.n, PRACTICE_TO_READY)} of ${PRACTICE_TO_READY} practice trades` }
  if (open === 'holds') return { title: r.mode, why: 'Practising until it beats luck' }
  if (open === 'past') return { title: r.mode, why: 'Trying your rules on past prices' }
  if (o.reading) return { title: r.mode, why: 'Reading your past trades' }
  if (offer && open === 'learned' && !o.readiness!.yours) return { title: r.mode, ...offer }
  const need = Math.max(1, MIN_TRADES - (o.readiness?.yours ?? 0))
  return { title: r.mode, why: need === 1 ? 'One more trade and it writes your rules' : `${need} more trades and it writes your rules` }
}

/** What your own trades say about the order you're setting up; then a rule you made; then what its rules say. */
export function aboutOrder(o: { side: Side; symbol: string; check: Check | null; lastLoss: number | null; strategy: Strategy | null; read: MarketRead | null; /** Its practice trade on this market. */ practice?: { side: Side; pnl: number } | null; address: (id: number) => string }): Line {
  const { side, symbol, check: c, strategy: s, read: r } = o
  const long = side === 'long'
  if (c && (c.like || c.rule || (c.kind === 'after-loss' && o.lastLoss != null))) {
    const title: Record<Check['kind'], string> = {
      'after-loss': 'Right after a loss',
      chase: `${symbol} just ${long ? 'ran' : 'fell'}`,
      trend: 'Against the trend',
      leverage: 'More leverage than usual',
      stop: 'A wide stop',
      target: 'Your rule',
      fees: 'Your rule',
      level: 'Your rule',
    }
    const why = c.like ? plain(sentences(c.line).find(x => /^Your (one|\d+) trades?/.test(x)) ?? '') : c.rule ? plain(c.rule.text) : `Your last trade lost $${o.lastLoss!.toFixed(2)}`
    if (why) return { title: title[c.kind], why, watch: c.watch && c.like ? { href: o.address(c.watch.id), words: c.like.n > 1 ? 'Watch one' : 'Watch it' } : undefined, wait: c.key }
  }
  // It has gone in itself: that says more than what its rules make of the market a while later.
  if (o.practice) return o.practice.side === side ? { title: 'It’s in too', made: o.practice.pnl, why: 'in practice money' } : { title: `It’s ${o.practice.side} here`, made: o.practice.pnl, why: 'in practice money' }
  if (!s) return { title: 'Your agent', why: 'It learns from this one' }
  if (!r) return { title: 'Your agent', why: 'It’s reading the chart' }
  const no = waitsFor(s, r, side, symbol)
  return no ? { title: 'It would wait', why: begin(no) } : { title: 'Your rules say yes', why: saysYes(s, r, side) }
}

/** What just happened that its rules wait for, in a few words. `decide` says the same in full. */
function saysYes(s: Strategy, r: MarketRead, side: Side): string {
  const long = side === 'long'
  const level = long ? r.support : r.resistance
  if (s.entry === 'own') return firstOf(decide({ ...s, sides: [side] }, r)?.why ?? '')
  if (s.entry === 'breakout') return r.last ? `Price closed at ${priceWords(r.last.c)}, ${long ? 'over its high' : 'under its low'}` : ''
  if (s.entry === 'reversal') return `RSI turned ${long ? 'up' : 'down'}`
  if (s.entry === 'trend' && (long ? r.heldPullbackUp : r.heldPullbackDown)) return long ? 'The trend is up, and the dip held' : 'The trend is down, and the bounce turned'
  return level ? `Price came to ${priceWords(level)} and turned` : firstOf(decide(s, r)?.why ?? '')
}

/** While your trade is open. */
export function aboutOpen(its: { pnl: number; real: boolean } | null): Line {
  return its ? { title: 'It’s in too', made: its.pnl, why: its.real ? 'on its own trade' : 'on its practice trade' } : { title: 'It’s watching', why: 'It learns when this closes' }
}

/** Its own trade, with your money in it. `why` is its reason, in its own words. `asks`: it wants another one meanwhile. */
export function aboutIts(t: { side: Side; symbol: string; entry: number; ago: string | null; why: string | null; asks?: Asked | null }): Line {
  return { title: `It ${t.side === 'long' ? 'bought' : 'shorted'} ${t.symbol}`, why: `At ${priceWords(t.entry)}${t.ago ? `, ${t.ago}` : ''}`, more: t.why ? plain(t.why) : undefined, watch: t.asks ? { words: wants(t.asks), ...placeOf(t.asks) } : undefined }
}

/**
 * The rule of yours a question keeps. The server says it in one sentence, "Your rule, from trade 3: go in at a level price
 * has respected.": where it's from leads to the rule, and the rest is what it says.
 */
function ruleOf(said: string | null | undefined, rules: Pick<CoachRule, 'key' | 'text' | 'source' | 'fromTrade'>[]): Line['rule'] {
  const [, from, text] = said?.match(/^Your rule, (from .+?): (.+)$/) ?? []
  if (!from) return undefined
  // One it found in your trades is among its own; one you made has a place of its own on that page.
  const yours = rules.find(r => r.source !== 'trades' && ruleWords(r) === said)
  return { words: from === 'from you' ? 'Your own rule' : from === 'from your trades' ? 'A rule from your trades' : `Your rule ${from}`, text: plain(text), href: yours ? `/agent/rules?rule=own-${encodeURIComponent(yours.key)}` : '/agent/rules' }
}

/** Its question. After a correction of yours, what it made of it stands where its reason was. */
export function aboutAsk(
  p: Pick<Proposal, 'id' | 'side' | 'symbol' | 'why' | 'expiresAt'> & Partial<Pick<Proposal, 'was' | 'marginUsd' | 'leverage' | 'rule'>>,
  now: number,
  o: { said?: Said | null; others?: string[]; rules?: Parameters<typeof ruleOf>[1]; /** You've said yes, and it's on its way: there's nothing left to decide by. */ going?: boolean } = {},
): Line {
  // You corrected it before this page was opened: what it had asked for is still said.
  const { was } = p
  const had = !was ? null : was.marginUsd !== p.marginUsd ? `It had asked for $${was.marginUsd}` : was.leverage !== p.leverage ? `It had asked for ${was.leverage}×` : null
  const of = o.said && o.said.id === p.id ? { why: o.said.why, more: o.said.more } : { why: firstOf(p.why), more: [had, restOf(p.why)].filter(Boolean).join('. ') || undefined }
  const rule = ruleOf(p.rule, o.rules ?? [])
  // "$12 a trade, from now on" is that rule, just made.
  return { title: wants(p), ...of, rule: rule && of.why.startsWith(rule.text) ? undefined : rule, left: leftOf(p.expiresAt, now, o.others), asks: o.going ? 'said' : 'now' }
}

/** What stands beside the ring after an answer of yours. */
export function backOf(a: Answer, p: Proposal, r: Pick<AnswerResult, 'proposal' | 'rule'>): Said {
  if (a === 'skip') return { id: null, why: `You said no. It won’t ask about ${p.symbol} for an hour` }
  if (a === 'wait-trend') return { id: null, why: 'From now on it only trades with the 1-hour trend' }
  return { id: p.id, why: r.rule ? `${plain(r.rule.text)}, from now on` : 'It’s changed', more: a === 'smaller' ? `It had asked for $${p.marginUsd}` : `It had asked for ${p.leverage}×` }
}
