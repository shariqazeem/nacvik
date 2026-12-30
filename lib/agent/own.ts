import { andList } from '@/lib/client/format'
import { AGENT_LIMITS } from './limits'

/**
 * Your own conditions: "the 9 EMA crosses above the 21 on the 1-hour chart, while price is above VWAP". Claude only
 * reads your words into these (lib/agent/claude.ts); whether one holds is worked out from closed candles in
 * ./ownread.ts, the same way for past prices, practice and real money. What you read of them on screen is written here,
 * from the conditions themselves, so the screen is what it trades.
 *
 * As the way in (`entry: 'own'`) it goes in when everything you named becomes true on a closed 15-minute candle, once:
 * "RSI under 30" is one trade when it gets there, not one for every minute it stays there. Beside another way in ("a dip
 * in an uptrend, only on high volume", `also`) they only have to be true at that moment.
 *
 * The same conditions can say when it leaves ("sell when RSI is over 70", `leave`), beside any way in: it closes on the
 * first candle after it went in on which they come true, or after the time you gave, unless its stop or its take profit
 * came first. Those two stand on the exchange all the while. Pure, for the screens too.
 */

export const OWN_TF = ['15m', '1h', '4h', '1d'] as const
export type OwnTf = (typeof OWN_TF)[number]
export const OWN_MS: Record<OwnTf, number> = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 }

export const OWN_OF = [
  'close', 'open', 'high', 'low',
  'ema', 'sma', 'bollinger-upper', 'bollinger-middle', 'bollinger-lower', 'supertrend',
  'cloud-top', 'cloud-bottom', 'conversion-line', 'base-line',
  'highest', 'lowest', 'middle', 'vwap', 'today-open', 'today-high', 'today-low', 'yesterday-high', 'yesterday-low', 'yesterday-close', 'stretch-high', 'stretch-low',
  'rsi', 'stochastic', 'stochastic-signal', 'stoch-rsi', 'stoch-rsi-signal', 'mfi', 'adx',
  'macd', 'macd-signal', 'macd-histogram',
  'change', 'atr', 'volume', 'volume-average',
  'number',
] as const
export type OwnOf = (typeof OWN_OF)[number]

/**
 * One value: what it is, on which candles, its length and factor, how many candles back, and times a number (2× its average;
 * 3% above is 1.03). A stretch of the day ("the Asian range", "the first hour") is `n` minutes long, from the hour `k` of UTC.
 */
export type OwnValue = { of: OwnOf; tf: OwnTf; n?: number; k?: number; ago?: number; times?: number }

export const OWN_IS = ['above', 'below', 'crosses-above', 'crosses-below', 'rising', 'falling', 'near'] as const
export type OwnIs = (typeof OWN_IS)[number]

/**
 * One condition. `b` is what it's held against (nothing for rising and falling), `pct` how near is near, `run` how many
 * candles in a row. Without `last` it has to be so on the newest candle. With it, on one of the last so many of its chart
 * ("RSI was under 30 in the last 5 candles"), and those of a list with the same `event` on one and the same candle.
 * `first`: that candle came before the one it goes in on ("a golden cross, then a pullback"), the events in the order of
 * their numbers, each at most `last` candles after the one before.
 */
export type OwnCond = { a: OwnValue; is: OwnIs; b?: OwnValue; pct?: number; run?: number; last?: number; event?: number; first?: true }

/** A side's conditions: any of the lists, and everything in that list. */
export type OwnSide = OwnCond[][]
/** What closes a trade besides its stop and its take profit: a side's conditions, `after` so many minutes, or `at` an hour of the UTC day. Whatever comes first. */
export type OwnLeave = { long?: OwnSide; short?: OwnSide; after?: number; at?: number }
/** The one a trade goes in with. `from` is the close of the candle its setup was on (ms): what comes true from there on closes it, also when that's before it was filled. */
export type WentWith = OwnLeave & { from?: number }
/** A stretch of the day in hours of UTC: [13.5, 20] is from 13:30, and [22, 6] goes over midnight. */
export type OwnHours = [from: number, to: number]
/**
 * Where a stop or a take profit goes when that's a place on the chart: "under the last low", "at the 21 EMA", "1.5 ATR
 * away", "at resistance". A price is read like any other value, on the candles that have closed when the trade goes in, and
 * the line stands `pad` percent under it for a long and over it for a short, or `atr` times that chart's ATR: past the low
 * for a stop, and before the high for a take profit. A value in percent is how far away it stands. `level`: the nearest
 * support or resistance.
 */
export type OwnPlace = { long?: OwnValue; short?: OwnValue; level?: true; pad?: number; atr?: number }
/**
 * Its stop. `r`: the take profit as so many times the way to it, and never nearer than `least` (a share of the price). The
 * strategy's stopPct is then the furthest it may be: a trade that needs more doesn't go in (./chartstop.ts).
 */
export type OwnStop = OwnPlace & { r?: number; least?: number }
/**
 * Its take profit. The strategy's targetPct is then the furthest it goes. A trade with less than `least` to it doesn't go
 * in, nor one where it's less than `r` times as far as the stop ("only if it's 2R").
 */
export type OwnTarget = OwnPlace & { r?: number; least?: number }
/** Where that is for a trade that goes in now: a price, or a share of the price away. */
export type PlaceNow = { price: number } | { away: number }
/** `hours`: when in the day it may go in, any of them. `days`: 0 is Sunday. `also`: they stand beside another way in. */
export type Own = { long?: OwnSide; short?: OwnSide; hours?: OwnHours[]; days?: number[]; also?: true; leave?: OwnLeave; stop?: OwnStop; target?: OwnTarget }

export type OwnRow = { cond: OwnCond; holds: boolean | null; a: number | null; b: number | null }
/** One side now: whether everything holds, whether that has just begun, and the list nearest to it with its values. */
export type OwnNow = { met: boolean; began: boolean; rows: OwnRow[]; inTime: boolean }

/** Why a trade is to be closed now: when that came true (ms), and what did, with its values. No rows: its time was up. */
export type OwnLeft = { at: number; rows: OwnRow[] }

