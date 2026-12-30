import type { Candle } from '@/lib/markets/types'
import { byWhen, dueAt, factorOf, frameOf, lengthOf, OWN_MS, STRETCHES, type Own, type OwnCond, type OwnEvent, type OwnLeave, type OwnLeft, type OwnNow, SPEC, type OwnOf, type OwnRow, type OwnPlace, type OwnTf, type OwnValue, type PlaceNow } from './own'

/**
 * Whether your own conditions (./own.ts) hold, worked out from closed candles: one reader for past prices, practice and
 * real money. A value nobody could know yet (too few candles) is null, and null never trades. Pure: no network, no
 * clock. What it reads of a chart is what the chart's own maker would draw: averages start far enough back that where
 * they started no longer shows, and Ichimoku's cloud and Supertrend stand where TradingView draws them.
 */

const M15 = OWN_MS['15m']
const DAY = OWN_MS['1d']

const mean = (c: Candle[], from: number, to: number, f: (x: Candle) => number) => {
  let s = 0
  for (let j = from; j < to; j++) s += f(c[j])
  return s / (to - from)
}

/** An average that remembers starts this many lengths back, one of Wilder's twice that: by then where it started no longer shows, and it is the value on anyone's chart. */
const SETTLES = 6
const WILDER = 12

function emaAt(c: Candle[], i: number, n: number): number | null {
  if (i + 1 < n) return null
  const from = Math.max(0, i + 1 - SETTLES * n)
  let e = mean(c, from, from + n, x => x.c)
  const w = 2 / (n + 1)
  for (let j = from + n; j <= i; j++) e = c[j].c * w + e * (1 - w)
  return e
}

function rsiAt(c: Candle[], i: number, n: number): number | null {
  const from = Math.max(0, i - WILDER * n)
  if (i - from < n) return null
  let up = 0
  let down = 0
  for (let j = from + 1; j <= from + n; j++) {
    const d = c[j].c - c[j - 1].c
    if (d >= 0) up += d
    else down -= d
  }
  up /= n
  down /= n
  for (let j = from + n + 1; j <= i; j++) {
    const d = c[j].c - c[j - 1].c
    up = (up * (n - 1) + Math.max(d, 0)) / n
    down = (down * (n - 1) + Math.max(-d, 0)) / n
  }
  // Nothing moved: it's neither strong nor weak.
  if (up === 0 && down === 0) return null
  return down === 0 ? 100 : 100 - 100 / (1 + up / down)
}

const trueRange = (c: Candle[], j: number) => Math.max(c[j].h - c[j].l, Math.abs(c[j].h - c[j - 1].c), Math.abs(c[j].l - c[j - 1].c))

/** Wilder's average true range, in price. */
function atrAt(c: Candle[], i: number, n: number): number | null {
  const from = Math.max(1, i + 1 - WILDER * n)
  if (i + 1 - from < n) return null
  let a = 0
  for (let j = from; j < from + n; j++) a += trueRange(c, j)
  a /= n
  for (let j = from + n; j <= i; j++) a = (a * (n - 1) + trueRange(c, j)) / n
  return a
}

/** MACD 12, 26, 9 in one pass, so the line and its signal are the same line's. */
function macdAt(c: Candle[], i: number): { line: number; signal: number } | null {
  const from = Math.max(0, i + 1 - (SETTLES * 26 + SETTLES * 9))
  if (i + 1 - from < 26 + 9) return null
  let fast = mean(c, from, from + 12, x => x.c)
  let slow = mean(c, from, from + 26, x => x.c)
  for (let j = from + 12; j < from + 26; j++) fast = c[j].c * (2 / 13) + fast * (11 / 13)
  const first: number[] = [fast - slow]
  let signal = 0
  let line = first[0]
  for (let j = from + 26; j <= i; j++) {
    fast = c[j].c * (2 / 13) + fast * (11 / 13)
    slow = c[j].c * (2 / 27) + slow * (25 / 27)
    line = fast - slow
    if (first.length < 9) {
      first.push(line)
      if (first.length === 9) signal = first.reduce((a, b) => a + b, 0) / 9
    } else signal = line * 0.2 + signal * 0.8
  }
  return { line, signal }
}

function bollinger(c: Candle[], i: number, n: number, k: number, side: 1 | 0 | -1): number | null {
  if (i + 1 < n) return null
  const m = mean(c, i + 1 - n, i + 1, x => x.c)
  return m + side * k * Math.sqrt(mean(c, i + 1 - n, i + 1, x => (x.c - m) ** 2))
}

/** %K smoothed over three candles. */
function stochAt(c: Candle[], i: number, n: number): number | null {
  if (i + 1 < n + 2) return null
  let s = 0
  for (let e = i - 2; e <= i; e++) {
    let hi = -Infinity
    let lo = Infinity
    for (let j = e + 1 - n; j <= e; j++) {
      hi = Math.max(hi, c[j].h)
      lo = Math.min(lo, c[j].l)
    }
    s += hi === lo ? 50 : ((c[e].c - lo) / (hi - lo)) * 100
  }
  return s / 3
}

/** Another value of the same chart and length, as it was worked out before. */
type Same = (of: OwnOf, i: number) => number | null

/** The same on RSI's own range, RSI and range of one length, smoothed over three. */
function stochRsiAt(_c: Candle[], i: number, n: number, _k: number, same: Same): number | null {
  const r: number[] = []
  for (let j = i - n - 1; j <= i; j++) {
    const x = same('rsi', j)
    if (x == null) return null
    r.push(x)
  }
  let s = 0
  for (let e = n - 1; e < n + 2; e++) {
    const w = r.slice(e + 1 - n, e + 1)
    const [hi, lo] = [Math.max(...w), Math.min(...w)]
    s += hi === lo ? 50 : ((r[e] - lo) / (hi - lo)) * 100
  }
  return s / 3
}

