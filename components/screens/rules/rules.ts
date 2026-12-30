import type { Change } from '@/lib/agent/adapt'
import { saidOf, sure } from '@/lib/agent/chance'
import type { Taken } from '@/lib/agent/change'
import type { Finding, Learned, Rule, Strategy } from '@/lib/agent/learn'
import { AGENT_LIMITS } from '@/lib/agent/limits'
import { about, isChase, LINE_OF, stillTrue, type Key } from '@/lib/agent/lines'
import { percentStop, percentTarget, withEnds } from '@/lib/agent/chartstop'
import { sameStop, sameTarget } from '@/lib/agent/edit'
import { endsOn, goesIn, mostWords, onlyStops, openWords, ownSides, placeWords, timesWords, whenWords, type Own } from '@/lib/agent/own'
import { asSentence } from '@/lib/agent/plain'
import { RANGE_H, RSI_LOW, WAY_CHIP, WAYS, type WayOf } from '@/lib/agent/ways'
import type { CoachRule } from '@/lib/client/agent'
import { andList, usd } from '@/lib/client/format'
import type { PositionView } from '@/lib/views'
import { share } from '../past/rule'
import { count, dayOf, wholeWords } from '../past/words'

/**
 * What your agent trades by, as a few sentences: each one a setting it really has, with the reason for it and your trades
 * it came from. The numbers are the strategy's own; whoever wrote it (Claude, plain arithmetic, you in your own words, or
 * someone who passed theirs on), the sentences are the same, and what the writer said about one stands under it. Pure.
 */

export type { Key }
/** A sentence around its value: "Its stop is ", "1.5%", " away." */
export type Said = readonly [before: string, value: string, after: string]

export type Setting = {
  key: Key
  said: Said
  /** Why, short enough to stand beside it. */
  why: string | null
  /** The whole of it, where there's more to say. */
  more: string | null
  /** Your trades it came from. */
  trades: number[]
  /** You didn't say this one: it's from the basics. */
  filled: boolean
}
/** A rule with no setting of its own: the writer's words, as they stand. */
export type Extra = { key: string; text: string; why: string | null; trades: number[] }

/** Whose rules these are: from your trades, in your own words, or passed on by someone. */
export type Whose = 'trades' | 'words' | 'theirs' | 'basics'

type Numbers = Pick<Strategy, 'sides' | 'entry' | 'withTrendOnly' | 'stopPct' | 'targetPct' | 'leverage' | 'cooldownMin' | 'anyLoss' | 'maxPerDay' | 'maxMove1h' | 'markets' | 'only' | 'rsi' | 'rangeH' | 'own'> & Partial<Pick<Strategy, 'marginPct'>>

// ---- the sentences ----

const waits = (min: number) => (min === 60 ? 'an hour' : min > 60 && min % 60 === 0 ? `${min / 60} hours` : count(min, 'minute'))

/** Your own conditions, each side of them in full: "It goes in when the 9 EMA crosses above the 21 EMA, on the 15-minute chart." */
function ownSaid(own: Own, sides: Numbers['sides']): Said {
  const on = (['long', 'short'] as const).filter(x => sides.includes(x)).flatMap(x => (w => (w ? [[x, w] as const] : []))(whenWords(own, x)))
  if (!on.length) return ['It goes in ', openWords(own), '.']
  if (on.length === 1 || on[0][1] === on[1][1]) return ['It goes in when ', on[0][1], '.']
  return ['It buys when ', on[0][1], `. It shorts when ${on[1][1]}.`]
}

