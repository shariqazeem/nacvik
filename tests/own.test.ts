import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frameOf, OWN_MS, OWN_OF, problemOf, SPEC, type Own, type OwnCond, type OwnOf, type OwnTf, type OwnValue } from '../lib/agent/own'
import { inTime, ownFrames, ownReader, readsBack, type OwnFrames } from '../lib/agent/ownread'
import type { Candle } from '../lib/markets/types'

/**
 * Your own conditions (lib/agent/own.ts). Every value is worked out a second time here, the slow way, from its
 * definition and over the whole history; then the moment they become true, and what must never trade.
 */

const M15 = 900_000
const DAY = 86_400_000
const T0 = Date.UTC(2026, 9, 1)

/** Prices that wander like a market's: the same every run. */
function walk(n: number, seed = 7, from = T0): Candle[] {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  let p = 100
  return Array.from({ length: n }, (_, i) => {
    const o = p
    p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.012 + Math.sin(i / 60) * 0.0012))
    const [hi, lo] = [Math.max(o, p) * (1 + rnd() * 0.003), Math.min(o, p) * (1 - rnd() * 0.003)]
    return { ts: from + i * M15, o, h: hi, l: lo, c: p, v: 50 + rnd() * 400 }
  })
}
const m15 = walk(96 * 38)
const frames = ownFrames(m15)
const read = ownReader(frames)
const v = (of: OwnOf, tf: OwnTf = '1h', over: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...over })
/** The candles closed by T, on their own frame. */
const closed = (tf: OwnTf, T: number) => frames[tf].filter(c => c.ts + OWN_MS[tf] <= T)
const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
const range = (c: Candle[], j: number) => Math.max(c[j].h, c[j - 1].c) - Math.min(c[j].l, c[j - 1].c)

// ---- the same values, from their definitions ----

