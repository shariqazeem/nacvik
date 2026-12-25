import { indexAt } from '@/components/stage/candles'
import { mix, smooth } from '@/components/stage/chart/scale'
import type { Candle } from '@/lib/markets/types'

/** Passed by the clock, a candle still counts for this many more. */
const AFTER = 14
/** On the left it counts for nothing before this many, and for all of itself after that many. */
const COMES = [4, 14] as const
/** The live price keeps this share of the prices under it and over it, so the dot can be pulled either way. */
const ROOM = 0.17

/**
 * Which prices to show while a day winds back in front of you, faster than the chart's own range can follow. Each candle
 * counts for more as it comes into view and for less once the clock has passed it, so the prices glide. `seen`: how many
 * candles are in view. `left`: how much of the way there still is, so it ends on the prices the chart shows by itself.
 */
export function inSight(cs: Candle[], ms: number, at: number, price: number, seen: number, left: number): [number, number] {
  if (!cs.length) return [price, price]
  const n = indexAt(cs, at)
  const x = n + (at - cs[n].ts) / ms
  const after = AFTER * left
  let lo = price
  let hi = price
  for (let k = Math.max(0, Math.floor(x - seen)); k < cs.length && k < x + after; k++) {
    const w = k > x ? smooth(1 - (k - x) / after) : smooth((k - x + seen - COMES[0]) / (COMES[1] - COMES[0]))
    lo = Math.min(lo, mix(price, cs[k].l, w))
    hi = Math.max(hi, mix(price, cs[k].h, w))
  }
  const under = price - lo
  const over = hi - price
  const least = (ROOM / (1 - ROOM)) * Math.max(under, over)
  return [under < least ? price - least : lo, over < least ? price + least : hi]
}
