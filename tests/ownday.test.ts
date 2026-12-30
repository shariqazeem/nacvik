import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OWN_MS, type Own, type OwnCond, type OwnOf, type OwnTf, type OwnValue } from '../lib/agent/own'
import { inTime, ownFrames, ownReader, plainly, readsBack } from '../lib/agent/ownread'
import type { Candle } from '../lib/markets/types'

/**
 * Where your own conditions (lib/agent/own.ts) could see something that never happened: at the day's change, where levels
 * move and price doesn't; between two charts of different lengths; and on one crossing that would trade twice.
 */

const M15 = 900_000
const HOUR = 3_600_000
const DAY = 86_400_000
/** A Thursday. */
const T0 = Date.UTC(2026, 9, 1)

const v = (of: OwnOf, tf: OwnTf = '15m', over: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...over })
const num = (n: number): OwnValue => ({ of: 'number', tf: '15m', n })
const up = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'crosses-above', b })
const down = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'crosses-below', b })
const over = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'above', b })
const under = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'below', b })
const at = (d: number, h = 0, m = 0) => T0 + d * DAY + h * HOUR + m * 60_000

/** Closes by hand, a candle each; a candle spans its open and close and nothing more. `put` changes single candles. */
const made = (closes: number[], put: Record<number, Partial<Candle>> = {}): Candle[] =>
  closes.map((c, i) => ({ ts: T0 + i * M15, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c), l: Math.min(c, i ? closes[i - 1] : c), c, v: 100, ...put[i] }))
/** A day of one price, with a few candles of it said by hand. */
const day = (price: number, own: Record<number, number> = {}) => Array.from({ length: 96 }, (_, i) => own[i] ?? price)
const readerOf = (c: Candle[]) => ownReader(ownFrames(c))
const says = (r: ReturnType<typeof ownReader>, c: OwnCond, T: number) => r.row(c, T).holds
const hm = (T?: number) => (T == null ? null : new Date(T).toISOString().slice(8, 16))
/** The moments of a stretch at which it would go in. */
const goes = (r: ReturnType<typeof ownReader>, own: Own, from: number, to: number, side: 'long' | 'short' = 'long') => {
  const out: string[] = []
  for (let T = from; T <= to; T += M15) if (r.now(own, side, T).began) out.push(new Date(T).toISOString().slice(8, 16))
  return out
}

test('midnight moves yesterday’s high and low, and price crosses neither by that', () => {
  // The first day trades between 100 and 110, the second falls to 90 and ends at 95, the third stays at 95 and climbs past 100.
  const c = made([...day(105, { 10: 110, 20: 100 }), ...day(95, { 10: 90 }), ...day(95, { 50: 99, 51: 104, 52: 104, 53: 107, 54: 107 })])
  const r = readerOf(c)
  assert.equal(r.value(v('yesterday-low'), at(2)), 100)
  assert.equal(r.value(v('yesterday-low'), at(2, 0, 15)), 90)
  // Under the first day's low at midnight, over the second day's a candle later, and price hasn't moved.
  const back = up(v('close'), v('yesterday-low'))
  assert.equal(says(r, back, at(2, 0, 15)), false)
  assert.deepEqual(goes(r, { long: [[back]] }, at(2), at(2, 6)), [])
  // As a plain state it is no news either: it was over that low already.
  assert.deepEqual(goes(r, { long: [[over(v('close'), v('yesterday-low'))]] }, at(2), at(2, 6)), [])
  // One that did happen, on the third day: the second day's high is the 105 it fell from.
  const high = up(v('close'), v('yesterday-high'))
  assert.equal(r.value(v('yesterday-high'), at(2, 13)), 105)
  assert.deepEqual(goes(r, { long: [[high]] }, at(2), at(2, 23)), ['03T13:30'])
  // No hour closed over it: this one ended back at 95.
  assert.equal(r.value(v('close', '1h'), at(2, 14)), 95)
  assert.deepEqual(goes(r, { long: [[up(v('close', '1h'), v('yesterday-high'))]] }, at(2), at(2, 23)), [])
})

