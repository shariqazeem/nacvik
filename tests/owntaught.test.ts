import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pastRun, type PastMarket } from '../lib/agent/backtest'
import type { WordsDraft } from '../lib/agent/claude'
import { decide, waitsFor } from '../lib/agent/decide'
import { cleanEdit, editOf } from '../lib/agent/edit'
import type { Strategy } from '../lib/agent/learn'
import { restated } from '../lib/agent/lines'
import { readCandles } from '../lib/agent/market-read'
import type { Own, OwnCond, OwnOf, OwnTf } from '../lib/agent/own'
import { olderFor, ownAt, ownFrames, ownReader, readerOf } from '../lib/agent/ownread'
import { ownOf, strategyOf } from '../lib/agent/taught'
import type { Candle } from '../lib/markets/types'
import { nameOf, rulesOf, valuesOf } from '../components/screens/rules/rules'

/**
 * Your own conditions, from your words to its trades: each one it was given is in the strategy or said to be left out,
 * the rules you read are the ones it trades, and the last 30 days and live decide on the same moments.
 */

const P = (symbol: string, maxLeverage = 20) => ({ id: `pac-${symbol}`, symbol, maxLeverage })
const ALL = [P('SOL'), P('BTC', 50), P('ETH', 50), P('HYPE'), P('ZEC', 10)]
type Cond = WordsDraft['conditions'][number]
const val = (of: Cond['a']['of'], candles: OwnTf = '15m', length = 0, o: Partial<Cond['a']> = {}): Cond['a'] => ({ of, candles, length, factor: 0, ago: 0, ...o })
const cond = (a: Cond['a'], is: Cond['is'], b: Cond['a'] = val('nothing'), o: Partial<Cond> = {}): Cond => ({ for: 'going in', side: 'long', either: 1, said: 'what I said', a, is, b, times: 1, within: 0, run: 0, ...o })
const D = (o: Partial<WordsDraft> = {}): WordsDraft => ({ ok: true, ask: '', headline: 'My own way in.', entry: 'own', entryIs: 'what I said', conditions: [], hours: [], days: [], sides: ['long'], pairs: [], trend: 'not said', numbers: [], leftOut: [], ...o })
const CROSS = cond(val('ema', '1h', 9), 'crosses-above', val('ema', '1h', 21), { said: '9 EMA crosses the 21 EMA' })
const OVER = cond(val('close', '1h'), 'above', val('ema', '1h', 200), { said: 'price above the 200 EMA' })
const give = (o: Partial<WordsDraft>) => strategyOf(D(o), ALL, ALL)
const text = (r: ReturnType<typeof strategyOf>, k: string) => r.rules.find(x => x.key === k)?.text
const page = (r: ReturnType<typeof strategyOf>, whose: 'words' | 'theirs' = 'words') => {
  const { settings, extras } = rulesOf(r.strategy, whose, { best: [], mistakes: [] }, [])
  // On the page a number stays with its word: marks nobody sees hold them together.
  const plain = (t: string) => t.replaceAll('\u2060', '').replaceAll('\u00a0', ' ')
  return { of: (k: string) => settings.find(s => s.key === k), said: (k: string) => plain(settings.find(s => s.key === k)?.said.join('') ?? ''), extras: extras.map(x => plain(x.text)) }
}

test('a signal you name is how it goes in, and nothing is added to it', () => {
  const r = give({ conditions: [CROSS, OVER], numbers: [{ field: 'stopPct', value: 1 }, { field: 'takeProfitPct', value: 3 }] })
  const s = r.strategy
  assert.deepEqual([s.entry, s.sides, s.stopPct, s.targetPct, s.withTrendOnly], ['own', ['long'], 0.01, 0.03, false])
  assert.deepEqual(s.own, { long: [[{ a: { of: 'ema', tf: '1h', n: 9 }, is: 'crosses-above', b: { of: 'ema', tf: '1h', n: 21 } }, { a: { of: 'close', tf: '1h' }, is: 'above', b: { of: 'ema', tf: '1h', n: 200 } }]] })
  assert.equal(text(r, 'entry'), 'Buy when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA, on the 1-hour chart.')
  assert.deepEqual(r.leftOut, [])
  assert.equal(text(r, 'trend'), undefined, 'a trend you didn’t mention is no rule of yours')
  assert.equal(text(r, 'chase'), undefined, 'and neither is a move it would skip')
  assert.ok(s.maxMove1h >= 1)
  const p = page(r)
  assert.equal(p.said('entry'), 'It goes in when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA, on the 1-hour chart.')
  assert.equal(p.said('sides'), 'It only goes long.')
  assert.equal(p.of('chase'), undefined)
  assert.equal(p.of('trend')?.filled, true, 'said as one of the basics, so it can still be changed')
  assert.deepEqual(p.extras, [])
})

test('each side its own signal, any of two, and the hours, all in words', () => {
  const short = { ...cond(val('rsi', '1h'), 'above', val('number', '1h', 70)), side: 'short' as const }
  const r = give({ sides: ['long', 'short'], conditions: [CROSS, cond(val('rsi', '1h'), 'crosses-above', val('number', '1h', 30), { either: 2 }), short], hours: [8, 16], days: [1, 2, 3, 4, 5] })
  assert.deepEqual([r.strategy.sides, r.strategy.own!.long!.length, r.strategy.own!.short!.length], [['long', 'short'], 2, 1])
  assert.equal(text(r, 'entry'), 'Buy when the 9 EMA crosses above the 21 EMA, or when RSI crosses above 30, on the 1-hour chart. Short when RSI is over 70 on the 1-hour chart.')
  assert.equal(text(r, 'hours'), 'Only between 08:00 and 16:00 UTC, Monday to Friday.')
  const p = page(r)
  assert.equal(p.said('entry'), 'It buys when the 9 EMA crosses above the 21 EMA, or when RSI crosses above 30, on the 1-hour chart. It shorts when RSI is over 70 on the 1-hour chart.')
  assert.deepEqual(p.extras, ['It only goes in between 08:00 and 16:00 UTC, Monday to Friday.'])
})

const dip = (o: Partial<Cond>) => cond(val('rsi', '1h'), 'below', val('number', '1h', 30), { said: 'RSI was oversold', ...o })
const touch = cond(val('low', '1h'), 'below', val('ema', '1h', 21), { said: 'price dips to the 21' })
const why = (r: ReturnType<typeof strategyOf>, k: string) => r.rules.find(x => x.key === k)?.note