function entrySaid(s: WayOf & Pick<Numbers, 'sides'>): Said {
  const [long, both] = [s.sides[0] === 'long', s.sides.length > 1]
  if (s.entry === 'level') return ['It goes in at ', both ? 'a level that has held' : long ? 'a level price has held' : 'a level price turned down from', '.']
  if (s.entry === 'trend') return both ? ['It goes in ', 'with the trend, after a pause', '.'] : ['It goes in on ', long ? 'a dip in an uptrend' : 'a bounce in a downtrend', '.']
  if (s.entry === 'own') return ownSaid(s.own ?? {}, s.sides)
  if (s.entry === 'breakout') return both ? ['It goes in on ', `a ${s.rangeH ?? RANGE_H}-hour breakout`, '.'] : ['It goes in ', long ? `above the ${s.rangeH ?? RANGE_H}-hour high` : `below the ${s.rangeH ?? RANGE_H}-hour low`, '.']
  const low = s.rsi ?? RSI_LOW
  return ['It goes in when ', both ? `RSI turns at ${low} or ${100 - low}` : long ? `RSI turns up from ${low}` : `RSI turns down from ${100 - low}`, '.']
}

const SAYS: Record<Key, (s: Numbers) => Said> = {
  sides: s => (s.sides.length > 1 ? ['It goes ', 'long and short', '.'] : ['It only goes ', s.sides[0], '.']),
  entry: entrySaid,
  trend: s => (s.withTrendOnly ? ['It goes ', 'only with', ' the 1-hour trend.'] : ['It goes ', 'with or against', ' the 1-hour trend.']),
  stop: s => (s.own?.stop ? ['Its stop is ', placeWords(s.own.stop, s.sides), `. ${mostWords(s.own.stop, s.stopPct)}.`] : ['Its stop is ', share(s.stopPct), ' away.']),
  target: s => (s.own?.target ? ['Its target is ', placeWords(s.own.target, s.sides, 'target'), s.own.target.r ? `, if that’s at least ${timesWords(s.own.target.r)}.` : '.'] : s.own?.stop?.r ? ['Its target is ', timesWords(s.own.stop.r), '.'] : ['Its target is ', share(s.targetPct), ' away.']),
  leverage: s => (s.leverage <= 1 ? ['It uses ', '1×', ', never more.'] : ['It uses ', `${s.leverage}×`, ' at most.']),
  wait: s => [`After a ${onlyStops(s) ? 'stop' : 'loss'} it waits `, waits(s.cooldownMin), '.'],
  where: s => [`${pairsOf(s)}, `, count(s.maxPerDay, 'trade'), ' a day at most.'],
  pairs: s => ['', pairsOf(s), '.'],
  day: s => ['It takes ', count(s.maxPerDay, 'trade'), ' a day at most.'],
  size: s => ['It puts in ', share(s.marginPct ?? 0), ' of the balance a trade.'],
  chase: s => ['It skips a pair that moved ', share(s.maxMove1h), ' in an hour.'],
}
export const sayOf = (key: Key, s: Numbers): Said => {
  const [before, value, after] = SAYS[key](s)
  return [wholeWords(before), wholeWords(value), wholeWords(after)]
}

const pairsOf = (s: Pick<Numbers, 'markets' | 'only'>) => (s.markets.length ? `${andList(s.markets.map(m => m.symbol))} ${s.only ? 'only' : 'first'}` : 'Any pair')

// ---- why, from your own trades ----

/** The findings a setting can come from (lib/agent/learn.ts), what cost you before what paid you. Only where they're more than luck; otherwise it's from how you trade (`likeYours`). */
const FROM: Record<Key, string[]> = {
  sides: ['side'],
  entry: ['at-level', 'against-trend', 'with-trend'],
  trend: ['against-trend', 'with-trend'],
  stop: ['no-stop', 'planned'],
  target: ['gave-back', 'targets'],
  leverage: ['leverage', 'liquidated', 'backed-off'],
  wait: ['revenge', 'because-after-loss'],
  where: ['overtrading', 'market'],
  pairs: ['market'],
  day: ['overtrading'],
  size: [],
  chase: ['chasing', 'because-pump'],
}

