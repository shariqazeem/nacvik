import { test } from 'node:test'
import assert from 'node:assert/strict'
import { besideWords, missingWords, openWords, timeWords, whenWords, whyWords, type Own, type OwnCond, type OwnNow, type OwnOf, type OwnTf, type OwnValue } from '../lib/agent/own'

/** Your own conditions in words (lib/agent/own.ts): what you read before you give it, written from what it trades. */

const v = (of: OwnOf, tf: OwnTf = '15m', over: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...over })
const num = (n: number): OwnValue => ({ of: 'number', tf: '15m', n })
const long = (...c: OwnCond[]): string => whenWords({ long: [c] }, 'long')!

test('conditions read the way you’d say them, with the chart said once', () => {
  const cross: OwnCond = { a: v('ema', '1h', { n: 9 }), is: 'crosses-above', b: v('ema', '1h', { n: 21 }) }
  assert.equal(long(cross), 'the 9 EMA crosses above the 21 EMA on the 1-hour chart')
  assert.equal(long(cross, { a: v('rsi', '1h'), is: 'below', b: num(40) }), 'the 9 EMA crosses above the 21 EMA and RSI is under 40, on the 1-hour chart')
  assert.equal(long(cross, { a: v('close', '1h'), is: 'above', b: v('vwap') }, { a: v('volume', '1h'), is: 'above', b: v('volume-average', '1h', { n: 20, times: 1.5 }) }), 'the 9 EMA crosses above the 21 EMA, price is above the day’s VWAP and volume is over 1.5× its 20-candle average, on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'above', b: v('ema', '4h', { n: 200 }) }, { a: v('rsi'), is: 'below', b: num(30) }), 'a 15-minute close is above the 200 EMA on the 4-hour chart and RSI is under 30 on the 15-minute chart')
  assert.equal(long({ a: v('ema', '15m', { n: 9 }), is: 'above', b: v('ema', '1h', { n: 50 }) }), 'the 9 EMA of the 15-minute chart is above the 50 EMA of the 1-hour chart')
})

test('each value by the name people know it by', () => {
  assert.equal(long({ a: v('rsi'), is: 'below', b: num(30) }), 'RSI is under 30 on the 15-minute chart')
  assert.equal(long({ a: v('rsi', '4h', { n: 7 }), is: 'crosses-above', b: num(50) }), 'RSI 7 crosses above 50 on the 4-hour chart')
  assert.equal(long({ a: v('macd', '4h'), is: 'crosses-above', b: v('macd-signal', '4h') }), 'MACD crosses above its signal line on the 4-hour chart')
  assert.equal(long({ a: v('macd-histogram', '1h'), is: 'rising', run: 3 }), 'the MACD histogram has risen 3 candles in a row on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h'), is: 'crosses-above', b: v('bollinger-lower', '1h') }), 'price crosses above the lower Bollinger band on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h'), is: 'below', b: v('bollinger-lower', '1h', { n: 20, k: 2.5 }) }), 'price is below the lower Bollinger band (20, 2.5) on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h'), is: 'crosses-above', b: v('supertrend', '1h') }), 'price crosses above Supertrend on the 1-hour chart')
  assert.equal(long({ a: v('stoch-rsi', '1h'), is: 'crosses-above', b: v('stoch-rsi-signal', '1h') }), 'Stoch RSI crosses above its signal line on the 1-hour chart')
  assert.equal(long({ a: v('close', '4h'), is: 'above', b: v('cloud-top', '4h') }), 'price is above the top of the Ichimoku cloud on the 4-hour chart')
  assert.equal(long({ a: v('sma', '1d', { n: 50 }), is: 'crosses-above', b: v('sma', '1d', { n: 200 }) }), 'the 50 SMA crosses above the 200 SMA on the daily chart')
  assert.equal(long({ a: v('adx', '1h'), is: 'above', b: num(25) }), 'ADX is over 25 on the 1-hour chart')
})