test('what only had to be so lately, and what came first', () => {
  const lately = give({ conditions: [CROSS, dip({ when: 'lately', back: 5, event: 1 })] })
  assert.deepEqual(lately.strategy.own!.long![0][1], { a: { of: 'rsi', tf: '1h' }, is: 'below', b: { of: 'number', tf: '1h', n: 30 }, last: 5, event: 1 })
  assert.equal(text(lately, 'entry'), 'Buy when the 9 EMA crosses above the 21 EMA and RSI was under 30 within the last 5 candles, on the 1-hour chart.')
  assert.equal(why(lately, 'entry'), undefined)
  // First the cross, then the dip. How far apart they may be you didn't say, and it tells you what it took.
  const first = give({ conditions: [{ ...CROSS, when: 'first', back: 0, event: 1 }, touch] })
  assert.equal(text(first, 'entry'), 'Buy when the candle’s low is below the 21 EMA, at most 20 candles after the 9 EMA crossed above the 21 EMA, on the 1-hour chart.')
  assert.equal(why(first, 'entry'), 'You didn’t say how far back: 20 candles is its usual.')
  // Said for one of them, it holds from each to the next; further than it looks is said too.
  const three = give({ conditions: [dip({ when: 'first', back: 8, event: 1 }), { ...CROSS, when: 'first', back: 0, event: 2 }, touch] })
  assert.deepEqual(three.strategy.own!.long![0].map(c => [c.last, c.event, c.first]), [[8, 1, true], [8, 2, true], [undefined, undefined, undefined]])
  assert.equal(text(three, 'entry'), 'Buy when the candle’s low is below the 21 EMA, after RSI was under 30 and then the 9 EMA crossed above the 21 EMA, at most 8 candles from one to the next, on the 1-hour chart.')
  const far = give({ conditions: [CROSS, dip({ when: 'lately', back: 90, event: 1 })] })
  assert.equal(far.strategy.own!.long![0][1].last, 50)
  assert.equal(why(far, 'entry'), 'It looks back 50 candles at most.')
})

test('the closest it has still says what it filled in', () => {
  const quick = (c: Cond): Cond => ({ ...c, a: { ...c.a, candles: '15m' }, b: { ...c.b, candles: '15m' } })
  const r = give({ chart: 'not named', entryIs: 'the closest', conditions: [quick({ ...CROSS, when: 'first', back: 0, event: 1 }), quick(touch)] })
  assert.equal(why(r, 'entry'), 'The closest it has to what you said. You named no chart, so it’s the 15-minute chart. You didn’t say how far back: 20 candles is its usual.')
})

test('with nothing left for the candle it goes in on, the last thing that happened is the signal', () => {
  const both = give({ conditions: [dip({ when: 'first', back: 10, event: 1 }), { ...CROSS, when: 'first', back: 10, event: 2 }] })
  assert.deepEqual(both.strategy.own!.long![0].map(c => [c.last, c.first]), [[10, true], [undefined, undefined]])
  assert.equal(text(both, 'entry'), 'Buy when the 9 EMA crosses above the 21 EMA, at most 10 candles after RSI was under 30, on the 1-hour chart.')
  const alone = give({ conditions: [dip({ when: 'lately', back: 5, event: 1 })] })
  assert.equal(text(alone, 'entry'), 'Buy when RSI is under 30 on the 1-hour chart.')
  assert.equal(why(give({ conditions: [dip({ when: 'lately', back: 0, event: 1 })] }), 'entry'), undefined, 'nothing was filled in')
  assert.equal(give({ conditions: [CROSS, dip({ when: 'lately', back: 1, event: 1 })] }).strategy.own!.long![0][1].last, undefined, 'the last candle is the one it goes in on')
})

test('a way out that looks back says what it filled in there', () => {
  const r = give({ conditions: [CROSS, cond(val('close', '1h'), 'crosses-below', val('ema', '1h', 9), { for: 'leaving' }), cond(val('rsi', '1h'), 'above', val('number', '1h', 70), { for: 'leaving', when: 'first', back: 0, event: 1 })] })
  assert.equal(text(r, 'leave'), 'Close it when price crosses below the 9 EMA, at most 20 candles after RSI was over 70, on the 1-hour chart.')
  assert.equal(why(r, 'leave'), 'You didn’t say how far back: 20 candles is its usual.')
  assert.equal(why(r, 'entry'), undefined)
})

test('a take profit as a multiple of the stop, whichever stop that is', () => {
  const at = (...numbers: [Exclude<WordsDraft['numbers'][number]['field'], never>, number][]) => give({ conditions: [CROSS], numbers: numbers.map(([field, value]) => ({ field, value })) })
  const two = at(['stopPct', 2], ['takeProfitR', 3])
  assert.deepEqual([two.strategy.stopPct, two.strategy.targetPct, why(two, 'target')], [0.02, 0.06, '3 times your stop.'])
  assert.equal(two.rules.find(r => r.key === 'target')!.from, 'you')
  // Without a stop of yours it's the basics' one, and still the times you said.
  const none = at(['takeProfitR', 3])
  assert.deepEqual([none.strategy.stopPct, none.strategy.targetPct], [0.015, 0.045])
  assert.equal(why(at(['stopPct', 2], ['takeProfitR', 1]), 'target'), 'As far as your stop.')
  // From a take profit in percent, the stop.
  const back = at(['takeProfitPct', 6], ['takeProfitR', 3])
  assert.deepEqual([back.strategy.stopPct, back.strategy.targetPct, why(back, 'stop')], [0.02, 0.06, 'Your take profit is 3 times this.'])
  // Two that don't agree: one is said to be left out. Two that do: nothing to say.
  assert.deepEqual(at(['stopPct', 2], ['takeProfitPct', 5], ['takeProfitR', 3]).leftOut, [{ what: 'A take profit of 3 times the stop', why: 'It holds one take profit, so it uses your 5%.' }])
  assert.deepEqual(at(['stopPct', 2], ['takeProfitPct', 6], ['takeProfitR', 3]).leftOut, [])
  const far = at(['stopPct', 5], ['takeProfitR', 10])
  assert.deepEqual([far.strategy.targetPct, why(far, 'target')], [0.3, 'You said 10 times your stop. Its take profits are 0.75% to 30%.'])
})

type Stop = NonNullable<WordsDraft['lines']>[number]
const stop = (at: Cond['a'], o: Partial<Stop> = {}): Stop => ({ what: 'stop', side: 'long', said: 'stop under the last low', at, times: 1, beyond: 0, beyondIs: 'not said', ...o })
const LOW = stop(val('lowest', '1h'))
const BACK_UP = { ...cond(val('ema', '1h', 9), 'crosses-below', val('ema', '1h', 21)), side: 'short' as const }
const NEVER = 'Never nearer than 0.5%. A trade that needs more than 8% is skipped.'
/** Of one at a line that goes on moving. */
const STAYS = 'It’s set when the trade opens, and stays there.'