/** A signal line: the average of the value now and on the two candles before. */
const signalOf = (of: OwnOf) => (_c: Candle[], i: number, _n: number, _k: number, same: Same) => {
  let s = 0
  for (let j = i - 2; j <= i; j++) {
    const x = same(of, j)
    if (x == null) return null
    s += x
  }
  return s / 3
}

export const typical = (x: Candle) => (x.h + x.l + x.c) / 3

/** Money flow: RSI's question asked of the money that changed hands, over exactly n candles. */
function mfiAt(c: Candle[], i: number, n: number): number | null {
  if (i < n) return null
  let [into, out] = [0, 0]
  for (let j = i + 1 - n; j <= i; j++) {
    const d = typical(c[j]) - typical(c[j - 1])
    if (d > 0) into += typical(c[j]) * c[j].v
    else if (d < 0) out += typical(c[j]) * c[j].v
  }
  return into + out === 0 ? 50 : (into / (into + out)) * 100
}

/** Ichimoku's lines: the middle of the last n candles' range. The cloud over a candle was drawn 25 candles before it. */
const middleOf = (c: Candle[], i: number, n: number) => (i + 1 < n ? null : (top(c, i + 1 - n, i + 1) + bottom(c, i + 1 - n, i + 1)) / 2)
const CLOUD = 25
function cloudAt(c: Candle[], i: number, side: 'top' | 'bottom'): number | null {
  const j = i - CLOUD
  const [fast, base, slow] = [middleOf(c, j, 9), middleOf(c, j, 26), middleOf(c, j, 52)]
  if (fast == null || base == null || slow == null) return null
  return side === 'top' ? Math.max((fast + base) / 2, slow) : Math.min((fast + base) / 2, slow)
}

function adxAt(c: Candle[], i: number, n: number): number | null {
  const from = Math.max(1, i + 1 - (WILDER + 2) * n)
  if (i + 1 - from < 2 * n) return null
  let [tr, plus, minus] = [0, 0, 0]
  const moved = (j: number): [number, number] => {
    const up = c[j].h - c[j - 1].h
    const down = c[j - 1].l - c[j].l
    return [up > down && up > 0 ? up : 0, down > up && down > 0 ? down : 0]
  }
  for (let j = from; j < from + n; j++) {
    const [p, m] = moved(j)
    tr += trueRange(c, j)
    plus += p
    minus += m
  }
  const dx = () => (tr === 0 || plus + minus === 0 ? 0 : (Math.abs(plus - minus) / (plus + minus)) * 100)
  let sum = dx()
  let count = 1
  let adx = 0
  for (let j = from + n; j <= i; j++) {
    const [p, m] = moved(j)
    tr = tr - tr / n + trueRange(c, j)
    plus = plus - plus / n + p
    minus = minus - minus / n + m
    if (count < n) {
      sum += dx()
      if (++count === n) adx = sum / n
    } else adx = (adx * (n - 1) + dx()) / n
  }
  return count < n ? null : adx
}

/** How far back Supertrend starts: by then it has turned at least once. A wide band turns seldom, so its factor counts as much as its length. */
const turned = (n: number, k: number) => Math.max(20 * n, 100 * k)
/** The Supertrend line: price over it is its uptrend. */
function supertrendAt(c: Candle[], i: number, n: number, k: number): number | null {
  const from = Math.max(1, i + 1 - turned(n, k))
  if (i + 1 - from < 3 * n) return null
  let a = 0
  for (let j = from; j < from + n; j++) a += trueRange(c, j)
  a /= n
  let j = from + n - 1
  let mid = (c[j].h + c[j].l) / 2
  let [upper, lower] = [mid + k * a, mid - k * a]
  let up = c[j].c >= mid
  for (j++; j <= i; j++) {
    a = (a * (n - 1) + trueRange(c, j)) / n
    mid = (c[j].h + c[j].l) / 2
    const was = c[j - 1].c
    upper = mid + k * a < upper || was > upper ? mid + k * a : upper
    lower = mid - k * a > lower || was < lower ? mid - k * a : lower
    if (up && c[j].c < lower) up = false
    else if (!up && c[j].c > upper) up = true
  }
  return up ? lower : upper
}

/** The candles of the UTC day the i-th 15-minute candle is in, `back` days before it: from and to. Null when that day isn't all here. */
function dayOf(c: Candle[], i: number, back: 0 | 1): [number, number] | null {
  const start = Math.floor(c[i].ts / DAY) * DAY - back * DAY
  if (c[0].ts > start) return null
  let to = i + 1
  while (to > 0 && c[to - 1].ts >= start + DAY) to--
  let from = to
  while (from > 0 && c[from - 1].ts >= start) from--
  return from < to ? [from, to] : null
}
const inDay = (back: 0 | 1, f: (c: Candle[], from: number, to: number) => number | null) => (c: Candle[], i: number) => {
  const d = dayOf(c, i, back)
  return d && f(c, d[0], d[1])
}
const top = (c: Candle[], from: number, to: number) => {
  let x = -Infinity
  for (let j = from; j < to; j++) x = Math.max(x, c[j].h)
  return x
}
const bottom = (c: Candle[], from: number, to: number) => {
  let x = Infinity
  for (let j = from; j < to; j++) x = Math.min(x, c[j].l)
  return x
}

