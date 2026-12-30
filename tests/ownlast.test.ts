import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waitOf } from '../lib/agent/nearest'
import type { Strategy } from '../lib/agent/learn'
import type { MarketRead } from '../lib/agent/market-read'
import { condWords, itself, LAST_MOST, missingWords, OWN_MS, problemOf, rowsSaid, whenWords, whyWords, type Own, type OwnCond, type OwnNow, type OwnOf, type OwnTf, type OwnValue } from '../lib/agent/own'
import { ownFrames, ownReader, readsBack } from '../lib/agent/ownread'
import type { Candle } from '../lib/markets/types'

/**
 * "RSI was oversold in the last 5 candles", "a golden cross, then a pullback": conditions that had to be so on an earlier
 * candle (`last`, `first` and `event` in lib/agent/own.ts). Each window is worked out a second time, candle by candle.
 */

const M15 = 900_000
const H1 = OWN_MS['1h']
const T0 = Date.UTC(2026, 9, 1)

function walk(n: number, seed = 11): Candle[] {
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
const v = (of: OwnOf, tf: OwnTf = '1h', over: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...over })
const num = (n: number): OwnValue => ({ of: 'number', tf: '15m', n })
const m15 = walk(96 * 34)
const read = ownReader(ownFrames(m15))
const end = T0 + m15.length * M15

const LOW: OwnCond = { a: v('rsi'), is: 'below', b: num(35) }
const OVER: OwnCond = { a: v('close'), is: 'crosses-above', b: v('ema', '1h', { n: 9 }) }
const CROSS: OwnCond = { a: v('ema', '1h', { n: 9 }), is: 'crosses-above', b: v('ema', '1h', { n: 21 }) }
const DIP: OwnCond = { a: v('low'), is: 'below', b: v('ema', '1h', { n: 21 }) }
const HOLDS: OwnCond = { a: v('close'), is: 'above', b: v('ema', '1h', { n: 21 }) }
const QUICK: OwnCond = { a: v('close', '15m'), is: 'above', b: v('sma', '15m', { n: 20 }) }
const HARD: OwnCond = { a: v('volume', '15m'), is: 'above', b: v('volume-average', '15m', { times: 1.5 }) }

/** Whether a condition by itself was so on the candle closed at `t`. */
const so = (c: OwnCond, t: number) => read.row(itself(c), t).holds === true
/** Which candle of the 1-hour or the 15-minute chart had closed by `t`. */
const at = (step: number, t: number) => Math.floor(t / step) * step
const back = (step: number, from: number, n: number) => Array.from({ length: n }, (_, k) => from - k * step)

test('in the last so many candles: on any of them, the newest among them', () => {
  for (const [c, step] of [[LOW, H1], [CROSS, H1], [HARD, M15]] as const)
    for (const last of [2, 5, 12]) {
      let [yes, no] = [0, 0]
      for (let T = end - 12 * 86_400_000; T <= end; T += M15) {
        const slowly = back(step, at(step, T), last).some(t => so(c, t))
        assert.equal(read.now({ long: [[{ ...c, last, event: 1 }, QUICK]] }, 'long', T).met, slowly && so(QUICK, T), `${c.a.of} ${last} ${new Date(T).toISOString()}`)
        slowly ? yes++ : no++
      }
      assert.ok(yes > 5 && no > 5, `${c.a.of} ${last}: ${yes} and ${no}`)
    }
})

test('what happened on one candle is one event, and two that happened apart are two', () => {
  const [wick, close] = [{ a: v('low', '15m'), is: 'below', b: v('lowest', '15m', { n: 20 }) }, { a: v('close', '15m'), is: 'above', b: v('lowest', '15m', { n: 20 }) }] as OwnCond[]
  let apart = 0
  for (let T = end - 12 * 86_400_000; T <= end; T += M15) {
    const [together, either] = [back(M15, T, 8).some(t => so(wick, t) && so(close, t)), back(M15, T, 8).some(t => so(wick, t)) && back(M15, T, 8).some(t => so(close, t))]
    const met = (events: [number, number]) => read.now({ long: [[{ ...wick, last: 8, event: events[0] }, { ...close, last: 8, event: events[1] }]] }, 'long', T).met
    assert.equal(met([1, 1]), together)
    assert.equal(met([1, 2]), either)
    if (either && !together) apart++
  }
  assert.ok(apart > 3, 'and they aren’t the same thing')
})