test('a stop on the chart: where it stands, how far it goes, and what it filled in', () => {
  const r = give({ conditions: [CROSS], lines: [LOW] })
  assert.deepEqual(r.strategy.own!.stop, { long: { of: 'lowest', tf: '1h', n: 10 }, pad: 0.1, r: 2 })
  assert.deepEqual([r.strategy.stopPct, r.strategy.targetPct], [0.08, 0.16], 'the furthest either goes')
  const [s, t] = [r.rules.find(x => x.key === 'stop')!, r.rules.find(x => x.key === 'target')!]
  assert.deepEqual([s.text, s.from, s.note], ['Stop 0.1% under the 10-hour low, 8% away at most.', 'you', `You didn’t say how many candles, or how far past it: 10 and 0.1% are its usual. ${NEVER}`])
  assert.deepEqual([t.text, t.from, t.note], ['Take profit twice as far away as the stop.', 'basics', undefined])
  assert.deepEqual(r.leftOut, [])
  // As you said it: thirty candles, half a percent under, 3% at most and three times that.
  const all = give({ conditions: [CROSS], lines: [stop(val('lowest', '1h', 30), { beyond: 0.5, beyondIs: 'percent' })], numbers: [{ field: 'stopPct', value: 3 }, { field: 'takeProfitR', value: 3 }] })
  assert.deepEqual(all.strategy.own!.stop, { long: { of: 'lowest', tf: '1h', n: 30 }, pad: 0.5, r: 3 })
  assert.deepEqual([all.strategy.stopPct, all.strategy.targetPct], [0.03, 0.09])
  assert.equal(why(all, 'stop'), 'Never nearer than 0.5%. A trade that needs more than 3% is skipped.')
  assert.deepEqual([text(all, 'stop'), text(all, 'target'), all.rules.find(x => x.key === 'target')!.from], ['Stop 0.5% under the 30-hour low, 3% away at most.', 'Take profit 3 times as far away as the stop.', 'you'])
  // Further than any stop of its goes is said, and so is a take profit it doesn't use.
  const far = give({ conditions: [CROSS], lines: [LOW], numbers: [{ field: 'stopPct', value: 12 }, { field: 'takeProfitPct', value: 5 }, { field: 'takeProfitR', value: 3 }] })
  assert.deepEqual([far.rules.find(x => x.key === 'stop')!.from, /You said 12%\. Its stops are 0\.5% to 8%\./.test(why(far, 'stop')!)], ['limit', true])
  assert.deepEqual([far.strategy.own!.stop!.r, far.strategy.targetPct, text(far, 'target')], [undefined, 0.05, 'Take profit 5% away.'])
  assert.deepEqual(far.leftOut, [{ what: 'A take profit of 3 times the stop', why: 'It holds one take profit, so it uses your 5%.' }])
})

test('at a line, by ATR, at a price or under the level it bought: each in its own words', () => {
  const its = (s: Stop, o: Partial<WordsDraft> = {}) => give({ conditions: [CROSS], lines: [s], ...o })
  const line = its(stop(val('ema', '1h', 21)))
  assert.deepEqual([line.strategy.own!.stop, text(line, 'stop'), why(line, 'stop')], [{ long: { of: 'ema', tf: '1h', n: 21 }, r: 2 }, 'Stop at the 21 EMA, on the 1-hour chart, 8% away at most.', `${STAYS} ${NEVER}`])
  const atr = its(stop(val('atr', '1h'), { times: 1.5 }))
  assert.deepEqual([atr.strategy.own!.stop, text(atr, 'stop'), why(atr, 'stop')], [{ long: { of: 'atr', tf: '1h', times: 1.5 }, r: 2 }, 'Stop 1.5 ATR away, on the 1-hour chart, 8% at most.', NEVER])
  const past = its(stop(val('low', '1h'), { beyond: 0.5, beyondIs: 'atr' }))
  assert.deepEqual([past.strategy.own!.stop, text(past, 'stop')], [{ long: { of: 'low', tf: '1h' }, atr: 0.5, r: 2 }, 'Stop 0.5 ATR under the last candle’s low, on the 1-hour chart, 8% away at most.'])
  const level = its(stop(val('nothing', '1h')), { entry: 'level', conditions: [] })
  assert.deepEqual([level.strategy.own, text(level, 'stop'), why(level, 'stop')], [{ stop: { level: true, pad: 0.25, r: 2 } }, 'Stop 0.25% under the nearest support, 8% away at most.', `You didn’t say how far past it: 0.25% is its usual. ${NEVER}`])
  const price = its(stop(val('number', '1h', 180), { said: 'stop at $180' }), { pairs: ['SOL'] })
  assert.deepEqual([price.strategy.own!.stop, text(price, 'stop')], [{ long: { of: 'number', tf: '1h', n: 180 }, r: 2 }, 'Stop at $180, 8% away at most.'])
  // A dollar price on any pair, or for one side of two, is none: it says so, and has the basics' own.
  for (const [r, why] of [[its(stop(val('number', '1h', 180), { said: 'stop at $180' })), /one pair/], [its(stop(val('number', '1h', 180), { said: 'stop at $180' }), { pairs: ['SOL'], sides: ['long', 'short'], conditions: [CROSS, BACK_UP] }), /both ways/], [its(stop(val('rsi', '1h'), { said: 'stop at RSI 20' })), /isn’t a price/], [its(stop(val('atr', '1h'), { said: 'stop 30 ATR away', times: 30 })), /how many ATR/], [its(stop(val('low', '1h'), { said: 'stop 40% under the low', beyond: 40, beyondIs: 'percent' })), /how far past/]] as const) {
    assert.match(r.leftOut[0].why, why)
    assert.match(r.leftOut[0].what, /^Stop /)
    assert.deepEqual([r.strategy.own!.stop, r.strategy.stopPct, r.rules.find(x => x.key === 'stop')!.from], [undefined, 0.015, 'basics'])
  }
})