/** When the last stretch of the UTC day that's over by `T` began, `n` minutes from the hour `k`. */
const begun = (T: number, n: number, k: number) => Math.floor((T - k * 3_600_000 - n * 60_000) / DAY) * DAY + k * 3_600_000
/**
 * The high or low of a stretch of the day: the last one that's over. It holds from its end until the next one begins, which
 * has no high yet. Null when its candles aren't all here.
 */
const inStretch = (f: (c: Candle[], from: number, to: number) => number) => (c: Candle[], i: number, n: number, k: number) => {
  const T = c[i].ts + M15
  const start = begun(T, n, k)
  if (T > start + DAY || c[0].ts > start) return null
  let to = i + 1
  while (to > 0 && c[to - 1].ts >= start + n * 60_000) to--
  let a = to
  while (a > 0 && c[a - 1].ts >= start) a--
  return a < to ? f(c, a, to) : null
}

/** Every value at the i-th candle of its chart, `n` its length and `k` its factor. The chart draws its lines with the same sums (./ownline.ts). */
export const AT: Record<OwnOf, (c: Candle[], i: number, n: number, k: number, same: Same) => number | null> = {
  close: (c, i) => c[i].c,
  open: (c, i) => c[i].o,
  high: (c, i) => c[i].h,
  low: (c, i) => c[i].l,
  ema: emaAt,
  sma: (c, i, n) => (i + 1 < n ? null : mean(c, i + 1 - n, i + 1, x => x.c)),
  'bollinger-upper': (c, i, n, k) => bollinger(c, i, n, k, 1),
  'bollinger-middle': (c, i, n) => bollinger(c, i, n, 0, 0),
  'bollinger-lower': (c, i, n, k) => bollinger(c, i, n, k, -1),
  supertrend: supertrendAt,
  'cloud-top': (c, i) => cloudAt(c, i, 'top'),
  'cloud-bottom': (c, i) => cloudAt(c, i, 'bottom'),
  'conversion-line': (c, i) => middleOf(c, i, 9),
  'base-line': (c, i) => middleOf(c, i, 26),
  highest: (c, i, n) => (i + 1 < n ? null : top(c, i + 1 - n, i + 1)),
  lowest: (c, i, n) => (i + 1 < n ? null : bottom(c, i + 1 - n, i + 1)),
  middle: (c, i, n) => middleOf(c, i, n),
  vwap: inDay(0, (c, from, to) => {
    let [v, pv] = [0, 0]
    for (let j = from; j < to; j++) {
      v += c[j].v
      pv += c[j].v * typical(c[j])
    }
    return v > 0 ? pv / v : null
  }),
  'today-open': inDay(0, (c, from) => c[from].o),
  'today-high': inDay(0, top),
  'today-low': inDay(0, bottom),
  'yesterday-high': inDay(1, top),
  'yesterday-low': inDay(1, bottom),
  'yesterday-close': inDay(1, (c, _, to) => c[to - 1].c),
  'stretch-high': inStretch(top),
  'stretch-low': inStretch(bottom),
  rsi: rsiAt,
  stochastic: stochAt,
  'stochastic-signal': signalOf('stochastic'),
  'stoch-rsi': stochRsiAt,
  'stoch-rsi-signal': signalOf('stoch-rsi'),
  mfi: mfiAt,
  adx: adxAt,
  macd: (c, i) => macdAt(c, i)?.line ?? null,
  'macd-signal': (c, i) => macdAt(c, i)?.signal ?? null,
  'macd-histogram': (c, i) => ((m: ReturnType<typeof macdAt>) => m && m.line - m.signal)(macdAt(c, i)),
  // How far price has come over n candles, and a usual candle's range, both in percent.
  change: (c, i, n) => (i < n || !(c[i - n].c > 0) ? null : (c[i].c / c[i - n].c - 1) * 100),
  atr: (c, i, n) => ((a: number | null) => (a == null || !(c[i].c > 0) ? null : (a / c[i].c) * 100))(atrAt(c, i, n)),
  volume: (c, i) => c[i].v,
  'volume-average': (c, i, n) => (i + 1 < n ? null : mean(c, i + 1 - n, i + 1, x => x.v)),
  number: (_c, _i, n) => n,
}

/** How many candles a value reads at length n and factor k, so it has settled before it's used. */
const READS: Partial<Record<OwnOf, (n: number, k: number) => number>> = {
  ema: n => SETTLES * n,
  sma: n => n,
  'bollinger-upper': n => n,
  'bollinger-middle': n => n,
  'bollinger-lower': n => n,
  supertrend: turned,
  'cloud-top': () => 52 + CLOUD,
  'cloud-bottom': () => 52 + CLOUD,
  'conversion-line': () => 9,
  'base-line': () => 26,
  highest: n => n + 1,
  lowest: n => n + 1,
  middle: n => n + 1,
  vwap: () => 96,
  'today-open': () => 96,
  'today-high': () => 96,
  'today-low': () => 96,
  'yesterday-high': () => 192,
  'yesterday-low': () => 192,
  'yesterday-close': () => 192,
  'stretch-high': () => 192,
  'stretch-low': () => 192,
  rsi: n => WILDER * n + 1,
  stochastic: n => n + 2,
  'stochastic-signal': n => n + 4,
  'stoch-rsi': n => (WILDER + 1) * n + 2,
  'stoch-rsi-signal': n => (WILDER + 1) * n + 4,
  mfi: n => n + 1,
  adx: n => (WILDER + 2) * n + 1,
  macd: () => 210,
  'macd-signal': () => 210,
  'macd-histogram': () => 210,
  change: n => n + 1,
  atr: n => WILDER * n + 1,
  'volume-average': n => n + 1,
}

