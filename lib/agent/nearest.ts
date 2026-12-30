import type { Side } from '@/lib/practice/math'
import { linesFor } from './chartstop'
import { bare, decide, waitsFor } from './decide'
import type { Strategy } from './learn'
import type { MarketRead } from './market-read'
import { barredWords, itself, lets, missingRow, missingWords, saysWhen, SPEC, whenWords } from './own'
import { RANGE_H, RSI_LOW } from './ways'

/**
 * What it's waiting for: said on a pair's own chart (`here`), and where the pair has to be named (`on`). `by` says how far
 * that still is, so the pairs of one strategy can be laid side by side: the smaller, the nearer. Pure, on the same read of
 * the market it decides by (./decide.ts).
 */
export type Wait = { side: Side; here: string; on: string; by: number }

/** Something stands in front of it: the trend, a fast hour, your own hours. However near the price is, it doesn't go in. */
const FAR = 1e6
const begin = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const share = (x: number) => (x < 0.001 ? 'under 0.1%' : `${(x * 100).toFixed(1)}%`)

/** On one side of one pair. Null when it never goes that way, or when nobody can say yet. */
export function waitOf(s: Strategy, r: MarketRead, side: Side, symbol: string): Wait | null {
  if (!s.sides.includes(side)) return null
  if (s.only && !s.markets.some(m => m.symbol === symbol)) return null
  const long = side === 'long'
  const over = long ? 'over' : 'under'
  const wait = (here: string, on: string, by: number): Wait => ({ side, here, on, by })
  const its = decide({ ...s, sides: [side] }, r) && linesFor(s, r, side, r.price)
  if (its && 'no' in its) return wait(begin(its.no.replace(/\.$/, '')), `On ${symbol} ${its.no}`, FAR)
  if (its) return wait('It fits its rules right now', `${symbol} fits its rules right now.`, -1)

  // What stands in front, in the order it decides.
  if (s.withTrendOnly && r.trend !== (long ? 'up' : 'down')) {
    const trend = s.sides.length > 1 ? 'a clear 1-hour trend' : `the 1-hour trend to turn ${long ? 'up' : 'down'}`
    return wait(`It waits for ${trend}`, `On ${symbol} it waits for ${trend}.`, FAR)
  }
  const move = r.move1h ?? 0
  if (long ? move > s.maxMove1h : move < -s.maxMove1h) {
    const moved = `${long ? 'rose' : 'fell'} ${(Math.abs(move) * 100).toFixed(1)}%`
    return wait(`It waits for a calmer hour. ${symbol} ${moved} in this one`, `On ${symbol} it waits for a calmer hour. It ${moved} in this one.`, FAR)
  }
  const own = saysWhen(s.own) ? s.own : undefined
  const now = own && r.own?.[side]
  if (own && !now) return null
  if (own && now && s.entry !== 'own' && !lets(own, now)) {
    const no = barredWords(own, now)
    return now.inTime ? wait(begin(no), `On ${symbol} it waits: ${no}.`, FAR) : wait(begin(no), `${begin(no)}.`, FAR)
  }

  if (own && now && s.entry === 'own') {
    if (!now.inTime) return wait(begin(missingWords(own, now)), `${begin(missingWords(own, now))}.`, FAR)
    const missing = now.rows.filter(x => x.holds !== true)
    // True since before: it goes in when it becomes true, so all of it has to come again.
    if (!missing.length) return now.rows.length ? wait('It’s true already. It goes in when it becomes true again', `On ${symbol} it’s true already. It goes in when it becomes true again.`, now.rows.length) : wait(begin(missingWords(own, now)), `${begin(missingWords(own, now))}.`, FAR)
    const { cond, a, b, holds } = missingRow(now.rows)!
    if (holds == null) return null
    // Once is enough for what only had to be so lately, or first.
    const until = `it waits until ${whenWords({ long: [[itself(cond)]] }, 'long')}`
    const gap = a == null || !b ? 0.99 : Math.min(0.99, Math.abs(a / b - 1) * (SPEC[cond.a.of].unit === 'price' ? 10 : 1))
    return wait(begin(until), `On ${symbol} ${until}.`, missing.length - 1 + gap)
  }

  if (s.entry === 'level') {
    const level = long ? r.support : r.resistance
    if (!level) return wait(`It sees no level ${long ? 'under' : 'over'} the price yet`, `It sees no level ${long ? 'under' : 'over'} ${symbol}’s price yet.`, FAR)
    // It came and turned, and RSI says it's no dip.
    if (long ? r.bouncedSupport : r.rejectedResistance) {
      const no = waitsFor(s, r, side, symbol)
      return no ? wait(begin(no), `On ${symbol} it waits: ${no}.`, 0) : null
    }
    const away = Math.abs(r.price / level - 1)
    return wait(`It waits for price to come back to ${bare(level)}`, `It waits for ${symbol} to come back to ${bare(level)}, ${share(away)} from here.`, away * 100)
  }
  if (s.entry === 'trend') {
    const rsi = r.rsi15m ?? 50
    return long ? wait('It waits for a dip to hold', `It waits for a dip on ${symbol} to hold.`, rsi) : wait('It waits for a bounce to turn down', `It waits for a bounce on ${symbol} to turn down.`, 100 - rsi)
  }
  if (s.entry === 'breakout') {
    const range = r.range?.find(x => x.h === (s.rangeH ?? RANGE_H))
    if (!range) return null
    const edge = long ? range.hi : range.lo
    // Through it already: only a candle that closes there counts.
    if (long ? r.price > edge : r.price < edge) return wait(`It goes in if this 15-minute candle closes ${over} ${bare(edge)}`, `${symbol} is ${over} ${bare(edge)}. It goes in if this 15-minute candle closes there.`, 0)
    const away = Math.abs(edge / r.price - 1)
    return wait(`It waits for a close ${over} ${bare(edge)}`, `It waits for ${symbol} to close ${over} ${bare(edge)}, ${share(away)} from here.`, away * 100)
  }
  const low = s.rsi ?? RSI_LOW
  const at = r.last?.rsi
  if (at == null) return null
  const [edge, n] = [long ? low : 100 - low, Math.round(at)]
  // Past it: it goes in as it turns, not on the way.
  if (long ? at < edge : at > edge) return wait(`RSI is ${n}. It waits for it to turn ${long ? 'up' : 'down'}`, `${symbol}’s RSI is ${n}. It waits for it to turn ${long ? 'up' : 'down'}.`, 0)
  return wait(`It waits for RSI ${long ? 'under' : 'over'} ${edge}. It’s ${n} now`, `It waits for ${symbol}’s RSI to go ${long ? 'under' : 'over'} ${edge}. It’s ${n} now.`, Math.abs(at - edge))
}

/** On one pair: the side that's nearer. */
export function waitHere(s: Strategy, r: MarketRead, symbol: string): Wait | null {
  const [a, b] = (['long', 'short'] as const).map(side => waitOf(s, r, side, symbol))
  return a && b ? (b.by < a.by ? b : a) : (a ?? b)
}

/** The pair that's nearest to a trade by its rules, and what's still missing there. In a tie, the one that stands first. */
export function nearestOf(s: Strategy, reads: { id: string; symbol: string; read: MarketRead }[]): (Wait & { id: string; symbol: string }) | null {
  let best: (Wait & { id: string; symbol: string }) | null = null
  for (const { id, symbol, read } of reads) {
    const w = waitHere(s, read, symbol)
    if (w && (!best || w.by < best.by)) best = { ...w, id, symbol }
  }
  return best
}