test('what came first lies on a candle before the one it goes in on, and one thing after the other', () => {
  const [last, days] = [10, 25]
  let [one, two] = [0, 0]
  for (let T = end - days * 86_400_000; T <= end; T += M15) {
    const here = at(H1, T)
    // The cross, then a close over the average that dipped to it: never the same candle.
    const slowly = so(DIP, T) && so(HOLDS, T) && back(H1, here - H1, last).some(t => so(CROSS, t))
    assert.equal(read.now({ long: [[{ ...CROSS, last, first: true, event: 1 }, DIP, HOLDS]] }, 'long', T).met, slowly, new Date(T).toISOString())
    if (slowly) one++
    // RSI was low, then the cross, and then the dip.
    const chain = so(DIP, T) && back(H1, here - H1, last).some(t => so(CROSS, t) && back(H1, t - H1, last).some(u => so(LOW, u)))
    assert.equal(read.now({ long: [[DIP, { ...CROSS, last, first: true, event: 2 }, { ...LOW, last, first: true, event: 1 }]] }, 'long', T).met, chain, new Date(T).toISOString())
    if (chain) two++
  }
  assert.ok(one > 3 && two > 1, `${one} and ${two}`)
})

test('the newest of what came last may have nothing before it: an older one does', () => {
  // Under 90, over 100, and over 100 again after a long way: only the first break has the low before it.
  const closes = [89, 95, 95, 95, 95, 101, 99, 99, 99, 101, 103]
  const m = closes.map((c, i): Candle => ({ ts: T0 + i * M15, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c), l: Math.min(c, i ? closes[i - 1] : c), c, v: 100 }))
  const r = ownReader(ownFrames(m))
  const list = (last: number): OwnCond[] => [
    { a: v('close', '15m'), is: 'below', b: num(90), last, first: true, event: 1 },
    { a: v('close', '15m'), is: 'crosses-above', b: num(100), last, first: true, event: 2 },
    { a: v('close', '15m'), is: 'above', b: num(102) },
  ]
  const now = r.now({ long: [list(5)] }, 'long', T0 + m.length * M15)
  assert.deepEqual([now.met, now.rows.map(x => x.holds)], [true, [true, true, true]])
  assert.deepEqual(now.rows.map(x => x.a), [89, 101, 103])
  // Within four candles there's a break, and no low before it: that one is missing, and only that one.
  assert.deepEqual(r.now({ long: [list(4)] }, 'long', T0 + m.length * M15).rows.map(x => x.holds), [false, true, true])
})

/** Candles of 15 minutes from their closes; a pair is a close and its low. */
const candles = (closes: (number | [number, number])[]): Candle[] => closes.map((x, i) => {
  const [c, low] = Array.isArray(x) ? x : [x, null]
  const o = i ? ((y: number | [number, number]) => (Array.isArray(y) ? y[0] : y))(closes[i - 1]) : c
  return { ts: T0 + i * M15, o, h: Math.max(o, c), l: low ?? Math.min(o, c), c, v: 100 }
})
const goesIn = (own: Own, m: Candle[]) => {
  const r = ownReader(ownFrames(m))
  return m.flatMap((c, i) => (r.now(own, 'long', c.ts + M15).began ? [i] : []))
}

test('a break and its retest: the first one after it, once, and not on the candle that broke', () => {
  const BREAK: OwnCond = { a: v('close', '15m'), is: 'crosses-above', b: num(100), last: 10, first: true, event: 1 }
  const RETEST: OwnCond[] = [{ a: v('low', '15m'), is: 'below', b: num(101) }, { a: v('close', '15m'), is: 'above', b: num(101) }]
  const flat = Array.from({ length: 10 }, () => 95)
  // Candle 10 breaks (its low is under 101 too), 13 is the retest, 15 a second one; 17 falls back, 19 breaks again, 21 retests.
  const m = candles([...flat, 102, 105, 104, [103, 100.5], 106, [103, 100.5], 104, 98, 97, 103, 105, [104, 100.8], 106, 107])
  assert.deepEqual(goesIn({ long: [[BREAK, ...RETEST]] }, m), [13, 21])
  // Without the order it would have gone in on the breaks themselves.
  assert.deepEqual(goesIn({ long: [[{ ...BREAK, first: undefined }, ...RETEST]] }, m), [10, 19])
  // With something that had to be so lately beside it, it's still one retest for each break, and the first one with all
  // of it: 13 has a close over 104 in the two candles before, 15 has one of its own.
  const HIGH: OwnCond = { a: v('close', '15m'), is: 'above', b: num(104.5), last: 3, event: 9 }
  assert.deepEqual(goesIn({ long: [[BREAK, ...RETEST, HIGH]] }, m), [13, 21])
  assert.deepEqual(goesIn({ long: [[BREAK, ...RETEST, { ...HIGH, b: num(105.5) }]] }, m), [15])
  // Too long after it, it's no retest of that break.
  assert.deepEqual(goesIn({ long: [[{ ...BREAK, last: 2 }, ...RETEST]] }, m), [21])
})