test('said for one side it is turned over for the other, and a high it broke is the one from before', () => {
  const both = give({ sides: ['long', 'short'], conditions: [CROSS, BACK_UP], lines: [LOW] })
  assert.deepEqual(both.strategy.own!.stop, { long: { of: 'lowest', tf: '1h', n: 10 }, short: { of: 'highest', tf: '1h', n: 10 }, pad: 0.1, r: 2 })
  assert.equal(text(both, 'stop'), 'Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 8% away at most.')
  const short = give({ sides: ['short'], conditions: [BACK_UP], lines: [LOW] })
  assert.deepEqual(short.strategy.own!.stop, { short: { of: 'highest', tf: '1h', n: 10 }, pad: 0.1, r: 2 }, 'given for the wrong side, it is that place turned over')
  const each = give({ sides: ['long', 'short'], conditions: [CROSS, BACK_UP], lines: [LOW, stop(val('ema', '1h', 50), { side: 'short' })] })
  assert.deepEqual([each.strategy.own!.stop!.long!.of, each.strategy.own!.stop!.short!.of], ['lowest', 'ema'])
  const broke = give({ conditions: [cond(val('close', '1h'), 'crosses-above', val('highest', '1h', 20))], lines: [stop(val('highest', '1h', 20), { said: 'stop under the high it broke' })] })
  assert.deepEqual(broke.strategy.own!.stop!.long, { of: 'highest', tf: '1h', ago: 1 })
  assert.equal(text(broke, 'stop'), 'Stop 0.1% under the 20-hour high a candle ago, on the 1-hour chart, 8% away at most.')
})

test('under a low that came first, it reaches back as far as that one may lie', () => {
  const swept = (back: number, o: Partial<Cond> = {}) => cond(val('low', '15m'), 'crosses-below', val('yesterday-low'), { said: 'sweep of yesterday’s low', when: 'first', back, event: 1, ...o })
  const up = cond(val('close', '15m'), 'crosses-above', val('ema', '15m', 9), { said: 'closes above the 9 EMA' })
  const its = (...c: Cond[]) => give({ conditions: c, lines: [stop(val('lowest', '15m'), { said: 'stop below the sweep' })] })
  const r = its(swept(0), up)
  assert.equal(r.strategy.own!.stop!.long!.n, 24, '20 candles back, and the one it goes in on')
  assert.equal(why(r, 'stop'), `It’s the low of 24 candles, so the low that came first is in it. You didn’t say how far past it: 0.1% is its usual. ${NEVER}`)
  assert.equal(text(r, 'stop'), 'Stop 0.1% under the 6-hour low, 8% away at most.')
  assert.equal(its(swept(5), up).strategy.own!.stop!.long!.n, 10, 'the last ten have it in them')
  // Its take profit has nothing to do with how far back that was.
  assert.equal(give({ conditions: [swept(0), up], lines: [goal(val('highest', '15m'))] }).strategy.own!.target!.long!.n, 10)
  assert.equal(its(swept(20, { when: 'lately' }), up).strategy.own!.stop!.long!.n, 24)
  // Two things after another: the sweep lies further back than either.
  assert.equal(its(swept(20), cond(val('close', '15m'), 'crosses-above', val('ema', '15m', 21), { when: 'first', event: 2 }), up).strategy.own!.stop!.long!.n, 48)
  // What went up through something, or lies on another chart, is no low of its own.
  assert.equal(its(cond(val('close', '15m'), 'crosses-above', val('ema', '15m', 50), { when: 'first', event: 1 }), up).strategy.own!.stop!.long!.n, 10)
  assert.equal(its(cond(val('low', '1h'), 'crosses-below', val('yesterday-low'), { when: 'first', event: 1 }), up).strategy.own!.stop!.long!.n, 10)
})

test('a stop says nothing of when to go in, and which chart it took is said once', () => {
  const none = give({ lines: [LOW] })
  assert.equal(none.strategy.own, undefined, 'with no way in there’s no strategy, so it asks')
  const on = (o: Partial<WordsDraft>) => strategyOf(D({ chart: 'not named', ...o }), ALL, ALL, '', { chart: '1h' })
  const both = on({ conditions: [CROSS], lines: [stop(val('ema', '1h', 21))] })
  assert.equal(why(both, 'entry'), 'You named no chart, so it’s the 1-hour chart you have open.')
  assert.equal(why(both, 'stop'), `${STAYS} ${NEVER}`)
  const beside = on({ entry: 'level', lines: [stop(val('ema', '1h', 21))] })
  assert.deepEqual([why(beside, 'entry'), why(beside, 'stop')], [undefined, `You named no chart, so it’s the 1-hour chart you have open. ${STAYS} ${NEVER}`])
  assert.equal(why(on({ entry: 'level', lines: [goal(val('atr', '1h'), { times: 3 })] }), 'target'), `You named no chart, so it’s the 1-hour chart you have open. ${SKIPS}`)
  // One that's by the way out alone has no take profit to go by its stop.
  const out = give({ conditions: [CROSS, cond(val('rsi', '1h'), 'above', val('number', '1h', 70), { for: 'leaving' })], lines: [LOW] })
  assert.deepEqual([out.strategy.own!.stop!.r, out.strategy.targetPct], [undefined, 0.3])
})

const goal = (at: Cond['a'], o: Partial<Stop> = {}): Stop => stop(at, { what: 'take profit', said: 'sell at the last high', ...o })
const LEVEL = goal(val('nothing', '1h'), { said: 'sell at resistance' })
const SKIPS = 'A trade with less than 0.75% to it is skipped.'

test('a take profit on the chart: where it stands, and what it filled in', () => {
  const r = give({ conditions: [CROSS], lines: [LEVEL], numbers: [{ field: 'stopPct', value: 2 }] })
  assert.deepEqual([r.strategy.own!.target, r.strategy.own!.stop, r.strategy.stopPct, r.strategy.targetPct], [{ level: true }, undefined, 0.02, 0.3])
  const t = (x: typeof r) => (({ text, from, note }) => [text, from, note])(x.rules.find(y => y.key === 'target')!)
  assert.deepEqual([t(r), r.leftOut], [['Take profit at the nearest resistance.', 'you', SKIPS], []])
  // "The last high" is of ten candles, like the last low. It stands right there, unless you said a little before it.
  const high = give({ conditions: [CROSS], lines: [goal(val('highest', '1h'))] })
  assert.deepEqual([high.strategy.own!.target, high.strategy.stopPct], [{ long: { of: 'highest', tf: '1h', n: 10 } }, 0.015])
  assert.deepEqual(t(high), ['Take profit at the 10-hour high.', 'you', `You didn’t say how many candles: 10 is its usual. ${SKIPS}`])
  const just = (at: Cond['a'], o: Partial<Stop> = {}) => t(give({ conditions: [CROSS], lines: [goal(at, { beyondIs: 'just', ...o })] }))
  assert.deepEqual(just(val('nothing', '1h')), ['Take profit 0.25% under the nearest resistance.', 'you', `You didn’t say how far before it: 0.25% is its usual. ${SKIPS}`])
  assert.deepEqual(just(val('highest', '1h')), ['Take profit 0.1% under the 10-hour high.', 'you', `You didn’t say how many candles, or how far before it: 10 and 0.1% are its usual. ${SKIPS}`])
  assert.deepEqual(just(val('yesterday-high'), { beyond: 0.5, beyondIs: 'percent' }), ['Take profit 0.5% under yesterday’s high.', 'you', SKIPS])
  // The middle of a range has its own usual length, so many ATR none, and a line that moves is said to stay.
  assert.deepEqual(t(give({ conditions: [CROSS], lines: [goal(val('middle', '1h'))] })), ['Take profit at the middle of the 20-hour range.', 'you', `You didn’t say how many candles: 20 is its usual. ${SKIPS}`])
  assert.deepEqual(t(give({ conditions: [CROSS], lines: [goal(val('middle', '1h', 24))] })), ['Take profit at the middle of the 24-hour range.', 'you', SKIPS])
  assert.deepEqual(t(give({ conditions: [CROSS], lines: [goal(val('atr', '1h'), { times: 3 })] })), ['Take profit 3 ATR away, on the 1-hour chart.', 'you', SKIPS])
  assert.deepEqual(t(give({ conditions: [CROSS], lines: [goal(val('bollinger-middle', '1h'))] })), ['Take profit at the middle Bollinger band, on the 1-hour chart.', 'you', `${STAYS} ${SKIPS}`])
  assert.deepEqual(t(give({ pairs: ['SOL'], conditions: [CROSS], lines: [goal(val('number', '1h', 200))] })), ['Take profit at $200.', 'you', SKIPS])
})