const some = (f: Finding) => count(f.trades.length, 'trade')
const made = (f: Finding) => `${f.impact < 0 ? 'lost' : 'made'} ${usd(Math.abs(f.impact))}`
/** One line of it. Anything else says what it found in its own words. */
const SHORT: Record<string, (f: Finding) => string> = {
  // "Your 6 longs lost $9.22. Your 8 shorts made $6.80."
  side: f => f.detail.replace(/^Your (.+)\. Your (.+)\.$/, '$1, $2.'),
  'against-trend': f => `${some(f)} against the trend ${made(f)}.`,
  'with-trend': f => `${some(f)} with the trend ${made(f)}.`,
  'at-level': f => `${some(f)} at a level ${made(f)}.`,
  'no-stop': f => `${some(f)} without one ${made(f)}.`,
  planned: f => `${some(f)} with a stop and a target ${made(f)}.`,
  'gave-back': f => `${some(f)} ${f.trades.length === 1 ? 'was' : 'were'} up, then ${made(f)}.`,
  targets: f => `${some(f)} reached yours and ${made(f)}.`,
  leverage: f => `${some(f)} at 10× or more ${made(f)}.`,
  liquidated: f => `${f.title}: ${usd(Math.abs(f.impact))} gone.`,
  'backed-off': f => `When you lowered it, you ${made(f)}.`,
  revenge: f => `${some(f)} straight after a loss ${made(f)}.`,
  'because-after-loss': f => `${some(f)} straight after a loss ${made(f)}.`,
  overtrading: f => `${some(f)} in one hour ${made(f)}.`,
  market: f => f.detail,
  chasing: f => `${some(f)} after a big move ${made(f)}.`,
  'because-pump': f => `${some(f)} after a big move ${made(f)}.`,
}

const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2
}
/**
 * A setting that's like your own trades, all of them, whatever they made: that's what it learns from you. Only where it's
 * true: one Claude or you moved has another reason.
 */
function likeYours(key: Key, s: Numbers, yours: PositionView[]): Pick<Setting, 'why' | 'trades'> | null {
  /** "13 of your 14 trades went long.", once that's `least` of them. */
  const did = (at: PositionView[], of: PositionView[], what: string, least = 0.5) =>
    at.length > 1 && at.length >= least * of.length ? { why: `${at.length === of.length ? `All ${of.length}` : at.length} of your ${at.length === of.length ? '' : `${of.length} `}trades ${what}.`, trades: at.map(p => p.id) } : null
  if (key === 'stop') {
    const stops = yours.filter(p => p.context?.stopPct != null)
    if (!stops.length || Math.abs(median(stops.map(p => p.context!.stopPct!)) - s.stopPct) > 0.0002) return null
    return { why: 'Your trades had theirs there.', trades: stops.map(p => p.id) }
  }
  if (key === 'leverage') return did(yours.filter(p => Math.round(p.leverage) <= s.leverage), yours, 'did')
  if (key === 'sides') {
    const longs = yours.filter(p => p.side === 'long')
    if (s.sides.length === 1) return did(s.sides[0] === 'long' ? longs : yours.filter(p => p.side === 'short'), yours, `went ${s.sides[0]}`, 0.9)
    return longs.length && longs.length < yours.length ? { why: `You went long ${times(longs.length)} and short ${times(yours.length - longs.length)}.`, trades: [] } : null
  }
  if (key === 'where' || key === 'pairs') return did(yours.filter(p => s.markets.some(m => m.symbol === p.symbol)), yours, `were on ${andList(s.markets.map(m => m.symbol))}`)
  const read = yours.filter(p => p.context?.withTrend != null)
  if (key === 'trend' || (key === 'entry' && s.entry === 'trend')) return did(read.filter(p => p.context!.withTrend === s.withTrendOnly), read, `went ${s.withTrendOnly ? 'with' : 'against'} ${key === 'entry' ? 'the trend' : 'it'}`)
  if (key === 'entry' && s.entry === 'level') {
    const known = yours.filter(p => p.context?.atLevel != null)
    return did(known.filter(p => p.context!.atLevel), known, 'went in near a level') ?? did(read.filter(p => !p.context!.withTrend), read, 'went against the trend')
  }
  return null
}
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