/** The most conditions one strategy holds, those it leaves on among them. */
export const OWN_MOST = 12
/** The most candles back something that came before may lie. */
export const LAST_MOST = 50

/** A condition by itself, whenever it has to be so. */
export const itself = ({ last: _, event: __, first: ___, ...c }: OwnCond): OwnCond => c
/** What happened on one candle: its conditions, by their places in the list. */
export type OwnEvent = { at: number[]; conds: OwnCond[]; last: number }
/** A list by when each has to be so: on the newest candle, on one of the last ones, and what came first, in its order. */
export function byWhen(list: OwnCond[]): { now: number[]; lately: OwnEvent[]; first: OwnEvent[] } {
  const now: number[] = []
  const [lately, first] = [new Map<number, OwnEvent>(), new Map<number, OwnEvent>()]
  list.forEach((c, i) => {
    if (!c.last) return void now.push(i)
    const [of, n] = [c.first ? first : lately, c.event ?? 0]
    const e = of.get(n) ?? { at: [], conds: [], last: 0 }
    e.at.push(i)
    e.conds.push(c)
    e.last = Math.max(e.last, c.last)
    of.set(n, e)
  })
  return { now, lately: [...lately.values()], first: [...first.entries()].sort((a, b) => a[0] - b[0]).map(([, e]) => e) }
}
/** The shortest and the longest it can hold a trade by the clock, in minutes: one candle, and two weeks. */
export const LEAVE_AFTER = [15, 14 * 1_440] as const

/** Whether they have a say in how it goes in. With only a way out in them, how it goes in is another way's alone. */
export const saysWhen = (own: Own | undefined): own is Own => Boolean(own && (own.long?.length || own.short?.length || own.hours || own.days || own.also))

/** The sides your conditions can take it in on: the ones that have some. With only a time named, either. */
export const ownSides = (own: Own): ('long' | 'short')[] => (['long', 'short'] as const).filter(x => own[x]?.length || !(own.long?.length || own.short?.length))
/** "Buy at 13:30 UTC": the time is how it goes in, and nothing another way in is held to. */
export const timeOnly = (own: Own) => !own.also && !own.long?.length && !own.short?.length
/** Whether they are a way in themselves, rather than something to be true beside another one, or only the days it may. */
export const goesIn = (own: Own | undefined): own is Own => Boolean(own && !own.also && (own.long?.length || own.short?.length || own.hours?.length))
/** Beside another way in: whether that one may go in now. Conditions that were the way in themselves, before you changed it, no longer count; the hours you gave still do. */
export const lets = (own: Own, now: OwnNow): boolean => (own.also ? now.met : timeOnly(own) || now.inTime)

type Unit = 'price' | 'index' | 'macd' | 'percent' | 'volume' | 'any'
type Range = readonly [usual: number, least: number, most: number]
const AVERAGE: Range = [20, 2, 200]
const BAND: Range = [20, 5, 100]
const DEVIATIONS: Range = [2, 0.5, 4]
const INDEX: Range = [14, 2, 50]
const SPAN: Range = [20, 2, 500]
const STRETCH: Range = [60, 15, 1_425]
const BEGINS: Range = [0, 0, 23.75]
/** What each value is measured in, its usual length and factor, and the ones it reads. */
export const SPEC: Record<OwnOf, { unit: Unit; n?: Range; k?: Range }> = {
  close: { unit: 'price' },
  open: { unit: 'price' },
  high: { unit: 'price' },
  low: { unit: 'price' },
  ema: { unit: 'price', n: AVERAGE },
  sma: { unit: 'price', n: AVERAGE },
  'bollinger-upper': { unit: 'price', n: BAND, k: DEVIATIONS },
  'bollinger-middle': { unit: 'price', n: BAND },
  'bollinger-lower': { unit: 'price', n: BAND, k: DEVIATIONS },
  supertrend: { unit: 'price', n: [10, 5, 50], k: [3, 1, 6] },
  'cloud-top': { unit: 'price' },
  'cloud-bottom': { unit: 'price' },
  'conversion-line': { unit: 'price' },
  'base-line': { unit: 'price' },
  highest: { unit: 'price', n: SPAN },
  lowest: { unit: 'price', n: SPAN },
  middle: { unit: 'price', n: SPAN },
  vwap: { unit: 'price' },
  'today-open': { unit: 'price' },
  'today-high': { unit: 'price' },
  'today-low': { unit: 'price' },
  'yesterday-high': { unit: 'price' },
  'yesterday-low': { unit: 'price' },
  'yesterday-close': { unit: 'price' },
  'stretch-high': { unit: 'price', n: STRETCH, k: BEGINS },
  'stretch-low': { unit: 'price', n: STRETCH, k: BEGINS },
  rsi: { unit: 'index', n: INDEX },
  stochastic: { unit: 'index', n: [14, 5, 50] },
  'stochastic-signal': { unit: 'index', n: [14, 5, 50] },
  'stoch-rsi': { unit: 'index', n: [14, 5, 50] },
  'stoch-rsi-signal': { unit: 'index', n: [14, 5, 50] },
  mfi: { unit: 'index', n: INDEX },
  adx: { unit: 'index', n: [14, 5, 50] },
  macd: { unit: 'macd' },
  'macd-signal': { unit: 'macd' },
  'macd-histogram': { unit: 'macd' },
  change: { unit: 'percent', n: [1, 1, 500] },
  atr: { unit: 'percent', n: [14, 5, 50] },
  volume: { unit: 'volume' },
  'volume-average': { unit: 'volume', n: AVERAGE },
  number: { unit: 'any' },
}

/** What stands on the other side of the price: a low for a high. The rest is the same both ways. */
const ACROSS: Partial<Record<OwnOf, OwnOf>> = Object.fromEntries(
  ([['low', 'high'], ['lowest', 'highest'], ['bollinger-lower', 'bollinger-upper'], ['cloud-bottom', 'cloud-top'], ['today-low', 'today-high'], ['yesterday-low', 'yesterday-high'], ['stretch-low', 'stretch-high']] as [OwnOf, OwnOf][]).flatMap(([a, b]) => [[a, b], [b, a]]),
)
export const across = (v: OwnValue): OwnValue => ({ ...v, of: ACROSS[v.of] ?? v.of })