test('highs, lows, the day and how far price has come', () => {
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: v('yesterday-high') }), 'price crosses above yesterday’s high')
  assert.equal(long({ a: v('close'), is: 'above', b: v('highest', '1h', { n: 24 }) }), 'price is above its 24-hour high')
  assert.equal(long({ a: v('close', '1d'), is: 'above', b: v('highest', '1d', { n: 20 }) }), 'price is above its 20-day high on the daily chart')
  assert.equal(long({ a: v('close'), is: 'above', b: v('highest', '15m', { n: 10 }) }), 'price is above its 10-candle high on the 15-minute chart')
  assert.equal(long({ a: v('change', '1h', { n: 24 }), is: 'below', b: num(-5) }), 'price is down more than 5% over the last 24 hours')
  assert.equal(long({ a: v('change', '1h', { n: 1 }), is: 'above', b: num(2.5) }), 'price is up more than 2.5% over the last hour')
  assert.equal(long({ a: v('change', '1d', { n: 7 }), is: 'above', b: num(0) }), 'price is up over the last 7 full UTC days')
  assert.equal(long({ a: v('change', '1h', { n: 1 }), is: 'crosses-below', b: num(-5) }), 'price’s move over the last hour crosses below −5%')
  assert.equal(long({ a: v('macd', '1h'), is: 'below', b: num(-0.5) }), 'MACD is under −0.5 on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'below', b: v('vwap', '15m', { times: 0.97 }) }), 'price is more than 3% below the day’s VWAP')
  assert.equal(long({ a: v('close', '1h'), is: 'near', b: v('ema', '1h', { n: 50 }), pct: 0.5 }), 'price is within 0.5% of the 50 EMA on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'crosses-below', b: num(58.5) }), 'price crosses below $58.5')
})

test('two rules that trade differently never read the same', () => {
  // Which close it is, when the line is on a longer chart: an hour's worth of trades lies between these two.
  const ema = v('ema', '1h', { n: 50 })
  assert.equal(long({ a: v('close', '1h'), is: 'crosses-above', b: ema }), 'price crosses above the 50 EMA on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: ema }), 'a 15-minute close crosses above the 50 EMA on the 1-hour chart')
  assert.equal(long({ a: ema, is: 'below', b: v('close') }), 'the 50 EMA is below a 15-minute close on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: v('ema', '15m', { n: 50 }) }), 'price crosses above the 50 EMA on the 15-minute chart')
  // The last 24 hours, and the last whole day of the calendar.
  assert.equal(long({ a: v('change', '1h', { n: 24 }), is: 'below', b: num(-10) }), 'price is down more than 10% over the last 24 hours')
  assert.equal(long({ a: v('change', '1d', { n: 1 }), is: 'below', b: num(-10) }), 'price is down more than 10% over the last full UTC day')
  // Not up 5% may be a fall.
  assert.equal(long({ a: v('change', '1h', { n: 24 }), is: 'below', b: num(5) }), 'price isn’t up 5% or more over the last 24 hours')
  assert.equal(long({ a: v('change', '1h', { n: 24 }), is: 'above', b: num(-5) }), 'price isn’t down 5% or more over the last 24 hours')
  // Near a line, and near one a little over it.
  assert.equal(long({ a: v('close', '1h'), is: 'near', b: v('ema', '1h', { n: 50, times: 1.02 }), pct: 0.5 }), 'price is within 0.5% of the 50 EMA plus 2% on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h'), is: 'near', b: v('ema', '1h', { n: 50, times: 0.97 }), pct: 0.5 }), 'price is within 0.5% of the 50 EMA less 3% on the 1-hour chart')
})

test('candles: one that closed up, some in a row, and one before another', () => {
  assert.equal(long({ a: v('close', '1h'), is: 'above', b: v('open', '1h') }), 'the last candle closed up on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h', { ago: 1 }), is: 'below', b: v('open', '1h', { ago: 1 }) }, { a: v('close', '1h'), is: 'above', b: v('open', '1h', { ago: 1 }) }), 'the candle before it closed down and price is above the open a candle ago, on the 1-hour chart')
  assert.equal(long({ a: v('close', '4h'), is: 'falling', run: 3 }), 'price closed lower 3 candles in a row on the 4-hour chart')
  assert.equal(long({ a: v('volume', '1h'), is: 'rising' }), 'volume is rising on the 1-hour chart')
  assert.equal(long({ a: v('low', '15m'), is: 'above', b: v('high', '15m', { ago: 2 }) }), 'the candle’s low is above the high 2 candles ago on the 15-minute chart')
})

test('the chart is said for what is on it, and for nothing else', () => {
  assert.equal(long({ a: v('close'), is: 'rising' }), 'price closed higher than the candle before on the 15-minute chart')
  const rsi: OwnCond = { a: v('rsi', '1h'), is: 'below', b: num(40) }
  assert.equal(long({ a: v('close'), is: 'falling', run: 2 }, rsi), 'price closed lower 2 candles in a row on the 15-minute chart and RSI is under 40 on the 1-hour chart')
  // A price against a day's high is looked at each quarter of an hour, whatever chart stands beside it.
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: v('today-high') }, rsi), 'price crosses above today’s high and RSI is under 40 on the 1-hour chart')
  assert.equal(long({ a: v('close', '1h'), is: 'crosses-above', b: v('today-high') }, rsi), 'price crosses above today’s high and RSI is under 40, on the 1-hour chart')
})