const wilder = (x: number[], n: number): number[] => {
  const out = [avg(x.slice(0, n))]
  for (const y of x.slice(n)) out.push(out[out.length - 1] + (y - out[out.length - 1]) / n)
  return out
}
const emas = (x: number[], n: number): number[] => {
  const out = [avg(x.slice(0, n))]
  for (const y of x.slice(n)) out.push(out[out.length - 1] + (2 / (n + 1)) * (y - out[out.length - 1]))
  return out
}
const last = (x: number[]) => x[x.length - 1]
const rsis = (c: Candle[], n: number): number[] => {
  const d = c.slice(1).map((x, i) => x.c - c[i].c)
  const [up, down] = [wilder(d.map(x => Math.max(x, 0)), n), wilder(d.map(x => Math.max(-x, 0)), n)]
  return up.map((u, i) => (100 * u) / (u + down[i]))
}
const ranked = (x: number[], n: number, at: number) => {
  const w = x.slice(at + 1 - n, at + 1)
  return (100 * (x[at] - Math.min(...w))) / (Math.max(...w) - Math.min(...w))
}
const macds = (c: Candle[]) => {
  const x = c.map(k => k.c)
  const [fast, slow] = [emas(x, 12), emas(x, 26)]
  const line = slow.map((y, i) => fast[i + 14] - y)
  return { line, signal: emas(line, 9) }
}
/** The usual stretch of the day: the first hour of the last day whose first hour is over. None while the next one is under way. */
const firstHour = (T: number) => (T % DAY > 0 && T % DAY < 3_600_000 ? [] : m15.filter(x => x.ts >= Math.floor((T - 3_600_000) / DAY) * DAY && x.ts < Math.floor((T - 3_600_000) / DAY) * DAY + 3_600_000))
const slowly: Record<Exclude<OwnOf, 'number'>, (c: Candle[], T: number) => number> = {
  close: c => c[c.length - 1].c,
  open: c => c[c.length - 1].o,
  high: c => c[c.length - 1].h,
  low: c => c[c.length - 1].l,
  ema: c => last(emas(c.map(x => x.c), 20)),
  sma: c => avg(c.slice(-20).map(x => x.c)),
  'bollinger-upper': c => ((m, x) => m + 2 * Math.sqrt(avg(x.map(y => (y - m) ** 2))))(avg(c.slice(-20).map(x => x.c)), c.slice(-20).map(x => x.c)),
  'bollinger-middle': c => avg(c.slice(-20).map(x => x.c)),
  'bollinger-lower': c => ((m, x) => m - 2 * Math.sqrt(avg(x.map(y => (y - m) ** 2))))(avg(c.slice(-20).map(x => x.c)), c.slice(-20).map(x => x.c)),
  supertrend: c => {
    // The rule as it's drawn: a band only ever tightens until a close goes through it, then the other one takes over.
    const a = wilder(c.slice(1).map((_, i) => range(c, i + 1)), 10)
    let [hi, lo, up] = [Infinity, -Infinity, true]
    for (let i = 10; i < c.length; i++) {
      const mid = (c[i].h + c[i].l) / 2
      const w = 3 * a[i - 10]
      hi = c[i - 1].c <= hi ? Math.min(hi, mid + w) : mid + w
      lo = c[i - 1].c >= lo ? Math.max(lo, mid - w) : mid - w
      if (c[i].c > hi) up = true
      if (c[i].c < lo) up = false
    }
    return up ? lo : hi
  },
  'cloud-top': c => ((p, half) => Math.max((half(p, 9) + half(p, 26)) / 2, half(p, 52)))(c.slice(0, -25), (p: Candle[], n: number) => (Math.max(...p.slice(-n).map(x => x.h)) + Math.min(...p.slice(-n).map(x => x.l))) / 2),
  'cloud-bottom': c => ((p, half) => Math.min((half(p, 9) + half(p, 26)) / 2, half(p, 52)))(c.slice(0, -25), (p: Candle[], n: number) => (Math.max(...p.slice(-n).map(x => x.h)) + Math.min(...p.slice(-n).map(x => x.l))) / 2),
  'conversion-line': c => (Math.max(...c.slice(-9).map(x => x.h)) + Math.min(...c.slice(-9).map(x => x.l))) / 2,
  'base-line': c => (Math.max(...c.slice(-26).map(x => x.h)) + Math.min(...c.slice(-26).map(x => x.l))) / 2,
  highest: c => Math.max(...c.slice(-20).map(x => x.h)),
  lowest: c => Math.min(...c.slice(-20).map(x => x.l)),
  middle: c => (Math.max(...c.slice(-20).map(x => x.h)) + Math.min(...c.slice(-20).map(x => x.l))) / 2,
  vwap: (_c, T) => ((d: Candle[]) => d.reduce((s, x) => s + (x.v * (x.h + x.l + x.c)) / 3, 0) / d.reduce((s, x) => s + x.v, 0))(m15.filter(x => x.ts >= Math.floor((T - 1) / DAY) * DAY && x.ts < T)),
  'today-open': (_c, T) => m15.find(x => x.ts === Math.floor((T - 1) / DAY) * DAY)!.o,
  'today-high': (_c, T) => Math.max(...m15.filter(x => x.ts >= Math.floor((T - 1) / DAY) * DAY && x.ts < T).map(x => x.h)),
  'today-low': (_c, T) => Math.min(...m15.filter(x => x.ts >= Math.floor((T - 1) / DAY) * DAY && x.ts < T).map(x => x.l)),
  'yesterday-high': (_c, T) => frames['1d'].find(x => x.ts === (Math.floor((T - 1) / DAY) - 1) * DAY)!.h,
  'yesterday-low': (_c, T) => frames['1d'].find(x => x.ts === (Math.floor((T - 1) / DAY) - 1) * DAY)!.l,
  'yesterday-close': (_c, T) => frames['1d'].find(x => x.ts === (Math.floor((T - 1) / DAY) - 1) * DAY)!.c,
  'stretch-high': (_c, T) => Math.max(...firstHour(T).map(x => x.h)),
  'stretch-low': (_c, T) => Math.min(...firstHour(T).map(x => x.l)),
  rsi: c => last(rsis(c, 14)),
  stochastic: c => avg([0, 1, 2].map(b => ((p: Candle[]) => (100 * (p[p.length - 1].c - Math.min(...p.map(x => x.l)))) / (Math.max(...p.map(x => x.h)) - Math.min(...p.map(x => x.l))))(c.slice(0, c.length - b).slice(-14)))),
  'stochastic-signal': (c, T) => avg([0, 1, 2].map(b => slowly.stochastic(c.slice(0, c.length - b), T))),
  'stoch-rsi': c => avg([0, 1, 2].map(b => ((r: number[]) => ranked(r, 14, r.length - 1 - b))(rsis(c, 14)))),
  'stoch-rsi-signal': (c, T) => avg([0, 1, 2].map(b => slowly['stoch-rsi'](c.slice(0, c.length - b), T))),
  mfi: c => {
    const tp = c.map(x => (x.h + x.l + x.c) / 3)
    const flows = c.map((x, i) => (i ? Math.sign(tp[i] - tp[i - 1]) * tp[i] * x.v : 0)).slice(-14)
    return (100 * flows.filter(x => x > 0).reduce((a, b) => a + b, 0)) / flows.reduce((a, b) => a + Math.abs(b), 0)
  },
  adx: c => {
    const up = c.slice(1).map((x, i) => x.h - c[i].h)
    const down = c.slice(1).map((x, i) => c[i].l - x.l)
    const tr = wilder(c.slice(1).map((_, i) => range(c, i + 1)), 14)
    const plus = wilder(up.map((u, i) => (u > down[i] && u > 0 ? u : 0)), 14).map((x, i) => x / tr[i])
    const minus = wilder(down.map((d, i) => (d > up[i] && d > 0 ? d : 0)), 14).map((x, i) => x / tr[i])
    return last(wilder(plus.map((p, i) => (100 * Math.abs(p - minus[i])) / (p + minus[i])), 14))
  },
  macd: c => last(macds(c).line),
  'macd-signal': c => last(macds(c).signal),
  'macd-histogram': c => last(macds(c).line) - last(macds(c).signal),
  change: c => 100 * (c[c.length - 1].c / c[c.length - 2].c - 1),
  atr: c => (100 * last(wilder(c.slice(1).map((_, i) => range(c, i + 1)), 14))) / c[c.length - 1].c,
  volume: c => c[c.length - 1].v,
  'volume-average': c => avg(c.slice(-20).map(x => x.v)),
}