/** Read off the UTC day's 15-minute candles, whatever chart was named beside them. */
export const OF_DAY: readonly OwnOf[] = ['vwap', 'today-open', 'today-high', 'today-low', 'yesterday-high', 'yesterday-low', 'yesterday-close', 'stretch-high', 'stretch-low']
export const STRETCHES: readonly OwnOf[] = ['stretch-high', 'stretch-low']
export const frameOf = (v: OwnValue): OwnTf => (OF_DAY.includes(v.of) ? '15m' : v.tf)
export const lengthOf = (v: OwnValue): number => v.n ?? SPEC[v.of].n?.[0] ?? 0
export const factorOf = (v: OwnValue): number => v.k ?? SPEC[v.of].k?.[0] ?? 0

// ---- what can't be read, said once, before anything trades by it ---------------------------------------------

const whole = (x: number | undefined, lo: number, hi: number) => x == null || (Number.isInteger(x) && x >= lo && x <= hi)

/** Why it can't trade by a condition, or null when it can. `onePair`: it keeps to one pair, so a price in dollars means something. */
export function problemOf(c: OwnCond, o: { onePair: boolean }): string | null {
  for (const v of [c.a, c.b]) {
    if (!v) continue
    const s = SPEC[v.of]
    if (v.of === 'number') {
      if (!Number.isFinite(v.n)) return 'It isn’t clear which number.'
      continue
    }
    if (STRETCHES.includes(v.of) && !(whole(v.n, STRETCH[1], STRETCH[2]) && lengthOf(v) % 15 === 0 && factorOf(v) % 0.25 === 0)) return 'It reads a stretch of the day in quarter hours, 15 minutes to a day.'
    if (s.n && !whole(v.n, s.n[1], s.n[2])) return `It reads ${s.n[1]} to ${s.n[2]} candles there.`
    if (s.k && v.k != null && !(v.k >= s.k[1] && v.k <= s.k[2])) return `That number can be ${s.k[1]} to ${s.k[2]}.`
    if (!whole(v.ago, 0, 20)) return 'It looks back 20 candles at most.'
    if (!whole(c.last, 1, LAST_MOST)) return `It looks back ${LAST_MOST} candles at most.`
    if (v.times != null && !(v.times > 0 && v.times <= 100)) return 'It isn’t clear which number.'
  }
  const [ua, ub] = [SPEC[c.a.of].unit, c.b ? SPEC[c.b.of].unit : null]
  if (c.is === 'rising' || c.is === 'falling') return ua === 'any' || c.b ? 'It isn’t clear what should rise or fall.' : whole(c.run, 1, 10) ? null : 'It counts 10 candles in a row at most.'
  if (!c.b || ub == null) return 'It isn’t clear what to hold it against.'
  if (ua === 'any') return 'It isn’t clear what to look at.'
  if (ub !== 'any' && ua !== ub) return 'Those two can’t be held against each other.'
  if (c.is === 'near' && !(ua === 'price' && c.pct != null && c.pct > 0 && c.pct <= 20)) return 'It isn’t clear how near is near.'
  if (c.b.of === 'number') {
    if (ua === 'price' && !o.onePair) return 'A price in dollars needs one pair: name the one it’s for.'
    if (ua === 'price' && !(c.b.n! > 0)) return 'It isn’t clear which number.'
    if (ua === 'volume') return 'It holds a candle’s volume against its average.'
    if (ua === 'macd' && c.b.n !== 0) return 'It holds MACD against its signal line, or 0.'
    if (ua === 'index' && !(c.b.n! > 0 && c.b.n! < 100)) return 'That runs from 0 to 100.'
  }
  return null
}

/** Why its stop or its take profit can't stand there, or null when it can. */
export function placeProblemOf(v: OwnValue, o: { onePair: boolean; name?: string }): string | null {
  if (v.of === 'atr') return v.times != null && !(v.times > 0 && v.times <= 10) ? 'It isn’t clear how many ATR.' : problemOf({ a: { ...v, times: undefined }, is: 'rising' }, o)
  return SPEC[v.of].unit === 'price' || v.of === 'number' ? problemOf({ a: { of: 'close', tf: '15m' }, is: 'below', b: v }, o) : `That isn’t a price a ${o.name ?? 'stop'} can stand at.`
}

// ---- in words ------------------------------------------------------------------------------------------------

export const CHART: Record<OwnTf, string> = { '15m': 'the 15-minute chart', '1h': 'the 1-hour chart', '4h': 'the 4-hour chart', '1d': 'the daily chart' }
const n2 = (x: number) => String(Number(x.toFixed(2)))
const usd = (x: number) => `$${Number(x.toPrecision(8)).toLocaleString('en-US', { maximumFractionDigits: 10 })}`

/** So many candles as a time, when it's a whole one: "24-hour", "20-day". */
function spanOf(v: OwnValue): { n: number; unit: 'hour' | 'day' } | null {
  const h = (lengthOf(v) * OWN_MS[v.tf]) / 3_600_000
  if (v.tf === '1d') return { n: h / 24, unit: 'day' }
  return Number.isInteger(h) ? { n: h, unit: 'hour' } : null
}
/** A daily candle is a whole day of UTC: "the last day" would be heard as the last 24 hours, which are 24 candles of an hour. */
function lately(v: OwnValue): string {
  const s = spanOf(v)
  if (!s) return `the last ${lengthOf(v)} candles`
  const unit = s.unit === 'day' ? 'full UTC day' : s.unit
  return s.n === 1 ? `the last ${unit}` : `the last ${s.n} ${unit}s`
}

/** Whether you'd need to be told which chart it's on: a price is a price, and a day's or a 24-hour high says so itself. */
function chartOf(v: OwnValue): OwnTf | null {
  if (v.of === 'number' || OF_DAY.includes(v.of)) return null
  if ((v.of === 'highest' || v.of === 'lowest' || v.of === 'middle' || v.of === 'change') && spanOf(v) && !v.ago) return null
  if (v.of === 'close' && v.tf === '15m' && !v.ago) return null
  return v.tf
}

