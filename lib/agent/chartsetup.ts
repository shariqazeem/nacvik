import { andList } from '@/lib/client/format'
import { CHART, factorOf, lengthOf, OWN_MOST, SPEC, type OwnIs, type OwnOf, type OwnTf } from './own'

/**
 * A setup from your chart: what your agent trades when you tell it "Trade this for me". The indicator you're at says when:
 * it waits for what that one is mostly used for, on both sides, at the lengths you gave it and on the candles you were
 * looking at, with a stop as wide as those candles need. The others on the chart have to agree at that moment (`with`).
 * Never advice: which ones they are, is your choice, and its last 30 days stand beside it. It has a key, short enough for
 * an address, and a sentence, which is what your agent keeps: either is worked out from the other, so there's nothing else
 * to keep. Pure, and small enough for any page.
 */

export type ChartKind = 'ema' | 'sma' | 'vwap' | 'bollinger' | 'supertrend' | 'ichimoku' | 'range' | 'yesterday' | 'rsi' | 'macd' | 'stochastic' | 'stoch-rsi' | 'mfi'
/** The ones with a side to be on, and two that say how much is going on: they can stand beside a signal. */
export const WITH_KINDS = ['ema', 'sma', 'supertrend', 'ichimoku', 'vwap', 'macd', 'rsi', 'mfi', 'stochastic', 'stoch-rsi', 'bollinger', 'adx', 'volume'] as const
export type WithKind = (typeof WITH_KINDS)[number]
/** One that has to agree. `n`, `k`: its lengths and its factor, as for the signal. */
export type With = { kind: WithKind; n: number[]; k?: number }
/** `n`: its length, or up to three of them for averages, the fastest first. `k`: its factor. `with`: the others on the chart, in the order of WITH_KINDS. `on`: the pair whose chart it's from. `only`: it's traded on that pair and no other; without it, on any pair, that one first. */
export type ChartSetup = { kind: ChartKind; n: number[]; k?: number; with?: With[]; tf: OwnTf; on: string; only?: true }
/** `ema9x21-1h-SOL` and `ema9x21-1h-SOL-only`, `bollinger20x2-4h-BTC`, `macd-15m-HYPE`, `rsi14~ema21x50~volume-1h-SOL`. */
export type ChartKey = `${string}-${OwnTf}-${string}`

/** The value whose lengths it reads. One without has none to choose. */
const LENGTHS: Partial<Record<ChartKind, OwnOf>> = { ema: 'ema', sma: 'sma', bollinger: 'bollinger-upper', supertrend: 'supertrend', range: 'highest', rsi: 'rsi', stochastic: 'stochastic', 'stoch-rsi': 'stoch-rsi', mfi: 'mfi' }
export const CHART_KINDS = ['ema', 'sma', 'vwap', 'bollinger', 'supertrend', 'ichimoku', 'range', 'yesterday', 'rsi', 'macd', 'stochastic', 'stoch-rsi', 'mfi'] as const satisfies readonly ChartKind[]
const usual = (kind: ChartKind): { n: number; k: number } | null => ((of: OwnOf | undefined) => (of ? { n: lengthOf({ of, tf: '1h' }), k: factorOf({ of, tf: '1h' }) } : null))(LENGTHS[kind])
/** An average can stand beside others of its kind. */
const averages = (kind: ChartKind | WithKind) => kind === 'ema' || kind === 'sma'

/** Beside a signal it's read by its middle line, so the band's width says nothing. */
const LENGTHS_WITH: Partial<Record<WithKind, OwnOf>> = { ...LENGTHS, bollinger: 'bollinger-middle', adx: 'adx' }

