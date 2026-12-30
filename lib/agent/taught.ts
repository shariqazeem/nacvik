import { COINGECKO_ID } from '@/lib/coingecko'
import { db, keeps, now } from '@/lib/db'
import { andList } from '@/lib/client/format'
import { maintenanceRate } from '@/lib/practice/math'
import { REAL_LIMITS } from '@/lib/live/limits'
import { BASICS } from './basics'
import type { SAID, WordsDraft } from './claude'
import type { Learned, Rule, Strategy } from './learn'
import { onYourClock, type Around } from './around'
import { AGENT_LIMITS } from './limits'
import { SAYS } from './lines'
import { plainly } from './ownread'
import { across, byWhen, CHART, clock, itself, LAST_MOST, LEAVE_AFTER, OF_DAY, OWN_MOST, ownSides, problemOf, saysWhen, spanWords, SPEC, leastTarget, lengthOf, placeProblemOf, stretchOf, STRETCHES, timeOnly, type Own, type OwnCond, type OwnHours, type OwnLeave, type OwnOf, type OwnPlace, type OwnSide, type OwnStop, type OwnTarget, type OwnTf, type OwnValue } from './own'
import { PRACTICE_PER_DAY } from './pairrecord'
import { setupOf, type SetupKey } from './setups'
import { RANGE_H, RSI_LOW, rangeFrom, rsiFrom, type Way } from './ways'

/**
 * A strategy you give your agent in your own words. Claude reads your words into fields and fills in nothing
 * (lib/agent/claude.ts, readWords); this file turns them into the strategy it trades. What you said is kept, inside its
 * limits. What you didn't say comes from the basics. Every rule you read on screen is written here from the final
 * numbers and says which it is, so the screen is what it trades.
 *
 * It then lives like any strategy of yours: tested on past prices, practised with practice money, and ready only on
 * its evidence, counted from the moment you gave it. It takes the place of the one written from your trades until you
 * go back to that one, which keeps learning underneath.
 */

export const WORDS_MAX = 600

/** Where a rule came from: your words, the basics (you didn't say), or your words brought inside a limit. */
export type From = 'you' | 'basics' | 'limit'
export type TaughtRule = { key: string; text: string; from: From; note?: string }
export type LeftOut = { what: string; why: string }
export type Taught = {
  id: number
  words: string
  strategy: Strategy
  rules: TaughtRule[]
  leftOut: LeftOut[]
  /** When you gave it, and when it last became (or stopped being) the one it trades by. Unix seconds; null while it's only read. */
  at: number | null
  since: number | null
  /** `given`: it trades by your words. `trades`: by the strategy from your trades. */
  keep: 'given' | 'trades'
}

type Market = Strategy['markets'][number]