test('beside it a percent is the furthest it goes, so many times the stop is left out, and at least so many is held to', () => {
  const its = (o: Partial<WordsDraft>) => give({ conditions: [CROSS], lines: [LEVEL], ...o })
  const five = its({ numbers: [{ field: 'takeProfitPct', value: 5 }] })
  assert.deepEqual([five.strategy.own!.target, five.strategy.targetPct, text(five, 'target')], [{ level: true }, 0.05, 'Take profit at the nearest resistance, 5% away at most.'])
  assert.deepEqual([five.strategy.stopPct, five.rules.find(x => x.key === 'stop')!.from, why(five, 'stop')], [0.015, 'basics', undefined], 'the furthest it goes says nothing about its stop')
  const three = its({ numbers: [{ field: 'takeProfitR', value: 3 }] })
  assert.deepEqual([three.leftOut, three.strategy.own!.target, three.strategy.targetPct], [[{ what: 'A take profit of 3 times the stop', why: 'It holds one take profit, so it goes by the chart.' }], { level: true }, 0.3])
  const two = its({ numbers: [{ field: 'leastR', value: 2 }] })
  assert.deepEqual([two.strategy.own!.target, text(two, 'target'), two.leftOut], [{ level: true, r: 2 }, 'Take profit at the nearest resistance, if that’s at least twice as far as the stop.', []])
  // Without a place on the chart, at least twice the stop is twice the stop.
  const plain = give({ conditions: [CROSS], numbers: [{ field: 'stopPct', value: 2 }, { field: 'leastR', value: 2 }] })
  assert.deepEqual([plain.strategy.own!.target, plain.strategy.targetPct, why(plain, 'target')], [undefined, 0.04, '2 times your stop.'])
  // With a stop on the chart too, its take profit is no longer so many times that.
  const both = its({ lines: [LOW, LEVEL], numbers: [{ field: 'leastR', value: 2 }] })
  assert.deepEqual([both.strategy.own!.stop, both.strategy.own!.target], [{ long: { of: 'lowest', tf: '1h', n: 10 }, pad: 0.1 }, { level: true, r: 2 }])
  assert.deepEqual([text(both, 'stop'), text(both, 'target')], ['Stop 0.1% under the 10-hour low, 8% away at most.', 'Take profit at the nearest resistance, if that’s at least twice as far as the stop.'])
  // A way out of yours stays beside it.
  const out = its({ conditions: [CROSS, cond(val('rsi', '1h'), 'above', val('number', '1h', 70), { for: 'leaving' })] })
  assert.deepEqual([out.strategy.own!.leave != null, out.strategy.own!.target, text(out, 'target')], [true, { level: true }, 'Take profit at the nearest resistance.'])
})

test('both ways, its take profit is turned over like its stop; one it can’t stand at is said, and it has the usual', () => {
  const both = (l: Stop[], o: Partial<WordsDraft> = {}) => give({ sides: ['long', 'short'], conditions: [CROSS, BACK_UP], lines: l, ...o })
  assert.deepEqual(both([goal(val('highest', '1h'))]).strategy.own!.target, { long: { of: 'highest', tf: '1h', n: 10 }, short: { of: 'lowest', tf: '1h', n: 10 } })
  assert.equal(text(both([LEVEL]), 'target'), 'Take profit at the nearest resistance for a long, at the nearest support for a short.')
  assert.deepEqual(both([goal(val('stretch-high', '15m', 480)), goal(val('today-low'), { side: 'short' })]).strategy.own!.target, { long: { of: 'stretch-high', tf: '15m', n: 480 }, short: { of: 'today-low', tf: '15m' } })
  for (const [r, why] of [
    [both([goal(val('number', '1h', 200))], { pairs: ['SOL'] }), /both ways/],
    [give({ conditions: [CROSS], lines: [goal(val('number', '1h', 200))] }), /one pair/],
    [give({ conditions: [CROSS], lines: [goal(val('rsi', '1h'))] }), /^That isn’t a price a take profit can stand at\.$/],
    [give({ conditions: [CROSS], lines: [goal(val('stretch-high', '15m', 50))] }), /quarter hours/],
  ] as const) {
    assert.match(r.leftOut[0].why, why)
    assert.equal(r.leftOut[0].what, 'Sell at the last high')
    assert.deepEqual([r.strategy.own!.target, r.strategy.targetPct, r.rules.find(x => x.key === 'target')!.from], [undefined, 0.03, 'basics'])
  }
  assert.equal(give({ lines: [LEVEL] }).strategy.own, undefined, 'with no way in there’s no strategy, so it asks')
  assert.deepEqual(give({ entry: 'level', lines: [LEVEL] }).strategy.own, { target: { level: true } })
})

