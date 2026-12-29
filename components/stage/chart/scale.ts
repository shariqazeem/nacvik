import { px } from '@/lib/client/format'
import { SIZE_MS, type Size } from './types'

/** What stands on the two scales: which prices, which moments, how they're written, and how they keep apart. */

export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
export const mix = (a: number, b: number, m: number) => a + (b - a) * m
/** 0 to 1, soft at both ends. */
export const smooth = (x: number) => {
  const t = clamp(x)
  return t * t * (3 - 2 * t)
}

const commas = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const grouped = (s: string) => {
  const [whole, part] = s.split('.')
  return part == null ? commas(whole) : `${commas(whole)}.${part}`
}

/** How many decimals a price is written with: four figures that count, as everywhere in Nacvik. */
export function decimals(p: number): number {
  if (!(p > 0)) return 2
  return p >= 10_000 ? 0 : p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : Math.min(12, 3 - Math.floor(Math.log10(p)))
}

/** A price on the chart: no dollar sign, always as many decimals, so it doesn't change width as it moves. */
export function priceWords(p: number, dp = decimals(p)): string {
  if (!Number.isFinite(p)) return ''
  if (p > 0 && p < 0.0001) return px(p).slice(1)
  return grouped(p.toFixed(dp))
}

/** How many figures a price has after its dot. */
export function figures(p: number): number {
  const [n, tens] = String(+p.toPrecision(12)).split('e-')
  return (n.split('.')[1] ?? '').length + Number(tens ?? 0)
}
/** A price somebody picked, and not one the market happens to be at: every figure of it, and at least as many as on the scale. */
export const priceExact = (p: number): string => (figures(p) > decimals(p) ? grouped(p.toFixed(figures(p))) : priceWords(p))

const NICE = [1, 2, 2.5, 5, 10]
/** Round prices between lo and hi, at least `(hi - lo) / want` apart. */
export function priceTicks(lo: number, hi: number, want: number): { step: number; dp: number; list: number[] } {
  if (!(hi > lo) || !(want > 0)) return { step: 0, dp: 2, list: [] }
  const raw = (hi - lo) / want
  const zeros = Math.floor(Math.log10(raw))
  const ten = 10 ** zeros
  const nice = NICE.find(k => k * ten >= raw * (1 - 1e-9)) ?? 10
  const step = nice * ten
  const list: number[] = []
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi * (1 + 1e-12); k++) list.push(Number((k * step).toPrecision(12)))
  // As many decimals as the prices beside them, and more when the step needs them.
  const own = Math.max(0, (nice === 2.5 ? 1 : nice === 10 ? -1 : 0) - zeros)
  return { step, dp: Math.max(own, decimals((lo + hi) / 2)), list }
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const STEPS = [1 / 60, 2 / 60, 5 / 60, 10 / 60, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 96, 168, 336, 720, 1440, 2880, 5760].map(h => h * HOUR)

/** How far this browser's clock is ahead of UTC at a moment, in milliseconds. */
export const localZone = (ms: number) => -new Date(ms).getTimezoneOffset() * 60_000
export type Zone = (ms: number) => number
/** A day's candle is a UTC day, whatever the clock on the wall says. */
export const zoneOf = (tf: Size, local: Zone = localZone): Zone => (tf === '1d' ? () => 0 : local)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const on = (ms: number, zone: Zone) => new Date(ms + zone(ms))
export const dayWords = (ms: number, zone: Zone) => `${on(ms, zone).getUTCDate()} ${MONTHS[on(ms, zone).getUTCMonth()]}`
export const clockWords = (ms: number, zone: Zone) => on(ms, zone).toISOString().slice(11, 16)
/** A candle's moment in full: `Tue 22 Dec, 17:00`, or the day alone for a day's candle. */
export function momentWords(ms: number, tf: Size, zone: Zone): string {
  const d = on(ms, zone)
  const day = `${DAYS[d.getUTCDay()]} ${dayWords(ms, zone)}`
  return tf === '1d' ? day : `${day}, ${clockWords(ms, zone)}`
}

export type TimeTick = { t: number; words: string; day: boolean }
/**
 * Moments for the time scale, at least `apart` pixels from each other. They're round on the clock on the wall, and a
 * day begins at its midnight; days themselves are counted from one fixed day, so they stay put while the chart moves.
 */
export function timeTicks(from: number, to: number, pxPerMs: number, tf: Size, apart = 92, zone: Zone = zoneOf(tf)): TimeTick[] {
  if (!(to > from) || !(pxPerMs > 0)) return []
  const step = STEPS.find(s => s >= SIZE_MS[tf] && s * pxPerMs >= apart) ?? STEPS[STEPS.length - 1]
  const out: TimeTick[] = []
  const first = Math.ceil((from + zone(from)) / step) * step
  for (let wall = first; out.length < 60; wall += step) {
    // From the clock on the wall back to a moment. The clock may change on the way: ask again where it lands.
    const guess = wall - zone(from)
    const t = wall - zone(guess)
    if (t >= to) break
    if (t < from) continue
    const day = wall % DAY === 0
    out.push({ t, day, words: day ? dayWords(t, zone) : clockWords(t, zone) })
  }
  return out
}

/** Labels pushed apart until none covers another. What's `fixed` never moves; the order never changes. */
export function spread(list: { y: number; fixed?: boolean }[], gap: number): number[] {
  const at = list.map(q => q.y)
  const order = list.map((_, i) => i).sort((a, b) => list[a].y - list[b].y || a - b)
  for (let pass = 0; pass < 8; pass++) {
    let moved = false
    for (let k = 1; k < order.length; k++) {
      const a = order[k - 1]
      const b = order[k]
      const need = gap - (at[b] - at[a])
      if (need <= 0.01) continue
      moved = true
      if (list[a].fixed && !list[b].fixed) at[b] += need
      else if (list[b].fixed && !list[a].fixed) at[a] -= need
      else {
        at[a] -= need / 2
        at[b] += need / 2
      }
    }
    if (!moved) break
  }
  return at
}

/** How much of a label is there when another one stands `away` pixels from it: none when they'd touch. */
export const clear = (away: number, gap = 15, soft = 5) => smooth((away - gap) / soft)