test('any of two, the hours and days, and a time of day on its own', () => {
  const own: Own = { long: [[{ a: v('rsi', '1h'), is: 'below', b: num(30) }], [{ a: v('close', '1h'), is: 'crosses-above', b: v('ema', '1h', { n: 200 }) }]] }
  assert.equal(whenWords(own, 'long'), 'RSI is under 30, or when price crosses above the 200 EMA, on the 1-hour chart')
  assert.equal(whenWords(own, 'short'), null)
  assert.equal(timeWords({ hours: [[8, 16]], days: [1, 2, 3, 4, 5] }), 'between 08:00 and 16:00 UTC, Monday to Friday')
  assert.equal(timeWords({ hours: [[22, 6]] }), 'between 22:00 and 06:00 UTC')
  assert.equal(timeWords({ hours: [[8, 11], [13.5, 16]] }), 'between 08:00 and 11:00 or 13:30 and 16:00 UTC')
  assert.equal(timeWords({ days: [6, 0] }), 'at weekends')
  assert.equal(timeWords({ days: [1, 3] }), 'on Mondays and Wednesdays')
  assert.equal(timeWords({ days: [4, 5, 6, 0] }), 'Thursday to Sunday')
  assert.equal(timeWords({}), null)
  assert.equal(openWords({ hours: [[13.5, 20]], days: [1, 2, 3, 4, 5] }), 'at 13:30 UTC, Monday to Friday')
  assert.equal(openWords({ hours: [[0, 1]] }), 'at 00:00 UTC every day')
  assert.equal(openWords({ hours: [[8, 8.25], [13.5, 13.75]] }), 'at 08:00 and 13:30 UTC every day')
  assert.equal(whyWords({ hours: [[13.5, 13.75]] }, { met: true, began: true, rows: [], inTime: true }), 'Its time came: 13:30 UTC every day.')
})

test('what has just come true, and what it still waits for', () => {
  const cross: OwnCond = { a: v('ema', '1h', { n: 9 }), is: 'crosses-above', b: v('ema', '1h', { n: 21 }) }
  const rsi: OwnCond = { a: v('rsi', '1h'), is: 'below', b: num(40) }
  const now = (rows: OwnNow['rows'], over: Partial<OwnNow> = {}): OwnNow => ({ met: rows.every(r => r.holds), began: false, inTime: true, rows, ...over })
  const own: Own = { long: [[cross, rsi]] }
  assert.equal(whyWords(own, now([{ cond: cross, holds: true, a: 1, b: 1 }, { cond: rsi, holds: true, a: 35, b: 40 }])), 'The 9 EMA crossed above the 21 EMA and RSI is under 40, on the 1-hour chart.')
  const wait = (...rows: OwnNow['rows']) => missingWords(own, now(rows))
  assert.equal(wait({ cond: cross, holds: false, a: 1, b: 2 }), 'the 9 EMA hasn’t just crossed above the 21 EMA on the 1-hour chart')
  assert.equal(wait({ cond: cross, holds: true, a: 2, b: 1 }, { cond: rsi, holds: false, a: 46.4, b: 40 }), 'RSI is 46 on the 1-hour chart, your rule is under 40')
  assert.equal(wait({ cond: { a: v('close'), is: 'above', b: v('ema', '4h', { n: 200 }) }, holds: false, a: 98, b: 100 }), 'the last 15-minute close is 2% below the 200 EMA on the 4-hour chart')
  assert.equal(wait({ cond: { a: v('volume', '1h'), is: 'above', b: v('volume-average', '1h', { times: 2 }) }, holds: false, a: 90, b: 200 }), 'volume is 0.9× its 20-candle average on the 1-hour chart, your rule is over 2×')
  assert.equal(wait({ cond: { a: v('change', '1h', { n: 24 }), is: 'below', b: num(-5) }, holds: false, a: -1.234, b: -5 }), 'price is down 1.23% over the last 24 hours, your rule is under −5%')
  assert.equal(wait({ cond: rsi, holds: null, a: null, b: 40 }), 'there are too few candles yet')
  assert.equal(wait({ cond: rsi, holds: true, a: 30, b: 40 }), 'all of it was true already, and it goes in when it becomes true')
  assert.equal(missingWords({ ...own, hours: [[8, 16]] }, now([{ cond: rsi, holds: true, a: 30, b: 40 }], { inTime: false })), 'it only goes in between 08:00 and 16:00 UTC')
})