test('price sets out from yesterday’s close: the day’s first candle crosses nothing, and going back over it does', () => {
  const c = made([...day(100), ...day(104, { 0: 104.5, 1: 105, 2: 103, 3: 104.2, 95: 104 }), ...day(106, { 0: 104.4, 1: 103.9, 2: 104.1 })])
  const r = readerOf(c)
  const close = up(v('close'), v('yesterday-close'))
  assert.equal(says(r, close, at(2, 0, 15)), false)
  assert.equal(says(r, down(v('close'), v('yesterday-close')), at(2, 0, 30)), true)
  assert.equal(says(r, close, at(2, 0, 45)), true)
  assert.deepEqual(goes(r, { long: [[close]] }, at(2), at(2, 12)), ['03T00:45'])
  // Held as a state, the day that sets out over it goes in at once.
  assert.deepEqual(goes(r, { long: [[over(v('close'), v('yesterday-close'))]] }, at(2), at(2, 0, 30)), ['03T00:15'])
  // A level a little over the close can be crossed by the first candle.
  assert.equal(says(r, up(v('close'), v('yesterday-close', '15m', { times: 1.001 })), at(2, 0, 15)), true)
})

test('VWAP and today’s open begin again with the day: what stood on their other side before midnight crossed nothing', () => {
  // The second day falls, so price ends it under its VWAP; the third opens there and climbs a little.
  const fall = Array.from({ length: 96 }, (_, i) => 110 - i * 0.1)
  const c = made([...day(110), ...fall, ...day(100.6, { 0: 100.7, 1: 100.8, 2: 100.5, 3: 100.9 })], { 192: { h: 100.75, l: 100.4 } })
  const r = readerOf(c)
  const vwap = up(v('close'), v('vwap'))
  assert.ok(r.value(v('close'), at(2))! < r.value(v('vwap'), at(2))!)
  assert.ok(r.value(v('close'), at(2, 0, 15))! > r.value(v('vwap'), at(2, 0, 15))!)
  assert.equal(says(r, vwap, at(2, 0, 15)), false)
  assert.deepEqual(goes(r, { long: [[vwap]] }, at(2), at(2, 1)), ['03T01:00'])
  assert.equal(says(r, up(v('close'), v('today-open')), at(2, 0, 15)), false)
  // An hourly close beside it is only the day's own from the first hour on: that hour has nothing before it.
  assert.equal(says(r, up(v('close', '1h'), v('vwap')), at(2, 1)), false)
  assert.notEqual(says(r, up(v('close', '1h'), v('vwap')), at(2, 2)), null)
})

