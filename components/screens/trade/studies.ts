import { lengthsOf, STUDIES, type Study, type StudyKind } from '@/components/stage/chart/kinds'
import { averagesBeside, cameWords, chartBy, chartKey, chartParts, CHART_KINDS, WITH_KINDS, type ChartKey, type ChartKind, type ChartSetup } from '@/lib/agent/chartsetup'
import { CHART, SPEC } from '@/lib/agent/own'
import type { SetupOn } from '@/lib/client/alerts'
import type { Tf } from '@/lib/markets/types'
import { agoWords, type Line } from './line'

/** Your indicators: which there are to put on the chart, in what words, and what a tap does to the list. The same list on every market. */

export const GROUPS: readonly { name: string; kinds: readonly StudyKind[] }[] = [
  { name: 'On the price', kinds: ['ema', 'sma', 'vwap', 'bollinger', 'supertrend', 'ichimoku', 'range', 'yesterday'] },
  { name: 'Under it', kinds: ['volume', 'rsi', 'macd', 'stochastic', 'stoch-rsi', 'mfi', 'adx', 'atr'] },
]

/** What it is, for someone who has never used one. `n`: its length. */
export const ABOUT: Record<StudyKind, (n: number) => string> = {
  ema: () => 'The average price of the last candles. The newest ones count most.',
  sma: () => 'The average price of the last candles. All of them count the same.',
  vwap: () => 'Today’s average price. Prices where a lot was traded count more.',
  bollinger: () => 'An average with a band around it. The band is wide when price moves a lot.',
  supertrend: () => 'Under the price in an uptrend, over it in a downtrend.',
  ichimoku: () => 'Price over the cloud is strong, under it is weak. The cloud is drawn 25 candles ahead.',
  range: n => `The highest and the lowest price of the last ${n} candles.`,
  yesterday: () => 'Yesterday’s highest and lowest price.',
  volume: () => 'How much was traded in each candle, and the average of the last 20.',
  rsi: () => 'Moves up against moves down. Over 70 it went up a lot, under 30 it went down a lot.',
  macd: () => 'The gap between a fast average and a slow one, and whether it opens or closes.',
  stochastic: n => `Where price stands between the high and the low of the last ${n} candles.`,
  'stoch-rsi': () => 'Where RSI stands between its own high and low.',
  mfi: () => 'Like RSI, but a move with a lot of volume counts more.',
  adx: () => 'How strong the trend is, up or down. Over 25 there is one.',
  atr: () => 'How far a usual candle goes, in percent of the price.',
}

/** The lengths and factors that are one tap away. An average can stand there with several of them at once. */
const LENGTHS: Partial<Record<StudyKind, readonly number[]>> = {
  ema: [9, 21, 50, 100, 200],
  sma: [20, 50, 100, 200],
  bollinger: [10, 20, 50],
  supertrend: [7, 10, 14],
  range: [10, 20, 55],
  rsi: [7, 14, 21],
  stochastic: [5, 14, 21],
  'stoch-rsi': [7, 14, 21],
  mfi: [7, 14, 21],
  adx: [7, 14, 21],
  atr: [7, 14, 21],
}
const FACTORS: Partial<Record<StudyKind, readonly number[]>> = { bollinger: [1.5, 2, 2.5, 3], supertrend: [2, 3, 4] }
export const usualOf = (kind: StudyKind) => ({ n: LENGTHS[kind] ?? null, k: FACTORS[kind] ?? null })
/** More than one of a kind makes sense where you hold them against each other. */
export const several = (kind: StudyKind) => kind === 'ema' || kind === 'sma'

const spec = (kind: StudyKind) => SPEC[STUDIES[kind].spec ?? 'close']
/** Whether it can be drawn at this length. */
export const fits = (kind: StudyKind, n: number) => {
  const { n: range } = spec(kind)
  return !!range && Number.isInteger(n) && n >= range[1] && n <= range[2]
}
export const spanOf = (kind: StudyKind) => spec(kind).n?.slice(1) as [least: number, most: number] | undefined

const newId = (list: readonly Study[]) => `s${Math.max(0, ...list.map(s => Number(s.id.slice(1)) || 0)) + 1}`

/** The first one of a kind. An average has its own: these are the ones most people begin with. */
const FIRST: Partial<Record<StudyKind, number>> = { ema: 21, sma: 50 }
/** One more of it, at a length that isn't there yet. The same list when it is. */
export function put(list: Study[], kind: StudyKind, n = FIRST[kind] ?? lengthsOf({ kind }).n): Study[] {
  if (list.some(s => s.kind === kind && (!several(kind) || lengthsOf(s).n === n))) return list
  const { k } = lengthsOf({ kind })
  return [...list, { id: newId(list), kind, ...(n != null && { n }), ...(k != null && { k }) }]
}
export const without = (list: Study[], kind: StudyKind, n?: number) => list.filter(s => s.kind !== kind || (n != null && lengthsOf(s).n !== n))
/** An average comes or goes at that length. Anything else changes to it. */
export function atLength(list: Study[], kind: StudyKind, n: number): Study[] {
  if (!fits(kind, n)) return list
  if (!several(kind)) return list.map(s => (s.kind === kind ? { ...s, n } : s))
  return list.some(s => s.kind === kind && lengthsOf(s).n === n) ? without(list, kind, n) : put(list, kind, n)
}
export const atFactor = (list: Study[], kind: StudyKind, k: number) => list.map(s => (s.kind === kind ? { ...s, k } : s))