test('a stretch of the day is said on your clock, once', () => {
  const over = cond(val('close', '15m'), 'crosses-above', val('stretch-high', '15m', 480), { said: 'breaks the Asian high' })
  const on = (o: Partial<WordsDraft>, ahead?: number) => strategyOf(D(o), ALL, ALL, '', { chart: '15m', ...(ahead == null ? {} : { ahead }) })
  const r = on({ conditions: [over], lines: [stop(val('stretch-low', '15m', 480), { said: 'stop under the Asian low' })] }, 300)
  assert.equal(text(r, 'entry'), 'Buy when price crosses above the high of 00:00 to 08:00 UTC.')
  assert.equal(why(r, 'entry'), '05:00 to 13:00 on your clock.')
  assert.deepEqual([text(r, 'stop'), why(r, 'stop')], ['Stop 0.1% under the low of 00:00 to 08:00 UTC, 8% away at most.', `You didn’t say how far past it: 0.1% is its usual. ${NEVER}`])
  // Only in its stop, its take profit or its way out, it's said there; on UTC's own clock there's nothing to say.
  assert.equal(why(on({ conditions: [CROSS], lines: [goal(val('stretch-high', '15m', 60, { factor: 13.5 }))] }, -300), 'target'), `08:30 to 09:30 on your clock. ${SKIPS}`)
  assert.equal(why(on({ conditions: [CROSS, cond(val('close', '15m'), 'crosses-below', val('stretch-low', '15m', 480), { for: 'leaving' })] }, 300), 'leave'), '05:00 to 13:00 on your clock.')
  assert.equal(why(on({ conditions: [over] }, 0), 'entry'), undefined)
  assert.equal(why(on({ conditions: [over] }), 'entry'), undefined)
})

test('a way in it knows, with something of yours beside it', () => {
  const r = give({ entry: 'breakout', conditions: [cond(val('volume', '1h'), 'above', val('volume-average', '1h', 20), { times: 2, said: 'double volume' })], numbers: [{ field: 'hours', value: 24 }], leftOut: [] })
  assert.deepEqual([r.strategy.entry, r.strategy.own?.also, r.strategy.rangeH], ['breakout', true, 24])
  assert.equal(text(r, 'beside'), 'Only when volume is over 2× its 20-candle average on the 1-hour chart.')
  assert.deepEqual(page(r).extras, ['It only goes in when volume is over 2× its 20-candle average on the 1-hour chart.'])
})

test('a time of day on its own', () => {
  const r = give({ hours: [13.5, 13.75], days: [1, 2, 3, 4, 5], pairs: ['BTC'] })
  assert.deepEqual([r.strategy.entry, r.strategy.own], ['own', { hours: [[13.5, 13.75]], days: [1, 2, 3, 4, 5] }])
  assert.equal(page(r).said('entry'), 'It goes in at 13:30 UTC, Monday to Friday.')
  assert.equal(text(r, 'hours'), undefined, 'it’s how it goes in, not a rule beside it')
  // It looks when a 15-minute candle closes: a moment between two of those is the nearest one, and says so.
  const off = give({ hours: [13 + 35 / 60, 13 + 40 / 60] })
  assert.deepEqual(off.strategy.own, { hours: [[13.5, 13.75]] })
  assert.deepEqual([off.rules[0].text, off.rules[0].from, off.rules[0].note], ['Buy at 13:30 UTC every day.', 'limit', 'It looks every 15 minutes: 13:30 is the nearest to 13:35.'])
  assert.deepEqual(give({ hours: [8, 8.25, 13.5, 13.5] }).strategy.own, { hours: [[8, 8.25], [13.5, 13.75]] })
})

test('hours beside a signal it can’t read never become the signal', () => {
  const price = cond(val('close'), 'crosses-above', val('number', '15m', 200), { said: 'over $200' })
  const r = give({ conditions: [price], hours: [8, 16], pairs: ['SOL', 'ETH'] })
  assert.equal(r.strategy.own, undefined, 'it would have bought at 08:00 every day')
  assert.equal(r.no?.what, 'Over $200')
  assert.equal(give({ conditions: [price], hours: [13.5, 13.75], pairs: ['SOL', 'ETH'] }).strategy.own, undefined, 'not at a moment either: your words named something else')
  // Left out by Claude itself, the hours are still hours.
  assert.equal(give({ hours: [8, 16], leftOut: [{ what: 'funding under zero', why: 'I can’t see funding.' }] }).strategy.own, undefined)
  assert.equal(give({ hours: [0, 24] }).strategy.own, undefined)
  // Beside another way in they are a rule of their own.
  assert.equal(text(give({ entry: 'level', hours: [8, 16] }), 'hours'), 'Only between 08:00 and 16:00 UTC.')
})

test('every stretch of hours and every day you name is kept, or said', () => {
  const two = give({ conditions: [CROSS], hours: [8, 11, 13, 16], days: [1, 2, 3, 4, 5, 7] })
  assert.deepEqual([two.strategy.own!.hours, two.strategy.own!.days], [[[8, 11], [13, 16]], [0, 1, 2, 3, 4, 5]])
  assert.equal(text(two, 'hours'), 'Only between 08:00 and 11:00 or 13:00 and 16:00 UTC, on Mondays, Tuesdays, Wednesdays, Thursdays, Fridays and Sundays.')
  assert.deepEqual(two.leftOut, [])
  for (const [hours, days, says] of [[[22, 30], [], 'The hours'], [[8], [], 'The hours'], [[], [9], 'The days'], [[-2, 5], [], 'The hours']] as const) {
    const r = give({ conditions: [CROSS], hours: [...hours], days: [...days] })
    assert.deepEqual([r.strategy.own!.hours, r.strategy.own!.days, r.leftOut.map(x => x.what)], [undefined, undefined, [says]])
  }
  // The whole day, or the whole week, is no rule, and nothing to say.
  const any = give({ conditions: [CROSS], hours: [0, 24], days: [0, 1, 2, 3, 4, 5, 6] })
  assert.deepEqual([any.strategy.own!.hours, any.strategy.own!.days, any.leftOut], [undefined, undefined, []])
  // Too short to look in, it's the look nearest to it.
  const short = give({ conditions: [CROSS], hours: [13 + 35 / 60, 13 + 40 / 60] })
  assert.deepEqual([short.strategy.own!.hours, short.rules.find(r => r.key === 'hours')!.note], [[[13.5, 13.75]], 'It looks every 15 minutes: 13:30 is the nearest to 13:35.'])
})

test('a condition for a side it doesn’t go is said, and one you gave for both isn’t said twice', () => {
  const up = cond(val('close', '1h'), 'above', val('ema', '1h', 200), { said: 'with the 200 EMA' })
  const down = { ...cond(val('close', '1h'), 'below', val('ema', '1h', 200), { said: 'with the 200 EMA' }), side: 'short' as const }
  const only = give({ entry: 'level', conditions: [up, { ...down, said: 'shorts under the 200 EMA' }] })
  assert.deepEqual([only.strategy.sides, only.strategy.own!.short, only.leftOut], [['long'], undefined, [{ what: 'Shorts under the 200 EMA', why: 'It only buys, so this isn’t used.' }]])
  assert.deepEqual(give({ entry: 'level', conditions: [up, down] }).leftOut, [])
  // Your words say buy: a signal for shorts beside it is nothing to trade by.
  assert.deepEqual(give({ conditions: [CROSS, { ...down, said: 'sell under it' }] }).strategy.sides, ['long'])
  // A signal goes where it has one, whatever the sides say.
  assert.deepEqual(give({ sides: ['long'], conditions: [down] }).strategy.sides, ['short'])
})