/** Lengths and a factor it reads. */
function reads(of: OwnOf | undefined, { n, k }: Pick<ChartSetup, 'n' | 'k'>, most: number): boolean {
  if (!of) return !n.length && k == null
  const { n: length, k: factor } = SPEC[of]
  if (n.length < 1 || n.length > most) return false
  if (!n.every((x, i) => Number.isInteger(x) && x >= length![1] && x <= length![2] && (i === 0 || x > n[i - 1]))) return false
  return factor ? k != null && k >= factor[1] && k <= factor[2] : k == null
}
/** Whether it can be traded at all: lengths it reads, candles it means something on, and no more conditions than a strategy holds. */
function sound(s: ChartSetup): boolean {
  const { kind, tf, with: others } = s
  // The day's average price begins anew with each day: a daily candle never crosses it, and is never on one side of it.
  if (tf === '1d' && (kind === 'vwap' || others?.some(w => w.kind === 'vwap'))) return false
  if (!reads(LENGTHS[kind], s, averages(kind) ? 3 : 1)) return false
  if (!others) return true
  const at = others.map(w => (w.kind === kind ? -1 : WITH_KINDS.indexOf(w.kind)))
  if (!others.length || at.some((x, i) => x < 0 || (i > 0 && x <= at[i - 1])) || !others.every(w => reads(LENGTHS_WITH[w.kind], w, averages(w.kind) ? averagesBeside(kind) : 1))) return false
  return 2 * (chartParts({ ...s, with: undefined }).long.length + withParts(s).long.length) <= OWN_MOST
}

// ---- its key ----

const spelled = (s: Pick<ChartSetup, 'n' | 'k'> & { kind: string }) => `${s.kind}${[...s.n, ...(s.k != null ? [s.k] : [])].join('x')}`
export const chartKey = (s: ChartSetup) => `${[s, ...(s.with ?? [])].map(spelled).join('~')}-${s.tf}-${s.on}${s.only ? '-only' : ''}` as ChartKey
const KEY = /^(.+)-(15m|1h|4h|1d)-([A-Za-z0-9]{1,20})(-only)?$/
const ONE = /^([a-z]+(?:-rsi)?)([\d.]+(?:x[\d.]+)*)?$/

/** One of them as it's spelled. */
function oneBy<K extends string>(text: string, kinds: readonly K[], lengths: Partial<Record<K, OwnOf>>): { kind: K; n: number[]; k?: number } | null {
  const m = ONE.exec(text)
  const kind = m && kinds.find(k => k === m[1])
  if (!kind) return null
  const all = (m[2] ?? '').split('x').filter(Boolean).map(Number)
  const factor = SPEC[lengths[kind] ?? 'close'].k ? all.pop() : undefined
  return { kind, n: all, ...(factor != null && { k: factor }) }
}
export function chartBy(key: unknown): ChartSetup | null {
  const m = typeof key === 'string' && key.length <= 160 ? KEY.exec(key) : null
  if (!m) return null
  const [first, ...others] = m[1].split('~')
  const signal = oneBy(first, CHART_KINDS, LENGTHS)
  const beside = others.map(x => oneBy(x, WITH_KINDS, LENGTHS_WITH))
  if (!signal || beside.some(w => !w)) return null
  const s: ChartSetup = { ...signal, ...(beside.length && { with: beside as With[] }), tf: m[2] as OwnTf, on: m[3], ...(m[4] && { only: true as const }) }
  // One spelling for each, so two of them are never the same setup.
  return sound(s) && chartKey(s) === key ? s : null
}
/** What an alert is on: one indicator on one pair's chart, so there's no other kind of it to tell apart. */
export const signalBy = (key: unknown): ChartSetup | null => ((s: ChartSetup | null) => (s?.only || s?.with ? null : s))(chartBy(key))
/** The same setup on its own pair alone, or on any pair. */
export const onlyIts = (key: ChartKey, only: boolean): ChartKey => ((s: ChartSetup) => chartKey({ ...s, only: only || undefined }))(chartBy(key)!)
/** Its signal, with nothing beside it. */
export const aloneOf = (key: ChartKey): ChartKey => ((s: ChartSetup) => chartKey({ ...s, with: undefined }))(chartBy(key)!)

// ---- what it trades, and how it says it ----

type Val = readonly [of: OwnOf, n?: number, k?: number]
/** One condition: a value, what it does, and against what, if anything. */
export type Part = readonly [a: Val, is: OwnIs, b?: Val | number]
type Made = {
  name: string
  says: string
  buy: string
  short: string
  long: Part[]
  down: Part[]
  /** For an alert on it (lib/setupalerts.ts): what has just happened, after the market's name, each way; what you'd hear of, after "You’ll hear when"; and the same in a few words, after "Alert me". */
  came: readonly [up: string, down: string]
  hears: string
  rings: string
}
const PRICE: Val = ['close']
/** Price closed over it, or under it. */
const closes = (it: string, on: string, that = it): Pick<Made, 'came' | 'hears' | 'rings'> => ({ came: [` closed above ${it}`, ` closed below ${it}`], hears: `${on} closes above or below ${that}`, rings: 'on a cross' })