function whyOf(key: Key, s: Numbers, learned: Pick<Learned, 'best' | 'mistakes'>, yours: PositionView[]): Pick<Setting, 'why' | 'more' | 'trades'> {
  const all = [...learned.mistakes, ...learned.best]
  const fits = (k: string) => {
    if (key === 'entry') return s.entry === 'level' ? k === 'at-level' : s.entry === 'trend' && k !== 'at-level'
    // One that says the other thing isn't why: a side it kept, or a trend it doesn't wait for.
    if (key === 'trend') return s.withTrendOnly
    if (key === 'sides') return s.sides.length === 1
    return true
  }
  // Which pair it looks at first is no rule against anything: that one may be luck, and says so. But it has to be that pair.
  const holds = (x: Finding) => (x.key === 'market' ? s.markets.some(m => x.title.startsWith(`${m.symbol} `)) : sure(x))
  const f = FROM[key].filter(fits).map(k => all.find(x => x.key === k && holds(x))).find(Boolean)
  if (!f) return { why: null, more: null, trades: [], ...likeYours(key, s, yours) }
  const why = SHORT[f.key]?.(f) ?? f.detail
  const more = saidOf(f)
  return { why, more: more === why ? null : more, trades: f.trades }
}

// ---- what whoever wrote it said about each ----

const OWN: Record<string, { text: string; from: string }> = {
  marks: { text: 'It trades at your own marks first.', from: 'own-levels' },
  exits: { text: 'It never closes one early by hand.', from: 'by-hand' },
  'stop-hold': { text: 'It never moves a stop further away.', from: 'widened' },
}
/** What you said has to be true beside its way in, when it may go in, and what closes its trades: rules with no setting of their own. */
const BESIDES = /^(said-)?(beside|hours|leave)$/
/** … said like the rest here. */
const besides = (text: string) =>
  text
    .replace(/\bBuy only when /, 'It only buys when ')
    .replace(/\bShort only when /, 'It only shorts when ')
    .replace(/^Only /, 'It only goes in ')
    .replace(/^Close it /, 'It closes its trade ')
    .replace(/(^|\. )Close a (long|short) /g, '$1It closes a $2 ')
/** What your lessons say about size (lib/course/start.ts), said like the rest here. */
const asHere = (text: string) => text.replace(/^At most ([\d.]+%) of the account at the stop\.$/, 'It loses $1 of the account or less at its stop.')
const FILLED = 'You didn’t say, so it’s from the basics.'
/** What an agent says to its trader. To anyone else, it's about them: "your trades" are theirs. */
export const ofThem = (text: string) =>
  text
    .replace(/^Your (.+)\. Your (.+)\.$/, '$1, $2.')
    .replace(/^(\S+) (?:is your market|paid you most): (\$[\d.,]+)\.$/, '$1 made them $2.')
    .replace(/\b(y)our(s?)\b/gi, (_, y: string, s: string) => `${y === 'Y' ? 'T' : 't'}heir${s}`)
    .replace(/\b(y)ou\b/gi, (_, y: string) => `${y === 'Y' ? 'T' : 't'}hey`)
/** What changed a rule after it was written (lib/agent/taught.ts, CHANGED_BY). */
const CHANGED: Record<string, string> = { 'from your own rule': 'Your own rule, since.', 'from your edit': 'You changed it, since.', 'from your change': 'Its own change, which you took.' }

/**
 * The settings of a strategy, in the order of a trade, and the rules that have none. `learned` and `yours` are what your
 * trades say: only rules from your own trades get their reasons from them.
 */