test('a state that was so lately lets every new signal in; one cross has one trade', () => {
  const m = candles([100, 100, 100, 96, 99, 101, 99, 101, 99, 99, 99, 99, 99, 101])
  const UP: OwnCond = { a: v('close', '15m'), is: 'crosses-above', b: num(100) }
  const WAS: OwnCond = { a: v('close', '15m'), is: 'below', b: num(97), last: 6, event: 1 }
  assert.deepEqual(goesIn({ long: [[WAS, UP]] }, m), [5, 7])
  assert.deepEqual(goesIn({ long: [[{ ...WAS, is: 'crosses-below' }, UP]] }, m), [5])
})

test('it can close a trade by them too', () => {
  const m = candles([100, 100, 104, 106, 104, 103, 101, 100])
  const r = ownReader(ownFrames(m))
  const leave = { long: [[{ a: v('close', '15m'), is: 'below', b: num(104) }, { a: v('close', '15m'), is: 'above', b: num(105), last: 3, event: 1 }] as OwnCond[]] }
  const left = r.leaves(leave, 'long', T0 + 2 * M15, T0 + 8 * M15)
  assert.equal(left?.at, T0 + 6 * M15)
  assert.deepEqual(left?.rows.map(x => x.holds), [true, true])
  assert.equal(r.leaves({ long: [[leave.long[0][0], { ...leave.long[0][1], b: num(110) }]] }, 'long', T0 + 2 * M15, T0 + 8 * M15), null)
})

test('a signal on the hour waits for what comes a quarter later, and goes in then', () => {
  // The hour closes over 100 at the first full hour after 99; a 15-minute close over 104 comes two quarters on.
  const m = candles([99, 99, 99, 99, 100, 101, 102, 103, 103, 105, 103, 103, 103, 103, 103, 103])
  const HOUR: OwnCond = { a: v('close'), is: 'crosses-above', b: num(100) }
  const own = (last?: number): Own => ({ long: [[HOUR, { a: v('close', '15m'), is: 'above', b: num(104), ...(last ? { last, event: 1 } : {}) }]] })
  assert.deepEqual(goesIn(own(), m), [9])
  assert.deepEqual(goesIn(own(3), m), [9])
})

const H = (c: OwnCond, over: Partial<OwnCond>): OwnCond => ({ ...c, ...over })
const GOLD: OwnCond = { a: v('ema', '1h', { n: 50 }), is: 'crosses-above', b: v('ema', '1h', { n: 200 }), last: 20, first: true, event: 1 }
const NEAR: OwnCond = { a: v('close'), is: 'near', b: v('ema', '1h', { n: 50 }), pct: 0.5 }
const RSI: OwnCond = { a: v('rsi'), is: 'below', b: num(30), last: 5, event: 1 }
const DROP: OwnCond = { a: v('change', '1h', { n: 4 }), is: 'below', b: num(-5), last: 10, event: 1 }

test('in words, as you would say it', () => {
  const says = (...l: OwnCond[]) => whenWords({ long: [l] }, 'long')
  assert.equal(says(RSI, OVER), 'RSI was under 30 within the last 5 candles and price crosses above the 9 EMA, on the 1-hour chart')
  assert.equal(says(GOLD, NEAR), 'price is within 0.5% of the 50 EMA, at most 20 candles after the 50 EMA crossed above the 200 EMA, on the 1-hour chart')
  assert.equal(says(H(GOLD, { last: 1 }), NEAR), 'price is within 0.5% of the 50 EMA, one candle after the 50 EMA crossed above the 200 EMA, on the 1-hour chart')
  assert.equal(
    says(OVER, H(CROSS, { last: 20, first: true, event: 1 }), H(DIP, { last: 20, first: true, event: 2 })),
    'price crosses above the 9 EMA, after the 9 EMA crossed above the 21 EMA and then the candle’s low was below the 21 EMA, at most 20 candles from one to the next, on the 1-hour chart',
  )
  // Two things on one candle, and each chart named when there are several.
  assert.equal(
    says(QUICK, H(DIP, { last: 8, event: 1 }), H(HOLDS, { last: 8, event: 1 })),
    'price is above the 20 SMA on the 15-minute chart and the candle’s low was below the 21 EMA on the 1-hour chart and price was above the 21 EMA on the 1-hour chart on one of the last 8 candles',
  )
  assert.equal(says({ a: v('rsi', '15m'), is: 'crosses-above', b: num(30) }, H(GOLD, { a: v('ema', '4h', { n: 50 }), b: v('ema', '4h', { n: 200 }) })), 'RSI crosses above 30 on the 15-minute chart, at most 20 candles after the 50 EMA crossed above the 200 EMA on the 4-hour chart')
  assert.equal(says(DROP, OVER), 'price was down more than 5% over 4 hours within the last 10 candles and price crosses above the 9 EMA on the 1-hour chart')
  assert.equal(says({ a: v('rsi'), is: 'rising', run: 3, last: 6, event: 1 }, OVER), 'RSI rose 3 candles in a row within the last 6 candles and price crosses above the 9 EMA, on the 1-hour chart')
  assert.equal(says({ a: v('close'), is: 'above', b: v('open'), last: 3, event: 1 }, OVER), 'a candle closed up within the last 3 candles and price crosses above the 9 EMA, on the 1-hour chart')
  // On its own, as one of several, and as the reason for a trade.
  assert.equal(condWords(RSI, [RSI, OVER]), 'RSI was under 30 within the last 5 candles')
  assert.equal(condWords(GOLD, [GOLD, NEAR]), 'the 50 EMA crossed above the 200 EMA at most 20 candles before')
  assert.equal(whyWords({ long: [[RSI, OVER]] }, { met: true, began: true, inTime: true, rows: [RSI, OVER].map(cond => ({ cond, holds: true, a: 1, b: 1 })) }), 'RSI was under 30 within the last 5 candles and price crossed above the 9 EMA, on the 1-hour chart.')
})