/** Measured over the candles before the one they're held against: "above its 20-day high" is the high it had. */
const BEFORE_IT: readonly OwnOf[] = ['highest', 'lowest', 'middle', 'volume-average']
/** The same, held against a candle's own price: today's high so far, before that candle. */
const SO_FAR: readonly OwnOf[] = ['today-high', 'today-low']
const CANDLE: readonly OwnOf[] = ['close', 'open', 'high', 'low']
const before = (v: OwnValue, y: OwnValue | undefined): y is OwnValue =>
  Boolean(y && y.of !== 'number' && ((BEFORE_IT.includes(v.of) && !BEFORE_IT.includes(y.of)) || (SO_FAR.includes(v.of) && CANDLE.includes(y.of))))
/**
 * The day's VWAP and its open, beside a longer candle's own price, are the ones that candle closed on, as a chart of those
 * candles draws them: the size of that candle. A quarter of an hour later the close is still the same old one, and VWAP has
 * gone on, with a fall down through it: that would be a cross up nobody sees. Beside anything else they're read each quarter
 * of an hour, like price.
 */
const closedWith = (v: OwnValue, y: OwnValue | undefined): number => (y && (v.of === 'vwap' || v.of === 'today-open') && CANDLE.includes(y.of) ? OWN_MS[y.tf] : M15)
/** From one look to the next: the shorter of its two candles, or the one its VWAP goes by. "In the last 5 candles" counts these. */
const stepOf = (c: OwnCond): number => Math.max(closedWith(c.a, c.b), c.b ? closedWith(c.b, c.a) : 0, Math.min(OWN_MS[frameOf(c.a)], c.b && c.b.of !== 'number' ? OWN_MS[frameOf(c.b)] : Infinity))
const stepOfEvent = (e: OwnEvent): number => Math.min(...e.conds.map(stepOf))
/** The value as it's read then, and when that is. A candle back is one of that chart's. */
const readWith = (v: OwnValue, y: OwnValue | undefined, T: number): [OwnValue, number] => {
  const ms = closedWith(v, y)
  return ms === M15 ? [v, T] : [{ ...v, ago: 0 }, (Math.floor(T / ms) - (v.ago ?? 0)) * ms]
}
/**
 * A condition without a moment that changes nothing. A high is always the one from before the candle it's held against
 * (levelOf), so beside this candle's close "today's high a candle ago" is today's high, and says so.
 */
export function plainly(c: OwnCond): OwnCond {
  const less = (v: OwnValue, y?: OwnValue): OwnValue => {
    if (!v.ago || !before(v, y)) return v
    const [its, theirs] = [OWN_MS[frameOf(v)], OWN_MS[frameOf(y)]]
    if (its > theirs || v.ago * its > theirs * (1 + (y.ago ?? 0))) return v
    const { ago: _, ...rest } = v
    return rest
  }
  return { ...c, a: less(c.a, c.b), ...(c.b ? { b: less(c.b, c.a) } : {}) }
}
/** What begins again with the UTC day, and what stands from one midnight to the next. */
const RESTARTS: readonly OwnOf[] = ['vwap', 'today-open', ...SO_FAR]
const YESTERDAYS: readonly OwnOf[] = ['yesterday-high', 'yesterday-low', 'yesterday-close']
const ALL_DAY: readonly OwnOf[] = ['today-open', ...YESTERDAYS]

const goesUp = (c: OwnCond) => c.is === 'above' || c.is === 'crosses-above'
const crosses = (c: OwnCond) => c.is === 'crosses-above' || c.is === 'crosses-below'
/** Where two values stand to each other, a crossing's side included. */
const stands = (c: OwnCond, a: number, b: number) => (c.is === 'near' ? Math.abs(a - b) <= (Math.abs(b) * (c.pct ?? 0)) / 100 : goesUp(c) ? a > b : a < b)
/** The day's first 15-minute candle closed just now. */
const firstOfDay = (T: number) => T % DAY === M15
/** Price going past today's high or low: before there is one, it hasn't. */
const breaksOut = (c: OwnCond) => c.is !== 'near' && (c.b?.of === (goesUp(c) ? 'today-high' : 'today-low') || c.a.of === (goesUp(c) ? 'today-low' : 'today-high'))
/** Neither side of it moves with the price: "it opened above yesterday's high" is so all day, or not at all. */
const setAtOpen = (c: OwnCond) => ALL_DAY.includes(c.a.of) && c.b != null && ALL_DAY.includes(c.b.of)

// ---- reading it ----------------------------------------------------------------------------------------------

/** A pair's closed candles, oldest first. They may go on past the moment being read: it only looks at what had closed by then. */
export type OwnFrames = Record<OwnTf, Candle[]>

/** The last candle that had closed by `T`, or -1. */
function lastBy(c: Candle[], ms: number, T: number): number {
  let lo = 0
  let hi = c.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (c[m].ts + ms <= T) lo = m + 1
    else hi = m
  }
  return lo - 1
}

/** Inside the hours and days you named, for a trade that would open at `T`. */
export function inTime(own: Pick<Own, 'hours' | 'days'>, T: number): boolean {
  const d = new Date(T)
  const on = (back: 0 | 1) => !own.days || own.days.includes((d.getUTCDay() + 7 - back) % 7)
  if (!own.hours?.length) return on(0)
  const h = d.getUTCHours() + d.getUTCMinutes() / 60
  // A night over midnight belongs to the day it began on: Friday's goes on into Saturday, and Monday's begins on Monday.
  return own.hours.some(([from, to]) => (from < to ? h >= from && h < to && on(0) : from === to ? on(0) : (h >= from && on(0)) || (h < to && on(1))))
}