test('every value, worked out a second way over the whole history, at moments through the month', () => {
  const at = [2400, 2401, 2799, 3000, 3123, 3647].map(i => T0 + i * M15)
  let n = 0
  for (const of of OWN_OF) {
    if (of === 'number') continue
    for (const tf of ['15m', '1h'] as const)
      for (const T of at) {
        const x = v(of, tf)
        const got = read.value(x, T)
        const want = slowly[of](closed(frameOf(x), T), T)
        n++
        if (!Number.isFinite(want)) {
          assert.equal(got, null, `${of} ${tf} has none yet`)
          continue
        }
        assert.ok(got != null, `${of} ${tf} has no value`)
        // MACD is a small difference of two large averages: held to the price, not to itself.
        const size = SPEC[of].unit === 'macd' ? 100 : Math.max(1, Math.abs(want))
        assert.ok(Math.abs(got - want) / size < 1e-3, `${of} ${tf}: ${got}, not ${want}`)
      }
  }
  assert.equal(n, (OWN_OF.length - 1) * 2 * at.length)
})

test('its own lengths and factors, a candle back, and times a number', () => {
  const T = T0 + 3000 * M15
  const c = closed('1h', T)
  const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) / Math.abs(b) < 1e-4, `${a}, not ${b}`)
  near(read.value(v('ema', '1h', { n: 9 }), T), last(emas(c.map(x => x.c), 9)))
  near(read.value(v('sma', '1h', { n: 50 }), T), avg(c.slice(-50).map(x => x.c)))
  near(read.value(v('bollinger-upper', '1h', { n: 10, k: 1 }), T), ((x: number[]) => avg(x) + Math.sqrt(avg(x.map(y => (y - avg(x)) ** 2))))(c.slice(-10).map(x => x.c)))
  near(read.value(v('close', '1h', { ago: 3 }), T), c[c.length - 4].c)
  near(read.value(v('sma', '1h', { ago: 1, times: 1.03 }), T), avg(c.slice(-21, -1).map(x => x.c)) * 1.03)
  near(read.value(v('change', '1h', { n: 24 }), T), 100 * (c[c.length - 1].c / c[c.length - 25].c - 1))
  assert.equal(read.value({ of: 'number', tf: '15m', n: 30 }, T), 30)
})