test('beside a longer candle’s close VWAP is the one it closed on: going on by itself, VWAP crosses nothing', () => {
  // A quiet morning over 100, an hour that ends at 100 under VWAP, and a fall that pulls VWAP down through that same old close.
  const c = made([...day(100), ...day(98, { ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i, i < 36 ? 100.5 : 100])), ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [40 + i, 90])), 52: 100, 53: 101, 54: 101, 55: 101 })])
  const r = readerOf(c)
  const close = v('close', '1h')
  const [T, vwap] = [at(1, 10), v('vwap')]
  assert.ok(r.value(close, T)! < r.value(vwap, T)!)
  // Three quarters of an hour later that close is still the newest one, and VWAP lies under it.
  assert.equal(r.value(close, T + 3 * M15), r.value(close, T))
  assert.ok(r.value(close, T + 3 * M15)! > r.value(vwap, T + 3 * M15)!)
  const cross = up(close, vwap)
  // It goes in where an hour closed over it, and nowhere else. Said with VWAP first, it's the same moment.
  assert.deepEqual(goes(r, { long: [[cross]] }, at(1), at(1, 20)), ['02T14:00'])
  assert.deepEqual(goes(r, { long: [[down(vwap, close)]] }, at(1), at(1, 20)), ['02T14:00'])
  assert.deepEqual(goes(r, { long: [[over(close, vwap)]] }, at(1), at(1, 20)), ['02T14:00'])
  // It holds for as long as that candle is the newest, so what comes true within the hour still goes in on it.
  assert.deepEqual([0, 1, 2, 3, 4].map(n => r.now({ long: [[cross]] }, 'long', at(1, 14) + n * M15).met), [true, true, true, true, false])
  // Through that hour both stand as that candle closed.
  const row = r.row(over(close, vwap), at(1, 14))
  assert.deepEqual([1, 2, 3].map(n => [r.row(over(close, vwap), at(1, 14) + n * M15).a, r.row(over(close, vwap), at(1, 14) + n * M15).b]), Array.from({ length: 3 }, () => [row.a, row.b]))
  assert.deepEqual([row.a, row.b], [r.value(close, at(1, 14)), r.value(vwap, at(1, 14))])
  // An hour ago is one of that chart's candles, on either side.
  assert.equal(r.row(over({ ...close, ago: 1 }, { ...vwap, ago: 1 }), at(1, 14, 30)).b, r.value(vwap, at(1, 13)))
  // A way out goes by the same: the fall takes nobody out who's short on that close being under VWAP.
  assert.equal(hm(r.leaves({ short: [[over(close, vwap)]] }, 'short', at(1, 10), at(1, 20))?.at), '02T14:00')
  // Beside a price every quarter of an hour, or an average of longer candles, it's read as it goes on.
  assert.equal(r.row(over(v('close'), vwap), T + M15).b, r.value(vwap, T + M15))
  assert.equal(r.row(over(vwap, v('sma', '1h', { n: 5 })), T + M15).a, r.value(vwap, T + M15))
  // On the daily chart each day's close stands beside its own day's: one day ends under its VWAP, and the next climbs over its own.
  const days = readerOf(made([...day(100), ...day(100), ...Array.from({ length: 96 }, (_, i) => 100 - i * 0.05), ...Array.from({ length: 96 }, (_, i) => 95 + i * 0.05), ...day(99)]))
  assert.deepEqual(goes(days, { long: [[up(v('close', '1d'), vwap)]] }, at(1), at(4, 23)), ['05T00:00'])
  assert.deepEqual(goes(days, { short: [[down(v('close', '1d'), vwap)]] }, at(1), at(4, 23), 'short'), ['04T00:00'])
  // It reads back as far as the candle before that one closed.
  assert.ok(readsBack({ long: [[up(v('close', '4h'), vwap)]] })['15m'] >= 32 * M15)
})

/** The high or low of 00:00 to 08:00 UTC, or of another stretch: `n` minutes from the hour `k`. */
const high = (n = 480, k = 0): OwnValue => v('stretch-high', '15m', { n, ...(k ? { k } : {}) })
const low = (n = 480, k = 0): OwnValue => v('stretch-low', '15m', { n, ...(k ? { k } : {}) })

test('a stretch of the day has a high and a low once it’s over, until the next one begins', () => {
  // Two days between 98 and 103 up to 08:00, and wilder after it.
  const c = made([...day(100, { 5: 103, 20: 98, 40: 120, 60: 80 }), ...day(100, { 9: 101, 22: 99, 50: 130, 88: 70, 95: 60 }), ...day(100, { 3: 105 })])
  const r = readerOf(c)
  assert.deepEqual([r.value(high(), at(0, 7, 45)), r.value(high(), at(0, 8)), r.value(low(), at(0, 8)), r.value(high(), at(0, 23)), r.value(high(), at(1)), r.value(high(), at(1, 0, 15))], [null, 103, 98, 103, 103, null])
  assert.deepEqual([r.value(high(), at(1, 7, 45)), r.value(high(), at(1, 8)), r.value(low(), at(1, 8))], [null, 101, 99])
  // Over midnight, by the quarter of an hour, and by whatever chart it was said on.
  assert.deepEqual([r.value(low(240, 22), at(1, 23)), r.value(low(240, 22), at(2, 1, 45)), r.value(low(240, 22), at(2, 2)), r.value(high(240, 22), at(2, 2))], [null, null, 60, 105])
  assert.deepEqual([r.value(high(30, 12.5), at(1, 12, 45)), r.value(high(30, 12.5), at(1, 13)), r.value({ ...high(30, 12.5), tf: '4h' }, at(1, 13))], [null, 130, 130])
  // A history that begins in the middle of it has none before the next one is over.
  const late = readerOf(c.slice(10))
  assert.deepEqual([late.value(high(), at(0, 9)), late.value(high(), at(1, 7)), late.value(high(), at(1, 9))], [null, null, 101])
  assert.equal(late.value(high(60, 6), at(0, 9)), 100, 'one that’s all there is read')
  assert.ok(readsBack({ long: [[up(v('close'), high())]] })['15m'] >= 2 * DAY)
})