/** Reads one pair's candles for your conditions, at any moment of them. What it has worked out once it keeps. */
export function ownReader(f: OwnFrames) {
  const kept = new Map<string, number | null>()

  function at(of: OwnOf, tf: OwnTf, n: number, k: number, i: number): number | null {
    if (i < 0) return null
    const key = `${of}:${tf}:${n}:${k}:${i}`
    const had = kept.get(key)
    if (had !== undefined) return had
    const got = AT[of](f[tf], i, n, k, (x, j) => at(x, tf, n, k, j))
    const x = got == null || !Number.isFinite(got) ? null : got
    kept.set(key, x)
    return x
  }
  const read = (v: OwnValue, i: number): number | null => {
    const x = at(v.of, frameOf(v), lengthOf(v), factorOf(v), i)
    return x == null ? null : x * (v.times ?? 1)
  }
  /** The last of a value's candles that had closed by `T`, and the one it's read on. */
  const newest = (v: OwnValue, T: number) => lastBy(f[frameOf(v)], OWN_MS[frameOf(v)], T)
  const candle = (v: OwnValue, T: number): Candle | undefined => f[frameOf(v)][newest(v, T) - (v.ago ?? 0)]
  const dayOn = (v: OwnValue, T: number): number | null => ((c: Candle | undefined) => (c ? Math.floor(c.ts / DAY) : null))(candle(v, T))

  function value(v: OwnValue, T: number): number | null {
    return v.of === 'number' ? (v.n ?? NaN) * (v.times ?? 1) : read(v, newest(v, T) - (v.ago ?? 0))
  }

  /**
   * "Above its 20-day high", "a 4-hour close over the last four hours' high": the high it had before the candle that's
   * held against it opened, whatever chart either is on, or that candle's own top would be in it and nothing could ever
   * pass. Its own `ago` counts from the last candle, as everywhere: "the 20-candle high a candle ago" is that same one.
   * Today's high and low have none before the day's first.
   */
  function levelOf(v: OwnValue, y: OwnValue, T: number): number | null {
    const c = candle(y, T)
    if (!c) return null
    const i = Math.min(newest(v, c.ts), newest(v, T) - (v.ago ?? 0))
    if (SO_FAR.includes(v.of) && (i < 0 || Math.floor(f[frameOf(v)][i].ts / DAY) !== Math.floor(c.ts / DAY))) return null
    return read(v, i)
  }

  /** The two values of a condition at a moment. */
  function pair(c: OwnCond, T: number): [number | null, number | null] {
    const one = (x: OwnValue, y?: OwnValue) => (before(x, y) ? levelOf(x, y, T) : value(...readWith(x, y, T)))
    return [one(c.a, c.b), c.b ? one(c.b, c.a) : null]
  }

  /** The candle held against today's high or low is the day's first: there's none yet. */
  const dayBegins = (c: OwnCond, T: number) =>
    ([[c.a, c.b], [c.b, c.a]] as const).some(([x, y]) => x != null && SO_FAR.includes(x.of) && before(x, y) && ((k: Candle | undefined) => k != null && k.ts % DAY === 0)(candle(y, T)))

  /** When the stretch of the day began that's read at `T`. */
  const beganAt = (x: OwnValue, T: number) => begun(T - (x.ago ?? 0) * M15, lengthOf(x), factorOf(x))
  /** The candle whose price is read at `t` had closed by the time the stretch it's held against, read at `T`, began. */
  const older = (x: OwnValue, y: OwnValue | undefined, T: number, t = T): boolean => {
    const its = y && CANDLE.includes(y.of) ? candle(y, t) : undefined
    return its != null && its.ts + OWN_MS[frameOf(y!)] <= beganAt(x, T)
  }
  /** Nothing is past a stretch of the day while it's under way, for it has no high or low yet, nor by a candle from before it. */
  const soon = (x: OwnValue, y: OwnValue | undefined, T: number) => STRETCHES.includes(x.of) && (T - (x.ago ?? 0) * M15 > beganAt(x, T) + DAY || older(x, y, T))
  const tooSoon = (c: OwnCond, T: number) => soon(c.a, c.b, T) || (c.b != null && soon(c.b, c.a, T))

  /**
   * The same two a step earlier, `now` being what they are at `T`: what changed since is what price did. Midnight moves a
   * day's levels and no price, so yesterday's stand as they do now, and so does a stretch of the day once it's over: price
   * was inside that until then, wherever it came from. What begins again with the day (VWAP, today's open,
   * high and low) has nothing before it: undefined while it has only begun, or beside a candle of the day before. A daily
   * candle has its own day's, and so has the one before it.
   */
  function earlier(c: OwnCond, T: number, step: number, now: [number | null, number | null]): [number | null, number | null] | undefined {
    const was = pair(c, T - step)
    for (const [k, x, y] of [[0, c.a, c.b], [1, c.b, c.a]] as const) {
      if (!x) continue
      if (YESTERDAYS.includes(x.of) || STRETCHES.includes(x.of)) was[k] = now[k]
      const level = now[k]
      if (STRETCHES.includes(x.of) && level != null && older(x, y, T, T - step)) was[1 - k] = level * (x.of === 'stretch-high' ? 1 - 1e-9 : 1 + 1e-9)
      if (!RESTARTS.includes(x.of)) continue
      if (before(x, y)) {
        // The day's second candle: price can go past today's high there too, and the candle before it is where that was made.
        if (was[k] == null && !breaksOut(c)) return undefined
        was[k] ??= now[k]
        continue
      }
      const [beside, day] = [y as OwnValue | undefined, dayOn(...readWith(x, y, T))]
      const price = beside && CANDLE.includes(beside.of) ? beside : null
      if (price?.tf === '1d') continue
      if (dayOn(...readWith(x, beside, T - step)) !== day || (price && dayOn(price, T - step) !== day)) return undefined
    }
    return was
  }

  /** Price sets out from yesterday's close, for the day's last candle was that close: the first one after it crosses nothing. */
  const setsOut = (c: OwnCond, T: number, step: number) =>
    ([[c.a, c.b], [c.b, c.a]] as const).some(([x, y]) => x?.of === 'yesterday-close' && y?.of === 'close' && y.tf !== '1d' && (x.times ?? 1) === (y.times ?? 1) && dayOn(y, T - step) !== Math.floor((T - 1) / DAY))

  /** One condition on the newest candle. `out`: read for closing a trade. There a crossing is also what a new day made of one: over yesterday's VWAP a candle ago and under today's now is under it. */
  function rowNow(c: OwnCond, T: number, out = false): OwnRow {
    const [a, b] = pair(c, T)
    const say = (holds: boolean | null): OwnRow => ({ cond: c, holds, a, b })
    if (c.is === 'rising' || c.is === 'falling') {
      let last = a
      for (let k = 1; k <= (c.run ?? 1); k++) {
        const then = { ...c.a, ago: (c.a.ago ?? 0) + k }
        const was = RESTARTS.includes(c.a.of) && dayOn(then, T) !== dayOn(c.a, T) ? null : value(then, T)
        if (last == null || was == null) return say(null)
        if (c.is === 'rising' ? !(last > was) : !(last < was)) return say(false)
        last = was
      }
      return say(true)
    }
    if (tooSoon(c, T) || ((a == null || b == null) && (crosses(c) || breaksOut(c)) && dayBegins(c, T))) return say(false)
    if (a == null || b == null) return say(null)
    if (!crosses(c)) return say(stands(c, a, b))
    // "Opens above yesterday's high" is told by the day's first candle, once.
    if (setAtOpen(c)) return say(firstOfDay(T) && stands(c, a, b))
    if (out && stands(c, a, b)) {
      const [x, y] = pair(c, T - stepOf(c))
      if (x != null && y != null && !stands(c, x, y)) return say(true)
    }
    const was = earlier(c, T, stepOf(c), [a, b])
    if (!was || setsOut(c, T, stepOf(c))) return say(false)
    const [a0, b0] = was
    if (a0 == null || b0 == null) return say(null)
    return say(stands(c, a, b) && !stands(c, a0, b0))
  }

  // A window looks at the same candles again and again: what a condition was on each of them is worked out once.
  const onces = new WeakMap<OwnCond, Map<number, boolean | null>>()
  function once(c: OwnCond, t: number, out: boolean): boolean | null {
    let kept = onces.get(c)
    if (!kept) onces.set(c, (kept = new Map()))
    const key = out ? -t : t
    const had = kept.get(key)
    if (had !== undefined) return had
    const h = rowNow(c, t, out).holds
    kept.set(key, h)
    return h
  }
  /** Whether all of an event was so on the candle that closed at `t`. */
  function held(e: OwnEvent, t: number, out: boolean): boolean | null {
    let known = true
    for (const c of e.conds) {
      const h = once(c, t, out)
      if (h === false) return false
      if (h == null) known = false
    }
    return known ? true : null
  }
  /** The newest of its candles, from the one closed at `from` back, on which it was. Null: none of them; undefined: nobody can say. */
  function lastTime(e: OwnEvent, from: number, out: boolean): number | null | undefined {
    let known = true
    for (let k = 0, t = from; k < e.last; k++, t -= stepOfEvent(e)) {
      const h = held(e, t, out)
      if (h) return t
      if (h == null) known = false
    }
    return known ? null : undefined
  }
  const whens = new WeakMap<OwnCond[], ReturnType<typeof byWhen>>()
  const whenOf = (list: OwnCond[]) => whens.get(list) ?? ((w: ReturnType<typeof byWhen>) => (whens.set(list, w), w))(byWhen(list))
  /** The last candle of an event's chart that closed before `t`. */
  const closedBefore = (e: OwnEvent, t: number) => ((step: number) => Math.ceil(t / step) * step - step)(stepOfEvent(e))
  const chains = new WeakMap<OwnEvent, Map<number, number | null>>()
  /**
   * The newest candle closed before `before` on which the `i`th of these was, with the ones that come first in their
   * places before it. Null: none. Kept for each candle it counts back from, or three of them would be searched through
   * and through at every moment.
   */
  function chainAt(first: OwnEvent[], i: number, before: number, out: boolean): number | null {
    const e = first[i]
    const from = closedBefore(e, before)
    let kept = chains.get(e)
    if (!kept) chains.set(e, (kept = new Map()))
    const key = out ? -from : from
    const had = kept.get(key)
    if (had !== undefined) return had
    let at: number | null = null
    for (let k = 0, t = from; k < e.last && at == null; k++, t -= stepOfEvent(e)) if (held(e, t, out) && (!i || chainAt(first, i - 1, t, out) != null)) at = t
    kept.set(key, at)
    return at
  }

  /** Everything a list waits for at a moment, each by when it has to be so. `came`: when the ones that only had to be so earlier last were. */
  function look(list: OwnCond[], T: number, out = false): { rows: OwnRow[]; came: (number | null)[] } {
    const { now, lately, first } = whenOf(list)
    const rows: OwnRow[] = []
    const came: (number | null)[] = list.map(() => null)
    for (const i of now) rows[i] = rowNow(list[i], T, out)
    const set = (e: OwnEvent, t: number | null | undefined) =>
      e.at.forEach(i => {
        const [a, b] = pair(list[i], t ?? T)
        rows[i] = { cond: list[i], holds: t === undefined ? null : t !== null, a, b }
        came[i] = t ?? null
      })
    for (const e of lately) set(e, lastTime(e, Math.floor(T / stepOfEvent(e)) * stepOfEvent(e), out))
    if (first.length) {
      // They came before the candle it goes in on, which is the newest of those that have to be so now; before one of
      // their own when nothing has to.
      const last = first[first.length - 1]
      const here = Math.max(...(now.length ? now.map(i => stepOf(list[i])) : [stepOfEvent(last)]).map(step => Math.floor(T / step) * step))
      const times: number[] = []
      for (let i = first.length - 1, t: number | null = here; i >= 0 && t != null; i--) if ((t = chainAt(first, i, t, out)) != null) times[i] = t
      if (times[0] != null) first.forEach((e, i) => set(e, times[i]))
      // Not in that order, or not at all: which one is missing, counted back from the one after it.
      else
        for (let i = first.length - 1, before = here; i >= 0; i--) {
          const t = lastTime(first[i], closedBefore(first[i], before), out)
          set(first[i], t)
          before = t ?? before
        }
    }
    return { rows, came }
  }
  const row = (c: OwnCond, T: number, out = false): OwnRow => (c.last ? look([c], T, out).rows[0] : rowNow(c, T, out))

  /** Whether a condition that holds at `T` held a candle before, or null when nobody can say. A level that midnight moved is no news; what the day's first candle settles for the whole day is. */
  function heldBefore(c: OwnCond, T: number, out = false): boolean | null {
    if (firstOfDay(T) && setAtOpen(c)) return false
    if (!c.b || crosses(c)) return rowNow(c, T - M15, out).holds
    const was = earlier(c, T, M15, pair(c, T))
    if (!was) return true
    return was[0] == null || was[1] == null ? null : stands(c, was[0], was[1])
  }

  /** Every condition of a list at a moment: all of them, none known to be false but one unknown, or not. */
  const all = (list: OwnCond[], T: number, out = false): boolean | null => {
    let known = true
    const back = list.some(c => c.last)
    // What has to be so now first: most moments end there, and nobody has to look back.
    for (const c of list) {
      if (c.last) continue
      const h = back ? once(c, T, out) : rowNow(c, T, out).holds
      if (h === false) return false
      if (h == null) known = false
    }
    if (back)
      for (const { holds } of look(list, T, out).rows) {
        if (holds === false) return false
        if (holds == null) known = false
      }
    return known ? true : null
  }

  /** Whether a list that's all true at `T` became so with this candle. With too few candles to say, nothing has begun. */
  function begins(own: Own, list: OwnCond[], T: number): boolean {
    const back = list.some(c => c.last)
    if (inTime(own, T - M15)) {
      const was = back ? look(list, T - M15).rows : []
      const held = list.map((c, i) => (c.last ? was[i].holds : heldBefore(c, T)))
      if (!held.some(h => h === false)) return false
    }
    // A crossing holds for as long as its candle is the newest, a daily one for a day. Everything was true since it came
    // already: that was its trade, however often the rest of the list, or the hours, come and go meanwhile. One that came
    // first, like a golden cross, has the first pullback after it, and no second one; a newer cross has its own.
    const { came } = back ? look(list, T) : { came: [] }
    const same = (t: number) => !back || look(list, t).came.every((x, i) => x === came[i] || !crosses(list[i]))
    const since = Math.min(...list.map((c, i) => (!crosses(c) ? Infinity : c.last ? (came[i] ?? Infinity) : Math.floor(T / stepOf(c)) * stepOf(c))))
    for (let t = T - M15; t >= since; t -= M15) if (inTime(own, t) && all(list, t) && same(t)) return false
    return true
  }

  function now(own: Own, side: 'long' | 'short', T: number): OwnNow {
    const lists = own[side] ?? []
    const [here, was] = [inTime(own, T), inTime(own, T - M15)]
    // No conditions for this side. Beside another way in, there's nothing more to hold; with none for either side, the time
    // of day is all there is; and a side you left out while you gave the other one its conditions never goes in.
    if (!lists.length) {
      const free = Boolean(own.also) || !own[side === 'long' ? 'short' : 'long']?.length
      return { met: free && here, began: free && here && !was, rows: [], inTime: here }
    }
    let met = false
    let began: OwnCond[] | null = null
    let near: OwnRow[] = []
    let most = -1
    for (const list of lists) {
      const { rows } = look(list, T)
      const n = rows.filter(r => r.holds).length
      if (n === list.length && here) {
        met = true
        if (!began && begins(own, list, T)) began = list
      }
      const share = n / list.length + (began === list ? 1 : 0)
      if (share > most) [most, near] = [share, rows]
    }
    return { met, began: began != null, rows: near, inTime: here }
  }

  /** Whether a way out that's true at `T` has just become so: it wasn't a candle ago, or price has moved past a level that midnight moved too. */
  const turns = (list: OwnCond[], T: number) => all(list, T, true) === true && (all(list, T - M15, true) !== true || list.some(c => !c.last && heldBefore(c, T, true) === false))

  /**
   * What closes a trade that went in on the candle closed at `from`, by `T`, or null while nothing has: the first candle
   * closed since on which one of its lists comes true, or its time. A candle that went by while nobody looked still counts,
   * so a way out is never missed; one that was true already when it went in has to come true again. `seen`: looked at up to
   * there before. `went`: when it was filled, which is what its minutes count from.
   */
  function leaves(leave: OwnLeave, side: 'long' | 'short', from: number, T: number, seen = from, went = from): OwnLeft | null {
    const due = dueAt(leave, from, went)
    const lists = leave[side] ?? []
    if (lists.length)
      for (let t = (Math.floor(Math.max(from, seen) / M15) + 1) * M15; t <= T && t < due; t += M15) {
        const list = lists.find(l => turns(l, t))
        if (list) return { at: t, rows: look(list, t, true).rows }
      }
    return T >= due ? { at: due, rows: [] } : null
  }

  /** Where its stop or its take profit goes for a trade that goes in at `T`. Null while nobody could know. */
  function placeNow(place: OwnPlace, side: 'long' | 'short', T: number): PlaceNow | null {
    const v = place[side]
    const x = v ? value(v, T) : null
    if (!v || x == null) return null
    if (SPEC[v.of].unit === 'percent') return { away: x / 100 }
    const by = place.atr ? value({ of: 'atr', tf: v.tf }, T) : (place.pad ?? 0)
    return by == null ? null : { price: x * (1 + ((side === 'long' ? -1 : 1) * by * (place.atr ?? 1)) / 100) }
  }

  return { value, row, now, leaves, placeNow }
}
export type OwnReader = ReturnType<typeof ownReader>