const PLAIN: Partial<Record<OwnOf, string>> = {
  'bollinger-middle': 'the middle Bollinger band',
  'cloud-top': 'the top of the Ichimoku cloud',
  'cloud-bottom': 'the bottom of the Ichimoku cloud',
  'conversion-line': 'Ichimoku’s conversion line',
  'base-line': 'Ichimoku’s base line',
  vwap: 'the day’s VWAP',
  'today-open': 'today’s open',
  'today-high': 'today’s high',
  'today-low': 'today’s low',
  'yesterday-high': 'yesterday’s high',
  'yesterday-low': 'yesterday’s low',
  'yesterday-close': 'yesterday’s close',
  macd: 'MACD',
  'macd-histogram': 'the MACD histogram',
  volume: 'volume',
}
const NAMED: Partial<Record<OwnOf, string>> = { 'bollinger-upper': 'the upper Bollinger band', 'bollinger-lower': 'the lower Bollinger band', supertrend: 'Supertrend' }
const INDEXES: Partial<Record<OwnOf, string>> = { rsi: 'RSI', stochastic: 'Stochastic', 'stoch-rsi': 'Stoch RSI', mfi: 'MFI', adx: 'ADX', atr: 'ATR' }
const SIGNAL_OF: Partial<Record<OwnOf, OwnOf>> = { 'stochastic-signal': 'stochastic', 'stoch-rsi-signal': 'stoch-rsi', 'macd-signal': 'macd' }

const QUARTER = 'a 15-minute close'
/** A stretch of the day in hours, for whoever's clock: from, to. */
export const stretchOf = (v: OwnValue): OwnHours => [factorOf(v), (factorOf(v) + lengthOf(v) / 60) % 24]
const stretchWords = (v: OwnValue) => ((h: OwnHours) => `${clock(h[0])} to ${clock(h[1])}`)(stretchOf(v))
/** One value by name. `beside`: what it's held against. `on`: it says its own chart. */
function nameOf(v: OwnValue, beside: OwnValue | undefined, on: boolean): string {
  const [n, k, s] = [lengthOf(v), factorOf(v), SPEC[v.of]]
  const back = v.ago ? (v.ago === 1 ? ' a candle ago' : ` ${v.ago} candles ago`) : ''
  const at = on && chartOf(v) ? ` of ${CHART[v.tf]}` : ''
  const of = (name: string) => `${name}${back}${at}`
  const line = SIGNAL_OF[v.of]
  if (line) return of(beside?.of === line ? 'its signal line' : `the ${line === 'macd' ? 'MACD' : INDEXES[line]} signal line`)
  // Beside a value of a longer chart, "price … on the 1-hour chart" would be an hourly close.
  if (v.of === 'close' && v.tf === '15m' && !back && beside && chartOf(beside) && beside.tf !== '15m') return QUARTER
  if (v.of === 'close') return back || at ? of('the close') : 'price'
  if (v.of === 'open' || v.of === 'high' || v.of === 'low') return of(back ? `the ${v.of}` : `the candle’s ${v.of}`)
  if (v.of === 'ema' || v.of === 'sma') return of(`the ${n} ${v.of.toUpperCase()}`)
  if (v.of === 'highest' || v.of === 'lowest') {
    const span = spanOf(v)
    const its = beside && ['close', 'open', 'high', 'low'].includes(beside.of) ? 'its' : 'the'
    return of(`${its} ${span ? `${span.n}-${span.unit}` : `${n}-candle`} ${v.of === 'highest' ? 'high' : 'low'}`)
  }
  if (v.of === 'middle') return of(`the middle of the ${((span: ReturnType<typeof spanOf>) => (span ? `${span.n}-${span.unit}` : `${n}-candle`))(spanOf(v))} range`)
  if (STRETCHES.includes(v.of)) return of(`the ${v.of === 'stretch-high' ? 'high' : 'low'} of ${stretchWords(v)} UTC`)
  if (v.of === 'change') return of(`price’s move over ${lately(v)}`)
  if (v.of === 'volume-average') return of(beside?.of === 'volume' ? `its ${n}-candle average` : `the ${n}-candle average volume`)
  if (NAMED[v.of]) return of(`${NAMED[v.of]}${n === s.n![0] && k === s.k![0] ? '' : ` (${n}, ${n2(k)})`}`)
  if (INDEXES[v.of]) return of(`${INDEXES[v.of]}${n === s.n![0] ? '' : ` ${n}`}`)
  if (v.of === 'number') {
    const x = (v.n ?? 0) * (v.times ?? 1)
    const unit = beside ? SPEC[beside.of].unit : 'any'
    return unit === 'price' ? usd(x) : `${x < 0 ? '−' : ''}${n2(Math.abs(x))}${unit === 'percent' ? '%' : ''}`
  }
  return of(PLAIN[v.of] ?? v.of)
}