const average =
  (of: 'ema' | 'sma') =>
  ({ n: [a, b, c], on: its }: ChartSetup, on: string): Made => {
    const E = of.toUpperCase()
    if (b == null)
      return {
        name: `${a} ${E} cross`,
        says: `Buys when price closes over the ${a} ${E}, shorts under it.`,
        buy: `price closes above the ${a} ${E} on ${on}`,
        short: 'it closes below it',
        long: [[PRICE, 'crosses-above', [of, a]]],
        down: [[PRICE, 'crosses-below', [of, a]]],
        ...closes(`the ${a} ${E}`, its),
      }
    const [up, under]: [Part, Part] = [[[of, a], 'crosses-above', [of, b]], [[of, a], 'crosses-below', [of, b]]]
    const came = [`: the ${a} ${E} crossed above the ${b}`, `: the ${a} ${E} crossed below the ${b}`] as const
    if (c == null)
      return { name: `${a}/${b} ${E} cross`, says: `Buys when the ${a} ${E} crosses over the ${b}, shorts when under.`, buy: `the ${a} ${E} crosses above the ${b} ${E} on ${on}`, short: 'it crosses below', long: [up], down: [under], came, hears: `the ${a} crosses the ${b}`, rings: 'when they cross' }
    return {
      name: `${a}/${b}/${c} ${E}`,
      says: `The ${a}/${b} ${E} cross, on the side of the ${c}.`,
      buy: `the ${a} ${E} crosses above the ${b} ${E} on ${on} while price is above the ${c} ${E}`,
      short: `it crosses below while price is below the ${c} ${E}`,
      long: [up, [PRICE, 'above', [of, c]]],
      down: [under, [PRICE, 'below', [of, c]]],
      came,
      hears: `the ${a} crosses above the ${b} over the ${c}, or below it under the ${c}`,
      rings: 'when they cross',
    }
  }
/** " 7", " (50, 2.5)", or nothing at its usual length. */
const beside = ({ kind, n: [n], k }: ChartSetup) => {
  const at = usual(kind)!
  return n === at.n && (k ?? 0) === at.k ? '' : k == null ? ` ${n}` : ` (${n}, ${k})`
}
/** Out of an extreme again: up through the low one, down through the high one. */
const index = (of: OwnOf, name: string, low: number, high: number) => (s: ChartSetup, on: string): Made => ({
  name: `${name} ${low}/${high}`,
  says: `Buys when ${name} comes back over ${low}, shorts under ${high}.`,
  buy: `${name}${beside(s)} crosses above ${low} on ${on}`,
  short: `it crosses below ${high}`,
  long: [[[of, s.n[0]], 'crosses-above', low]],
  down: [[[of, s.n[0]], 'crosses-below', high]],
  came: [`: ${name}${beside(s)} came back above ${low}`, `: ${name}${beside(s)} came back below ${high}`],
  hears: `it comes back from under ${low} or over ${high}`,
  rings: 'when it turns',
})
const signal = (of: 'stochastic' | 'stoch-rsi', name: string) => (s: ChartSetup, on: string): Made => {
  const [its, line]: [Val, Val] = [[of, s.n[0]], [`${of}-signal`, s.n[0]]]
  return {
    name: `${name} cross`,
    says: 'Buys a cross up under 20, shorts a cross down over 80.',
    buy: `${name}${beside(s)} crosses above its signal line under 20 on ${on}`,
    short: 'it crosses below it over 80',
    long: [[its, 'crosses-above', line], [its, 'below', 20]],
    down: [[its, 'crosses-below', line], [its, 'above', 80]],
    came: [`: ${name}${beside(s)} crossed up, under 20`, `: ${name}${beside(s)} crossed down, over 80`],
    hears: 'it crosses its signal line under 20 or over 80',
    rings: 'on a cross',
  }
}