test('price goes past it by a close after it’s over, and where price was before it counts for nothing', () => {
  // Yesterday was dear; today makes its range at 100, sweeps under it, and breaks out at 10:30.
  const c = made([...day(110, { 3: 111 }), ...day(100, { 4: 101, 20: 99, 34: 98.5, 35: 100, 41: 102, 42: 102, 60: 100.5, 70: 103 }), ...day(103)], { 96: { o: 100, h: 100 } })
  const r = readerOf(c)
  const out = up(v('close'), high())
  assert.deepEqual(goes(r, { long: [[out]] }, at(1), at(2)), ['02T10:30', '02T17:45'])
  assert.deepEqual(goes(r, { long: [[over(v('close'), high())]] }, at(1), at(2)), ['02T10:30', '02T17:45'], 'the same as something that is so')
  assert.deepEqual(goes(r, { long: [[down(v('low'), low())]] }, at(1), at(2)), ['02T08:45'])
  // While it's being made it isn't past anything, and nothing is missing either.
  assert.deepEqual([out, over(v('close'), high()), under(v('close'), high())].map(x => says(r, x, at(1, 3))), [false, false, false])
  assert.equal(says(readerOf(c.slice(0, 20)), over(v('close'), high(60, 20)), at(0, 5)), null, 'with too few candles nobody can say')
  // Swept, and back over it: the sweep came first.
  const swept: OwnCond = { ...down(v('low'), low()), last: 20, event: 1, first: true }
  assert.deepEqual(goes(r, { long: [[swept, up(v('close'), low())]] }, at(1), at(2)), ['02T09:00'])
  // Known to be swept within its first candles: the ones that made the range don't leave it unsaid.
  assert.deepEqual(goes(r, { long: [[{ ...down(v('low'), low()), last: 10 }]] }, at(1), at(2)), ['02T08:45'])
  assert.equal(r.row({ ...down(v('low'), low()), last: 10 }, at(1, 8, 30)).holds, false)
})

test('a longer candle over an opening range is held against today’s, not against yesterday’s', () => {
  // Its first quarter of an hour ends at 100 to 100.4. Yesterday's was at 110, and the day before that at 90.
  const c = made([...day(110), ...day(100, { 0: 100.4, 3: 101, 4: 101, 5: 101, 6: 101, 7: 101 }), ...day(90, { 0: 90.4, 7: 91 }), ...day(120)], { 96: { o: 100, h: 100.4, l: 100 }, 192: { o: 90, h: 90.4, l: 90 } })
  const flat = readerOf(c)
  const or = high(15)
  assert.deepEqual([flat.value(or, at(1)), flat.value(or, at(1, 0, 15)), flat.value(or, at(2, 0, 15))], [110, 100.4, 90.4])
  // The first hour closes over it. An hour before, price was at yesterday's 110: over today's, and that says nothing.
  assert.deepEqual(goes(flat, { long: [[up(v('close', '1h'), or)]] }, at(1), at(1, 23)), ['02T01:00'])
  assert.deepEqual(goes(flat, { long: [[over(v('close', '1h'), or)]] }, at(1), at(1, 23)), ['02T01:00'])
  assert.deepEqual(goes(flat, { long: [[up(v('close', '1h'), or)]] }, at(2), at(2, 23)), ['03T02:00'], 'and a later one the hour it does')
  // The hour from before it says nothing of it, over or under, and is no break of it.
  assert.deepEqual([up, over, under].map(is => says(flat, is(v('close', '1h'), or), at(1, 0, 30))), [false, false, false])
  assert.equal(says(flat, under(v('close', '1h'), or), at(1, 3)), true)
  // Going under it is what an hour does that was over it.
  assert.deepEqual(goes(flat, { short: [[down(v('close', '1h'), or)]] }, at(1), at(1, 23), 'short'), ['02T03:00'])
})