test('longer candles are built from the 15-minute ones, and one still forming is never read', () => {
  assert.equal(frames['1h'].length, 38 * 24)
  assert.equal(frames['4h'].length, 38 * 6)
  assert.equal(frames['1d'].length, 38)
  // Quarter past, half past, a quarter to: the hour that closed is still the one before.
  const hour = T0 + 500 * 3_600_000
  const at = (T: number) => read.value(v('close'), T)
  for (const past of [0, M15, 2 * M15, 3 * M15]) assert.equal(at(hour + past), m15.find(c => c.ts === hour - M15)!.c)
  assert.equal(at(hour + 4 * M15), m15.find(c => c.ts === hour + 3 * M15)!.c)
  // History that starts within an hour leaves that hour out, and one cut short at the end too.
  const cut = ownFrames(m15.slice(2, 4 * 30 - 1))
  assert.equal(cut['1h'][0].ts, T0 + 3_600_000)
  assert.equal(cut['1h'][cut['1h'].length - 1].ts, T0 + 28 * 3_600_000)
  // Older ones join where these begin, none twice.
  const old = walk(24 * 60, 3, T0 - 60 * DAY).map((c, i) => ({ ...c, ts: T0 - 60 * DAY + i * 3_600_000 }))
  const long = ownFrames(m15, { '1h': [...old, { ...old[0], ts: T0 }] })['1h']
  assert.equal(long.length, 24 * 98)
  assert.ok(long.every((c, i) => !i || c.ts - long[i - 1].ts === 3_600_000))
})

// ---- the moment ----

/** Closes laid out by hand, a candle each. */
const made = (closes: number[], vol: (i: number) => number = () => 100): Candle[] => closes.map((c, i) => ({ ts: T0 + i * M15, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c), l: Math.min(c, i ? closes[i - 1] : c), c, v: vol(i) }))
const only = (c: Candle[]): OwnFrames => ownFrames(c)
const end = (c: Candle[], back = 0) => c[c.length - 1 - back].ts + M15
const above = (x: number): OwnCond => ({ a: v('close', '15m'), is: 'above', b: { of: 'number', tf: '15m', n: x } })

test('it goes in when everything becomes true, once, and not while it stays true', () => {
  const c = made([100, 100, 101, 102, 103, 99, 104])
  const r = ownReader(only(c))
  const own: Own = { long: [[above(100.5)]] }
  assert.deepEqual([6, 5, 4, 3, 2, 1, 0].map(b => r.now(own, 'long', end(c, b)).began), [false, false, true, false, false, false, true])
  assert.deepEqual([4, 3, 2, 1, 0].map(b => r.now(own, 'long', end(c, b)).met), [true, true, true, false, true])
  // The first candle there is: nobody knows what was true before it, so nothing has begun.
  const born = made([200, 200])
  assert.equal(ownReader(only(born)).now(own, 'long', end(born, 1)).began, false)
})

test('two that turn on the same candle, and one that turned first', () => {
  const c = made([100, 100, 100, 104, 104, 104], i => (i === 3 ? 900 : i === 5 ? 1100 : 100))
  const r = ownReader(only(c))
  const loud: OwnCond = { a: v('volume', '15m'), is: 'above', b: v('volume-average', '15m', { n: 2, times: 2 }) }
  const own: Own = { long: [[above(102), loud]] }
  assert.deepEqual([3, 2, 1, 0].map(b => r.now(own, 'long', end(c, b)).began), [false, true, false, true])
  // What it's missing now, with its value.
  const one = r.now(own, 'long', end(c, 1))
  assert.deepEqual(one.rows.map(x => x.holds), [true, false])
  assert.equal(one.rows[1].a, 100)
})

test('a volume is held against the candles before it, and a high against the highs before it', () => {
  const c = made([10, 11, 12, 11, 11.5, 12.5], i => (i === 5 ? 1000 : 100))
  const r = ownReader(only(c))
  const T = end(c)
  const high: OwnCond = { a: v('close', '15m'), is: 'above', b: v('highest', '15m', { n: 5 }) }
  assert.deepEqual([r.row(high, T).a, r.row(high, T).b], [12.5, 12])
  assert.equal(r.row(high, T).holds, true)
  assert.equal(r.row({ a: v('volume', '15m'), is: 'above', b: v('volume-average', '15m', { n: 5, times: 3 }) }, T).b, 300)
  // Said the other way round it is the same.
  assert.equal(r.row({ a: v('highest', '15m', { n: 5 }), is: 'below', b: v('close', '15m') }, T).holds, true)
  // Held against a number, it's its value now.
  assert.equal(r.row({ a: v('highest', '15m', { n: 5 }), is: 'above', b: { of: 'number', tf: '15m', n: 12.2 } }, T).holds, true)
})