const MADE: Record<ChartKind, (s: ChartSetup, on: string) => Made> = {
  ema: average('ema'),
  sma: average('sma'),
  vwap: (s, on) => ({
    name: 'VWAP cross',
    says: 'Buys when price closes over VWAP, shorts under it.',
    buy: `price closes above the day’s VWAP on ${on}`,
    short: 'it closes below it',
    long: [[PRICE, 'crosses-above', ['vwap']]],
    down: [[PRICE, 'crosses-below', ['vwap']]],
    ...closes('the day’s VWAP', s.on, 'it'),
  }),
  bollinger: (s, on) => ({
    name: 'Bollinger bounce',
    says: 'Buys back over the lower band, shorts under the upper.',
    buy: `price closes back above the lower Bollinger band${beside(s)} on ${on}`,
    short: 'it closes back below the upper one',
    long: [[PRICE, 'crosses-above', ['bollinger-lower', s.n[0], s.k]]],
    down: [[PRICE, 'crosses-below', ['bollinger-upper', s.n[0], s.k]]],
    came: [' closed back above the lower Bollinger band', ' closed back below the upper Bollinger band'],
    hears: `${s.on} closes back inside the band`,
    rings: 'when it’s back in',
  }),
  supertrend: (s, on) => ({
    name: 'Supertrend flip',
    says: 'Buys when Supertrend turns up, shorts when it turns down.',
    buy: `price closes above Supertrend${beside(s)} on ${on}`,
    short: 'it closes below it',
    long: [[PRICE, 'crosses-above', ['supertrend', s.n[0], s.k]]],
    down: [[PRICE, 'crosses-below', ['supertrend', s.n[0], s.k]]],
    came: [`: Supertrend${beside(s)} turned up`, `: Supertrend${beside(s)} turned down`],
    hears: 'it turns up or down',
    rings: 'when it turns',
  }),
  ichimoku: (s, on) => ({
    name: 'Cloud break',
    says: 'Buys a close over the cloud, shorts one under it.',
    buy: `price closes above the Ichimoku cloud on ${on}`,
    short: 'it closes below it',
    long: [[PRICE, 'crosses-above', ['cloud-top']]],
    down: [[PRICE, 'crosses-below', ['cloud-bottom']]],
    ...closes('the cloud', s.on),
  }),
  range: ({ n: [n], on: its }, on) => ({
    name: `${n}-candle break`,
    says: `Buys a new ${n}-candle high, shorts a new low.`,
    buy: `price closes above the high of the last ${n} candles on ${on}`,
    short: 'it closes below their low',
    long: [[PRICE, 'crosses-above', ['highest', n]]],
    down: [[PRICE, 'crosses-below', ['lowest', n]]],
    came: [` closed above its ${n}-candle high`, ` closed below its ${n}-candle low`],
    hears: `${its} closes above the high or below the low`,
    rings: 'on a breakout',
  }),
  yesterday: (s, on) => ({
    name: 'Yesterday’s range',
    says: 'Buys over yesterday’s high, shorts under its low.',
    buy: `price closes above yesterday’s high on ${on}`,
    short: 'it closes below yesterday’s low',
    long: [[PRICE, 'crosses-above', ['yesterday-high']]],
    down: [[PRICE, 'crosses-below', ['yesterday-low']]],
    came: [' closed above yesterday’s high', ' closed below yesterday’s low'],
    hears: `${s.on} closes above the high or below the low`,
    rings: 'on a breakout',
  }),
  // In a trend its dips are shallower: it seldom gets to 30 in an uptrend, or to 70 in a downtrend.
  rsi: (s, on) => (s.with?.some(trends) ? index('rsi', 'RSI', 40, 60) : index('rsi', 'RSI', 30, 70))(s, on),
  mfi: index('mfi', 'Money flow', 20, 80),
  macd: (_, on) => ({
    name: 'MACD cross',
    says: 'Buys when MACD crosses over its signal, shorts under.',
    buy: `MACD crosses above its signal line on ${on}`,
    short: 'it crosses below',
    long: [[['macd'], 'crosses-above', ['macd-signal']]],
    down: [[['macd'], 'crosses-below', ['macd-signal']]],
    came: [': MACD crossed above its signal line', ': MACD crossed below its signal line'],
    hears: 'it crosses its signal line',
    rings: 'on a cross',
  }),
  stochastic: signal('stochastic', 'Stochastic'),
  'stoch-rsi': signal('stoch-rsi', 'Stoch RSI'),
}

