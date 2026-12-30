import type { Side } from '@/lib/practice/math'
import { levelBefore } from '@/lib/levels'
import type { Strategy } from './learn'
import { linesFor } from './chartstop'
import { barredWords, lets, missingWords, saysWhen, whyWords } from './own'
import type { MarketRead } from './read'
import { RANGE_H, RSI_LOW } from './ways'

/**
 * The agent's one decision rule, kept pure so the same strategy trades live practice, replays a Hard
 * Day, and sits the Five on exactly the same logic.
 */
/** Which way the strategy would trade this market now, with the reason in words; null to wait. */
export function decide(s: Strategy, r: MarketRead): { side: Side; why: string } | null {
  // It acts on moments, not states: a candle that just bounced off a level, or a pullback that just held.
  for (const side of s.sides) {
    const trendOk = !s.withTrendOnly || r.trend === (side === 'long' ? 'up' : 'down')
    if (!trendOk) continue
    const move = r.move1h ?? 0
    if (side === 'long' ? move > s.maxMove1h : move < -s.maxMove1h) continue
    // Your own conditions: as its way in, the moment they come true; beside another, true at its moment. Not read yet, it waits.
    if (saysWhen(s.own)) {
      const now = r.own?.[side]
      if (!now) continue
      if (s.entry === 'own') {
        if (now.began) return { side, why: whyWords(s.own, now) }
        continue
      }
      if (!lets(s.own, now)) continue
    }
    const rsi = r.rsi15m ?? 50
    // Your marks are where you'd act, so a bounce at one is a setup whatever its usual entry: it trades at your marks.
    // (A breakout or an RSI strategy waits for its own moment.)
    const atYours = s.entry === 'trend' && (side === 'long' ? r.supportYours : r.resistanceYours)
    if (s.entry === 'level' || atYours) {
      if (side === 'long' && r.bouncedSupport && rsi < 45 && r.support)
        return { side, why: `Price dipped ${r.supportYours ?? `to ${fmt(r.support)}, ${levelBefore(r.supportWas)},`} and closed back above it${r.trend === 'up' ? ', with the 1-hour trend up' : ''}.` }
      if (side === 'short' && r.rejectedResistance && rsi > 55 && r.resistance)
        return { side, why: `Price rose ${r.resistanceYours ?? `to ${fmt(r.resistance)}, ${levelBefore(r.resistanceWas)},`} and closed back below it${r.trend === 'down' ? ', with the 1-hour trend down' : ''}.` }
    }
    if (s.entry === 'trend') {
      if (side === 'long' && r.heldPullbackUp && rsi < 60) return { side, why: 'The 1-hour trend is up, and price dipped to its recent average and held.' }
      if (side === 'short' && r.heldPullbackDown && rsi > 40) return { side, why: 'The 1-hour trend is down, and price bounced up to its recent average and turned down.' }
    }
    if (s.entry === 'breakout') {
      const h = s.rangeH ?? RANGE_H
      const over = r.range?.find(x => x.h === h)
      const c = r.last?.c
      if (over && c != null && (side === 'long' ? c > over.hi : c < over.lo)) return { side, why: `Price closed ${side === 'long' ? `above its ${h}-hour high, ${fmt(over.hi)}` : `below its ${h}-hour low, ${fmt(over.lo)}`}.` }
    }
    if (s.entry === 'reversal') {
      const low = s.rsi ?? RSI_LOW
      const { rsi: at = null, rsiWas: was = null, up } = r.last ?? {}
      if (at != null && was != null) {
        if (side === 'long' && was < low && at > was && up) return { side, why: `RSI went under ${low} and turned up.` }
        if (side === 'short' && was > 100 - low && at < was && up === false) return { side, why: `RSI went over ${100 - low} and turned down.` }
      }
    }
  }
  return null
}

/**
 * Why the strategy would leave this trade alone now, as the end of "It would wait: …", or null when its rules say yes to
 * it. The same checks as `decide`, in the same order, for one side: what the screen says beside an order you're setting
 * up. A yes here is only its rules': your limits, its waits and Claude come after.
 */
export function waitsFor(s: Strategy, r: MarketRead, side: Side, symbol: string): string | null {
  if (decide({ ...s, sides: s.sides.filter(x => x === side) }, r)) {
    const lines = linesFor(s, r, side, r.price)
    return 'no' in lines ? lines.no.replace(/\.$/, '') : null
  }
  const long = side === 'long'
  if (!s.sides.includes(side)) return `your rules only go ${long ? 'short' : 'long'}`
  if (s.only && !s.markets.some(m => m.symbol === symbol)) return `your rules only trade ${s.markets.map(m => m.symbol).join(' and ')}`
  if (s.withTrendOnly && r.trend !== (long ? 'up' : 'down')) return r.trend === 'up' || r.trend === 'down' ? `the 1-hour trend is ${r.trend}` : 'there’s no clear 1-hour trend'
  const move = r.move1h ?? 0
  if (long ? move > s.maxMove1h : move < -s.maxMove1h) return `${symbol} ${long ? 'rose' : 'fell'} ${(Math.abs(move) * 100).toFixed(1)}% in an hour, your rule is ${Number((s.maxMove1h * 100).toFixed(1))}% at most`
  const own = saysWhen(s.own) ? s.own : undefined
  if (own && !r.own?.[side]) return 'there are too few candles yet'
  if (own && s.entry === 'own') return missingWords(own, r.own![side]!)
  // The time and your conditions beside its way in stand in front of it, as they do when it decides.
  if (own && !lets(own, r.own![side]!)) return barredWords(own, r.own![side]!)
  const rsi = Math.round(r.rsi15m ?? 50)
  if (s.entry === 'level') {
    const level = long ? r.support : r.resistance
    if (!level) return `there’s no level ${long ? 'under' : 'over'} the price yet`
    if (long ? r.bouncedSupport : r.rejectedResistance) return `RSI is ${rsi}, it ${long ? 'buys at a level under 45' : 'shorts at a level over 55'}`
    return `price hasn’t come back to ${bare(level)}`
  }
  if (s.entry === 'trend') {
    if (long ? r.heldPullbackUp : r.heldPullbackDown) return `RSI is ${rsi}, it ${long ? 'buys under 60' : 'shorts over 40'}`
    return long ? 'the dip hasn’t held yet' : 'the bounce hasn’t turned yet'
  }
  if (s.entry === 'breakout') {
    const h = s.rangeH ?? RANGE_H
    const over = r.range?.find(x => x.h === h)
    return over ? `it waits for a close ${long ? `over ${bare(over.hi)}` : `under ${bare(over.lo)}`}` : 'there are too few candles yet'
  }
  const low = s.rsi ?? RSI_LOW
  const now = r.last?.rsi == null ? null : Math.round(r.last.rsi)
  if (now == null) return 'there are too few candles yet'
  if (long ? now >= low : now <= 100 - low) return `RSI is ${now}, your rule is ${long ? `under ${low}` : `over ${100 - low}`}`
  return `RSI is ${now} and hasn’t turned yet`
}

/** A price in a sentence, the way the chart's scale writes it: 46,998, 1,510.5, 58.40, 0.002582. */
export const bare = (p: number) => (p >= 10 && p < 1000 ? p.toFixed(2) : Number(p.toPrecision(5)).toLocaleString('en-US', { maximumFractionDigits: 10 }))

const fmt = (p: number) => (p >= 1000 ? `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : p >= 1 ? `$${p.toFixed(p >= 10 ? 2 : 3)}` : `$${Number(p.toPrecision(4))}`)