test('and what hasn’t come yet', () => {
  const waits = (cond: OwnCond) => missingWords({ long: [[cond]] }, { met: false, began: false, inTime: true, rows: [{ cond, holds: false, a: 40, b: 30 }] })
  assert.equal(waits(RSI), 'RSI hasn’t been under 30 in the last 5 candles on the 1-hour chart')
  assert.equal(waits(GOLD), 'the 50 EMA hasn’t crossed above the 200 EMA in the 20 candles before this one on the 1-hour chart')
  assert.equal(waits(H(NEAR, { last: 3, event: 1 })), 'price hasn’t been within 0.5% of the 50 EMA in the last 3 candles on the 1-hour chart')
  assert.equal(waits({ a: v('macd-histogram'), is: 'rising', last: 3, event: 1 }), 'the MACD histogram hasn’t been rising in the last 3 candles on the 1-hour chart')
})

test('of things that come one after the other, it waits for the first that’s missing', () => {
  const own: Own = { long: [[OVER, H(CROSS, { last: 8, first: true, event: 2 }), H(LOW, { last: 8, first: true, event: 1 })]] }
  const at = (...holds: boolean[]): OwnNow => ({ met: false, began: false, inTime: true, rows: own.long![0].map((cond, i) => ({ cond, holds: holds[i], a: 40, b: 35 })) })
  assert.equal(missingWords(own, at(false, true, true)), 'price hasn’t just crossed above the 9 EMA on the 1-hour chart')
  assert.equal(missingWords(own, at(false, false, true)), 'the 9 EMA hasn’t crossed above the 21 EMA in the 8 candles before this one on the 1-hour chart')
  assert.equal(missingWords(own, at(false, false, false)), 'RSI hasn’t been under 35 in the 8 candles before this one on the 1-hour chart')
  // It may well have been under 35 since the cross: that's too late.
  assert.equal(missingWords(own, at(true, true, false)), 'RSI wasn’t under 35 on the 1-hour chart in the 8 candles before the 9 EMA crossed above the 21 EMA on the 1-hour chart')
  // And where the pairs are laid side by side.
  const s = { sides: ['long'], entry: 'own', own, markets: [], withTrendOnly: false, maxMove1h: 9 } as unknown as Strategy
  const wait = (now: OwnNow) => waitOf(s, { price: 1, own: { at: 0, long: now } } as unknown as MarketRead, 'long', 'SOL')?.on
  assert.equal(wait(at(false, true, false)), 'On SOL it waits until RSI is under 35 on the 1-hour chart.')
  assert.equal(wait(at(false, true, true)), 'On SOL it waits until price crosses above the 9 EMA on the 1-hour chart.')
  // Claude is told what holds, and no value of an earlier candle as today's.
  assert.deepEqual(rowsSaid(at(false, true, true)).map(x => [x.condition, x.now]), [
    ['price crosses above the 9 EMA on the 1-hour chart', 40],
    ['the 9 EMA crossed above the 21 EMA at most 8 candles before on the 1-hour chart', null],
    ['RSI was under 35 at most 8 candles before on the 1-hour chart', null],
  ])
})

test('how far back, and what it can’t', () => {
  assert.equal(problemOf(H(RSI, { last: LAST_MOST }), { onePair: false }), null)
  assert.equal(problemOf(H(RSI, { last: LAST_MOST + 1 }), { onePair: false }), 'It looks back 50 candles at most.')
  const plain = readsBack({ long: [[itself(RSI), OVER]] })['1h']
  assert.equal(readsBack({ long: [[RSI, OVER]] })['1h'], plain + 5 * H1)
  // One after the other: both windows, and a candle each.
  const far = readsBack({ long: [[H(RSI, { last: 20, first: true, event: 1 }), H(CROSS, { last: 20, first: true, event: 2 }), OVER]] })['1h']
  assert.equal(far, plain + 42 * H1)
})