/** Both sides at a moment, as a market read carries them. */
export const ownAt = (r: OwnReader, own: Own, T: number) => ({
  at: T,
  long: r.now(own, 'long', T),
  short: r.now(own, 'short', T),
  ...(own.stop && !own.stop.level ? { stop: { long: r.placeNow(own.stop, 'long', T), short: r.placeNow(own.stop, 'short', T) } } : {}),
  ...(own.target && !own.target.level ? { target: { long: r.placeNow(own.target, 'long', T), short: r.placeNow(own.target, 'short', T) } } : {}),
})

/** One reader for a pair's candles, as long as they are the newest: every look, and every run of a test over them, shares what's worked out. */
const readers = new WeakMap<Candle[], { of: string; read: OwnReader }>()
export function readerOf(m15: Candle[], deep: Partial<OwnFrames> = {}): OwnReader {
  const of = (['1h', '4h', '1d'] as const).map(tf => `${deep[tf]?.length ?? 0}:${deep[tf]?.[0]?.ts ?? 0}`).join()
  const hit = readers.get(m15)
  if (hit?.of === of) return hit.read
  const read = ownReader(ownFrames(m15, deep))
  readers.set(m15, { of, read })
  return read
}

/** The candles a value reads before the one it's worked out on, in milliseconds: how far back its history has to go. */
export function readsBack(own: Own): Record<OwnTf, number> {
  const out: Record<OwnTf, number> = { '15m': 0, '1h': 0, '4h': 0, '1d': 0 }
  const its = [own.stop, own.target].flatMap(p => [p?.long, p?.short].flatMap(v => (v ? [v, ...(p!.atr ? [{ of: 'atr', tf: v.tf } as OwnValue] : [])] : [])))
  for (const list of [...(own.long ?? []), ...(own.short ?? []), ...(own.leave?.long ?? []), ...(own.leave?.short ?? []), its.map((a): OwnCond => ({ a, is: 'rising' }))]) {
    // What came first may lie as far back as all of them together, one after the other.
    const chain = byWhen(list).first.reduce((s, e) => s + (e.last + 1) * Math.max(...e.conds.map(stepOf)), 0)
    for (const c of list)
      for (const [v, y] of [[c.a, c.b], [c.b, c.a]] as const) {
        if (!v || v.of === 'number') continue
        const tf = frameOf(v)
        // A high held against a longer candle is the one from before that candle opened, and a VWAP the one it closed on, or the one before it did.
        const further = before(v, y) ? OWN_MS[frameOf(y)] * (1 + (y.ago ?? 0)) : closedWith(v, y) > M15 ? closedWith(v, y) * (2 + (v.ago ?? 0)) : 0
        out[tf] = Math.max(out[tf], ((READS[v.of]?.(lengthOf(v), factorOf(v)) ?? 1) + (v.ago ?? 0) + Math.max(2, (c.run ?? 1) + 1)) * OWN_MS[tf] + further + (c.first ? chain : (c.last ?? 0) * stepOf(c)))
      }
  }
  return out
}