// ---- from fields to a strategy ---------------------------------------------------------------------------

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`
const n2 = (x: number) => Number(x.toFixed(2))
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Claude's text set the way the rest of the screen is: curly apostrophes, single spaces. */
const typed = (s: string) => s.replace(/(\w)'(\w)/g, '$1’$2').replace(/\s+/g, ' ').trim()

/** The pairs an "any pair" strategy looks at first; the rest take their turns (lib/agent/pairrecord.ts). */
export const FIRST_PAIRS = 5
/** No move is too fast: what a strategy without that rule holds. */
export const ANY_MOVE = 1
/** The most pairs it keeps to when you name them. */
const MOST_NAMED = 8

/** The pair someone means: "sol", "SOL-PERP", "EUR/USD", "PEPE" for kPEPE. The name as they typed it comes first. */
function pairOf(name: string, all: Market[]): Market | null {
  const typed = name.trim().replace(/^\$/, '').toLowerCase()
  const bare = typed.replace(/[-/ ]?(perp|usdc|usdt|usd)$/, '')
  for (const s of [typed, typed.replace(/[-/ ]/g, ''), bare, bare && `k${bare}`]) {
    const m = s ? all.find(x => x.symbol.toLowerCase() === s) : undefined
    if (m) return m
  }
  return null
}

type Read = WordsDraft['conditions'][number]
/** What near means when you didn't say. */
const NEAR = 0.5
/** How many candles back something that came before may lie when you didn't say. On real candles the second step of most setups has come by then. */
const BACK = 20
/** "You didn't say", until the whole list is there to go by. */
const UNSAID = -1

/**
 * A list with what came before put in order: its events counted from 1, and all that came first the same number of
 * candles apart. With nothing that has to be so on the candle it goes in on, the last thing that happened is the signal.
 */
function settled(list: OwnCond[]): OwnCond[] {
  const out = list.map(c => (c.last === 1 && !c.first ? itself(c) : c))
  const { now, lately, first } = byWhen(out)
  const signal = now.length ? undefined : !lately.length ? first.pop() : lately.length === 1 && !first.length ? lately.pop() : undefined
  signal?.at.forEach(i => (out[i] = itself(out[i])))
  const apart = Math.max(0, ...first.map(e => e.last)) || BACK
  first.forEach((e, n) => e.at.forEach(i => (out[i] = { ...out[i], last: apart, event: n + 1 })))
  lately.forEach((e, n) => e.at.forEach(i => (out[i] = { ...out[i], last: e.last || BACK, event: first.length + n + 1 })))
  return out
}
/** A value as Claude read it: its usual length, factor and moment go without saying. */
function valueOf(v: Read['a'], by = 1): OwnValue | undefined {
  if (v.of === 'nothing') return undefined
  // Nothing is ever held against nought times something.
  const times = by || 1
  const s = SPEC[v.of]
  if (v.of === 'number') return { of: 'number', tf: v.candles, n: v.length * times }
  return {
    of: v.of,
    tf: v.candles,
    ...(s.n && v.length !== 0 && v.length !== s.n[0] ? { n: v.length } : {}),
    ...(s.k && v.factor !== 0 && v.factor !== s.k[0] ? { k: v.factor } : {}),
    ...(v.ago !== 0 ? { ago: v.ago } : {}),
    ...(times !== 1 ? { times } : {}),
  }
}

/** The numbers a strategy holds one of, as a second one is named. */
const ONE_OF: Record<(typeof SAID)[number], (x: number) => string> = {
  stopPct: x => `A stop of ${n2(x)}%`,
  takeProfitPct: x => `A take profit of ${n2(x)}%`,
  takeProfitR: x => `A take profit of ${n2(x)} times the stop`,
  leastR: x => `At least ${n2(x)} times the stop`,
  leverage: x => `${n2(x)}× leverage`,
  marginPct: x => `${n2(x)}% of the balance a trade`,
  waitMinutes: x => (x > 0 ? `A wait of ${spanWords(x)}` : 'No wait'),
  tradesADay: x => `${plural(n2(x), 'trade')} a day`,
  rsi: x => `RSI ${n2(x)}`,
  hours: x => `A range of ${plural(n2(x), 'hour')}`,
  fastMovePct: x => `A fast move of ${n2(x)}%`,
  closeAfterMinutes: x => `Closing after ${spanWords(x)}`,
  closeAtHour: x => `Closing at ${clock(x % 24)} UTC`,
}

/** It looks each time a 15-minute candle closes: the look nearest to a time you gave, and whether there is one in a stretch. */
const lookAt = (h: number) => (Math.round(h * 4) / 4) % 24
const looksIn = (from: number, to: number) => Math.ceil(from * 4 - 1e-6) / 4 < (to > from ? to : to + 24) - 1e-6
/**
 * The stretches of the day you named, from the hours Claude read. `moment`: the time is the signal itself, so each has to
 * be one ("at 13:30"), and null says it isn't. A moment is the look nearest to it, and says so when that's another one.
 */
function hoursOf(read: number[], moment: boolean, out: LeftOut[]): { hours: OwnHours[] | null; note?: string } {
  const hours: OwnHours[] = []
  let note: string | undefined
  let unread = read.length % 2 === 1
  for (let i = 0; i + 1 < read.length; i += 2) {
    const [from, to] = [read[i], read[i + 1]]
    if (![from, to].every(h => h >= 0 && h <= 24)) {
      unread = true
      continue
    }
    const span = (to - from + 24) % 24
    // The whole day is no rule.
    if (!span && from !== to) return { hours: moment ? null : [] }
    if (moment && span > 0.25 + 1e-6) return { hours: null }
    if (moment || !span || !looksIn(from, to)) {
      const at = lookAt(from)
      if (Math.abs(at - (from % 24)) > 1e-6) note = `It looks every 15 minutes: ${clock(at)} is the nearest to ${clock(from)}.`
      hours.push([at, (at + 0.25) % 24])
    } else hours.push([from % 24, to % 24])
  }
  if (unread) out.push({ what: 'The hours', why: 'It couldn’t read them as hours of the day.' })
  return { hours, note }
}

/**
 * Your conditions from what Claude read, and the ones it can't trade by with the reason. What isn't in them never
 * trades, so nothing is dropped without being said. Undefined when none are left: `no` is then why. `note`: a time of
 * yours it had to move. `usual`: what it filled in for you, in the way in and in the way out. `cut`: you looked back
 * further than it does.
 */
export function ownOf(d: Pick<WordsDraft, 'entry' | 'conditions' | 'hours' | 'days' | 'sides' | 'numbers'>, onePair: boolean): { own: Own | undefined; out: LeftOut[]; usual: { entering?: string; leaving?: string }; cut: boolean; no?: LeftOut; note?: string } {
  const out: LeftOut[] = []
  const own: Own = {}
  let [n, cut] = [0, false]
  const usual: { entering?: string; leaving?: string } = {}
  const called = (c: Read) => cap(typed(c.said).replace(/[.,]+$/, '')).slice(0, 80) || 'One of them'
  const used = new Set<string>()
  // The sides your words give. A signal of your own goes where it has one, whatever else they seem to say.
  const both = ['long', 'short'] as const
  const named = both.filter(x => d.sides.includes(x))
  const [entering, leaving] = [d.conditions.filter(c => c.for !== 'leaving'), d.conditions.filter(c => c.for === 'leaving')]
  const goes = named.length && (d.entry !== 'own' || entering.some(c => named.includes(c.side))) ? named : both
  /** A side's conditions, either for going in or for leaving, by the lists your "or" made of them. */
  const readFor = (way: 'entering' | 'leaving', side: 'long' | 'short'): OwnSide | undefined => {
    const lists = new Map<number, OwnCond[]>()
    let [nearby, unsaid] = [false, false]
    for (const [i, c] of (way === 'entering' ? entering : leaving).filter(x => x.side === side).entries()) {
      const what = called(c)
      const turns = c.is === 'rising' || c.is === 'falling'
      const a = valueOf(c.a)
      const b = turns ? undefined : valueOf(c.b, c.times)
      const near = c.is === 'near' && !(c.within > 0)
      const late = c.when != null && c.when !== 'now'
      const back = late && c.back != null && c.back > 0 ? Math.round(c.back) || 1 : UNSAID
      // Without a number of its own it's an event of its own.
      const when = late ? { last: Math.min(back, LAST_MOST), event: c.event || 100 + i, ...(c.when === 'first' ? { first: true as const } : {}) } : {}
      const cond: OwnCond | null = !a ? null : plainly({ a, is: c.is, ...(b ? { b } : {}), ...(c.is === 'near' ? { pct: near ? NEAR : c.within } : {}), ...(turns && c.run > 1 ? { run: c.run } : {}), ...when })
      const why = !cond ? 'It isn’t clear what to look at.' : n >= OWN_MOST ? `It holds ${OWN_MOST} conditions at most.` : problemOf(itself(cond), { onePair })
      if (why) {
        if (!out.some(x => x.what === what)) out.push({ what, why })
        continue
      }
      nearby ||= near
      unsaid ||= late && back === UNSAID
      cut ||= back > LAST_MOST
      used.add(what)
      const list = lists.get(c.either) ?? []
      // Said twice, it's still one condition.
      if (!list.some(x => JSON.stringify(x) === JSON.stringify(cond))) (list.push(cond!), n++)
      lists.set(c.either, list)
    }
    if (!lists.size) return undefined
    const made = [...lists.entries()].sort((x, y) => x[0] - y[0]).map(([, l]) => settled(l))
    const notes = [nearby ? `You didn’t say how near: ${NEAR}% is its usual.` : null, unsaid && made.flat().some(c => c.last) ? `You didn’t say how far back: ${BACK} candles is its usual.` : null].filter(Boolean)
    if (notes.length) usual[way] = notes.join(' ')
    return made
  }
  for (const side of goes) {
    const lists = readFor('entering', side)
    if (lists) own[side] = lists
  }
  const no = out[0]
  // What closes a trade again, on the sides it takes: your conditions, and the clock. Only a signal of yours says which
  // sides those are: something that has to be true beside another way in, for the long alone, leaves the short as it is.
  const takes = d.entry === 'own' && (own.long || own.short) ? goes.filter(x => own[x]) : goes
  const leave: OwnLeave = {}
  for (const side of takes) {
    const lists = readFor('leaving', side)
    if (lists) leave[side] = lists
  }
  const [least, most] = LEAVE_AFTER
  const number = (f: 'closeAfterMinutes' | 'closeAtHour') => d.numbers.find(n => n.field === f)?.value
  const after = number('closeAfterMinutes')
  if (after != null && after > 0) {
    leave.after = Math.round(clamp(after, LEAVE_AFTER))
    if (leave.after !== Math.round(after)) out.push({ what: 'How long it holds a trade', why: after < least ? `It looks every ${least} minutes, so that’s the shortest.` : `${most / 1_440} days is the longest it holds one by the clock.` })
  }
  const at = number('closeAtHour')
  if (at != null && at >= 0 && at <= 24) {
    leave.at = lookAt(at)
    if (Math.abs(leave.at - (at % 24)) > 1e-6) out.push({ what: 'When it closes', why: `It looks every ${least} minutes: ${clock(leave.at)} is the nearest to ${clock(at % 24)}.` })
  } else if (at != null) out.push({ what: 'When it closes', why: 'It couldn’t read that as a time of day.' })
  if (leave.long || leave.short || leave.after || leave.at != null) own.leave = leave
  // Said for a side it doesn't go, and for no side it does.
  for (const what of new Set([...entering.filter(c => !goes.some(x => x === c.side)), ...leaving.filter(c => !takes.some(x => x === c.side))].map(called))) if (!used.has(what) && !out.some(x => x.what === what)) out.push({ what, why: `It only ${takes[0] === 'long' ? 'buys' : 'shorts'}, so this isn’t used.` })
  // With no signal left, only a moment of the day can be one, and only when your words gave no other: the hours beside
  // something it can't read say when it may go in, never when it does. Neither do days.
  const bare = d.entry === 'own' && !own.long && !own.short
  const { hours, note } = hoursOf(d.hours, bare, out)
  if (hours?.length) own.hours = hours
  const days = [...new Set(d.days.map(x => (x === 7 ? 0 : x)))]
  const real = days.filter(x => Number.isInteger(x) && x >= 0 && x <= 6).sort()
  if (real.length < days.length) out.push({ what: 'The days', why: 'It couldn’t read them as days of the week.' })
  if (real.length && real.length < 7) own.days = real
  if (bare && (entering.length || !own.hours)) return { own: undefined, out, usual, cut, no }
  if (!own.long && !own.short && !own.hours && !own.days && !own.leave) return { own: undefined, out, usual, cut, no }
  // Beside another way in only when they have a say in it: with a way out alone, how it goes in stays that way's own.
  if (d.entry !== 'own' && saysWhen(own)) own.also = true
  return { own, out, usual, cut, no, note }
}

/** Of how many candles "the last low" is the low when you didn't say. */
const LAST_LOW = 10
/** How far past its place a stop stands when you didn't say, in percent: just past a low, and past a level as wide as one is. At a line, a band or a price of yours it stands right there, and a take profit does anywhere. */
const PAST = { low: 0.1, level: 0.25 }
/** The lows and highs of candles, and of a day so far: the newest candle has its part in them. */
const LOWS: readonly OwnOf[] = ['low', 'lowest', 'today-low']
const HIGHS: readonly OwnOf[] = ['high', 'highest', 'today-high']
const ENDS: readonly OwnOf[] = [...LOWS, ...HIGHS, 'yesterday-low', 'yesterday-high', ...STRETCHES]
/** Lines that go on moving after a trade has opened. Its stop and its take profit don't. */
const MOVES: readonly OwnOf[] = ['ema', 'sma', 'bollinger-upper', 'bollinger-middle', 'bollinger-lower', 'supertrend', 'cloud-top', 'cloud-bottom', 'conversion-line', 'base-line', 'vwap']
/** How many candles back price went past something first, on the way to this trade: the low of "after a sweep of the low" is that far back at most. */
function sweptBack(own: Own | undefined, side: 'long' | 'short', tf: OwnTf): number {
  const past = (c: OwnCond) => c.a.tf === tf && ['close', 'open', 'high', 'low'].includes(c.a.of) && (side === 'long' ? ['below', 'crosses-below'] : ['above', 'crosses-above']).includes(c.is)
  const each = (own?.[side] ?? []).flatMap(list => {
    const { first, lately } = byWhen(list)
    return [...first.map((e, i) => (e.conds.some(past) ? first.slice(i).reduce((n, x) => n + x.last, 1) : 0)), ...lately.map(e => (e.conds.some(past) ? e.last : 0))]
  })
  return Math.max(0, ...each)
}

/**
 * Your stop or your take profit, when your words put it on the chart. A side you gave none for has the other's turned
 * over: under the low for a long is over the high for a short. `usual`: what it filled in for you. `no`: why it can't
 * stand there.
 */
export function placeFrom(d: Pick<WordsDraft, 'lines'>, what: 'stop' | 'take profit', sides: readonly ('long' | 'short')[], own: Own | undefined, onePair: boolean): { at?: OwnPlace; usual?: string; no?: LeftOut } {
  const stop = what === 'stop'
  const said = (d.lines ?? []).filter(x => x.what === what)
  const one = said.find(x => sides.includes(x.side)) ?? said[0]
  if (!one) return {}
  const no = (why: string) => ({ no: { what: cap(typed(one.said).replace(/[.,]+$/, '')).slice(0, 80) || `Your ${what}`, why } })
  const at: OwnPlace = {}
  const level = one.at.of === 'nothing'
  if (level) at.level = true
  let [candles, swept] = [0, false]
  for (const side of level ? [] : sides) {
    const its = said.find(x => x.side === side && x.at.of !== 'nothing')
    const from = its ?? one
    const read = valueOf(from.at, from.at.of === 'atr' ? from.times : 1)!
    if (!its && read.of === 'number') return no(`That’s a price for the ${one.side}s, and it goes both ways.`)
    const v = its ? read : across(read)
    // Under a high it broke: the one from before the candle it goes in on, whose own high is never under its close.
    if (stop && !v.ago && (side === 'long' ? HIGHS : LOWS).includes(v.of)) v.ago = 1
    if (v.of === 'middle' && !from.at.length) candles = lengthOf(v)
    if ((v.of === 'lowest' || v.of === 'highest') && !from.at.length) {
      const back = stop ? sweptBack(own, side, v.tf) : 0
      swept ||= back > LAST_LOW
      v.n = Math.max(LAST_LOW, back > LAST_LOW ? Math.ceil(back / 12) * 12 : 0)
      candles = Math.max(candles, v.n)
    }
    const why = placeProblemOf(v, { onePair, name: what })
    if (why) return no(why)
    at[side] = v
  }
  const place = (at.long ?? at.short)?.of
  const [just, unsaid] = [one.beyondIs === 'just', one.beyondIs === 'not said']
  const past = place === 'atr' || !(just || (unsaid && stop && (level || ENDS.includes(place!)))) ? 0 : level ? PAST.level : PAST.low
  const beyond = past || (just || unsaid || place === 'atr' ? 0 : one.beyond)
  if (beyond < 0 || beyond > (one.beyondIs === 'atr' ? 10 : AGENT_LIMITS.stopPct[1] * 100)) return no('It isn’t clear how far past that.')
  if (beyond) at[one.beyondIs === 'atr' ? 'atr' : 'pad'] = beyond
  const [low, both, far] = [at.long ? 'low' : 'high', at.long && at.short, stop ? 'how far past it' : 'how far before it']
  const usual = [
    swept ? `It’s the ${both ? 'low or high' : low} of ${candles} candles, so the ${both ? 'one' : low} that came first is in it.` : null,
    candles && !swept && past ? `You didn’t say how many candles, or ${far}: ${candles} and ${past}% are its usual.` : candles && !swept ? `You didn’t say how many candles: ${candles} is its usual.` : past ? `You didn’t say ${far}: ${past}% is its usual.` : null,
    [at.long, at.short].some(v => v && MOVES.includes(v.of)) ? 'It’s set when the trade opens, and stays there.' : null,
  ].filter(Boolean)
  return { at, ...(usual.length ? { usual: usual.join(' ') } : {}) }
}

/** The one chart its conditions stand on, when it is one. A number is on none, what's of the day is the day's, and a move or a high names its own time. */
export function oneChart(own: Own | undefined): OwnTf | null {
  const all = [own?.long, own?.short, own?.leave?.long, own?.leave?.short].flatMap(s => s ?? []).flat()
  const on = new Set([...all.flatMap(c => [c.a, ...(c.b ? [c.b] : [])]), own?.stop?.long, own?.stop?.short, own?.target?.long, own?.target?.short].filter(v => v != null).filter(v => !['number', 'change', 'highest', 'lowest', 'middle'].includes(v.of) && !OF_DAY.includes(v.of)).map(v => v.tf))
  return on.size === 1 ? [...on][0] : null
}

/**
 * The strategy your words make. `all` is every pair there is, `busy` the busiest now, `words` what you typed and
 * `around` what stood around them (./around.ts). `no`: the first condition it can't read. Pure.
 */
export function strategyOf(d: WordsDraft, all: Market[], busy: Market[], words = '', around: Around = {}): { strategy: Strategy; rules: TaughtRule[]; leftOut: LeftOut[]; no?: LeftOut } {
  const rules: TaughtRule[] = []
  const leftOut: LeftOut[] = d.leftOut.slice(0, 6).map(x => ({ what: cap(typed(x.what).replace(/\.+$/, '')).slice(0, 80), why: cap(typed(x.why)).slice(0, 160) }))
  const add = (key: string, text: string, from: From, note?: string) => rules.push({ key, text, from, ...(note ? { note } : {}) })
  /** A number your words gave, or null; a percent comes back as a share. */
  const num = (f: (typeof SAID)[number]): number | null => {
    const x = d.numbers.find(n => n.field === f)?.value
    return typeof x === 'number' && Number.isFinite(x) && (x > 0 || (x === 0 && f === 'waitMinutes')) ? (f.endsWith('Pct') ? x / 100 : x) : null
  }

  // One of each number: a second one you gave is said, never dropped. An RSI of 30 and one of 70 are the same turn.
  for (const [f, name] of Object.entries(ONE_OF) as [(typeof SAID)[number], (x: number) => string][]) {
    const [first, ...more] = d.numbers.filter(n => n.field === f && Number.isFinite(n.value)).map(n => n.value)
    for (const x of new Set(more)) if (x !== first && !(f === 'rsi' && x === 100 - first)) leftOut.push({ what: name(x), why: 'It holds one of these, so it uses the first you gave.' })
  }

  // Which pairs. Named, it keeps to them; not named, any pair, the busiest first.
  const named: Market[] = []
  for (const p of d.pairs.slice(0, 40)) {
    const m = pairOf(p, all)
    if (m && !named.some(x => x.symbol === m.symbol)) named.push(m)
    else if (!m) leftOut.push({ what: p.trim().slice(0, 20), why: 'There’s no pair by that name here.' })
  }
  const only = named.length > 0
  const markets = only ? named.slice(0, MOST_NAMED) : busy.slice(0, FIRST_PAIRS)
  if (named.length > MOST_NAMED) leftOut.push({ what: andList(named.slice(MOST_NAMED).map(m => m.symbol)), why: `It keeps to ${MOST_NAMED} pairs at most: the first ones you named.` })

  // How it goes in.
  const entry: Way = d.entry
  const { own: when, out: unread, usual, cut, no, note: moved } = ownOf(d, only && markets.length === 1)
  leftOut.push(...unread)
  // Conditions name their own side; with the time alone, your words do.
  const sides = (['long', 'short'] as const).filter(x => (entry === 'own' && when && (when.long || when.short) ? ownSides(when) : d.sides).includes(x))
  const both = sides.length ? sides : (['long', 'short'] as const)
  // Your stop's place on the chart. It says nothing of when to go in: with no way in left there's no strategy.
  const { at, usual: placed, no: noPlace }: { at?: OwnStop; usual?: string; no?: LeftOut } = placeFrom(d, 'stop', both, when, only && markets.length === 1)
  const { at: to, usual: goal, no: noGoal }: { at?: OwnTarget; usual?: string; no?: LeftOut } = placeFrom(d, 'take profit', both, when, only && markets.length === 1)
  if (noPlace) leftOut.push(noPlace)
  if (noGoal) leftOut.push(noGoal)
  const own = (at || to) && (when || entry !== 'own') ? { ...when, ...(at ? { stop: at } : {}), ...(to ? { target: to } : {}) } : when
  /** A stretch of the day it reads, on your clock, once: where it's first said. */
  const clocked = (...vs: (OwnValue | undefined)[]): string | null => {
    const its = [...new Map(vs.filter(v => v != null && STRETCHES.includes(v.of)).map(v => [stretchOf(v!).join(), stretchOf(v!)])).values()]
    const on = onYourClock(its, around.ahead)
    return on && !rules.some(r => r.note?.includes(on)) ? `${on} on your clock.` : null
  }
  const reads = (side: OwnSide | undefined) => (side ?? []).flat().flatMap(c => [c.a, c.b])
  const stretch = clocked(...reads(own?.long), ...reads(own?.short))
  const heard = entry === 'reversal' ? num('rsi') : entry === 'breakout' ? num('hours') : null
  const rsi = entry === 'reversal' && heard != null ? rsiFrom(heard) : undefined
  const rangeH = entry === 'breakout' && heard != null ? rangeFrom(heard) : undefined
  const waysOwn = entry === 'reversal' ? rsi != null : entry === 'breakout' ? rangeH != null : true
  const kept = entry === 'reversal' ? heard == null || rsi === Math.round(heard) || rsi === 100 - Math.round(heard) : heard == null || rangeH === heard
  const closest = d.entryIs === 'the closest'
  const filled = [stretch, usual.entering, cut ? `It looks back ${LAST_MOST} candles at most.` : null].filter(Boolean).join(' ') || undefined
  // The candles are yours to name: when you didn't, it says which it took.
  const its = around.chart ?? '15m'
  const itsChart = d.chart === 'not named' && oneChart(own) === its ? `You named no chart, so it’s ${CHART[its]}${around.chart ? ' you have open' : ''}.` : null
  const atTime = entry === 'own' && own != null && timeOnly(own)
  add('entry', SAYS.entry({ sides: [...both], entry, rsi, rangeH, own }), kept && !closest && !(atTime && moved) ? 'you' : 'limit', closest ? ['The closest it has to what you said.', entry === 'own' && !atTime ? itsChart : null, entry === 'own' ? filled : null].filter(Boolean).join(' ') : entry === 'own' ? (atTime ? moved : [itsChart, filled].filter(Boolean).join(' ') || undefined) : !kept ? (entry === 'breakout' ? 'It reads 4, 12 or 24 hours.' : `It reads an RSI low of 15 to 45.`) : !waysOwn ? (entry === 'reversal' ? `You didn’t say where RSI turns: ${RSI_LOW} is the usual.` : `You didn’t say how far back: ${RANGE_H} hours is its usual.`) : undefined)

  // What has to be true beside it, and when it may go in at all.
  const beside = SAYS.beside({ sides: [...both], own })
  if (beside) add('beside', beside, 'you', [entry === 'own' ? null : itsChart, filled].filter(Boolean).join(' ') || undefined)
  const hours = SAYS.hours({ own })
  const yours = onYourClock(own?.hours, around.ahead)
  if (hours) add('hours', hours, moved ? 'limit' : 'you', [yours && `${yours} on your clock.`, moved].filter(Boolean).join(' ') || undefined)
  const leave = SAYS.leave({ sides: [...both], own })
  const { after = 0 } = own?.leave ?? {}
  if (leave) add('leave', leave, 'you', [clocked(...reads(own?.leave?.long), ...reads(own?.leave?.short)), usual.leaving, after % 15 ? `Past prices come in 15-minute candles, so there it leaves after ${spanWords(Math.ceil(after / 15) * 15)}.` : null].filter(Boolean).join(' ') || undefined)

  const saidAny = /\b(any|every|all)\s+(\w+\s+)?(pairs?|coins?|markets?|tokens?|perps?)\b/i.test(words)
  // Its real orders are checked against CoinGecko's price, so a pair without one (a stock, gold, oil) is practice only.
  const noCoin = only ? markets.filter(m => !COINGECKO_ID[m.symbol]).map(m => m.symbol) : []
  const pairsNote = noCoin.length ? `Practice money only on ${andList(noCoin)}: its real orders need CoinGecko’s price too.` : !only && d.pairs.length ? 'None of the pairs you named are here.' : undefined
  add('pairs', only ? `${andList(markets.map(m => m.symbol))} only.` : 'Any pair, the busiest first.', only || saidAny ? 'you' : d.pairs.length ? 'limit' : 'basics', pairsNote)

  // The 1-hour trend. A level waits for the trend unless you say otherwise, as the basics do; a breakout and an RSI
  // turn say their own direction, so nothing is added to your words.
  const withTrendOnly = entry === 'trend' ? true : (d.trend === 'not said' ? (entry === 'level' ? BASICS.withTrendOnly : false) : d.trend === 'with')
  // Conditions of your own are all there is to it: a trend you didn't mention isn't a rule of theirs.
  if (entry !== 'trend' && !(entry === 'own' && d.trend === 'not said')) add('trend', SAYS.trend({ withTrendOnly }), d.trend !== 'not said' ? 'you' : 'basics')

  // The stop and the take profit: yours, or the basics' own; one given and not the other keeps the basics' two to one, or
  // the times you gave. A stop on the chart is as far as it is: the percent beside it is the furthest it may be, and a take
  // profit of so many times the stop goes by each trade's own. The same for a take profit on the chart.
  const saidStop = num('stopPct')
  const saidPct = num('takeProfitPct')
  const saidTimes = num('takeProfitR') ?? (to ? null : num('leastR'))
  if (to && num('leastR')) to.r = num('leastR')!
  const stopPct = clamp(saidStop ?? (at ? AGENT_LIMITS.stopPct[1] : saidPct != null && !to ? saidPct / (saidTimes ?? 2) : BASICS.stopPct), AGENT_LIMITS.stopPct)
  const saidTarget = saidPct ?? (saidTimes != null && !to ? stopPct * saidTimes : null)
  if (to && saidTimes != null) leftOut.push({ what: ONE_OF.takeProfitR(saidTimes), why: 'It holds one take profit, so it goes by the chart.' })
  else if (saidPct != null && saidTimes != null && (at || Math.abs(saidPct - stopPct * saidTimes) > 5e-4)) leftOut.push({ what: ONE_OF.takeProfitR(saidTimes), why: `It holds one take profit, so it uses your ${pc(saidPct)}.` })
  // With a way out of your own on every side it takes, and no take profit named, nothing closes it before that but the stop.
  const itsWayOut = !to && saidTarget == null && own?.leave != null && [...both].every(x => own.leave![x]?.length || own.leave!.after || own.leave!.at != null)
  const targetPct = itsWayOut || (to && saidPct == null) ? AGENT_LIMITS.targetPct[1] : clamp(saidTarget ?? (saidStop != null || at ? stopPct * 2 : BASICS.targetPct), AGENT_LIMITS.targetPct)
  if (at && !to && !itsWayOut && saidPct == null) at.r = saidTimes ?? 2
  const alike = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const bounds = ([lo, hi]: readonly [number, number]) => `${pc(lo)} to ${pc(hi)}`
  const farStop = saidStop != null && !alike(saidStop, stopPct) ? `You said ${pc(saidStop)}. Its stops are ${bounds(AGENT_LIMITS.stopPct)}.` : null
  if (at) add('stop', SAYS.stop({ stopPct, sides: [...both], own }), farStop ? 'limit' : 'you', [itsChart && !rules.some(r => r.note?.includes(itsChart)) ? itsChart : null, clocked(at.long, at.short), placed, farStop, `Never nearer than ${pc(AGENT_LIMITS.stopPct[0])}. A trade that needs more than ${pc(stopPct)} is skipped.`].filter(Boolean).join(' '))
  else add('stop', SAYS.stop({ stopPct }), saidStop == null ? 'basics' : farStop ? 'limit' : 'you', farStop ? farStop : saidStop == null && saidPct != null && !to ? (saidTimes != null ? `Your take profit is ${n2(saidTimes)} times this.` : 'Half your take profit.') : undefined)
  const times = saidTimes == null || saidPct != null ? null : saidTimes === 1 ? 'As far as your stop.' : `${n2(saidTimes)} times your stop.`
  if (to) add('target', SAYS.target({ targetPct, stopPct, sides: [...both], own }), 'you', [itsChart && !rules.some(r => r.note?.includes(itsChart)) ? itsChart : null, clocked(to.long, to.short), goal, `A trade with less than ${pc(leastTarget(to))} to it is skipped.`].filter(Boolean).join(' '))
  else if (at?.r) add('target', SAYS.target({ targetPct, stopPct, own }), saidTimes == null ? 'basics' : 'you')
  else add('target', SAYS.target({ targetPct }), saidTarget == null ? 'basics' : alike(saidTarget, targetPct) ? 'you' : 'limit', saidTarget != null && !alike(saidTarget, targetPct) ? `You said ${times ? `${n2(saidTimes!)} times your stop` : pc(saidTarget)}. Its take profits are ${bounds(AGENT_LIMITS.targetPct)}.` : times ? times : itsWayOut ? 'You said how it closes, so this is as far as it goes.' : saidTarget == null && saidStop != null ? 'Twice your stop.' : undefined)

  // Leverage: inside what its trades use, practice and real (3×), and the pairs' own, and low enough that the stop fills
  // well before liquidation.
  const saidLev = num('leverage')
  const pairMax = Math.min(...markets.map(m => m.maxLeverage), REAL_LIMITS.maxLeverage)
  // Whole numbers, and never more than you said.
  const wantLev = Math.max(1, Math.floor(saidLev ?? BASICS.leverage))
  let leverage = Math.max(1, Math.min(wantLev, pairMax))
  const beforeStop = leverage
  // The pair closest to liquidation at that leverage decides.
  const tightest = Math.max(1, Math.min(...markets.map(m => m.maxLeverage)))
  while (leverage > 1 && stopPct >= 0.8 * (1 / leverage - maintenanceRate(tightest))) leverage -= 1
  const most = `${pairMax}× is the most it uses${pairMax < REAL_LIMITS.maxLeverage ? ' on these pairs' : ''}.`
  const levNote = leverage < beforeStop ? 'Lower, so the stop fills well before liquidation.' : leverage !== wantLev ? (saidLev == null ? most : `You said ${saidLev}×. ${most}`) : saidLev != null && saidLev !== leverage ? `You said ${saidLev}×. It uses whole numbers.` : undefined
  add('leverage', SAYS.leverage({ leverage }), levNote ? 'limit' : saidLev == null ? 'basics' : 'you', levNote)

  const saidMargin = num('marginPct')
  const marginPct = clamp(saidMargin ?? BASICS.marginPct, AGENT_LIMITS.marginPct)
  add('size', `${pc(marginPct)} of the balance a trade, inside your limits.`, saidMargin == null ? 'basics' : alike(saidMargin, marginPct) ? 'you' : 'limit', saidMargin != null && !alike(saidMargin, marginPct) ? `You said ${pc(saidMargin)}. Its trades are ${bounds(AGENT_LIMITS.marginPct)}.` : undefined)

  const saidWait = num('waitMinutes')
  const cooldownMin = Math.round(clamp(saidWait ?? BASICS.cooldownMin, AGENT_LIMITS.cooldownMin))
  // Asked for, it's after any loss; with a way out of your own and none asked for, only after its stop.
  const anyLoss = own?.leave != null && saidWait != null && saidWait > 0
  add('wait', SAYS.wait({ cooldownMin, own, anyLoss }), saidWait == null ? 'basics' : Math.round(saidWait) === cooldownMin ? 'you' : 'limit', saidWait != null && Math.round(saidWait) !== cooldownMin ? `Its wait is ${AGENT_LIMITS.cooldownMin[0]} to ${AGENT_LIMITS.cooldownMin[1]} minutes.` : undefined)

  const saidDay = num('tradesADay')
  const maxPerDay = Math.round(clamp(saidDay ?? BASICS.maxPerDay, AGENT_LIMITS.maxPerDay))
  add('day', `${plural(maxPerDay, 'trade')} a day at most.`, saidDay == null ? 'basics' : Math.round(saidDay) === maxPerDay ? 'you' : 'limit', saidDay != null && Math.round(saidDay) !== maxPerDay ? `You said ${Math.round(saidDay)}. ${AGENT_LIMITS.maxPerDay[1]} is its most.` : !only && maxPerDay < PRACTICE_PER_DAY ? `With your money. Its practice takes up to ${PRACTICE_PER_DAY} a day.` : undefined)

  // A fast move may be the very thing your own conditions look for: they're only held to one you named.
  const saidMove = num('fastMovePct')
  const anyMove = entry === 'own' && saidMove == null
  const maxMove1h = anyMove ? ANY_MOVE : clamp(saidMove ?? BASICS.maxMove1h, [0.005, 0.2])
  if (!anyMove) add('chase', SAYS.chase({ maxMove1h }), saidMove == null ? 'basics' : alike(saidMove, maxMove1h) ? 'you' : 'limit')

  const WHY: Record<From, string> = { you: '', basics: 'You didn’t say, so it’s from the basics.', limit: 'Inside its limits.' }
  const lines: Rule[] = rules.map(r => ({ key: `said-${r.key}`, text: r.text, why: r.note ?? WHY[r.from], ...(r.from === 'basics' ? {} : { from: 'from your words' }) }))
  return {
    strategy: {
      markets,
      ...(only ? { only: true } : {}),
      sides: [...both],
      withTrendOnly,
      entry,
      ...(rsi != null ? { rsi } : {}),
      ...(rangeH != null ? { rangeH } : {}),
      ...(own ? { own } : {}),
      maxMove1h,
      leverage,
      marginPct,
      stopPct,
      targetPct,
      cooldownMin,
      ...(anyLoss ? { anyLoss } : {}),
      maxPerDay,
      rules: rules.map(r => r.text),
      lines,
      headline: typed(d.headline).slice(0, 140),
      by: 'you',
    },
    rules,
    leftOut,
    ...(no ? { no } : {}),
  }
}

// ---- what is kept ----------------------------------------------------------------------------------------

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_taught (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      words TEXT NOT NULL,
      strategy TEXT NOT NULL,
      rules TEXT NOT NULL,
      left_out TEXT NOT NULL,
      made_at INTEGER NOT NULL,
      at INTEGER,
      since INTEGER,
      keep TEXT NOT NULL DEFAULT 'given'
    );
    CREATE INDEX IF NOT EXISTS agent_taught_by_wallet ON agent_taught (wallet, at);
  `)
  ready = keeps()
}