test('a cross is the candle it crossed on: an hourly one stands for its hour, and only its first moment goes in', () => {
  const hours = [100, 100, 100, 100, 99, 98, 97, 104, 105, 106]
  const c = made(hours.flatMap(x => [x, x, x, x]))
  const r = ownReader(only(c))
  const cross: OwnCond = { a: v('ema', '1h', { n: 2 }), is: 'crosses-above', b: v('sma', '1h', { n: 4 }) }
  const own: Own = { long: [[cross]] }
  const at = (h: number, q: number) => T0 + h * 3_600_000 + q * M15
  assert.deepEqual([0, 1, 2, 3].map(q => r.row(cross, at(8, q)).holds), [true, true, true, true])
  assert.equal(r.row(cross, at(9, 0)).holds, false)
  assert.deepEqual([[7, 3], [8, 0], [8, 1], [8, 2], [9, 0]].map(([h, q]) => r.now(own, 'long', at(h, q)).began), [false, true, false, false, false])
  // The other way round is no cross.
  assert.equal(r.row({ ...cross, is: 'crosses-below' }, at(8, 0)).holds, false)
})

test('rising and falling, how many in a row, near, and any of two lists', () => {
  const c = made([10, 11, 12, 13, 12.9, 12.8])
  const r = ownReader(only(c))
  const up = (run: number): OwnCond => ({ a: v('close', '15m'), is: 'rising', run })
  assert.deepEqual([1, 2, 3].map(n => r.row(up(n), end(c, 2)).holds), [true, true, true])
  assert.equal(r.row(up(4), end(c, 2)).holds, null, 'only three candles before it')
  assert.equal(r.row(up(1), end(c, 1)).holds, false)
  assert.equal(r.row({ a: v('close', '15m'), is: 'falling', run: 2 }, end(c)).holds, true)
  const near: OwnCond = { a: v('close', '15m'), is: 'near', b: { of: 'number', tf: '15m', n: 12.9 }, pct: 1 }
  assert.deepEqual([r.row(near, end(c)).holds, r.row({ ...near, pct: 0.5 }, end(c)).holds], [true, false])
  const either: Own = { short: [[above(100)], [{ a: v('close', '15m'), is: 'falling', run: 2 }]] }
  assert.equal(r.now(either, 'short', end(c)).began, true)
  assert.equal(r.now(either, 'short', end(c)).rows.length, 1)
})

test('hours and days: over midnight too, on their own a time of day, and nothing outside them', () => {
  const at = (h: number, m = 0, d = 0) => T0 + d * DAY + h * 3_600_000 + m * 60_000
  assert.deepEqual([7, 8, 15, 16].map(h => inTime({ hours: [[8, 16]] }, at(h))), [false, true, true, false])
  assert.deepEqual([21, 22, 3, 6].map(h => inTime({ hours: [[22, 6]] }, at(h))), [false, true, true, false])
  assert.deepEqual([7, 9, 12, 14, 16].map(h => inTime({ hours: [[8, 11], [13, 16]] }, at(h))), [false, true, false, true, false], 'two stretches of the day')
  assert.deepEqual([[13, 15], [13, 30]].map(([h, m]) => inTime({ hours: [[13.5, 20]] }, at(h, m))), [false, true])
  // 1 Oct 2026 is a Thursday.
  assert.deepEqual([0, 1, 2, 3, 4].map(d => inTime({ days: [1, 2, 3, 4, 5] }, at(12, 0, d))), [true, true, false, false, true])
  const c = walk(96 * 3)
  const r = ownReader(only(c))
  const clock: Own = { hours: [[13.5, 20]] }
  assert.deepEqual([[13, 15], [13, 30], [13, 45], [20, 0]].map(([h, m]) => r.now(clock, 'long', at(h, m, 1)).began), [false, true, false, false])
  // True all along: it goes in when its hours open, and not before.
  const always: Own = { long: [[above(1)]], hours: [[8, 16]] }
  assert.deepEqual([[7, 45], [8, 0], [8, 15]].map(([h, m]) => r.now(always, 'long', at(h, m, 1)).began), [false, true, false])
})