test('the middle of a range, and a stretch of the day', () => {
  const asian = (over: Partial<OwnValue> = {}) => v('stretch-high', '15m', { n: 480, k: 0, ...over })
  assert.equal(long({ a: v('close', '1h'), is: 'above', b: v('middle', '1h', { n: 24 }) }), 'price is above the middle of the 24-hour range on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'near', b: v('middle'), pct: 0.5 }), 'price is within 0.5% of the middle of the 5-hour range')
  assert.equal(long({ a: v('close'), is: 'near', b: v('middle', '15m', { n: 10 }), pct: 0.5 }), 'price is within 0.5% of the middle of the 10-candle range on the 15-minute chart')
  assert.equal(long({ a: v('close', '4h'), is: 'crosses-above', b: v('middle', '4h', { n: 7 }) }), 'price crosses above the middle of the 28-hour range on the 4-hour chart')
  // A stretch says its hours, and no chart of its own: the same high stands on all of them.
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: asian() }), 'price crosses above the high of 00:00 to 08:00 UTC')
  assert.equal(long({ a: v('close', '1h'), is: 'crosses-below', b: v('stretch-low', '15m', { n: 480, k: 0 }) }), 'price crosses below the low of 00:00 to 08:00 UTC on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: v('stretch-high', '15m', { n: 30, k: 14.5 }) }, { a: v('rsi', '1h'), is: 'below', b: num(70) }), 'price crosses above the high of 14:30 to 15:00 UTC and RSI is under 70 on the 1-hour chart')
  assert.equal(long({ a: v('close'), is: 'crosses-above', b: v('stretch-high', '15m', { n: 240, k: 22 }) }), 'price crosses above the high of 22:00 to 02:00 UTC')
  assert.equal(long({ a: v('close'), is: 'above', b: asian({ times: 1.01 }) }), 'price is more than 1% above the high of 00:00 to 08:00 UTC')

  // While it's under way it has no high, and that's what it waits for: not for more candles.
  const over: OwnCond = { a: v('close'), is: 'crosses-above', b: asian() }
  const wait = (cond: OwnCond, a: number | null, b: number | null) => missingWords({ long: [[cond]] }, { met: false, began: false, inTime: true, rows: [{ cond, holds: false, a, b }] })
  assert.equal(wait(over, 98, null), 'the high of 00:00 to 08:00 UTC isn’t known before 08:00 UTC')
  assert.equal(wait({ a: v('stretch-low', '15m', { n: 240, k: 22 }), is: 'above', b: v('close') }, null, 98), 'the low of 22:00 to 02:00 UTC isn’t known before 02:00 UTC')
  assert.equal(wait(over, 98, 100), 'price hasn’t just crossed above the high of 00:00 to 08:00 UTC')
  assert.equal(wait({ ...over, last: 5 }, 98, null), 'price hasn’t crossed above the high of 00:00 to 08:00 UTC in the last 5 candles')
  assert.equal(wait({ a: v('close', '1h'), is: 'above', b: v('middle', '1h', { n: 24 }) }, 98, 100), 'price is 2% below the middle of the 24-hour range on the 1-hour chart')
})

test('beside another way in: for both sides, for each its own, and for one only', () => {
  const vol: OwnCond = { a: v('volume', '1h'), is: 'above', b: v('volume-average', '1h', { n: 20 }) }
  const over: OwnCond = { a: v('close', '1h'), is: 'above', b: v('ema', '1h', { n: 200 }) }
  const under: OwnCond = { ...over, is: 'below' }
  const both = ['long', 'short'] as const
  assert.equal(besideWords({ also: true, long: [[vol]], short: [[vol]] }, both), 'Only when volume is over its 20-candle average on the 1-hour chart.')
  assert.equal(besideWords({ also: true, long: [[over]], short: [[under]] }, both), 'Buy only when price is above the 200 EMA on the 1-hour chart. Short only when price is below the 200 EMA on the 1-hour chart.')
  // A filter for one side is no filter for the other, and nobody has to work that out.
  assert.equal(besideWords({ also: true, long: [[vol]] }, both), 'Buy only when volume is over its 20-candle average on the 1-hour chart. Shorts don’t wait for it.')
  assert.equal(besideWords({ also: true, short: [[vol]] }, both), 'Short only when volume is over its 20-candle average on the 1-hour chart. Longs don’t wait for it.')
  assert.equal(besideWords({ also: true, long: [[vol]] }, ['long']), 'Only when volume is over its 20-candle average on the 1-hour chart.')
  assert.equal(besideWords({ also: true, long: [[vol]] }, ['short']), null)
})