type Row = { id: number; wallet: string; words: string; strategy: string; rules: string; left_out: string; made_at: number; at: number | null; since: number | null; keep: 'given' | 'trades' }
const out = (r: Row): Taught => ({ id: r.id, words: r.words, strategy: JSON.parse(r.strategy) as Strategy, rules: JSON.parse(r.rules) as TaughtRule[], leftOut: JSON.parse(r.left_out) as LeftOut[], at: r.at, since: r.since, keep: r.keep })

/** The strategy you last gave it in words, whether or not it trades by it now. */
export function taughtOf(wallet: string): Taught | null {
  table()
  const r = db().prepare('SELECT * FROM agent_taught WHERE wallet = ? AND at IS NOT NULL ORDER BY at DESC, id DESC LIMIT 1').get(wallet) as Row | undefined
  return r ? out(r) : null
}

/** The same, only while it trades by it. */
export function givenOf(wallet: string): Taught | null {
  const t = taughtOf(wallet)
  return t?.keep === 'given' ? t : null
}

/** One it has read and you haven't given it yet, or null. */
export function draftOf(wallet: string, id: number): Taught | null {
  table()
  const r = db().prepare('SELECT * FROM agent_taught WHERE wallet = ? AND id = ?').get(wallet, id) as Row | undefined
  return r ? out(r) : null
}