/** One condition: "the 9 EMA crosses above the 21 EMA". `past` says it as something that has just happened, `was` as something that was so on an earlier candle. */
function oneWords(c: OwnCond, o: { on: boolean; past?: boolean; was?: boolean }): string {
  const { a, b } = c
  const A = nameOf(a, b, o.on)
  const [is, isnt] = o.was ? ['was', 'wasn’t'] : ['is', 'isn’t']
  if (c.is === 'rising' || c.is === 'falling') {
    const up = c.is === 'rising'
    const run = c.run ?? 1
    if (a.of === 'close') return `price closed ${up ? 'higher' : 'lower'}${run > 1 ? ` ${run} candles in a row` : ' than the candle before'}`
    if (run > 1) return `${A} ${o.was ? (up ? 'rose' : 'fell') : `has ${up ? 'risen' : 'fallen'}`} ${run} candles in a row`
    return `${A} ${is} ${up ? 'rising' : 'falling'}`
  }
  const up = c.is === 'above' || c.is === 'crosses-above'
  const cross = c.is === 'crosses-above' || c.is === 'crosses-below'
  // A candle that closed up is a close above its own open.
  if (!cross && c.is !== 'near' && a.of === 'close' && b?.of === 'open' && a.tf === b.tf && (a.ago ?? 0) === (b.ago ?? 0) && !b.times) {
    const which = !a.ago ? (o.was ? 'a candle' : 'the last candle') : a.ago === 1 ? 'the candle before it' : `the candle ${a.ago} before it`
    return `${which} closed ${up ? 'up' : 'down'}`
  }
  if (c.is === 'near') return `${A} ${is} within ${n2(c.pct ?? 0)}% of ${nameOf(b!, a, o.on)}${b!.of !== 'number' && (b!.times ?? 1) !== 1 ? ` ${b!.times! > 1 ? 'plus' : 'less'} ${n2(Math.abs(b!.times! - 1) * 100)}%` : ''}`
  if (a.of === 'change' && b?.of === 'number' && !cross) {
    const x = (b.n ?? 0) * (b.times ?? 1)
    // Of an earlier candle "the last 4 hours" would be heard as the ones up to now.
    const over = `over ${o.was ? lately(a).replace(/^the last (?=\d)/, '').replace(/^the last (?=hour)/, 'an ').replace(/^the last /, 'a ') : lately(a)}`
    if (x === 0) return `price ${is} ${up ? 'up' : 'down'} ${over}`
    // Under +5% it may as well have fallen: that isn't "up less than 5%".
    return up === x > 0 ? `price ${is} ${x > 0 ? 'up' : 'down'} more than ${n2(Math.abs(x))}% ${over}` : `price ${isnt} ${x > 0 ? 'up' : 'down'} ${n2(Math.abs(x))}% or more ${over}`
  }
  const B = nameOf(b!, a, o.on)
  const goes = cross ? `${o.past || o.was ? 'crossed' : 'crosses'} ${up ? 'above' : 'below'}` : null
  const unit = SPEC[a.of].unit
  const times = b!.of === 'number' ? 1 : (b!.times ?? 1)
  if (unit === 'price' && times !== 1) {
    const p = n2(Math.abs(times - 1) * 100)
    // "More than 3% below it" reads as you'd say it; a band the other way is said as one.
    if (!goes && up === times > 1) return `${A} ${is} more than ${p}% ${up ? 'above' : 'below'} ${B}`
    return `${A} ${goes ?? `${is} ${up ? 'above' : 'below'}`} ${B} ${times > 1 ? 'plus' : 'less'} ${p}%`
  }
  const stands = goes ?? `${is} ${unit === 'price' ? (up ? 'above' : 'below') : up ? 'over' : 'under'}`
  return `${A} ${stands} ${times !== 1 ? `${n2(times)}× ` : ''}${B}`
}

const candles = (n: number) => (n === 1 ? 'one candle' : `at most ${n} candles`)
/** Everything a list waits for, by when: what has to be so now, "RSI was under 30 within the last 5 candles", and ", at most 20 candles after the 50 EMA crossed above the 200 EMA". */
function listWords(l: OwnCond[], one: (c: OwnCond, was: boolean) => string): string {
  const { now, lately, first } = byWhen(l)
  const was = (e: OwnEvent) => andList(e.conds.map(c => one(c, true)))
  // In the order you gave them, but for what happened together: its own "and" would run into the others'.
  const parts = [
    ...[...now.map(i => [i, one(l[i], false)] as const), ...lately.filter(e => e.conds.length === 1).map(e => [e.at[0], `${was(e)} within the last ${e.last} candles`] as const)].sort((a, b) => a[0] - b[0]).map(x => x[1]),
    ...lately.filter(e => e.conds.length > 1).map(e => `${was(e)} on one of the last ${e.last} candles`),
  ]
  const text = andList(parts)
  if (!first.length) return text
  const last = Math.max(...first.map(e => e.last))
  if (!text) return `${first.map(was).join(' and then ')} ${candles(last)} before`
  return first.length === 1 ? `${text}, ${candles(last)} after ${was(first[0])}` : `${text}, after ${first.map(was).join(' and then ')}, ${candles(last)} from one to the next`
}

/** Which chart a condition is on, or null when it needs none named. A price held against the candle before it does: that says which candle. */
function oneChart(c: OwnCond): OwnTf | null | 'mixed' {
  const on = new Set([c.a, c.b].flatMap(v => (v && (chartOf(v) || (v.of === 'close' && !c.b)) ? [v.tf] : [])))
  return on.size > 1 ? 'mixed' : ([...on][0] ?? null)
}
function said(lists: OwnSide, past?: boolean, before?: boolean): string {
  // Said once at the end only when all of them are on it: a price beside an hourly RSI is looked at each quarter of an hour.
  const on = new Set(lists.flat().map(oneChart))
  const chart = on.size > 1 ? 'mixed' : ([...on][0] ?? null)
  const list = (l: OwnCond[]) =>
    listWords(l, (c, late) => {
      const was = late || before
      if (chart !== 'mixed') return oneWords(c, { on: false, past, was })
      const its = oneChart(c)
      return its === 'mixed' ? oneWords(c, { on: true, past, was }) : `${oneWords(c, { on: false, past, was })}${its ? ` on ${CHART[its]}` : ''}`
    })
  const text = lists.map(list).join(', or when ')
  return chart && chart !== 'mixed' ? `${text}${lists.flat().length > 1 ? ',' : ''} on ${CHART[chart]}` : text
}

/** One value by its name, as in a condition: "RSI", "price", "the 9 EMA". */
export const valueWords = (v: OwnValue): string => nameOf(v, undefined, false)
/** One of several conditions on its own: "RSI is under 20", and its chart when they aren't all on one. */
export const condWords = (c: OwnCond, all: OwnCond[]): string => (new Set(all.map(oneChart)).size > 1 ? said([[c]]) : listWords([c], (x, was) => oneWords(x, { on: false, was })))

/** Everything one side waits for: "the 9 EMA crosses above the 21 EMA and RSI is under 40, on the 1-hour chart". Null when it names nothing. */
export const whenWords = (own: Own, side: 'long' | 'short'): string | null => (own[side]?.length ? said(own[side]!) : null)