export function rulesOf(s: Omit<Strategy, 'marginPct'> & Partial<Pick<Strategy, 'marginPct'>>, whose: Whose, learned: Pick<Learned, 'best' | 'mistakes'>, yours: PositionView[]): { settings: Setting[]; extras: Extra[] } {
  // What Claude wrote stands beside our own sentences: older ones left out their full stop.
  const lines = (s.lines ?? []).map(l => (l.key.startsWith('mind-') ? { ...l, text: asSentence(l.text), why: l.why && asSentence(l.why) } : l))
  const said = (l: Rule) => l.key.startsWith('said-')
  const inWords = lines.some(said)
  const left = new Set(lines)
  // "Never chase a big move" is about the move, not about how it goes in.
  const chases = inWords ? undefined : lines.find(isChase)
  const take = (key: Key): Rule | null => {
    const keys = key === 'sides' && inWords ? ['said-entry'] : key === 'where' ? ['said-pairs', 'said-day', 'where'] : [`said-${key}`]
    const l = lines.find(x => x !== chases && (keys.includes(x.key) || (!said(x) && LINE_OF[x.key] === key))) ?? (s.entry === 'trend' && key === 'entry' ? lines.find(x => x.key === 'trend') : undefined) ?? lines.find(x => x.key.startsWith('mind-') && about(x.text, s).includes(key))
    if (l) left.delete(l)
    return l ?? null
  }
  // In your own words, each thing you could have said has a sentence of its own. Somebody else's never says its share of their account.
  const keys: Key[] = ['sides', 'entry', ...(s.entry === 'trend' ? [] : ['trend' as const]), 'stop', 'target', 'leverage', ...(inWords && s.marginPct != null ? (['size'] as const) : []), 'wait', ...((inWords || chases) && s.maxMove1h < 1 ? (['chase'] as const) : []), ...(inWords ? (['pairs', 'day'] as const) : (['where'] as const))]

  const say = (text: string) => (whose === 'theirs' ? ofThem(text) : text)
  const settings = keys.map((key): Setting => {
    const l = key === 'chase' && chases ? chases : key === 'entry' && s.entry === 'trend' && !inWords ? (lines.find(x => x.key === 'trend') ?? take('entry')) : take(key)
    if (l) left.delete(l)
    const base = { key, said: sayOf(key, s) }
    if (inWords) {
      const note = (l?.from && CHANGED[l.from]) || (l?.why && l.why !== FILLED && l.why !== 'Inside its limits.' ? l.why : null)
      // With conditions of your own, a trend you didn't mention is no rule of yours: its sentence is there to change it.
      return { ...base, why: note && say(note), more: null, trades: [], filled: l ? !l.from : key === 'trend' && s.entry === 'own' }
    }
    if (whose !== 'trades') return { ...base, why: l?.why ? say(l.why) : null, more: null, trades: [], filled: false }
    const w = whyOf(key, s, learned, yours)
    // Claude's own reason, in full, under the one line your trades give it, with the trades it named.
    const own = l?.key.startsWith('mind-') ? l : null
    const basic = l?.why?.startsWith('From the basics') ? 'From the basics.' : null
    return { ...base, ...w, why: w.why ?? own?.why ?? basic, more: own ? [own.text, own.why].filter(Boolean).join(' ') : w.more, trades: own?.trades?.length ? own.trades : w.trades, filled: false }
  })

  const found = [...learned.mistakes, ...learned.best]
  const extras = [...left].map((l): Extra => {
    const own = OWN[l.key]
    const f = own && whose === 'trades' ? found.find(x => x.key === own.from) : undefined
    return { key: l.key, text: own?.text ?? (BESIDES.test(l.key) ? wholeWords(besides(l.text)) : asHere(say(l.text))), why: l.why ? say(l.why) : null, trades: (whose === 'trades' && l.trades) || f?.trades || [] }
  })
  return { settings, extras }
}
/** All of them in the order of a trade: what belongs with its way in and out stands there, before its stop; other rules of yours come last. */
export function inOrder<S extends Setting, T>(settings: S[], extras: Extra[], setting: (x: S) => T, extra: (x: Extra) => T): T[] {
  const its = extras.filter(x => BESIDES.test(x.key))
  return [...settings.flatMap(x => (x.key === 'stop' ? [...its.map(extra), setting(x)] : [setting(x)])), ...extras.filter(x => !its.includes(x)).map(extra)]
}