test('today’s high is the one before the candle: none for the day’s first, and the second can go past it', () => {
  const c = made([...day(100), ...day(100, { 0: 101, 1: 102, 2: 101.5, 3: 102.5, 4: 102.5 })])
  const r = readerOf(c)
  const T = (n: number) => at(1) + n * M15
  // By itself it's the day's high so far, the last candle's own included.
  assert.deepEqual([1, 2, 3, 4].map(n => r.value(v('today-high'), T(n))), [101, 102, 102, 102.5])
  const out = up(v('close'), v('today-high'))
  assert.deepEqual([1, 2, 3, 4, 5].map(n => says(r, out, T(n))), [false, true, false, true, false])
  assert.deepEqual([1, 2, 3, 4].map(n => r.row(out, T(n)).b), [null, 101, 102, 102])
  assert.deepEqual([1, 2, 3, 4, 5].map(n => says(r, over(v('close'), v('today-high')), T(n))), [false, true, false, true, false])
  assert.deepEqual(goes(r, { long: [[over(v('close'), v('today-high'))]] }, T(0), T(6)), ['02T00:30', '02T01:00'])
  // Beside an average it's the day's high so far, like any other value.
  assert.equal(r.row(under(v('sma', '15m', { n: 2 }), v('today-high')), T(2)).b, 102)
})

test('the middle of a range is the one before the candle held against it, not one that candle stretched', () => {
  // The eight candles before it went from 96 to 100. It goes up to 112 itself, and closes at 104.
  const r = readerOf(made(day(100, { 90: 96, 95: 104 }), { 95: { h: 112 } }))
  const middle = v('middle', '15m', { n: 8 })
  assert.deepEqual([r.value(middle, at(1)), r.row(over(v('close'), middle), at(1)).b, says(r, over(v('close'), middle), at(1))], [104, 98, true])
})

test('a longer candle’s close is held against the high before that candle opened, not one it made itself', () => {
  // An hour that climbs, candle by candle, over everything before it.
  const c = made([...Array.from({ length: 20 }, () => 100), 101, 102, 103, 104, 104, 104, 104, 104])
  const r = readerOf(c)
  const out = over(v('close', '1h'), v('highest', '15m', { n: 8 }))
  const T = at(0, 6)
  assert.deepEqual([r.row(out, T).a, r.row(out, T).b, r.row(out, T).holds], [104, 100, true])
  assert.equal(says(r, up(v('close', '1h'), v('highest', '15m', { n: 8 })), T), true)
  // Through the hour that follows, it's still that hour's close and the high it went past.
  assert.deepEqual([r.row(out, T + 3 * M15).a, r.row(out, T + 3 * M15).b], [104, 100])
  assert.equal(says(r, out, at(0, 7)), false)
  // The other way round: a 15-minute close over an hourly high is the hours closed before that candle.
  assert.equal(r.row(over(v('close'), v('highest', '1h', { n: 3 })), at(0, 5, 15)).b, 100)
  // "The high a candle ago" beside this candle's close is that same high, and it never reads one later.
  const high = (ago?: number) => r.row(over(v('close'), v('highest', '15m', { n: 5, ...(ago == null ? {} : { ago }) })), at(0, 5, 45)).b
  assert.deepEqual([high(), high(0), high(1), high(2)], [102, 102, 102, 101])
  assert.equal(r.row(over(v('close', '15m', { ago: 1 }), v('highest', '15m', { n: 5 })), at(0, 5, 45)).b, 101)
  // It reads back as far as the longer candle reaches.
  assert.ok(readsBack({ long: [[over(v('close', '4h'), v('highest', '15m', { n: 16 }))]] })['15m'] >= 32 * M15)
})