/** The charts whose older candles have to be asked for: these conditions read further back than the days kept before a test's first look. */
export const olderFor = (own: Own | undefined, keptDays: number): ('1h' | '4h' | '1d')[] =>
  own ? ((need: Record<OwnTf, number>) => (['1h', '4h', '1d'] as const).filter(tf => need[tf] > keptDays * DAY))(readsBack(own)) : []

/** Longer candles from 15-minute ones: only those that had closed by the last of them. The first is left out when its start isn't here. */
export function ownFrames(m15: Candle[], deep: Partial<OwnFrames> = {}): OwnFrames {
  const end = m15.length ? m15[m15.length - 1].ts + M15 : 0
  const build = (tf: OwnTf): Candle[] => {
    const ms = OWN_MS[tf]
    const out: Candle[] = []
    for (const c of m15) {
      const ts = Math.floor(c.ts / ms) * ms
      const x = out[out.length - 1]
      if (x && x.ts === ts) {
        x.h = Math.max(x.h, c.h)
        x.l = Math.min(x.l, c.l)
        x.c = c.c
        x.v += c.v
      } else out.push({ ts, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })
    }
    if (out.length && m15[0].ts !== out[0].ts) out.shift()
    while (out.length && out[out.length - 1].ts + ms > end) out.pop()
    // Older ones, read from the exchange as they are; from where the 15-minute ones begin, these.
    const older = deep[tf]
    if (!older?.length) return out
    const from = out[0]?.ts ?? end
    return [...older.filter(c => c.ts < from && c.ts + ms <= end), ...out]
  }
  return { '15m': m15, '1h': build('1h'), '4h': build('4h'), '1d': build('1d') }
}
