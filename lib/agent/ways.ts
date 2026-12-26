import { openWords, whenWords, type Own } from './own'

/**
 * How a strategy goes in: the four its rules can find, whether Claude wrote it from your trades or you gave it in words
 * (lib/agent/taught.ts), and your own conditions (./own.ts), which only your words can give it. Each is a moment on the
 * last closed 15-minute candle, read in lib/agent/market-read.ts and decided in lib/agent/decide.ts. Pure, for the
 * screens too.
 */
export const WAYS = ['level', 'trend', 'breakout', 'reversal'] as const
export type Way = (typeof WAYS)[number] | 'own'
export const isWay = (x: unknown): x is (typeof WAYS)[number] => (WAYS as readonly unknown[]).includes(x)

/** RSI turns up from under this, or down from over 100 less this, unless the strategy names its own. */
export const RSI_LOW = 30
export const RSI_BOUNDS = [15, 45] as const
/** The hours a breakout can break out of, and the usual one. */
export const RANGES = [4, 12, 24] as const
export const RANGE_H = 12

/** An RSI and a range as someone gives them, kept to what it reads: a low of 15 to 45 (70 for a short is a low of 30), and 4, 12 or 24 hours. */
export const rsiFrom = (x: number) => Math.round(Math.min(RSI_BOUNDS[1], Math.max(RSI_BOUNDS[0], x > 50 ? 100 - x : x)))
export const rangeFrom = (h: number) => RANGES.reduce<number>((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a), RANGES[0])

export type WayOf = { entry: Way; rsi?: number; rangeH?: number; own?: Own }

/** The choice in words: what an edit changed. */
export const WAY_CHIP: Record<Way, string> = { level: 'At a level', trend: 'With the trend', breakout: 'On a breakout', reversal: 'When RSI turns', own: 'On its signal' }

/** In a list of what changed: "in at a level". */
export const wayIn = (w: Way) => ({ level: 'in at a level', trend: 'in with the trend', breakout: 'in on a breakout', reversal: 'in when RSI turns', own: 'in on its signal' })[w]

/** The same with its own RSI or hours, for a change of only that: "in when RSI turns at 25", "in on a 24-hour breakout". */
export const wayOwn = (w: WayOf) => (w.entry === 'reversal' ? `in when RSI turns at ${w.rsi ?? RSI_LOW}` : w.entry === 'breakout' ? `in on a ${w.rangeH ?? RANGE_H}-hour breakout` : wayIn(w.entry))

/** What its entry waits for, as a sentence about your agent. */
export const WAY_LINE: Record<Way, string> = {
  level: 'It waits for price to come back to a level.',
  trend: 'It joins the trend after a pause, never in the middle of a run.',
  breakout: 'It goes in when price closes past its own high or low.',
  reversal: 'It goes in when RSI turns back from an extreme.',
  own: 'It goes in when its signal comes.',
}

/** One side of it in a sentence: "buy SOL when it closes above its 12-hour high". */
export function wayWords(w: WayOf, side: 'long' | 'short', m: string): string {
  const long = side === 'long'
  const go = long ? `buy ${m}` : `short ${m}`
  if (w.entry === 'own') return `${go} ${((when: string | null) => (when ? `when ${when}` : openWords(w.own ?? {})))(w.own ? whenWords(w.own, side) : null)}`
  if (w.entry === 'level') return `${go} at a level it has ${long ? 'held' : 'turned down from'}`
  if (w.entry === 'trend') return long ? `${go} on a dip in an uptrend` : `${go} on a bounce in a downtrend`
  if (w.entry === 'breakout') return `${go} when it closes ${long ? 'above' : 'below'} its ${w.rangeH ?? RANGE_H}-hour ${long ? 'high' : 'low'}`
  const low = w.rsi ?? RSI_LOW
  return `${go} when RSI turns ${long ? `up from under ${low}` : `down from over ${100 - low}`}`
}