// ---- its other values ----

/** What an edit can change (lib/agent/edit.ts), and the values it's asked about. */
export type Field = 'sides' | 'entry' | 'trend' | 'stop' | 'target'
export const isField = (k: string): k is Field => k === 'sides' || k === 'entry' || k === 'trend' || k === 'stop' || k === 'target'
export type Value = { name: string; change: Change }

const begin = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const STOPS = [0.005, 0.01, 0.015, 0.02, 0.03]
const TARGETS = [0.01, 0.02, 0.03, 0.04, 0.06]
const r4 = (x: number) => Math.round(x * 10_000) / 10_000
/** The usual ones, and the ones it has had. A usual one that's nearly one of those would only say the same thing twice. */
function around(usual: number[], had: number[]) {
  const own = [...new Set(had.map(r4))]
  return [...own, ...usual.filter(u => !own.some(o => Math.abs(o - u) <= 0.15 * Math.max(o, u)))].sort((a, b) => a - b)
}

/**
 * The values of one rule, each with the rest of `at` as it stands. `had`: what it trades now, and what it learned. `own`: the
 * conditions you gave it, which go in on the sides they're for. A side with nothing but its stop to end it isn't one of them.
 */
export function valuesOf(field: Field, at: Change, had: Change[], own?: Own): Value[] {
  const kept = (c: Change) => own && { ...own, ...(c.times ? {} : { stop: undefined }), ...(c.toChart ? {} : { target: undefined }) }
  return valuesFor(field, at, had, own).filter(v => v.change.sides.every(x => endsOn(kept(v.change), x, v.change.targetPct)) || same[field](v.change, at))
}
function valuesFor(field: Field, at: Change, had: Change[], own?: Own): Value[] {
  const all = [at, ...had]
  const onOwn = own ? ownSides(own) : []
  if (field === 'sides') return ([['Long only', ['long']], ['Short only', ['short']], ['Both ways', ['long', 'short']]] as const).filter(([, sides]) => at.entry !== 'own' || !own || sides.every(x => onOwn.includes(x))).map(([name, sides]) => ({ name, change: { ...at, sides: [...sides] } }))
  if (field === 'entry') {
    const its = at.sides.filter(x => onOwn.includes(x))
    // Going in with the trend always waits for it. Any other way in does when it did before that one was tried.
    const waits = (at.entry !== 'trend' ? at : (had.find(c => c.entry !== 'trend') ?? at)).withTrendOnly
    return [...(goesIn(own) ? [{ name: WAY_CHIP.own, change: { ...at, entry: 'own' as const, sides: its.length ? its : onOwn, withTrendOnly: waits } }] : []), ...WAYS.map(entry => ({ name: WAY_CHIP[entry], change: { ...at, entry, withTrendOnly: entry === 'trend' || waits } }))]
  }
  if (field === 'trend') return [true, false].map(withTrendOnly => ({ name: withTrendOnly ? 'Only with it' : 'Either way', change: { ...at, withTrendOnly } }))
  // Where the chart says stands first, with the take profit that went by it.
  const its = own?.stop ? all.find(c => c.atChart) : undefined
  if (field === 'stop')
    return [
      ...(its ? [{ name: 'By the chart', change: at.atChart ? at : { ...at, stopPct: its.stopPct, atChart: true as const, ...(its.times ? { times: its.times, targetPct: its.targetPct } : {}) } }] : []),
      ...around(STOPS, all.filter(c => !c.atChart).map(c => c.stopPct)).map(stopPct => ({ name: share(stopPct), change: percentStop(at, stopPct) })),
    ]
  const by = at.atChart ? all.find(c => c.times) : undefined
  const to = own?.target ? all.find(c => c.toChart) : undefined
  return [...(to ? [{ name: 'By the chart', change: at.toChart ? at : { ...percentTarget(at, to.targetPct), toChart: true as const } }] : by ? [{ name: begin(timesWords(by.times!)), change: { ...at, times: by.times, targetPct: by.targetPct } }] : []), ...around(TARGETS, all.filter(c => !c.times && !c.toChart).map(c => c.targetPct)).map(targetPct => ({ name: share(targetPct), change: percentTarget(at, targetPct) }))]
}