/** Its stop and take profit, in percent: a longer candle moves further, so the same stop would only be in its way. Two to one, like the basics. */
export const CHART_STOPS: Record<OwnTf, readonly [stop: number, target: number]> = { '15m': [1, 2], '1h': [1.5, 3], '4h': [3, 6], '1d': [6, 12] }

/** What it waits for on each side, and what that's called in its own words. What stands beside it isn't in there (`withParts`). */
export const chartParts = (s: ChartSetup) => MADE[s.kind](s, CHART[s.tf])

// ---- what has to agree with it ----

/**
 * Most signals go with a move, and everything beside one has to be on its side. These wait for price to turn after a move
 * against it. Beside one of them, what shows the trend has to be on its side all the same, so it buys a dip in an uptrend;
 * what follows price closely can't be yet, so price is still under it; and another of their own kind is low as well. Which
 * of these leave any trades was counted on 30 days of real candles.
 */
const TURNS: ReadonlySet<ChartKind> = new Set(['bollinger', 'rsi', 'mfi', 'stochastic', 'stoch-rsi'])
/** Shows the trend, also while price dips: averages when the slowest is slow enough, Supertrend and the cloud. */
const SLOW = 50
const trends = ({ kind, n }: With) => kind === 'supertrend' || kind === 'ichimoku' || (averages(kind) && n[n.length - 1] >= SLOW)
/** How many averages of a kind can stand beside it. In a dip the fastest of three is on the wrong side of the others. */
export const averagesBeside = (kind: ChartKind) => (TURNS.has(kind) ? 2 : 3)
/** Each beside a signal that waits for a turn: low enough for a long, and as far from 100 for a short. */
const INDEX = { rsi: ['RSI', 40], mfi: ['Money flow', 40], stochastic: ['Stochastic', 20], 'stoch-rsi': ['Stoch RSI', 20] } as const
/** One that has to agree: for a long, for a short, and how each is said. One without a side is the same for both, and says so once. */
type Agrees = { name: string; long: Part[]; short: Part[]; up: string; down?: string }

function agrees(w: With, turns: boolean): Agrees {
  const { kind, n: [a, b, c], k } = w
  const other = (length: number | undefined, usual: number) => (length === usual ? '' : ` ${length}`)
  /** Price on its side; `yet`: not there yet. */
  const price = (name: string, it: string, up: Val, down = up, yet = false): Agrees => {
    const [x, y] = yet ? (['below', 'above'] as const) : (['above', 'below'] as const)
    return { name, long: [[PRICE, x, up]], short: [[PRICE, y, down]], up: `price is ${x} ${it}`, down: `price is ${y} ${it}` }
  }
  switch (kind) {
    case 'ema':
    case 'sma': {
      const E = kind.toUpperCase()
      const yet = turns && !trends(w)
      if (b == null) return price(`${E} ${a}`, `the ${a} ${E}`, [kind, a], [kind, a], yet)
      const pair = (side: 'above' | 'below'): Part[] => [[[kind, a], side, [kind, b]], ...(c == null ? [] : [[PRICE, side, [kind, c]] as Part])]
      const said = (side: 'above' | 'below') => `the ${a} ${E} is ${side} the ${b}${c == null ? '' : ` and price ${side} the ${c}`}`
      const [x, y] = yet ? (['below', 'above'] as const) : (['above', 'below'] as const)
      return { name: `${E} ${[a, b, c].filter(Boolean).join('/')}`, long: pair(x), short: pair(y), up: said(x), down: said(y) }
    }
    case 'supertrend':
      return price('Supertrend', `Supertrend${a === 10 && k === 3 ? '' : ` (${a}, ${k})`}`, ['supertrend', a, k])
    case 'ichimoku':
      return price('Ichimoku', 'the cloud', ['cloud-top'], ['cloud-bottom'])
    case 'vwap':
      return price('VWAP', 'VWAP', ['vwap'], ['vwap'], turns)
    case 'macd':
      // While price falls it's under its signal line. What turns first is the gap between the two.
      if (turns) return { name: 'MACD', long: [[['macd-histogram'], 'rising']], short: [[['macd-histogram'], 'falling']], up: 'the MACD histogram is rising', down: 'the MACD histogram is falling' }
      return { name: 'MACD', long: [[['macd'], 'above', ['macd-signal']]], short: [[['macd'], 'below', ['macd-signal']]], up: 'MACD is above its signal line', down: 'MACD is below its signal line' }
    case 'bollinger':
      return price('Bollinger', `the middle Bollinger band${other(a, 20) && ` (${a})`}`, ['bollinger-middle', a], ['bollinger-middle', a], turns)
    case 'adx':
      return { name: 'ADX', long: [[['adx', a], turns ? 'below' : 'above', 25]], short: [[['adx', a], turns ? 'below' : 'above', 25]], up: `ADX${other(a, 14)} is ${turns ? 'under' : 'over'} 25` }
    case 'volume':
      return { name: 'volume', long: [[['volume'], 'above', ['volume-average', 20]]], short: [[['volume'], 'above', ['volume-average', 20]]], up: 'volume is over its average' }
    default: {
      const [name, low] = INDEX[kind]
      const its = `${name}${other(a, 14)} is`
      if (turns) return { name, long: [[[kind, a], 'below', low]], short: [[[kind, a], 'above', 100 - low]], up: `${its} under ${low}`, down: `${its} over ${100 - low}` }
      return { name, long: [[[kind, a], 'above', 50]], short: [[[kind, a], 'below', 50]], up: `${its} over 50`, down: `${its} under 50` }
    }
  }
}
const agreeing = (s: ChartSetup) => (s.with ?? []).map(w => agrees(w, TURNS.has(s.kind)))
/** Each one beside its signal by name, and the setup that's left once you take it off the chart. */
export const withoutEach = (key: ChartKey): { name: string; key: ChartKey }[] =>
  ((s: ChartSetup) => agreeing(s).map((w, i) => ({ name: w.name, key: chartKey({ ...s, with: s.with!.filter((_, j) => j !== i) }) })))(chartBy(key)!)
