import type { Candle } from '@/lib/markets/types'
import { SIZE_MS, type Size } from './chart/types'
import { clamp, mix } from './chart/scale'

/** Candles for a look at all of a long stretch, and the price inside them. Only sums. */

/** Longer candles out of short ones. They begin where the exchange's own do: on the clock in UTC. */
export function folded(cs: Candle[], ms: number): Candle[] {
  const out: Candle[] = []
  for (const c of cs) {
    const ts = Math.floor(c.ts / ms) * ms
    const last = out[out.length - 1]
    if (last?.ts === ts) out[out.length - 1] = { ts, o: last.o, h: Math.max(last.h, c.h), l: Math.min(last.l, c.l), c: c.c, v: last.v + c.v }
    else out.push({ ...c, ts })
  }
  return out
}

/** Narrower than this and they don't look like candles any more, in pixels. */
const LEAST = 4.8

/** Everything since a moment, in this many pixels, in the finest candles that still look like candles. */
export function fitting(cs: Candle[], ms: number, since: number, room: number): { tf: Size; candles: Candle[]; step: number } {
  const seen = cs.filter(c => c.ts + ms > since)
  for (const tf of ['4h', '8h', '1d'] as const) {
    if (SIZE_MS[tf] < ms) continue
    const candles = SIZE_MS[tf] === ms ? seen : folded(seen, SIZE_MS[tf])
    const step = room / Math.max(1, candles.length)
    if (step >= LEAST || tf === '1d') return { tf, candles, step }
  }
  return { tf: '1d', candles: seen, step: room / Math.max(1, seen.length) }
}

/** Which candle a moment is in. */
export function indexAt(cs: Candle[], t: number): number {
  let a = 0
  let b = cs.length - 1
  while (a < b) {
    const m = (a + b + 1) >> 1
    if (cs[m].ts <= t) a = m
    else b = m - 1
  }
  return a
}
/** The price at a moment, on its way from a candle's open to its close. */
export function priceThen(cs: Candle[], ms: number, t: number): number {
  const c = cs[indexAt(cs, t)]
  return mix(c.o, c.c, clamp((t - c.ts) / ms))
}
/** The same, without the noise of single candles: `k` is how much of that is left out. */
export function smoothly(cs: Candle[], ms: number, t: number, k: number): number {
  const p = priceThen(cs, ms, t)
  if (k <= 0) return p
  const end = cs[cs.length - 1].ts + ms
  let sum = 0
  let all = 0
  for (let i = -4; i <= 4; i++) {
    const w = 5 - Math.abs(i)
    sum += w * priceThen(cs, ms, Math.min(end, t + i * ms * 0.45))
    all += w
  }
  return mix(p, sum / all, clamp(k))
}