/** The tap that sets one, with what it rings on. */
export const ringWords = (key: ChartKey) => `Alert me ${chartParts(chartBy(key)!).rings}`
/** With an alert on it: when it last came up, or what you'll hear of. On a chart of shorter candles than it reads, it says which. */
export function heardWords(a: SetupOn, tf: Tf, now: number): string | undefined {
  const s = chartBy(a.key)
  if (!s) return undefined
  if (a.told == null || !a.side) return `You’ll hear when ${chartParts(s).hears}${s.tf === tf ? '' : `, on ${CHART[s.tf]}`}`
  const came = cameWords(s, a.side).replace(`${s.on}: `, '')
  return `${came[0].toUpperCase()}${came.slice(1)}, ${agoWords(a.told, now)}`
}

/** What stands beside the ring while you choose: the one you're at, and what it is, or what an alert on it has to say (`heard`). */
export function aboutStudy(list: Study[], kind: StudyKind | null, heard?: string): Line {
  const s = kind && list.find(s => s.kind === kind)
  if (s) return { title: STUDIES[s.kind].name, why: heard ?? ABOUT[s.kind](lengthsOf(s).n ?? 0), still: true, room: true }
  return { title: 'Indicators', why: list.length ? 'Tap one to change it, or to add it' : 'Tap one to put it on the chart', still: true, room: true }
}

/** All of one kind there, in lengths and a factor. Of more than three averages, the two fastest and the slowest. */
const lengthsIn = (its: Study[]): { n: number[]; k?: number } => {
  const n = [...new Set(its.map(s => lengthsOf(s).n).filter((n): n is number => n != null))].sort((a, b) => a - b)
  const { k } = lengthsOf(its[0])
  return { n: n.length > 3 ? [n[0], n[1], n[n.length - 1]] : n, ...(k != null && { k }) }
}
/**
 * The setup on this chart, for your agent to trade: the indicator you're at says when, and the others there have to agree.
 * Of several averages the two fastest cross, on the side of the slowest. It reads closed candles of 15 minutes and longer,
 * so a shorter chart counts as that. `alone`: without the others, which is what an alert hears. Null for one that has no
 * direction, like volume.
 */
export function setupFrom(list: Study[], kind: StudyKind | null, tf: Tf, on: string, alone = false): ChartKey | null {
  const its = list.filter(s => s.kind === kind)
  if (!its.length || !(CHART_KINDS as readonly string[]).includes(kind!)) return null
  const signal: ChartSetup = { kind: kind as ChartKind, ...lengthsIn(its), tf: tf === '1m' || tf === '5m' ? '15m' : tf, on }
  if (!chartBy(chartKey(signal))) return null
  let s = signal
  for (const k of alone ? [] : WITH_KINDS) {
    const beside = k === kind ? [] : list.filter(x => x.kind === k)
    if (!beside.length) continue
    const { n: every, k: factor } = lengthsIn(beside)
    const n = every.slice(-averagesBeside(signal.kind))
    // One more, as long as it's still something it can trade. A band is read by its middle there, however wide it is.
    const more: ChartSetup = { ...s, with: [...(s.with ?? []), { kind: k, n, ...(factor != null && k !== 'bollinger' && { k: factor }) }] }
    if (chartBy(chartKey(more))) s = more
  }
  return chartKey(s)
}

/** The same while you're at none of them: the one you put on last says when. */
export const offered = (list: Study[], tf: Tf, on: string): ChartKey | null => list.reduceRight<ChartKey | null>((key, s) => key ?? setupFrom(list, s.kind, tf, on), null)

/** The chart as an alert on one saw it: that kind at exactly its lengths, beside whatever else is on. One that gives this very signal stays as it is: of four averages, one has no part in it. */
export function asIn(list: Study[], s: ChartSetup): Study[] {
  const { kind, n, k } = s
  if (setupFrom(list, kind, s.tf, s.on, true) === chartKey(s)) return list
  const all = n.length ? n : [undefined]
  return all.reduce<Study[]>((l, n) => [...l, { id: newId(l), kind, ...(n != null && { n }), ...(k != null && { k }) }], without(list, kind))
}

/** What was kept, as far as it can be drawn. Whatever else is in there is left out. */
export function read(raw: string | null): Study[] {
  try {
    const all: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(all)) return []
    const out: Study[] = []
    for (const q of all as Partial<Study>[]) {
      if (typeof q?.kind !== 'string' || !Object.hasOwn(STUDIES, q.kind)) continue
      const { n, k } = lengthsOf({ kind: q.kind })
      const range = spec(q.kind).k
      const own = { n: typeof q.n === 'number' && fits(q.kind, q.n) ? q.n : n, k: range && typeof q.k === 'number' && q.k >= range[1] && q.k <= range[2] ? q.k : k }
      if (out.length >= 40 || out.some(s => s.kind === q.kind && (!several(s.kind) || lengthsOf(s).n === own.n))) continue
      out.push({ id: newId(out), kind: q.kind, ...(own.n != null && { n: own.n }), ...(own.k != null && { k: own.k }) })
    }
    return out
  } catch {
    return []
  }
}