/** Everything beside its signal, on each side. */
export const withParts = (s: ChartSetup) => ((all: Agrees[]) => ({ long: all.flatMap(w => w.long), short: all.flatMap(w => w.short) }))(agreeing(s))

/** What has just happened, for an alert on it: "SOL: the 9 EMA crossed above the 21". */
export const cameWords = (s: ChartSetup, side: 'long' | 'short') => `${s.on}${chartParts(s).came[side === 'long' ? 0 : 1]}`

/** The pairs it's traded on, as it says them. */
export const pairsOf = (s: Pick<ChartSetup, 'on' | 'only'>) => (s.only ? `Only ${s.on}.` : `Any pair, ${s.on} first.`)
const ALL = ['', '', 'both', 'all three', 'all four', 'all five', 'all six']
/** Its name, what has to agree with it (`plus`), one short line, and all of it in a sentence, as you'd type it. */
export function chartSetup(s: ChartSetup): { key: ChartKey; name: string; plus?: string; says: string; words: string } {
  const { name, says, buy, short } = chartParts(s)
  const [stop, target] = CHART_STOPS[s.tf]
  const tail = `Stop ${stop}%, take profit ${target}%. ${pairsOf(s)}`
  const beside = agreeing(s)
  if (!beside.length) return { key: chartKey(s), name, says, words: `Buy when ${buy}, and short when ${short}. ${tail}` }
  const sided = beside.filter(w => w.down != null)
  const so = beside.filter(w => w.down == null).map(w => w.up)
  // Three averages say "while" already.
  const [and, them] = buy.includes(' while ') ? [sided.length > 1 ? ', ' : ' and ', 'the other'] : [' while ', '']
  const up = sided.length ? `${and}${andList(sided.map(w => w.up))}` : ''
  const down = !sided.length ? '' : sided.length === 1 ? `${and}${sided[0].down}` : ` with ${them ? `${them} ${sided.length === 2 ? 'two' : ALL[sided.length].replace('all ', '')}` : ALL[sided.length]} the other way round`
  return {
    key: chartKey(s),
    name,
    plus: beside.length === 1 ? beside[0].name : `${beside.length} more`,
    says: `${name}, when ${beside.length > 2 ? `the other ${beside.length === 3 ? 'three' : beside.length === 4 ? 'four' : 'five'}` : andList(beside.map(w => w.name))} agree${beside.length === 1 ? 's' : ''}.`,
    words: `Buy when ${buy}${up}, and short when ${short}${down}. ${so.length ? `Only while ${andList(so)}. ` : ''}${tail}`,
  }
}