test('“a candle ago” goes unsaid only where it reads the same number without it', () => {
  const r = readerOf(made(Array.from({ length: 5 * 96 }, (_, i) => 100 + 8 * Math.sin(i / 7) + 3 * Math.sin(i / 2.3) + (i % 5))))
  let [less, kept] = [0, 0]
  for (const level of ['highest', 'lowest', 'today-high', 'today-low'] as const)
    for (const tf of ['15m', '1h', '4h'] as const)
      for (const beside of ['15m', '1h', '4h'] as const)
        for (const ago of [1, 2, 4, 5, 16])
          for (const back of [0, 1]) {
            const c = up(v('close', beside, back ? { ago: back } : {}), v(level, tf, { ...(level.startsWith('today') ? {} : { n: 6 }), ago }))
            const plain = plainly(c)
            if (plain.b!.ago != null) {
              kept++
              assert.deepEqual(plain, c)
              continue
            }
            less++
            for (let T = at(2, 0); T <= at(3, 4); T += M15) {
              const [x, y] = [r.row(c, T), r.row(plain, T)]
              assert.deepEqual([x.a, x.b, x.holds], [y.a, y.b, y.holds], `${level} ${tf}, ${ago} ago, beside ${beside}, ${back} ago`)
            }
          }
  // As many candles back as fit into the one it's held against. Today's high is read on 15-minute candles, whatever chart it's named with.
  assert.deepEqual([less, kept], [186, 174])
})

test('one crossing is one trade, however often the rest comes and goes while its candle lasts', () => {
  // The hourly average turns at 08:00; the 15-minute close goes over 105 and back twice in the hour after it.
  const hours = [100, 100, 100, 100, 99, 98, 97, 106]
  const c = made([...hours.flatMap(x => [x, x, x, x]), 106, 104, 106, 104, 106, 106])
  const r = readerOf(c)
  const cross = up(v('ema', '1h', { n: 2 }), v('sma', '1h', { n: 4 }))
  assert.equal(says(r, cross, at(0, 8)), true)
  assert.deepEqual(goes(r, { long: [[cross, over(v('close'), num(105))]] }, at(0, 7), at(0, 9, 30)), ['01T08:00'])
  // Alone, without the crossing, that price goes in each time.
  assert.equal(goes(r, { long: [[over(v('close'), num(105))]] }, at(0, 7), at(0, 9, 30)).length, 3)
  // The other condition may come later in the candle's hour: it goes in then.
  const later = readerOf(made([...hours.flatMap(x => [x, x, x, x]), 104, 106, 104, 106]))
  assert.deepEqual(goes(later, { long: [[cross, over(v('close'), num(106.5))]] }, at(0, 7), at(0, 9)), [])
  assert.deepEqual(goes(later, { long: [[cross, over(v('close'), num(105.5)), under(v('close', '15m', { ago: 1 }), num(105))]] }, at(0, 7), at(0, 9)), ['01T08:30'])
})

test('a daily crossing goes in when your hours first open, not every time they do', () => {
  const daily = [100, 100, 100, 99, 98, 110, 111]
  const r = readerOf(made(daily.flatMap(x => day(x))))
  const cross = up(v('ema', '1d', { n: 2 }), v('sma', '1d', { n: 4 }))
  assert.equal(says(r, cross, at(6)), true)
  assert.deepEqual(goes(r, { long: [[cross]], hours: [[8, 12], [14, 18]] }, at(5), at(7)), ['07T08:00'])
  // What is simply true goes in each time they open.
  assert.deepEqual(goes(r, { long: [[over(v('close'), num(105))]], hours: [[8, 12], [14, 18]] }, at(6), at(6, 23)), ['07T08:00', '07T14:00'])
})