test('nought times a number is the number', () => {
  const r = give({ conditions: [cond(val('change', '1h', 4), 'above', val('number', '1h', 5), { times: 0 })] })
  assert.equal(text(r, 'entry'), 'Buy when price is up more than 5% over the last 4 hours.')
})

test('a high is the one from before the candle, so “a candle ago” isn’t said beside it', () => {
  const r = give({
    sides: ['long', 'short'],
    conditions: [cond(val('close'), 'crosses-above', val('today-high', '15m', 0, { ago: 1 })), { ...cond(val('close'), 'crosses-below', val('today-low', '15m', 0, { ago: 1 })), side: 'short' }],
  })
  assert.equal(text(r, 'entry'), 'Buy when price crosses above today’s high. Short when price crosses below today’s low.')
  const ago = (a: Cond['a'], b: Cond['a']) => give({ conditions: [cond(a, 'crosses-above', b)] }).strategy.own!.long![0][0].b!.ago
  assert.equal(ago(val('close', '1h'), val('highest', '15m', 96, { ago: 4 })), undefined)
  // Further back, on a longer chart or beside an average it's another number, so it stays.
  assert.equal(ago(val('close'), val('highest', '15m', 20, { ago: 2 })), 2)
  assert.equal(ago(val('close'), val('highest', '1h', 24, { ago: 1 })), 1)
  assert.equal(ago(val('close'), val('ema', '15m', 20, { ago: 1 })), 1)
})

test('what changes it later is said, what no longer holds goes, and nothing is yours that isn’t', () => {
  const said = (s: Strategy, ...steps: Parameters<typeof restated>[1]) => restated(s, steps).lines!.map(l => [l.key.replace('said-', ''), l.text, l.from])
  const line = (ls: ReturnType<typeof said>, k: string) => ls.find(l => l[0] === k)?.slice(1)
  const own = give({ conditions: [CROSS] }).strategy
  // Nothing moved: no trend it never mentioned, and no rule that is somebody's.
  assert.deepEqual(said(own, { to: own, by: 'rule' }), own.lines!.map(l => [l.key.replace('said-', ''), l.text, l.from]))
  assert.deepEqual(line(said(own, { to: { ...own, withTrendOnly: true }, by: 'rule' }), 'trend'), ['Only with the 1-hour trend.', 'from your own rule'])
  // A rule on big moves holds it too, so it's there to read.
  assert.deepEqual(line(said(own, { to: { ...own, maxMove1h: 0.02 }, by: 'rule' }), 'chase'), ['Skip a pair that already moved 2% that way in the last hour.', 'from your own rule'])
  // Another way in says whether it waits for the trend.
  assert.deepEqual(line(said(own, { to: { ...own, entry: 'level' }, by: 'edit' }), 'trend'), ['With or against the 1-hour trend.', 'from your edit'])
  // A filter for buying says nothing once it only shorts, and is back when it buys again.
  const level = give({ entry: 'level', sides: ['long', 'short'], conditions: [cond(val('rsi', '1h'), 'below', val('number', '1h', 40), { said: 'RSI under 40' })] }).strategy
  assert.equal(line(said(level, { to: level, by: 'rule' }), 'beside')![0], 'Buy only when RSI is under 40 on the 1-hour chart. Shorts don’t wait for it.')
  assert.equal(line(said(level, { to: { ...level, sides: ['short'] }, by: 'edit' }), 'beside'), undefined)
  assert.equal(line(said(level, { to: { ...level, sides: ['short'] }, by: 'edit' }, { to: level, by: 'edit' }), 'beside')![0], 'Buy only when RSI is under 40 on the 1-hour chart. Shorts don’t wait for it.')
  assert.equal(line(said(level, { to: { ...level, sides: ['long'] }, by: 'edit' }), 'beside')![0], 'Only when RSI is under 40 on the 1-hour chart.')
})

test('what it can’t trade by is said, never dropped in silence', () => {
  const price = cond(val('close'), 'crosses-above', val('number', '15m', 200), { said: 'over 200' })
  const many = ownOf(D({ conditions: [price] }), false)
  assert.equal(many.own, undefined)
  assert.equal(many.out.length, 1)
  assert.equal(many.out[0].what, 'Over 200')
  assert.ok(ownOf(D({ conditions: [price] }), true).own, 'on one pair, a price is fine')
  // Every condition of a draft ends in the strategy or in what it left out.
  const kinds: Cond[] = [CROSS, OVER, price, cond(val('nothing'), 'above', val('close'), { said: 'something' }), cond(val('rsi', '1h'), 'above', val('close', '1h'), { said: 'RSI over price' }), cond(val('adx', '1h'), 'above', val('number', '1h', 25), { said: 'ADX over 25' })]
  const some = ownOf(D({ conditions: kinds }), false)
  assert.equal(some.own!.long![0].length + some.out.length, kinds.length)
  assert.deepEqual(some.out.map(x => x.what), ['Over 200', 'Something', 'RSI over price'])
  assert.ok(some.out.every(x => x.why.length > 10 && x.why.endsWith('.')))
  // Said twice is one; past twelve, each is said.
  assert.equal(ownOf(D({ conditions: [CROSS, CROSS] }), false).own!.long![0].length, 1)
  const lots = Array.from({ length: 14 }, (_, i) => cond(val('rsi', '1h', 5 + i), 'above', val('number', '1h', 50), { said: `RSI ${5 + i}` }))
  const most = ownOf(D({ conditions: lots }), false)
  assert.deepEqual([most.own!.long![0].length, most.out.map(x => x.what)], [12, ['RSI 17', 'RSI 18']])
  assert.equal(ownOf(D({ days: [1] }), false).own, undefined, 'a day alone says when it may, never when it does')
})