/** Keeps what it read from your words until you give it, or read others (one waits at a time). */
export function saveDraft(wallet: string, words: string, s: Pick<ReturnType<typeof strategyOf>, 'strategy' | 'rules' | 'leftOut'>): Taught {
  table()
  const strategy: Strategy = { ...s.strategy, at: now() }
  const id = db()
    .transaction(() => {
      db().prepare('DELETE FROM agent_taught WHERE wallet = ? AND at IS NULL').run(wallet)
      return Number(db().prepare('INSERT INTO agent_taught (wallet, words, strategy, rules, left_out, made_at) VALUES (?, ?, ?, ?, ?, ?)').run(wallet, words, JSON.stringify(strategy), JSON.stringify(s.rules), JSON.stringify(s.leftOut), now()).lastInsertRowid)
    })
    .immediate()
  return draftOf(wallet, id)!
}

/** You give it: from now it trades by your words, and its practice counts from here. */
export function giveDraft(wallet: string, id: number): Taught {
  const d = draftOf(wallet, id)
  if (!d) throw new Error('Read your words again first: this one is gone.')
  const t = now()
  db().prepare("UPDATE agent_taught SET at = ?, since = ?, keep = 'given', strategy = ? WHERE wallet = ? AND id = ?").run(t, t, JSON.stringify({ ...d.strategy, at: t }), wallet, id)
  return draftOf(wallet, id)!
}

/** Trade by your words, or by the strategy from your trades. Its practice counts from the switch. False when nothing changed. */
export function setTaughtKeep(wallet: string, keep: Taught['keep']): boolean {
  const t = taughtOf(wallet)
  if (!t || t.keep === keep) return false
  db().prepare('UPDATE agent_taught SET keep = ?, since = ? WHERE wallet = ? AND id = ?').run(keep, now(), wallet, t.id)
  return true
}

/** What the screens show of it, beside what it learned. Your words themselves stay in /api/agent/teach; `setup`: they're one of the setups it comes with. */
export type TaughtInfo = { at: number; since: number; keep: Taught['keep']; setup?: SetupKey }

/** What your agent knows, with the strategy you gave it laid in while it trades by it. What it learned stays underneath. */
export function withTaught(learned: Learned, wallet: string): Learned {
  const t = taughtOf(wallet)
  if (!t || t.at == null) return learned
  const its = setupOf(t.words)
  const taught: TaughtInfo = { at: t.at, since: t.since ?? t.at, keep: t.keep, ...(its && { setup: its.key }) }
  return t.keep === 'given' ? { ...learned, strategy: t.strategy, needed: 0, taught } : { ...learned, taught }
}