// ---- and back from its sentence ----

const TAIL = /^Buy when (.+)\. Stop .+ (?:Any pair, ([A-Za-z0-9]{1,20}) first|Only ([A-Za-z0-9]{1,20}))\.$/
const known = new Map<string, ChartSetup | null>()
/** The one these words are, as long as nobody has changed them. */
export function chartOf(words: string | null | undefined): ChartSetup | null {
  const m = words && TAIL.exec(words)
  if (!m) return null
  const had = known.get(words)
  if (had !== undefined) return had
  if (known.size > 500) known.clear()
  const got = read(words, m[1], m[2] ?? m[3], m[3] != null)
  known.set(words, got)
  return got
}
/** What each that has to agree is said as, for a long. `n`, `k`: where its lengths and its factor stand. */
const SAID: readonly [kind: (m: RegExpMatchArray) => WithKind, as: RegExp, n: (m: RegExpMatchArray) => (string | number | undefined)[], k?: (m: RegExpMatchArray) => string | number][] = [
  [m => m[2].toLowerCase() as 'ema' | 'sma', /the (\d+) (EMA|SMA) is (?:above|below) the (\d+)(?: and price above the (\d+))?/g, m => [m[1], m[3], m[4]]],
  [m => m[2].toLowerCase() as 'ema' | 'sma', /price is (?:above|below) the (\d+) (EMA|SMA)/g, m => [m[1]]],
  [() => 'supertrend', /price is above Supertrend(?: \((\d+), ([\d.]+)\))?/g, m => [m[1] ?? 10], m => m[2] ?? 3],
  [() => 'ichimoku', /price is above the cloud/g, () => []],
  [() => 'vwap', /price is (?:above|below) VWAP/g, () => []],
  [() => 'macd', /MACD is above its signal line|the MACD histogram is rising/g, () => []],
  [m => (Object.keys(INDEX) as (keyof typeof INDEX)[]).find(k => INDEX[k][0] === m[1])!, /(Stoch RSI|RSI|Money flow|Stochastic)(?: (\d+))? is (?:over|under) \d+/g, m => [m[2] ?? 14]],
  [() => 'bollinger', /price is (?:above|below) the middle Bollinger band(?: \((\d+)\))?/g, m => [m[1] ?? 20]],
  [() => 'adx', /ADX(?: (\d+))? is (?:over|under) 25/g, m => [m[1] ?? 14]],
  [() => 'volume', /volume is over its average/g, () => []],
]
/** The ones that have to agree, out of its sentence. */
function withIn(said: string): With[] {
  const long = said.replace(/, and short when [^.]+(?:[.]\d[^.]*)*/, '')
  const all = SAID.flatMap(([kind, as, n, k]) => [...long.matchAll(as)].map((m): With => ({ kind: kind(m), n: n(m).filter(x => x != null).map(Number), ...(k && { k: Number(k(m)) }) })))
  return all.sort((a, b) => WITH_KINDS.indexOf(a.kind) - WITH_KINDS.indexOf(b.kind))
}

/** There are few it could be: each kind, at its usual length or at the ones that stand in the sentence, and with what's said beside it. */
function read(words: string, said: string, on: string, only: boolean): ChartSetup | null {
  const others = withIn(said)
  const tf = (Object.keys(CHART) as OwnTf[]).find(x => said.includes(CHART[x]))
  if (!tf) return null
  const numbers = [...new Set((said.match(/\d+(?:\.\d+)?/g) ?? []).map(Number))].sort((a, b) => a - b)
  for (const kind of CHART_KINDS) {
    const beside = others.filter(w => w.kind !== kind)
    const at = usual(kind)
    const one = (at ? [at.n, ...numbers] : [null]).map(n => (n == null ? [] : [n]))
    const more = averages(kind) ? numbers.flatMap((a, i) => numbers.slice(i + 1).flatMap((b, j) => [[a, b], ...numbers.slice(i + j + 2).map(c => [a, b, c])])) : []
    for (const n of [...one, ...more])
      for (const k of at?.k ? [at.k, ...numbers] : [undefined]) {
        const s: ChartSetup = { kind, n, ...(k != null && { k }), ...(beside.length && { with: beside }), tf, on, ...(only && { only }) }
        if (sound(s) && chartSetup(s).words === words) return s
      }
  }
  return null
}