test('a night over midnight belongs to the day it began on', () => {
  const night = { hours: [[22, 6]] as [number, number][], days: [5] }
  // 2 Oct 2026 is the Friday.
  assert.deepEqual([at(1, 2), at(1, 21, 45), at(1, 22), at(1, 23, 45), at(2, 0), at(2, 5, 45), at(2, 6), at(2, 22)].map(T => inTime(night, T)), [false, false, true, true, true, true, false, false])
  // Monday to Friday, from 22:00: Sunday night isn't Monday's, and Friday night goes on into Saturday.
  const week = { hours: [[22, 6]] as [number, number][], days: [1, 2, 3, 4, 5] }
  assert.deepEqual([at(3, 23), at(4, 2), at(4, 23), at(5, 2), at(2, 2), at(2, 23)].map(T => inTime(week, T)), [false, false, true, true, true, false])
})

test('a market where nothing moved is neither strong nor weak', () => {
  const r = readerOf(made(Array.from({ length: 300 }, () => 100)))
  const T = at(3)
  assert.equal(r.value(v('rsi'), T), null)
  for (const c of [over(v('rsi'), num(70)), under(v('rsi'), num(30)), over(v('rsi'), num(1)), up(v('rsi'), num(50))]) assert.notEqual(says(r, c, T), true)
})

test('“opens above yesterday’s high” is told by the day’s first candle, once', () => {
  const c = made([...day(100, { 40: 103 }), ...day(105, { 60: 100 }), ...day(99)], { 96: { o: 104.5, h: 105, l: 104.5 } })
  const r = readerOf(c)
  for (const is of ['above', 'crosses-above'] as const) assert.deepEqual(goes(r, { long: [[{ a: v('today-open'), is, b: v('yesterday-high') }]] }, at(0, 1), at(2)), ['02T00:15'], is)
  // With something else beside it, it can come true later that day.
  assert.deepEqual(goes(r, { long: [[over(v('today-open'), v('yesterday-high')), under(v('close'), num(101))]] }, at(0, 1), at(2)), ['02T15:15'])
})

// ---- the whole history, a second way ----

/** Prices that wander like a market's: the same every run. */
function walk(n: number, seed: number): Candle[] {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  let p = 100
  return Array.from({ length: n }, (_, i) => {
    const o = p
    p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.012 + Math.sin(i / 60) * 0.0012))
    const [hi, lo] = [Math.max(o, p) * (1 + rnd() * 0.003), Math.min(o, p) * (1 - rnd() * 0.003)]
    return { ts: T0 + i * M15, o, h: hi, l: lo, c: p, v: 50 + rnd() * 400 }
  })
}
/** Supertrend drawn from the first candle on, as a chart that has them all would. */
function drawn(c: Candle[], n: number, k: number): { line: number; up: boolean }[] {
  const tr = (i: number) => Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c))
  let a = 0
  for (let i = 1; i <= n; i++) a += tr(i) / n
  let [hi, lo, rising] = [Infinity, -Infinity, true]
  const out: { line: number; up: boolean }[] = Array.from({ length: n }, () => ({ line: NaN, up: true }))
  for (let i = n; i < c.length; i++) {
    if (i > n) a = (a * (n - 1) + tr(i)) / n
    const mid = (c[i].h + c[i].l) / 2
    hi = c[i - 1].c <= hi ? Math.min(hi, mid + k * a) : mid + k * a
    lo = c[i - 1].c >= lo ? Math.max(lo, mid - k * a) : mid - k * a
    if (c[i].c > hi) rising = true
    if (c[i].c < lo) rising = false
    out.push({ line: rising ? lo : hi, up: rising })
  }
  return out
}

test('Supertrend with a wide factor or a short length turns where a chart with every candle turns', () => {
  const c = walk(96 * 38, 11)
  const r = readerOf(c)
  for (const [n, k] of [[10, 3], [5, 6], [7, 5], [3, 8]] as const) {
    const all = drawn(c, n, k)
    let off = 0
    let count = 0
    for (let i = 1400; i < c.length; i += 3) {
      const line = r.value(v('supertrend', '15m', { n, k }), c[i].ts + M15)
      count++
      if (line == null || c[i].c > line !== all[i].up || Math.abs(line - all[i].line) / all[i].line > 2e-3) off++
    }
    assert.equal(off, 0, `${n}, ${k}: ${off} of ${count}`)
  }
})