const same: Record<Field, (a: Change, b: Change) => boolean> = {
  sides: (a, b) => a.sides.length === b.sides.length && a.sides.every(x => b.sides.includes(x)),
  entry: (a, b) => a.entry === b.entry,
  trend: (a, b) => a.withTrendOnly === b.withTrendOnly,
  stop: sameStop,
  target: sameTarget,
}
export const FIELDS: Field[] = ['sides', 'entry', 'trend', 'stop', 'target']
/** Which rules differ. The trend only counts where it changes anything: going in with it always waits for it. */
export const changedIn = (a: Change, b: Change): Field[] => FIELDS.filter(f => !same[f](a, b) && !(f === 'trend' && (a.entry === 'trend' || b.entry === 'trend')))
export const sameIn = (f: Field, a: Change, b: Change) => same[f](a, b)

/** One rule of a change in a few words: "1.5%", "short only". */
export function nameOf(field: Field, c: Change): string {
  if (field === 'entry' && c.entry === 'own') return 'on its signal'
  if ((field === 'stop' && c.atChart) || (field === 'target' && c.toChart)) return 'by the chart'
  if (field === 'target' && c.times) return timesWords(c.times)
  const n = valuesOf(field, c, []).find(v => same[field](v.change, c))!.name
  return /^\d/.test(n) ? n : n[0].toLowerCase() + n.slice(1).replace('rsi', 'RSI')
}

/** It only makes it more careful, so your money goes by it at once (lib/agent/proven.ts, diffRules). */
export function safer(from: Change, to: Change): boolean {
  return changedIn(from, to).every(f => (f === 'sides' ? to.sides.every(x => from.sides.includes(x)) : f === 'trend' ? to.withTrendOnly : f === 'stop' ? !from.atChart && !to.atChart && to.stopPct < from.stopPct : false))
}

// ---- as it trades now ----

/** A change laid over a strategy. Its stop goes from the chart to a percent, or back, with what that takes along. */
export const laidOver = (s: Strategy, c: Change): Strategy => ({ ...s, sides: c.sides, entry: c.entry, withTrendOnly: c.withTrendOnly, ...withEnds(s, c) })
/** Its take profit is a percent now only because its stop became one: it's as many times as far as before. */
export const followed = (now: Change, to: Change): boolean => now.times != null && to.times == null && !to.atChart && r4(to.targetPct) === r4(percentStop(now, to.stopPct).targetPct)

const mineOf = (rules: CoachRule[], key: string) => rules.find(r => r.key === key && r.source !== 'trades')
/** The strategy's own rule, switched off. */
const offIn = (rules: CoachRule[], key: string) => rules.some(r => r.key === key && r.source === 'trades' && !r.active)

/**
 * What it trades by now: what it learned, with your change and the rules you made laid over it, as the server does for its
 * practice (lib/agent/coach.ts, coached). One you gave it in words arrives that way already.
 */