test('too few candles, a flat market and a gap: no value, or a plain one, and never a trade on nothing', () => {
  const few = made(Array.from({ length: 10 }, (_, i) => 100 + i))
  const r = ownReader(only(few))
  for (const of of ['ema', 'rsi', 'macd', 'atr', 'adx', 'supertrend', 'cloud-top', 'stoch-rsi', 'yesterday-high'] as const) assert.equal(r.value(v(of, '15m'), end(few)), null, of)
  assert.equal(r.now({ long: [[{ a: v('rsi', '15m'), is: 'above', b: { of: 'number', tf: '15m', n: 1 } }]] }, 'long', end(few)).began, false)
  const flat = made(Array.from({ length: 400 }, () => 100))
  const f = ownReader(only(flat))
  for (const of of OWN_OF) if (of !== 'number') assert.ok(((x: number | null) => x == null || Number.isFinite(x))(f.value(v(of, '15m'), end(flat))), of)
  // Not one read before the market opened.
  assert.equal(f.value(v('close', '15m'), T0), null)
  // Two hours the exchange never printed: the day's values still read the day, and candles aren't invented.
  const gap = m15.filter(c => c.ts < T0 + 20 * DAY + 5 * 3_600_000 || c.ts >= T0 + 20 * DAY + 7 * 3_600_000)
  const g = ownReader(only(gap))
  assert.equal(g.value(v('today-open'), T0 + 20 * DAY + 9 * 3_600_000), m15.find(c => c.ts === T0 + 20 * DAY)!.o)
  assert.equal(g.value(v('close', '15m'), T0 + 20 * DAY + 6 * 3_600_000), m15.find(c => c.ts === T0 + 20 * DAY + 5 * 3_600_000 - M15)!.c)
})

test('what comes later changes nothing it already read', () => {
  const cut = 3000
  const [then, now] = [ownReader(ownFrames(m15.slice(0, cut))), ownReader(frames)]
  for (const of of OWN_OF) {
    if (of === 'number') continue
    for (const tf of ['15m', '1h', '4h', '1d'] as const) assert.equal(then.value(v(of, tf), T0 + cut * M15), now.value(v(of, tf), T0 + cut * M15), `${of} ${tf}`)
  }
})

test('what it can’t trade by is said, before anything trades', () => {
  const ok = (c: OwnCond, onePair = false) => problemOf(c, { onePair })
  const num = (n: number): OwnValue => ({ of: 'number', tf: '15m', n })
  assert.equal(ok({ a: v('ema', '1h', { n: 9 }), is: 'crosses-above', b: v('ema', '1h', { n: 21 }) }), null)
  assert.equal(ok({ a: v('rsi'), is: 'below', b: num(30) }), null)
  assert.equal(ok({ a: v('close'), is: 'near', b: v('ema', '1h', { n: 50 }), pct: 0.5 }), null)
  assert.equal(ok({ a: v('macd'), is: 'above', b: num(0) }), null)
  assert.equal(ok({ a: v('close'), is: 'above', b: num(150) }, true), null)
  for (const bad of [
    { a: v('close'), is: 'above', b: num(150) },
    { a: v('close'), is: 'above', b: v('rsi') },
    { a: v('rsi'), is: 'below', b: num(130) },
    { a: v('ema', '1h', { n: 400 }), is: 'above', b: v('close') },
    { a: v('ema', '1h', { n: 9.5 }), is: 'above', b: v('close') },
    { a: v('macd'), is: 'above', b: num(2) },
    { a: v('volume'), is: 'above', b: num(1e6) },
    { a: v('close'), is: 'near', b: v('vwap') },
    { a: v('rsi'), is: 'near', b: num(50), pct: 5 },
    { a: v('close'), is: 'above' },
    { a: num(3), is: 'above', b: num(2) },
    { a: v('rsi'), is: 'rising', run: 40 },
  ] as OwnCond[])
    assert.ok(ok(bad), JSON.stringify(bad))
})

test('how far back its history has to go', () => {
  const back = readsBack({ long: [[{ a: v('ema', '4h', { n: 200 }), is: 'below', b: v('close', '15m') }]], short: [[{ a: v('rsi', '1h'), is: 'above', b: { of: 'number', tf: '15m', n: 70 } }]] })
  assert.equal(back['4h'], 1202 * OWN_MS['4h'])
  assert.equal(back['1h'], 171 * OWN_MS['1h'])
  assert.equal(back['15m'], 3 * M15)
  assert.equal(back['1d'], 0)
})