test('today’s open beside a longer candle’s close is the one of that candle’s day', () => {
  // One day goes from 100 to 110 and the next opens at 112: through its first hour, the newest hour is still the last of the day before.
  const c = made([...Array.from({ length: 96 }, (_, i) => (i < 48 ? 100 : 110)), ...day(111)], { 96: { o: 112, h: 112 } })
  const r = readerOf(c)
  const open = v('today-open')
  assert.deepEqual([r.value(open, at(1)), r.value(open, at(1, 0, 15))], [100, 112])
  assert.deepEqual([0, 15, 30, 45, 60].map(m => says(r, over(v('close', '1h'), open), at(1, 0, m))), [true, true, true, true, false])
  assert.deepEqual([0, 15].map(m => says(r, over(v('close'), open), at(1, 0, m))), [true, false])
})

test('a VWAP cross on each chart is one between two of its own closes: all of them, and nothing else', () => {
  const c = walk(96 * 38, 31)
  const r = readerOf(c)
  const vwap = v('vwap')
  // Worked out here from the first candle of each day on, as every chart draws it.
  const line = new Map<number, number>()
  let [money, volume] = [0, 0]
  for (const k of c) {
    if (k.ts % DAY === 0) [money, volume] = [0, 0]
    money += ((k.h + k.l + k.c) / 3) * k.v!
    volume += k.v!
    line.set(k.ts + M15, money / volume)
  }
  const closes = new Map(c.map(k => [k.ts + M15, k.c]))
  for (const [tf, least] of [['15m', 200], ['1h', 80], ['4h', 20]] as const) {
    const ms = OWN_MS[tf]
    const above = (T: number) => closes.get(T)! > line.get(T)!
    const crossed = { long: [] as string[], short: [] as string[] }
    // The day's first candle has none before it.
    for (let T = at(5); T <= at(37); T += ms) if ((T - ms) % DAY && above(T) !== above(T - ms)) crossed[above(T) ? 'long' : 'short'].push(hm(T)!)
    assert.ok(crossed.long.length + crossed.short.length > least, `${tf}: ${crossed.long.length + crossed.short.length}`)
    const own = { long: [[up(v('close', tf), vwap)]], short: [[down(v('close', tf), vwap)]] }
    for (const side of ['long', 'short'] as const) assert.deepEqual(goes(r, own, at(5), at(37), side), crossed[side], `${tf} ${side}`)
  }
})

test('on the 4-hour and daily charts a value is worked out from their own candles', () => {
  const c = walk(96 * 38, 23)
  const f = ownFrames(c)
  const r = ownReader(f)
  const T = T0 + 3500 * M15 - (3500 % 16) * M15
  const by = (tf: OwnTf) => f[tf].filter(x => x.ts + OWN_MS[tf] <= T)
  const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
  for (const tf of ['4h', '1d'] as const) {
    const d = by(tf)
    assert.equal(r.value(v('close', tf), T), d[d.length - 1].c)
    assert.ok(Math.abs(r.value(v('sma', tf, { n: 20 }), T)! - mean(d.slice(-20).map(x => x.c))) < 1e-9)
    assert.equal(r.value(v('highest', tf, { n: 10 }), T), Math.max(...d.slice(-10).map(x => x.h)))
    assert.ok(Math.abs(r.value(v('change', tf, { n: 5 }), T)! - 100 * (d[d.length - 1].c / d[d.length - 6].c - 1)) < 1e-9)
    // Beside a 15-minute close it's the days, or the four hours, closed before that candle.
    assert.equal(r.row(over(v('close'), v('highest', tf, { n: 10 })), T + M15).b, Math.max(...d.slice(-10).map(x => x.h)))
  }
})