export const clock = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
function daysWords(days: number[]): string {
  // From Monday, the way a week is said.
  const d = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  const run = d.every((x, i) => !i || (x + 6) % 7 === ((d[i - 1] + 6) % 7) + 1)
  if (d.length === 2 && d[0] === 6 && d[1] === 0) return 'at weekends'
  return d.length > 2 && run ? `${DAYS[d[0]]} to ${DAYS[d[d.length - 1]]}` : `on ${andList(d.map(x => `${DAYS[x]}s`))}`
}
const orList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`)
/** When it goes in at all: "between 08:00 and 16:00 UTC, Monday to Friday". Null at any time. */
export function timeWords(own: Pick<Own, 'hours' | 'days'>): string | null {
  const hours = own.hours?.length && own.hours.every(([from, to]) => from !== to) ? `between ${orList(own.hours.map(([from, to]) => `${clock(from)} and ${clock(to)}`))} UTC` : null
  const days = own.days && own.days.length && own.days.length < 7 ? daysWords(own.days) : null
  return hours && days ? `${hours}, ${days}` : (hours ?? days)
}
/** Those as a rule of their own. Null when there are none, or when the time is how it goes in. */
export const hoursWords = (own: Own): string | null => ((t: string | null) => (t && !timeOnly(own) ? `Only ${t}.` : null))(timeWords(own))
export const spanWords = (min: number) => ((n: number, one: string) => `${n2(n)} ${one}${n === 1 ? '' : 's'}`)(...((min % 1_440 === 0 ? [min / 1_440, 'day'] : min >= 60 && min % 30 === 0 ? [min / 60, 'hour'] : [min, 'minute']) as [number, string]))
/** How it leaves, as a rule of its own: "Close a long when RSI is over 70, on the 1-hour chart, or after 4 hours." Null when only its stop and take profit end a trade. */
export function leaveWords(own: Pick<Own, 'leave'>, sides: readonly ('long' | 'short')[]): string | null {
  const l = own.leave
  if (!l) return null
  const [lo, sh] = (['long', 'short'] as const).map(x => (sides.includes(x) && l[x]?.length ? said(l[x]!) : null))
  const after = [l.after ? `after ${spanWords(l.after)}` : null, l.at != null ? `at ${clock(l.at)} UTC` : null].filter(Boolean).join(', or ') || null
  if (!lo && !sh) return after ? `Close it ${after}.` : null
  const tail = after ? `, or ${after}` : ''
  if (sides.length === 1 || lo === sh) return `Close it when ${lo ?? sh}${tail}.`
  // One side with a way out and the other without: the time holds for both, so it's said on its own.
  if (!lo || !sh) return `Close a ${lo ? 'long' : 'short'} when ${lo ?? sh}${tail}.${after ? ` Close a ${lo ? 'short' : 'long'} ${after}.` : ''}`
  return `Close a long when ${lo}${tail}. Close a short when ${sh}${tail}.`
}
/** The same beside a trade it's in, or asks for: "when RSI is over 70 on the 1-hour chart, or after 4 hours". */
export const closesWords = (leave: OwnLeave | null | undefined, side: 'long' | 'short'): string | null => (leave ? (leaveWords({ leave }, [side])?.replace(/^Close it |\.$/g, '') ?? null) : null)
/** A side's stop or take profit by its place: "0.1% under the 10-hour low", "at the 21 EMA", "1.5 ATR away". */
function standsAt(s: OwnPlace, side: 'long' | 'short', end: 'stop' | 'target'): string {
  const long = side === 'long'
  const beyond = s.atr ? `${n2(s.atr)} ATR ` : s.pad ? `${n2(s.pad)}% ` : ''
  const at = beyond ? `${beyond}${long ? 'under' : 'over'}` : 'at'
  if (s.level) return `${at} the nearest ${long === (end === 'stop') ? 'support' : 'resistance'}`
  const v = s[side]
  if (!v) return 'at its own place'
  if (v.of === 'atr') return `${n2(v.times ?? 1)} ${INDEXES.atr}${lengthOf(v) === SPEC.atr.n![0] ? '' : ` (${lengthOf(v)})`} away`
  if (v.of === 'number') return `${at} ${usd((v.n ?? 0) * (v.times ?? 1))}`
  return `${at} ${CANDLES.includes(v.of) && !v.ago ? `the last candle’s ${v.of}` : nameOf(v, undefined, false)}`
}
const CANDLES: readonly OwnOf[] = ['open', 'high', 'low', 'close']
const pc = (x: number) => `${n2(x * 100)}%`
/** The same for every side it takes, with its chart: "0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short". */
export function placeWords(s: OwnPlace, sides: readonly ('long' | 'short')[], end: 'stop' | 'target' = 'stop'): string {
  const on = (['long', 'short'] as const).filter(x => sides.includes(x) || !sides.length)
  const each = on.map(x => standsAt(s, x, end))
  const chart = ((v: OwnValue | undefined) => (v && !s.level && chartOf(v) ? `, on ${CHART[v.tf]}` : ''))(s[on[0]])
  return `${on.length === 1 || each[0] === each[1] ? each[0] : `${each[0]} for a long, ${each[1]} for a short`}${chart}`
}
/** As a rule: "Stop 1.5 ATR away, on the 1-hour chart, 8% at most." */
export const stopSays = (s: OwnStop, sides: readonly ('long' | 'short')[], most: number): string => `Stop ${placeWords(s, sides)}, ${mostWords(s, most)}.`
/** How far it goes: "8% away at most". One that's so many ATR away has said "away". */
export const mostWords = (s: OwnStop, most: number): string => `${pc(most)} ${(s.long ?? s.short)?.of === 'atr' ? '' : 'away '}at most`
/** The nearest its take profit may be: what the fees leave worth having, or further by a rule of yours. */
export const leastTarget = (s: Pick<OwnStop, 'least'>): number => Math.max(AGENT_LIMITS.targetPct[0], s.least ?? 0)
/** "3× the stop", in a few words. */
export const timesWords = (r: number): string => (r === 1 ? 'as far as the stop' : `${n2(r)}× the stop`)
const timesFar = (r: number) => `${r === 1 ? '' : r === 2 ? 'twice ' : `${n2(r)} times `}as far`
/** Its take profit at its place, as a rule: "Take profit at the nearest resistance, if that's at least twice as far as the stop." */
export const goalSays = (t: OwnTarget, sides: readonly ('long' | 'short')[], most: number): string =>
  `Take profit ${placeWords(t, sides, 'target')}${most < AGENT_LIMITS.targetPct[1] - 1e-9 ? `, ${pc(most)} ${(t.long ?? t.short)?.of === 'atr' ? '' : 'away '}at most` : ''}${t.r ? `, if that’s at least ${timesFar(t.r)} as the stop` : ''}.`
/** Its take profit as a rule: "Take profit 3 times as far away as the stop." */
export function targetSays(s: OwnStop, most: number): string {
  const r = s.r ?? 2
  const [least, furthest] = [leastTarget(s), AGENT_LIMITS.targetPct[1]]
  const bounds = [r * AGENT_LIMITS.stopPct[0] < least - 1e-9 ? `${pc(least)} at least` : null, r * most > furthest + 1e-9 ? `${pc(furthest)} at most` : null].filter(Boolean).join(' and ')
  return `Take profit ${timesFar(r)} away as the stop${bounds ? `, ${bounds}` : ''}.`
}

/** With a way out of your own its take profit can be only as far as one goes (./taught.ts), and isn't what the trade is for. `away`: how far it is, as a share of the price. */
export const onlyFar = (leave: OwnLeave | null | undefined, away: number): boolean => leave != null && Math.abs(away) > AGENT_LIMITS.targetPct[1] - 0.02
/** Whether a trade on this side can end without its stop: by a way out you gave that side, or at a take profit that isn't only as far as one goes. A change never adds a side that can't. */
export const endsOn = (own: Pick<Own, 'leave' | 'stop' | 'target'> | undefined, side: 'long' | 'short', targetPct: number): boolean => !own?.leave || Boolean(own.stop?.r || own.target) || !onlyFar(own.leave, targetPct) || Boolean(own.leave[side]?.length || own.leave.after || own.leave.at != null)
/** The take profit to show with a trade: none where it's only that far. */
export const shownTarget = (leave: OwnLeave | null | undefined, entry: number, target: number | null): number | null => (target != null && onlyFar(leave, target / entry - 1) ? null : target)
/**
 * What starts its wait: any loss, or with a way out of your own and no wait asked for, only its stop. A trade your rule
 * closed did what you said, and the signal that turns it around is often the very same candle.
 */
export const onlyStops = (s: { own?: Pick<Own, 'leave'>; anyLoss?: boolean }): boolean => s.own?.leave != null && !s.anyLoss
/** A way out as it's kept with an order or a question. */
export const leaveFrom = (json: string | null | undefined): WentWith | null => {
  try {
    return json ? (JSON.parse(json) as WentWith) : null
  } catch {
    return null
  }
}

/** What has just closed it, as the reason: "RSI is over 70 on the 1-hour chart", "4 hours have passed", "it’s 20:00 UTC". */
export function leftWords(own: Pick<Own, 'leave'>, left: OwnLeft): string {
  if (left.rows.length) return said([left.rows.map(r => r.cond)], true)
  const { after = 0, at } = own.leave ?? {}
  if (at != null && dueAt({ at }, left.at - 1) === left.at) return `it’s ${clock(at)} UTC`
  return `${spanWords(after)} ${after === 60 || after === 1_440 ? 'has' : 'have'} passed`
}
/** When its time is up (ms): so many minutes after it `went` in, or the next time the clock says it after `from`, the candle it went in on. */
export function dueAt(l: Pick<OwnLeave, 'after' | 'at'>, from: number, went = from): number {
  const DAY = OWN_MS['1d']
  const clocked = l.at == null ? Infinity : ((t: number) => (t > from ? t : t + DAY))(Math.floor(from / DAY) * DAY + Math.round(l.at * 3_600_000))
  return Math.min(l.after ? went + l.after * 60_000 : Infinity, clocked)
}

/** What has to be true beside another way in, as a rule of its own; null without any. */
export function besideWords(own: Own, sides: readonly ('long' | 'short')[]): string | null {
  if (!own.also) return null
  const [l, s] = (['long', 'short'] as const).map(x => (sides.includes(x) ? whenWords(own, x) : null))
  if (sides.length === 1 || l === s) return l || s ? `Only when ${l ?? s}.` : null
  // Named for one side only, the other goes without: said, so nobody takes it for both.
  if (!l || !s) return l ? `Buy only when ${l}. Shorts don’t wait for it.` : `Short only when ${s}. Longs don’t wait for it.`
  return `Buy only when ${l}. Short only when ${s}.`
}
/** With nothing named but the time, it goes in when that comes: "at 13:30 UTC, Monday to Friday". */
export function openWords(own: Pick<Own, 'hours' | 'days'>): string {
  const days = own.days && own.days.length && own.days.length < 7 ? daysWords(own.days) : null
  return `at ${andList((own.hours ?? []).map(([from]) => clock(from)))} UTC${days ? `, ${days}` : ' every day'}`
}

/** What has just come true, as the reason for a trade. */
export function whyWords(own: Own, now: OwnNow): string {
  const text = now.rows.length ? said([now.rows.map(r => r.cond)], true) : `its time came: ${openWords(own).replace(/^at /, '')}`
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

/** Why another way in waits, when it isn't let in now. */
export const barredWords = (own: Own, now: OwnNow): string => missingWords(own.also ? own : { hours: own.hours, days: own.days }, own.also ? now : { ...now, rows: [] })

const FEW = 'there are too few candles yet'
/** Why a value isn't there yet, about something of its trade: a stretch of the day has no high or low until it's over. */
export const notYet = (v: OwnValue | undefined, its: string): string =>
  v && STRETCHES.includes(v.of) ? `its ${its} goes by ${nameOf(v, undefined, false)}, and that isn’t known before ${clock(stretchOf(v)[1])} UTC.` : `${FEW} for its ${its}.`

const apart = (a: number, b: number) => `${n2(Math.abs(a / b - 1) * 100)}%`
/** The first thing it still waits for, in the order they have to come. */
export function missingRow(rows: OwnRow[]): OwnRow | undefined {
  const place = ({ cond: c }: OwnRow) => (c.first ? (c.event ?? 0) - 1_000 : 0)
  return rows.filter(r => r.holds !== true).sort((x, y) => place(x) - place(y))[0]
}
/** What it still waits for, as the end of "It would wait: …": the first condition that isn't true, with its value now. */
export function missingWords(own: Own, now: OwnNow): string {
  const r = missingRow(now.rows)
  if (!now.inTime) return `it only goes in ${timeWords(own) ?? 'at its own hours'}`
  // Everything is true and was before: it goes in the moment it becomes true, and that has passed.
  if (!r) return now.rows.length ? 'all of it was true already, and it goes in when it becomes true' : `it goes in ${openWords(own)}`
  const { cond: c, a, b } = r
  if (r.holds == null) return FEW
  const making = a == null || b == null ? [c.a, c.b].find(v => v && STRETCHES.includes(v.of)) : undefined
  if (making && !c.last) return `${nameOf(making, undefined, false)} isn’t known before ${clock(stretchOf(making)[1])} UTC`
  if (a == null) return FEW
  const on = ((t: ReturnType<typeof oneChart>) => (t && t !== 'mixed' ? ` on ${CHART[t]}` : ''))(oneChart(c))
  const mixed = oneChart(c) === 'mixed'
  const A = nameOf(c.a, c.b, mixed).replace(QUARTER, 'the last 15-minute close')
  const run = (c.run ?? 1) > 1 ? ` ${c.run} candles in a row` : ''
  if (c.last) {
    const up = c.is === 'above' || c.is === 'crosses-above'
    const cross = c.is === 'crosses-above' || c.is === 'crosses-below' ? ` ${up ? 'above' : 'below'}` : null
    const stood = c.is === 'rising' || c.is === 'falling' ? `${c.is}${run}` : c.is === 'near' ? `within ${n2(c.pct ?? 0)}% of` : SPEC[c.a.of].unit === 'price' ? (up ? 'above' : 'below') : up ? 'over' : 'under'
    const times = c.b && c.b.of !== 'number' && (c.b.times ?? 1) !== 1 ? `${n2(c.b.times!)}× ` : ''
    const what = c.b ? ` ${times}${nameOf(c.b, c.a, mixed)}` : ''
    const candles = c.last === 1 ? 'candle' : `${c.last} candles`
    // What came first is looked for before the thing after it, once that is there, and before this candle until then.
    const after = c.first ? byWhen(now.rows.map(x => x.cond)).first.find(e => e.conds[0].event! > c.event! && e.at.every(i => now.rows[i].holds)) : undefined
    if (after) return `${A} ${cross ? `didn’t cross${cross}` : `wasn’t ${stood}`}${what}${on} in the ${candles} before ${andList(after.conds.map(x => said([[itself(x)]], false, true)))}`
    return `${A} hasn’t ${cross ? `crossed${cross}` : `been ${stood}`}${what} in the ${c.first ? `${candles} before this one` : `last ${candles}`}${on}`
  }
  if (c.is === 'rising' || c.is === 'falling') return `${A} isn’t ${c.is}${run}${on}`
  if (!c.b || b == null) return FEW
  const B = nameOf(c.b, c.a, mixed).replace(QUARTER, 'the last 15-minute close')
  if (c.is === 'crosses-above' || c.is === 'crosses-below') return `${A} hasn’t just crossed ${c.is === 'crosses-above' ? 'above' : 'below'} ${B}${on}`
  const unit = SPEC[c.a.of].unit
  if (c.is === 'near') return `${A} is ${apart(a, b)} from ${B}${on}`
  const rule = `your rule is ${c.is === 'above' ? 'over' : 'under'}`
  if (c.a.of === 'change' && c.b.of === 'number') return `price is ${a < 0 ? 'down' : 'up'} ${n2(Math.abs(a))}% over ${lately(c.a)}, ${rule} ${b > 0 ? '+' : b < 0 ? '−' : ''}${n2(Math.abs(b))}%`
  if (c.b.of === 'number' && unit !== 'price') return `${A} is ${unit === 'percent' ? `${n2(a)}%` : unit === 'index' ? Math.round(a) : n2(a)}${on}, ${rule} ${B}`
  if (unit === 'price') return `${A} is ${apart(a, b / (c.b.of === 'number' ? 1 : (c.b.times ?? 1)))} ${a < b / (c.b.of === 'number' ? 1 : (c.b.times ?? 1)) ? 'below' : 'above'} ${B}${on}`
  if (unit === 'volume' && b > 0) return `${A} is ${n2(a / (b / (c.b.times ?? 1)))}× ${B}${on}, ${rule} ${n2(c.b.times ?? 1)}×`
  return `${A} isn’t ${c.is === 'above' ? 'over' : 'under'} ${B}${on}`
}

/** Each condition with what it was worked out from, for Claude's yes or no. */
export const rowsSaid = (now: OwnNow): { condition: string; holds: boolean | null; now: number | null; against: number | null }[] =>
  // What stood on an earlier candle isn't what stands now.
  now.rows.map(r => ({ condition: said([[r.cond]]), holds: r.holds, now: r.cond.last ? null : r.a, against: r.cond.last ? null : r.b }))

/** What makes two sets of conditions the same: a changed one is tested, practised and judged again. */
export const ownSig = (own: Own | undefined): string => (own ? JSON.stringify([own.long ?? 0, own.short ?? 0, own.hours ?? 0, own.days ?? 0, own.also ?? 0, ...(own.leave ? [[own.leave.long ?? 0, own.leave.short ?? 0, own.leave.after ?? 0, own.leave.at ?? -1]] : []), ...(own.stop ? [{ stop: [own.stop.long ?? 0, own.stop.short ?? 0, own.stop.level ?? 0, own.stop.pad ?? 0, own.stop.atr ?? 0, own.stop.r ?? 0, own.stop.least ?? 0] }] : []), ...(own.target ? [{ target: [own.target.long ?? 0, own.target.short ?? 0, own.target.level ?? 0, own.target.pad ?? 0, own.target.atr ?? 0, own.target.r ?? 0, own.target.least ?? 0] }] : [])]) : '')