test('an edit keeps your conditions, and only goes on the sides they’re for', () => {
  const { strategy: s } = give({ conditions: [CROSS] })
  const at = editOf(s)
  assert.deepEqual(cleanEdit({ ...at, stopPct: 0.02 }, s.own), { ...at, stopPct: 0.02 })
  assert.deepEqual(cleanEdit({ ...at, sides: ['long', 'short'] }, s.own)!.sides, ['long'])
  assert.equal(cleanEdit({ ...at, sides: ['short'] }, s.own), null)
  assert.equal(cleanEdit(at), null, 'there’s nothing to go in on without them')
  const names = (f: 'sides' | 'entry') => valuesOf(f, at, [at, at], s.own).map(v => v.name)
  assert.deepEqual(names('sides'), ['Long only'], 'so there’s nothing to choose there')
  assert.equal(names('entry')[0], 'On its signal')
  assert.equal(names('entry').length, 5)
  assert.equal(nameOf('entry', at), 'on its signal')
  const level = valuesOf('entry', at, [], s.own).find(v => v.change.entry === 'level')!.change
  assert.deepEqual(valuesOf('entry', { ...level, sides: ['short'] }, [], s.own)[0].change.sides, ['long'], 'back to your conditions is back to their side')
  assert.equal(valuesOf('entry', level, [], undefined).length, 4, 'without any, the four ways in')
  // Trying another way in and coming back leaves nothing of it behind.
  const trend = valuesOf('entry', at, [at, at], s.own).find(v => v.change.entry === 'trend')!.change
  assert.equal(trend.withTrendOnly, true)
  assert.deepEqual(valuesOf('entry', trend, [at, at], s.own)[0].change, at)
  assert.equal(valuesOf('entry', trend, [trend, at], s.own).find(v => v.change.entry === 'breakout')!.change.withTrendOnly, false)
  // What only stands beside another way in is no signal to go back to.
  for (const beside of [{ days: [1, 2, 3, 4, 5], also: true }, { hours: [[8, 16]], also: true }, { days: [1] }] as Own[]) {
    assert.equal(valuesOf('entry', level, [], beside).length, 4)
    assert.equal(cleanEdit(at, beside), null)
  }
})

// ---- the same moments, on past prices and live ----

const [M15, H1, DAY] = [900_000, 3_600_000, 86_400_000]
const END = Date.UTC(2026, 11, 13)
/** Forty days that wander like a market's, the same every run. */
function market(symbol: string, seed: number): PastMarket {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const m15: Candle[] = []
  let p = 100
  for (let ts = END - 40 * DAY; ts < END + M15; ts += M15) {
    const o = p
    const c = o * (1 + Math.sin(ts / (7 * H1)) * 0.0025 + (rnd() - 0.5) * 0.008)
    m15.push({ ts, o, h: Math.max(o, c) * (1 + rnd() * 0.004), l: Math.min(o, c) * (1 - rnd() * 0.004), c, v: 50 + rnd() * 400 })
    p = c
  }
  const h1 = ownFrames(m15)['1h']
  return { id: `pac-${symbol}`, symbol, maxLeverage: 20, m15, h1 }
}
const c = (of: OwnOf, tf: OwnTf, is: OwnCond['is'], b?: OwnCond['b'], n?: number): OwnCond => ({ a: { of, tf, ...(n ? { n } : {}) }, is, ...(b ? { b } : {}) })
const OWNS: Record<string, Own> = {
  'two averages crossing': { long: [[c('ema', '1h', 'crosses-above', { of: 'ema', tf: '1h', n: 21 }, 9)]], short: [[c('ema', '1h', 'crosses-below', { of: 'ema', tf: '1h', n: 21 }, 9)]] },
  'RSI back over 30, on heavy volume': { long: [[c('rsi', '15m', 'crosses-above', { of: 'number', tf: '15m', n: 30 }), c('volume', '15m', 'above', { of: 'volume-average', tf: '15m', n: 20, times: 1.2 })]] },
  'under the lower band, in European hours': { long: [[c('close', '1h', 'crosses-below', { of: 'bollinger-lower', tf: '1h' })]], hours: [[7, 16]], days: [1, 2, 3, 4, 5] },
  'yesterday’s high, or Supertrend turning': { long: [[c('close', '15m', 'crosses-above', { of: 'yesterday-high', tf: '15m' })], [c('close', '4h', 'crosses-above', { of: 'supertrend', tf: '4h' })]] },
  'half past one': { hours: [[13.5, 13.75]] },
  'the opens of two sessions': { hours: [[8, 8.25], [13.5, 13.75]], days: [1, 2, 3, 4, 5] },
}
test('the last 30 days go in on exactly the moments live would, and never on anything that came after', () => {
  const m = market('SOL', 7)
  for (const [name, own] of Object.entries(OWNS)) {
    const { strategy } = give({ conditions: [CROSS] })
    const s = { ...strategy, own, sides: (own.long || own.short ? (['long', 'short'] as const).filter(x => own[x]) : ['long']) as ('long' | 'short')[], stopPct: 0.005, targetPct: 0.0075, cooldownMin: 0, maxPerDay: 99, only: true, markets: [P('SOL')] }
    const run = pastRun({ s, markets: [m], to: END, marginUsd: 25, leverage: 3 })
    assert.ok(run.trades >= 3, `${name}: ${run.trades}`)
    const went = new Map(run.list.map(t => [t.at * 1000, t]))
    let checked = 0
    for (let T = END - 30 * DAY; T < END; T += M15) {
      // Live, at that moment: only the candles that had closed, read afresh.
      const t = went.get(T)
      if (!t && T % (5 * H1) !== 0) continue
      const closed = m.m15.filter(k => k.ts + M15 <= T)
      const price = m.m15[closed.length].o
      const read = { ...readCandles([...closed.slice(-119), { ts: T, o: price, h: price, l: price, c: price, v: 0 }], ownReader(ownFrames(closed)) && ownFrames(closed)['1h'].slice(-120), price), own: ownAt(readerOf(closed, {}), own, T) }
      const live = decide(s, read)
      if (t) {
        assert.equal(live?.side, t.side, `${name} at ${new Date(T).toISOString()}`)
        checked++
      } else if (live) {
        // A moment it skipped: only because a trade was open on the pair already.
        assert.ok(run.list.some(x => x.at * 1000 < T && (x.exitAt ?? Infinity) * 1000 >= T - M15), `${name}: live would have gone in at ${new Date(T).toISOString()}`)
      } else assert.ok(waitsFor(s, read, s.sides[0], 'SOL'), `${name}: a wait has its reason`)
    }
    assert.equal(checked, run.trades, name)
  }
})

test('what needs more than 38 days asks for older candles, and nothing else does', () => {
  assert.deepEqual(olderFor(OWNS['two averages crossing'], 8), [])
  const slow: Own = { long: [[c('sma', '1d', 'crosses-above', { of: 'sma', tf: '1d', n: 200 }, 50)]] }
  assert.deepEqual(olderFor(slow, 8), ['1d'])
})
