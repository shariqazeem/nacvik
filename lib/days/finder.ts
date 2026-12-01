import type { Candle } from '@/lib/markets/types'

/**
 * The day finder: scans years of hourly candles for the stretches worth practising on: the biggest
 * falls from a window's open (crashes), the biggest rises (pumps), and the quietest ranges. No two days
 * sit within a week of each other, whatever their kind, so the catalogue is many different days, not one
 * wild week seen as a crash and again as a pump. A window with a missing hour in it, or in the hours
 * shown before it, is skipped rather than patched.
 */

export type FoundDay = { kind: 'crash' | 'pump' | 'quiet'; start: number; end: number; move: number; range: number }

export function findDays(candles: Candle[], opts: { window: number; crash: number; pump: number; quiet: number; take: { crash: number; pump: number; quiet: number }; warmup: number; context?: number }): FoundDay[] {
  const { window: w } = opts
  const step = candles.length > 1 ? candles[1].ts - candles[0].ts : 0
  // gaps[i] counts missing steps among candles[0..i], so a window's gaps are one subtraction.
  const gaps = new Int32Array(candles.length)
  for (let i = 1; i < candles.length; i++) gaps[i] = gaps[i - 1] + (candles[i].ts - candles[i - 1].ts !== step ? 1 : 0)
  const scored: FoundDay[] = []
  for (let i = opts.warmup; i + w <= candles.length; i += 3) {
    if (gaps[i + w - 1] - gaps[i - (opts.context ?? opts.warmup)] > 0) continue
    const open = candles[i].o
    if (!(open > 0)) continue
    let lo = Infinity
    let hi = -Infinity
    for (let k = i; k < i + w; k++) {
      lo = Math.min(lo, candles[k].l)
      hi = Math.max(hi, candles[k].h)
    }
    const fall = (lo - open) / open
    const rise = (hi - open) / open
    const range = (hi - lo) / open
    if (fall <= -opts.crash) scored.push({ kind: 'crash', start: i, end: i + w, move: fall, range })
    else if (rise >= opts.pump) scored.push({ kind: 'pump', start: i, end: i + w, move: rise, range })
    else if (range <= opts.quiet) scored.push({ kind: 'quiet', start: i, end: i + w, move: (candles[i + w - 1].c - open) / open, range })
  }
  const out: FoundDay[] = []
  const gap = 7 * 24
  const pick = (kind: FoundDay['kind'], n: number, better: (a: FoundDay, b: FoundDay) => number) => {
    let taken = 0
    for (const d of scored.filter(s => s.kind === kind).sort(better)) {
      if (taken >= n) break
      if (out.some(o => Math.abs(o.start - d.start) < gap)) continue
      out.push(d)
      taken++
    }
  }
  pick('crash', opts.take.crash, (a, b) => a.move - b.move)
  pick('pump', opts.take.pump, (a, b) => b.move - a.move)
  pick('quiet', opts.take.quiet, (a, b) => a.range - b.range)
  return out
}