export function asTraded(s: Strategy, now: Change | null | undefined, rules: CoachRule[]): Strategy {
  if (s.by === 'you') return s
  const own = (key: string) => {
    const r = mineOf(rules, key)
    return r?.active && r.value != null ? r.value : null
  }
  const [lev, wait, chase] = [own('leverage'), own('wait-after-loss'), own('chase')]
  const at: Strategy = {
    ...(now ? laidOver(s, now) : s),
    leverage: Math.max(1, Math.min(AGENT_LIMITS.maxLeverage, lev != null ? Math.min(s.leverage, lev) : offIn(rules, 'leverage') ? AGENT_LIMITS.maxLeverage : s.leverage)),
    cooldownMin: wait != null ? Math.max(s.cooldownMin, wait) : offIn(rules, 'wait-after-loss') ? AGENT_LIMITS.cooldownMin[0] : s.cooldownMin,
    // Your own rule is about any loss.
    ...(wait != null && s.own?.leave ? { anyLoss: true } : {}),
    maxMove1h: chase != null ? Math.min(s.maxMove1h, chase) : s.maxMove1h,
  }
  // A sentence about something you changed since says how it was: it goes, and the setting speaks for itself.
  return { ...at, ...(s.lines ? { lines: stillTrue(s, at) } : {}) }
}

/** Which of your own rules bears on a setting. */
export const YOURS: Partial<Record<Key, string>> = { entry: 'level', trend: 'trend', stop: 'stop-max', target: 'fees', leverage: 'leverage', wait: 'wait-after-loss', chase: 'chase' }
/** What a setting was, as a sentence of its own: "It was 1.5%." */
const WAS: Record<Field, (c: Change) => string> = {
  sides: c => (c.sides.length > 1 ? 'It went both ways.' : `It only went ${c.sides[0]}.`),
  entry: c => `It went in ${({ level: 'at a level', trend: 'with the trend', breakout: 'on a breakout', reversal: 'when RSI turned', own: 'on its signal' } as const)[c.entry]}.`,
  trend: c => (c.withTrendOnly ? 'It only went with the trend.' : 'It went with or against the trend.'),
  stop: c => (c.atChart ? 'The chart set it.' : `It was ${share(c.stopPct)}.`),
  target: c => (c.toChart ? 'The chart set it.' : `It was ${c.times ? timesWords(c.times) : share(c.targetPct)}.`),
}

/** Who changed a rule since it was written, in a few words and in full. */
export type Since = { by: 'you' | 'it' | 'rule'; why: string; more: string; tradeId: number | null }
export function sinceOf(key: Key, was: Strategy, now: Strategy, taken: Taken | null | undefined, rules: CoachRule[]): Since | null {
  if (was.by === 'you') return null
  const field = isField(key) ? key : null
  const moved = field ? !sameIn(field, was, now) : key === 'leverage' ? was.leverage !== now.leverage : key === 'wait' ? was.cooldownMin !== now.cooldownMin : key === 'chase' ? was.maxMove1h !== now.maxMove1h : false
  if (!moved) return null
  const before = field ? ` ${WAS[field](was)}` : ` It was ${key === 'leverage' ? `${was.leverage}×` : key === 'wait' ? waits(was.cooldownMin) : share(was.maxMove1h)}.`
  if (field && taken && sameIn(field, taken.change, now) && !sameIn(field, taken.change, was)) {
    const on = within(dayOf(taken.at))
    return taken.found.by === 'you'
      ? { by: 'you', why: `You set it ${on}.`, more: `You set it ${on}.${before}`, tradeId: null }
      : { by: 'it', why: `Its own change, ${on.replace(/^on /, '')}.`, more: `Its own change, which you took ${on}.${before}`, tradeId: null }
  }
  const r = mineOf(rules, YOURS[key] ?? '')
  if (r?.active) {
    const from = r.fromTrade ? `from trade ${r.fromTrade}` : `from your answer ${within(dayOf(r.at))}`
    return { by: 'rule', why: `Your own rule, ${from}.`, more: `Your own rule, ${from}.${before}`, tradeId: r.tradeId ?? null }
  }
  // One of the strategy's own, switched off.
  return { by: 'you', why: 'You switched it off.', more: `You switched its own rule off.${before}`, tradeId: null }
}
/** "Today" inside a sentence, and any other day with its "on". */
const within = (day: string) => (day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : `on ${day}`)
