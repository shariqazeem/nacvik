import { PRACTICE_TO_READY } from '@/lib/agent/readiness'
import type { RealAtPrice, RealOrder } from '@/lib/client/real'
import type { By } from './Strand'
import type { Trade } from './trades'

/** The few words these pages share: whose trade, which way, when, and how it ended. */

/** How an order at a price of yours stands, over its place in the list of trades. */
export const standsAt = (o: Pick<RealAtPrice, 'is'>) => (o.is === 'waiting' ? 'Waiting' : o.is === 'filling' ? 'Filling' : o.is === 'leaving' ? 'Cancelling' : 'On its way')
const STANDS: RealAtPrice['is'][] = ['waiting', 'filling', 'leaving', 'sending', 'unsure']
/** The ones that stand the same beside each other. */
export const byStand = (list: RealAtPrice[]) => [...list].sort((a, b) => STANDS.indexOf(a.is) - STANDS.indexOf(b.is))
/** How several of them stand, in one or two words: "Waiting", "2 waiting". */
export function allStand(list: Pick<RealAtPrice, 'is'>[]) {
  for (const [is, all, some] of [['waiting', 'Waiting', 'waiting'], ['filling', 'Filling', 'filling'], ['leaving', 'Being cancelled', 'being cancelled']] as const) {
    const n = list.filter(o => o.is === is).length
    if (n) return n === list.length ? all : `${n} ${some}`
  }
  return 'On their way'
}

export const sideWords = (symbol: string, side: 'long' | 'short') => `${side === 'long' ? 'Long' : 'Short'} ${symbol}`
/** So few trades that coin flips would often do as well: it's ready after ten of practice for the same reason (lib/agent/readiness.ts). */
export const fewWords = (trades: number): string | null => (trades > 0 && trades < PRACTICE_TO_READY ? 'Too few to tell from luck.' : null)

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * Whose money it was. An example never had any in it, so nothing there says real: not its trades, and not the trader's.
 * What somebody else made before they passed their agent to you was real, and never yours.
 */
export const moneyOf = (by: By, example: boolean) => (by === 'practice' ? 'Practice money' : example ? 'Example money' : by === 'giver' ? 'Their real USDC' : 'Real USDC')
/** The same inside a sentence: "real USDC". */
export const within = (words: string) => (/^[A-Z][A-Z\d]/.test(words) ? words : words[0].toLowerCase() + words.slice(1))

/** Why somebody went in, as they said it on their order (lib/practice/draft.ts), inside a sentence. */
export const BECAUSE: Record<string, string> = { trend: 'with the trend', level: 'at a level', dip: 'on a dip', pump: 'after a run', 'after-loss': 'after a loss', hunch: 'a hunch' }
/** "At a level, against the 1-hour trend." */
export const sentence = (parts: string[]) => (parts.length ? `${parts[0][0].toUpperCase()}${parts.join(', ').slice(1)}.` : null)

/** Yours, unless it says otherwise (./days.ts). */
export type Zone = 'UTC'
/** The day of a moment, counted, as that zone's calendar has it. */
const dayNo = (at: number, zone?: Zone) => {
  const d = new Date(at)
  return (zone ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000
}
/** "Today", "Yesterday", "21 Dec", and with its year only once it's so long ago that you could take it for another one. */
export function dayOf(sec: number, now = Date.now(), zone?: Zone) {
  const ago = dayNo(now, zone) - dayNo(sec * 1000, zone)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  return new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: zone, ...(ago > 300 ? { year: 'numeric' } : {}) })
}
/** The same inside a sentence: "today", "21 Dec". */
export const dayIn = (sec: number, zone?: Zone) => dayOf(sec, undefined, zone).replace(/^[TY]/, x => x.toLowerCase())
export const timeOf = (sec: number, zone?: Zone) => new Date(sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone })

/** How it ended. "It hit its stop", or for yours, "It hit your stop". `theirs`: somebody else's agent and its trader. */
export function ended(t: Pick<Trade, 'by' | 'reason'>, theirs = false) {
  const whose = t.by === 'you' && !theirs ? 'your' : 'its'
  if (t.reason === 'stop') return `It hit ${whose} stop`
  if (t.reason === 'target') return `It hit ${whose} target`
  if (t.reason === 'liquidated') return 'Leverage closed it out'
  if (t.reason === 'rule') return 'Its rule closed it'
  if (t.by === 'giver') return 'They closed it'
  return t.by !== 'you' ? 'It was closed early' : theirs ? 'Its trader closed it' : 'You closed it'
}

/** What came true then, once it's over, behind "Its rule closed it after 4 h": what was true, or what the clock said. Its hours being up is no news there. */
export function leftThen(left: string | null | undefined): string {
  if (!left || / passed$/.test(left)) return ''
  if (left.startsWith('it’s ')) return left.replace('it’s ', ', at ')
  return `: ${left.replace(/\bis\b/g, 'was').replace(/\bisn’t(?= )/g, 'wasn’t').replace(/\bhas\b/g, 'had')}`
}

/** What became of an order that didn't simply go through, in two or three words. One nobody confirmed isn't "not placed". */
export function fate(o: RealOrder) {
  const e = o.error ?? ''
  if (/^Only part/.test(e)) return 'Closed in part'
  if (o.unsure) return 'Not confirmed'
  if (/never filled it/.test(e)) return 'Never filled'
  return o.kind === 'close' ? 'Didn’t close' : 'Not placed'
}
/** Why, in a sentence: a busy exchange says so instead of its raw error, and what `fate` has said isn't said again. */
export function whyNot(o: RealOrder) {
  const e = o.error ?? ''
  return /rate limit|exchange was busy/i.test(e) ? 'The exchange was busy just then.' : e.replace(/^Only part of [^.]*closed\.\s*/, '')
}

/** An address with only what's asked for in it. */
export function address(path: string, asked: Record<string, string | null | undefined>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(asked)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `${path}?${s}` : path
}

/** A line never ends inside "1-hour" or "20-candle", nor between a number and what it counts: "4 trades", "3× leverage", "1% away", "9 EMA", "14:20 UTC". */
export const wholeWords = (s: string) => s.replace(/(\d)-(?=hour|minute|candle)/g, '$1-\u2060').replace(/(\d[\d,.]*[×%]?) (?=[a-z]|[A-Z]{2})/g, '$1\u00a0')
