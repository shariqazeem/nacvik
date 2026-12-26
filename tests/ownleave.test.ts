import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pastRun, type PastMarket } from '../lib/agent/backtest'
import type { WordsDraft } from '../lib/agent/claude'
import { decide } from '../lib/agent/decide'
import { changesOf } from '../lib/agent/adapt'
import { cleanEdit, editOf } from '../lib/agent/edit'
import { restated } from '../lib/agent/lines'
import { readCandles } from '../lib/agent/market-read'
import { closesWords, dueAt, leaveFrom, onlyStops, leaveWords, leftWords, ownSig, saysWhen, shownTarget, type Own, type OwnCond, type OwnLeave, type OwnOf, type OwnTf, type OwnValue } from '../lib/agent/own'
import { olderFor, ownFrames, ownReader, readsBack } from '../lib/agent/ownread'
import { strategyOf } from '../lib/agent/taught'
import type { CoachRule } from '../lib/client/agent'
import type { Candle } from '../lib/markets/types'
import { ended, leftThen } from '../components/screens/past/words'
import { toldOf } from '../components/screens/public/rules'
import { asTraded, inOrder, rulesOf, valuesOf } from '../components/screens/rules/rules'

/**
 * A way out of your own ("sell when RSI is over 70", "after 4 hours"): what your words say closes a trade is a rule you
 * can read, it closes on the first candle that makes it true, and past prices leave on the moments live would.
 */

const [M15, H1, DAY] = [900_000, 3_600_000, 86_400_000]
const P = (symbol: string, maxLeverage = 20) => ({ id: `pac-${symbol}`, symbol, maxLeverage })
const ALL = [P('SOL'), P('BTC', 50), P('ETH', 50), P('HYPE'), P('ZEC', 10)]
type Cond = WordsDraft['conditions'][number]
const val = (of: Cond['a']['of'], candles: OwnTf = '15m', length = 0, o: Partial<Cond['a']> = {}): Cond['a'] => ({ of, candles, length, factor: 0, ago: 0, ...o })
const cond = (a: Cond['a'], is: Cond['is'], b: Cond['a'] = val('nothing'), o: Partial<Cond> = {}): Cond => ({ for: 'going in', side: 'long', either: 1, said: 'what I said', a, is, b, times: 1, within: 0, run: 0, ...o })
const D = (o: Partial<WordsDraft> = {}): WordsDraft => ({ ok: true, ask: '', headline: 'My own way in.', entry: 'own', entryIs: 'what I said', conditions: [], hours: [], days: [], sides: ['long'], pairs: [], trend: 'not said', numbers: [], leftOut: [], ...o })
const CROSS = cond(val('ema', '1h', 9), 'crosses-above', val('ema', '1h', 21), { said: '9 EMA crosses the 21 EMA' })
const HOT = cond(val('rsi', '1h'), 'above', val('number', '1h', 70), { for: 'leaving', said: 'sell when RSI is over 70' })
const COLD: Cond = { ...cond(val('rsi', '1h'), 'below', val('number', '1h', 30), { for: 'leaving', said: 'cover when RSI is under 30' }), side: 'short' }
const give = (o: Partial<WordsDraft>) => strategyOf(D(o), ALL, ALL)
const text = (r: ReturnType<typeof strategyOf>, k: string) => r.rules.find(x => x.key === k)?.text
const extras = (r: ReturnType<typeof strategyOf>) => rulesOf(r.strategy, 'words', { best: [], mistakes: [] }, []).extras.map(x => x.text.replaceAll('\u2060', '').replaceAll('\u00a0', ' '))

// ---- from your words ----

test('what you say closes a trade is a rule of its own, and nothing but its stop comes before it', () => {
  const r = give({ conditions: [CROSS, HOT], numbers: [{ field: 'stopPct', value: 1.5 }] })
  const s = r.strategy
  assert.deepEqual(s.own!.leave, { long: [[{ a: { of: 'rsi', tf: '1h' }, is: 'above', b: { of: 'number', tf: '1h', n: 70 } }]] })
  assert.equal(s.own!.long!.length, 1)
  assert.equal(s.own!.long![0].length, 1, 'what closes it is no part of going in')
  assert.deepEqual(s.sides, ['long'], 'selling what you bought is no short')
  assert.equal(text(r, 'entry'), 'Buy when the 9 EMA crosses above the 21 EMA on the 1-hour chart.')
  assert.equal(text(r, 'leave'), 'Close it when RSI is over 70 on the 1-hour chart.')
  assert.deepEqual(extras(r), ['It closes its trade when RSI is over 70 on the 1-hour chart.'])
  // The basics' own take profit would close it long before that.
  assert.equal(s.targetPct, 0.3)
  assert.match(r.rules.find(x => x.key === 'target')!.note!, /^You said how it closes/)
  assert.deepEqual(r.leftOut, [])
  // One you named stays yours, beside it.
  const both = give({ conditions: [CROSS, HOT], numbers: [{ field: 'takeProfitPct', value: 4 }] })
  assert.deepEqual([both.strategy.targetPct, both.strategy.stopPct], [0.04, 0.02])
  assert.equal(text(both, 'leave'), 'Close it when RSI is over 70 on the 1-hour chart.')
})

test('by the clock: so long after it went in, or at a time of day, and what it can’t keep is said', () => {
  const r = give({ conditions: [CROSS], numbers: [{ field: 'closeAfterMinutes', value: 240 }, { field: 'closeAtHour', value: 20 }] })
  assert.deepEqual(r.strategy.own!.leave, { after: 240, at: 20 })
  assert.equal(text(r, 'leave'), 'Close it after 4 hours, or at 20:00 UTC.')
  assert.deepEqual(extras(r), ['It closes its trade after 4 hours, or at 20:00 UTC.'])
  assert.deepEqual(r.leftOut, [])
  const one = (field: 'closeAfterMinutes' | 'closeAtHour', value: number) => {
    const x = give({ conditions: [CROSS], numbers: [{ field, value }] })
    return [x.strategy.own!.leave, x.leftOut.map(l => l.why)]
  }
  assert.deepEqual(one('closeAfterMinutes', 5), [{ after: 15 }, ['It looks every 15 minutes, so that’s the shortest.']])
  assert.deepEqual(one('closeAfterMinutes', 60 * 24 * 30), [{ after: 20_160 }, ['14 days is the longest it holds one by the clock.']])
  assert.deepEqual(one('closeAtHour', 19.95), [{ at: 20 }, ['It looks every 15 minutes: 20:00 is the nearest to 19:57.']])
  assert.deepEqual(one('closeAtHour', 24), [{ at: 0 }, []])
  assert.deepEqual(one('closeAtHour', 31), [undefined, ['It couldn’t read that as a time of day.']])
  assert.equal(give({ conditions: [CROSS], numbers: [{ field: 'closeAfterMinutes', value: 1_440 }] }).rules.find(x => x.key === 'leave')!.text, 'Close it after 1 day.')
})

test('each side its own way out; one named for one side only is said to be', () => {
  const short: Cond = { ...cond(val('ema', '1h', 9), 'crosses-below', val('ema', '1h', 21)), side: 'short' }
  const two = give({ sides: ['long', 'short'], conditions: [CROSS, short, HOT, COLD] })
  assert.equal(text(two, 'leave'), 'Close a long when RSI is over 70 on the 1-hour chart. Close a short when RSI is under 30 on the 1-hour chart.')
  assert.deepEqual(extras(two), ['It closes a long when RSI is over 70 on the 1-hour chart. It closes a short when RSI is under 30 on the 1-hour chart.'])
  assert.equal(two.strategy.targetPct, 0.3)
  const one = give({ sides: ['long', 'short'], conditions: [CROSS, short, HOT], numbers: [] })
  assert.equal(text(one, 'leave'), 'Close a long when RSI is over 70 on the 1-hour chart.')
  assert.equal(one.strategy.targetPct, 0.03, 'its shorts have only their take profit')
  const timed = give({ sides: ['long', 'short'], conditions: [CROSS, short, HOT], numbers: [{ field: 'closeAfterMinutes', value: 90 }] })
  assert.equal(text(timed, 'leave'), 'Close a long when RSI is over 70 on the 1-hour chart, or after 1.5 hours. Close a short after 1.5 hours.')
  assert.equal(timed.strategy.targetPct, 0.3)
  // A way out for trades it never makes is said, not dropped.
  const none = give({ conditions: [CROSS, COLD] })
  assert.equal(none.strategy.own!.leave, undefined)
  assert.deepEqual(none.leftOut.map(l => l.what), ['Cover when RSI is under 30'])
})

test('beside a way in it knows, a way out changes nothing about going in', () => {
  const r = give({ entry: 'level', conditions: [HOT] })
  const { own, ...without } = r.strategy
  assert.equal(own!.also, undefined)
  assert.equal(saysWhen(own), false)
  assert.equal(text(r, 'beside'), undefined)
  // The same reads, the same answers, with no conditions worked out for it.
  const m = market('SOL', 11)
  for (let i = 200; i < 3_000; i += 7) {
    const closed = m.m15.slice(0, i)
    const read = readCandles(closed.slice(-120), ownFrames(closed)['1h'].slice(-120), closed[i - 1].c)
    assert.deepEqual(decide(r.strategy, read), decide(without, read))
  }
  // Going in by itself needs a signal: a way out alone is none.
  const bare = give({ conditions: [HOT] })
  assert.equal(bare.strategy.own, undefined)
})

test('it goes where the strategy goes: an edit keeps it, a side fewer drops its half, and a changed one is another strategy', () => {
  const short: Cond = { ...cond(val('ema', '1h', 9), 'crosses-below', val('ema', '1h', 21)), side: 'short' }
  const { strategy: s } = give({ sides: ['long', 'short'], conditions: [CROSS, short, HOT, COLD] })
  assert.ok(cleanEdit({ ...editOf(s), stopPct: 0.02 }, s.own))
  const said = (to: typeof s) => restated(s, [{ to, by: 'edit' }]).lines!.find(l => l.key === 'said-leave')?.text
  assert.equal(said({ ...s, stopPct: 0.02 }), 'Close a long when RSI is over 70 on the 1-hour chart. Close a short when RSI is under 30 on the 1-hour chart.')
  assert.equal(said({ ...s, sides: ['short'] }), 'Close it when RSI is under 30 on the 1-hour chart.')
  const { leave, ...rest } = s.own!
  assert.notEqual(ownSig(s.own), ownSig(rest))
  assert.notEqual(ownSig(s.own), ownSig({ ...rest, leave: { ...leave, after: 60 } }))
  assert.equal(ownSig({ long: rest.long }), ownSig({ long: rest.long, leave: undefined }), 'without one, as it always was')
  // Its candles are asked for as far back as it reads.
  const slow: Own = { long: rest.long, leave: { long: [[{ a: { of: 'close', tf: '1d' }, is: 'below', b: { of: 'sma', tf: '1d', n: 200 } }]] } }
  assert.deepEqual(olderFor(slow, 8), ['1d'])
  assert.ok(readsBack(slow)['1d'] >= 200 * DAY)
})

// ---- when it comes true ----

const T0 = Date.UTC(2026, 9, 1)
const v = (of: OwnOf, tf: OwnTf = '15m', over: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...over })
const num = (n: number): OwnValue => ({ of: 'number', tf: '15m', n })
const over = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'above', b })
const under = (a: OwnValue, b: OwnValue): OwnCond => ({ a, is: 'below', b })
const at = (d: number, h = 0, m = 0) => T0 + d * DAY + h * H1 + m * 60_000
/** Days of one price, with a few candles of them said by hand; each candle spans its open and close. */
const made = (days: Record<number, number>[], price = 100): Candle[] => {
  const closes = days.flatMap(own => Array.from({ length: 96 }, (_, i) => own[i] ?? price))
  return closes.map((c, i) => ({ ts: T0 + i * M15, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c), l: Math.min(c, i ? closes[i - 1] : c), c, v: 100 }))
}
const readerOf = (c: Candle[]) => ownReader(ownFrames(c))
const hm = (ms: number | undefined) => (ms == null ? null : new Date(ms).toISOString().slice(8, 16))

test('it closes on the first candle that makes it true, also one that went by while nobody looked', () => {
  // Over 105 on the candles that close at 02:45 and 03:00, back under, and over again at 10:15.
  const r = readerOf(made([{ 10: 106, 11: 106, 40: 107 }]))
  const leave: OwnLeave = { long: [[over(v('close'), num(105))]] }
  const left = (from: number, T: number, seen?: number) => hm(r.leaves(leave, 'long', from, T, seen)?.at)
  assert.equal(left(at(0, 1), at(0, 2, 30)), null)
  assert.equal(left(at(0, 1), at(0, 2, 45)), '01T02:45')
  assert.equal(left(at(0, 1), at(0, 23)), '01T02:45', 'a look hours later finds the same moment')
  // Going in while it's true already is no reason to go out: it has to come true again.
  assert.equal(left(at(0, 2, 45), at(0, 10)), null)
  assert.equal(left(at(0, 2, 45), at(0, 23)), '01T10:15')
  assert.equal(left(at(0, 2, 50), at(0, 23)), '01T10:15')
  // Looked at up to a moment before, it goes on from there and finds nothing it had passed.
  assert.equal(left(at(0, 1), at(0, 23), at(0, 3)), '01T10:15')
  assert.equal(r.leaves(leave, 'short', at(0, 1), at(0, 23)), null, 'a short has none here')
  assert.equal(leftWords({ leave }, r.leaves(leave, 'long', at(0, 1), at(0, 23))!), 'price is above $105')
})

test('all of a list at once, and any of the lists', () => {
  const r = readerOf(made([{ 10: 106, 20: 94, 21: 94, 30: 106, 31: 106 }]))
  const two: OwnLeave = { long: [[over(v('close'), num(105)), over(v('close', '15m', { ago: 1 }), num(105))], [under(v('close'), num(95))]] }
  const first = r.leaves(two, 'long', at(0, 1), at(0, 23))!
  assert.equal(hm(first.at), '01T05:15', 'one candle over isn’t two of them; the other list comes first')
  assert.equal(leftWords({ leave: two }, first), 'price is below $95')
  assert.equal(hm(r.leaves(two, 'long', at(0, 6), at(0, 23))?.at), '01T08:00')
})

test('its time: from when it went in, or when the clock says so, whichever comes first', () => {
  const r = readerOf(made([{ 10: 106 }, {}]))
  const from = at(0, 1, 5)
  const leaves = (leave: OwnLeave, T: number, f = from) => r.leaves(leave, 'long', f, T)
  assert.equal(leaves({ after: 60 }, at(0, 2)), null)
  assert.equal(hm(leaves({ after: 60 }, at(0, 2, 15))?.at), '01T02:05')
  assert.equal(leftWords({ leave: { after: 60 } }, leaves({ after: 60 }, at(0, 2, 15))!), '1 hour has passed')
  assert.equal(leftWords({ leave: { after: 240 } }, { at: dueAt({ after: 240 }, from), rows: [] }), '4 hours have passed')
  // The next 02:00, never the one it went in at.
  assert.equal(hm(dueAt({ at: 2 }, from)), '01T02:00')
  assert.equal(hm(dueAt({ at: 2 }, at(0, 2))), '02T02:00')
  assert.equal(hm(dueAt({ at: 0 }, at(0, 23, 59))), '02T00:00')
  assert.equal(leftWords({ leave: { at: 2, after: 600 } }, leaves({ at: 2, after: 600 }, at(0, 3))!), 'it’s 02:00 UTC')
  assert.equal(leftWords({ leave: { at: 20, after: 60 } }, leaves({ at: 20, after: 60 }, at(0, 3))!), '1 hour has passed')
  // Its condition at 02:45: before the time, or after it.
  const both = (after: number) => ({ long: [[over(v('close'), num(105))]], after })
  assert.equal(hm(leaves(both(120), at(0, 9))?.at), '01T02:45')
  assert.equal(hm(leaves(both(30), at(0, 9))?.at), '01T01:35')
  assert.equal(leaveWords({ leave: both(120) }, ['long']), 'Close it when price is above $105, or after 2 hours.')
  assert.equal(dueAt({}, from), Infinity, 'without a time there is none')
})

test('its minutes count from when it was filled, and all the rest from the candle its setup was on', () => {
  const r = readerOf(made([{ 10: 106 }, {}]))
  // The setup's candle closed at 01:45; you said yes to it, and it was filled, at 02:05.
  const [setup, filled] = [at(0, 1, 45), at(0, 2, 5)]
  const leaves = (leave: OwnLeave, T: number) => r.leaves(leave, 'long', setup, T, setup, filled)
  assert.equal(leaves({ after: 60 }, at(0, 3)), null)
  assert.equal(hm(leaves({ after: 60 }, at(0, 3, 15))?.at), '01T03:05')
  assert.equal(hm(dueAt({ at: 2 }, setup, filled)), '01T02:00', 'the next 02:00 from its setup is no other day’s because the yes came later')
  assert.equal(hm(leaves({ long: [[over(v('close'), num(105))]] }, at(0, 9))?.at), '01T02:45')
  // It goes with the trade as it's kept, and what closed it reads the same.
  const kept = leaveFrom(JSON.stringify({ after: 60, from: setup }))!
  assert.deepEqual([kept.from, leftWords({ leave: kept }, leaves(kept, at(0, 4))!)], [setup, '1 hour has passed'])
})

test('a new day counts as your words read: under the new day’s level now and not before, it closes; under both, nothing has changed', () => {
  // The first day trades up to 105, the second up to 110, so the second midnight moves yesterday's high from 105 to 110.
  const days = (price: number) => readerOf(made([{ 10: 105 }, { 10: 110 }, {}], price))
  const back: OwnLeave = { long: [[under(v('close'), v('yesterday-high'))]] }
  assert.equal(hm(days(107).leaves(back, 'long', at(1, 23), at(2, 12))?.at), '03T00:15')
  assert.equal(days(100).leaves(back, 'long', at(1, 23), at(2, 12)), null, 'under it when it went in, and all the while since')
  // Going in on it is another matter: price hasn't done anything there.
  assert.equal(days(107).now({ long: back.long }, 'long', at(2, 0, 15)).began, false)
  // Today's open and VWAP begin again: price goes from 106 to 104, over the first day's and under the second's.
  const slips = readerOf(made([Object.fromEntries(Array.from({ length: 16 }, (_, i) => [80 + i, 106])), Object.fromEntries(Array.from({ length: 96 }, (_, i) => [i, 104])), {}]))
  for (const level of ['today-open', 'vwap'] as const) {
    assert.equal(hm(slips.leaves({ long: [[under(v('close'), v(level))]] }, 'long', at(0, 22), at(1, 12))?.at), '02T00:15', level)
    // Said as a crossing it's the same moment, and that moment only: one that goes in on it isn't closed by it a candle later.
    const cross: OwnLeave = { long: [[{ a: v('close'), is: 'crosses-below', b: v(level) }]] }
    assert.equal(hm(slips.leaves(cross, 'long', at(0, 22), at(1, 12))?.at), '02T00:15', level)
    assert.equal(slips.leaves(cross, 'long', at(1, 0, 15), at(1, 12)), null, level)
  }
})

test('beside a way in it knows, each side keeps the way out you gave it', () => {
  // A condition for buying only stands beside it: its shorts still go, and leave by their own.
  const r = give({ entry: 'level', sides: ['long', 'short'], conditions: [cond(val('rsi', '1h'), 'below', val('number', '1h', 40)), HOT, COLD] })
  assert.deepEqual([r.strategy.sides, Object.keys(r.strategy.own!.leave!), r.leftOut], [['long', 'short'], ['long', 'short'], []])
  assert.equal(text(r, 'leave'), 'Close a long when RSI is over 70 on the 1-hour chart. Close a short when RSI is under 30 on the 1-hour chart.')
  // On a signal of its own it goes only where it has one, and a way out for the other side is said.
  const one = give({ sides: ['long', 'short'], conditions: [CROSS, HOT, COLD] })
  assert.deepEqual([one.strategy.sides, Object.keys(one.strategy.own!.leave!), one.leftOut.map(x => x.what)], [['long'], ['long'], ['Cover when RSI is under 30']])
})

test('a second time to close at is said, never dropped; so is a time past prices can’t show to the minute', () => {
  const numbers = (...n: [WordsDraft['numbers'][number]['field'], number][]) => give({ conditions: [CROSS], numbers: n.map(([field, value]) => ({ field, value })) })
  const why = 'It holds one of these, so it uses the first you gave.'
  const two = numbers(['closeAtHour', 16], ['closeAtHour', 20], ['closeAfterMinutes', 240], ['closeAfterMinutes', 90])
  assert.deepEqual([two.strategy.own!.leave, two.leftOut], [{ after: 240, at: 16 }, [{ what: 'Closing after 1.5 hours', why }, { what: 'Closing at 20:00 UTC', why }]])
  // Said twice is once, and an RSI of 30 and one of 70 are the two sides of one turn.
  assert.deepEqual(numbers(['closeAtHour', 16], ['closeAtHour', 16], ['stopPct', 2], ['stopPct', 2], ['rsi', 30], ['rsi', 70]).leftOut.filter(x => x.why === why), [])
  assert.deepEqual(numbers(['stopPct', 2], ['stopPct', 3]).leftOut, [{ what: 'A stop of 3%', why }])
  const note = (min: number) => numbers(['closeAfterMinutes', min]).rules.find(x => x.key === 'leave')!.note
  assert.deepEqual([note(20), note(240)], ['Past prices come in 15-minute candles, so there it leaves after 30 minutes.', undefined])
})

test('no change adds a side that nothing but its stop would end', () => {
  // Longs only, closed on RSI; its take profit is only as far as one goes, so a short would have nothing to close it.
  const { strategy: s } = give({ entry: 'level', conditions: [HOT] })
  const at = editOf(s)
  assert.deepEqual([at.sides, at.targetPct], [['long'], 0.3])
  const names = (f: 'sides' | 'target', c = at) => valuesOf(f, c, [at], s.own).map(x => x.name)
  assert.deepEqual(names('sides'), ['Long only'])
  assert.deepEqual(cleanEdit({ ...at, sides: ['long', 'short'] }, s.own, at)!.sides, ['long'])
  assert.equal(cleanEdit({ ...at, sides: ['short'] }, s.own, at), null)
  const tried = changesOf(s)
  assert.ok(tried.some(c => c.sides.includes('short')) && tried.every(c => !c.sides.includes('short') || c.targetPct < 0.28))
  // With a take profit it can reach a short has its end, and then that one can't go out of reach.
  const near = { ...at, targetPct: 0.04 }
  assert.deepEqual(names('sides', near), ['Long only', 'Short only', 'Both ways'])
  const both = cleanEdit({ ...near, sides: ['long', 'short'] }, s.own, at)!
  assert.deepEqual(both.sides, ['long', 'short'])
  assert.ok(names('target').includes('30%') && !names('target', both).includes('30%'))
  assert.deepEqual(cleanEdit({ ...both, targetPct: 0.3 }, s.own, both)!.sides, ['long'])
  // One it trades that way already, by your own words, stays until you change it; time ends a trade on either side.
  const was = { ...at, sides: ['long' as const, 'short' as const] }
  assert.deepEqual(cleanEdit({ ...was, stopPct: 0.03 }, s.own, was)!.sides, ['long', 'short'])
  assert.deepEqual(valuesOf('sides', at, [at], { leave: { ...s.own!.leave, after: 240 } }).map(x => x.name), ['Long only', 'Short only', 'Both ways'])
})

// ---- the same moments, on past prices and live ----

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
  return { id: `pac-${symbol}`, symbol, maxLeverage: 20, m15, h1: ownFrames(m15)['1h'] }
}
const c = (of: OwnOf, tf: OwnTf, is: OwnCond['is'], b?: OwnCond['b'], n?: number): OwnCond => ({ a: { of, tf, ...(n ? { n } : {}) }, is, ...(b ? { b } : {}) })
const OUTS: Record<string, OwnLeave> = {
  'RSI over 60, or under 40 for a short': { long: [[c('rsi', '1h', 'above', { of: 'number', tf: '1h', n: 60 })]], short: [[c('rsi', '1h', 'below', { of: 'number', tf: '1h', n: 40 })]] },
  'the averages crossing back': { long: [[c('ema', '1h', 'crosses-below', { of: 'ema', tf: '1h', n: 21 }, 9)]], short: [[c('ema', '1h', 'crosses-above', { of: 'ema', tf: '1h', n: 21 }, 9)]] },
  'the middle band, or six hours': { long: [[c('close', '15m', 'above', { of: 'bollinger-middle', tf: '15m' })]], after: 360 },
  'two hours': { after: 120 },
  'eight in the evening': { at: 20 },
}
test('the last 30 days leave on exactly the moments live would, at the next candle’s price', () => {
  const m = market('SOL', 7)
  const { strategy } = give({ conditions: [CROSS] })
  for (const [name, leave] of Object.entries(OUTS)) {
    const own: Own = { long: [[c('rsi', '15m', 'crosses-above', { of: 'number', tf: '15m', n: 35 })]], ...(leave.short || !leave.long ? { short: [[c('rsi', '15m', 'crosses-below', { of: 'number', tf: '15m', n: 65 })]] } : {}), leave }
    const s = { ...strategy, own, sides: (['long', 'short'] as const).filter(x => own[x]), stopPct: 0.02, targetPct: 0.3, cooldownMin: 0, maxPerDay: 99, only: true, markets: [{ id: m.id, symbol: 'SOL', maxLeverage: 20 }] }
    const run = pastRun({ s, markets: [m], to: END, marginUsd: 25, leverage: 3 })
    const by = (how: string) => run.list.filter(t => t.how === how)
    assert.ok(by('rule').length >= 8, `${name}: ${by('rule').length}`)
    assert.equal(by('target').length, 0, name)
    for (const t of run.list.filter(x => x.exitAt != null)) {
      const from = t.at * 1000
      const out = t.exitAt! * 1000
      // Live, at a look: only the candles that had closed by then.
      const seen = (T: number) => ownReader(ownFrames(m.m15.filter(k => k.ts + M15 <= T))).leaves(leave, t.side, from, T)
      if (t.how === 'rule') {
        assert.equal(seen(out)?.at, out, `${name}: ${hm(from)} to ${hm(out)}`)
        assert.equal(seen(out - M15), null, `${name}: and not a candle sooner`)
        const next = m.m15.find(k => k.ts === out)!
        assert.ok(Math.abs(t.exit! / next.o - 1) < 0.002, `${name}: ${t.exit} at ${next.o}`)
        assert.equal(t.left, leftWords({ leave }, seen(out)!))
        if (leave.after && !leave.long) assert.equal(out - from, leave.after * 60_000)
        if (leave.at != null) assert.equal(new Date(out).getUTCHours(), leave.at)
      } else assert.equal(seen(Math.floor(out / M15) * M15), null, `${name}: its stop came first`)
    }
  }
})

test('a candle the exchange never had is made up for, on past prices as live', () => {
  // The hour from 02:00 closes at 106 and its last quarter is missing, so nothing closes at 03:00, when the rule comes true.
  const up = Object.fromEntries(Array.from({ length: 88 }, (_, i) => [8 + i, 106]))
  const whole = made([{}, {}, {}, {}, up])
  const gap = whole.filter(k => k.ts !== at(4, 2, 45))
  const own: Own = { hours: [[1, 1.25]], leave: { long: [[{ a: v('close', '1h'), is: 'above', b: { of: 'number', tf: '1h', n: 105 } }]] } }
  const s = { ...give({ conditions: [CROSS] }).strategy, own, sides: ['long' as const], stopPct: 0.05, targetPct: 0.3, cooldownMin: 0, maxPerDay: 9 }
  const out = (m15: Candle[]) => {
    const { list } = pastRun({ s, markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1: ownFrames(m15)['1h'] }], to: at(4, 12), marginUsd: 25, leverage: 1 })
    const [t] = list.filter(x => x.how === 'rule')
    return [hm(t.exitAt! * 1000), t.left, hm(readerOf(m15).leaves(own.leave!, 'long', t.at * 1000, at(4, 12))?.at)]
  }
  assert.deepEqual(out(whole), ['05T03:00', 'price is above $105 on the 1-hour chart', '05T03:00'])
  assert.deepEqual(out(gap), ['05T03:15', 'price is above $105 on the 1-hour chart', '05T03:00'])
})

test('a strategy with no way out of its own tests as it always did', () => {
  const m = market('SOL', 7)
  const { strategy } = give({ conditions: [CROSS], pairs: ['SOL'] })
  const run = (own: Own) => pastRun({ s: { ...strategy, own }, markets: [m], to: END, marginUsd: 25, leverage: 3 })
  const plain = run(strategy.own!)
  assert.ok(plain.trades > 0)
  assert.deepEqual(run({ ...strategy.own!, leave: undefined }), plain)
  assert.ok(plain.list.every(t => t.how !== 'rule' && !('left' in t)))
})

test('beside its trade the way out is the end of a sentence, and a take profit that’s only as far as one goes isn’t shown', () => {
  const rsi = give({ conditions: [CROSS, HOT] }).strategy.own!.leave!
  assert.equal(closesWords(rsi, 'long'), 'when RSI is over 70 on the 1-hour chart')
  assert.equal(closesWords(rsi, 'short'), null, 'it says nothing of a short')
  assert.equal(closesWords({ ...rsi, after: 240 }, 'long'), 'when RSI is over 70 on the 1-hour chart, or after 4 hours')
  assert.equal(closesWords({ ...rsi, after: 240 }, 'short'), 'after 4 hours')
  assert.equal(closesWords({ at: 20 }, 'short'), 'at 20:00 UTC')
  assert.equal(closesWords(null, 'long'), null)
  // What you didn't say goes 30% away; one you said stays part of the trade, and so does one with no way out beside it.
  assert.deepEqual([shownTarget(rsi, 100, 130), shownTarget(rsi, 100.4, 130), shownTarget(rsi, 100, 70), shownTarget(rsi, 100, 104), shownTarget(null, 100, 130), shownTarget(rsi, 100, null)], [null, null, null, 104, 130, null])
  assert.deepEqual([leaveFrom(JSON.stringify(rsi)), leaveFrom(null), leaveFrom('{')], [rsi, null, null])
})

test('among its rules the way out stands before its stop, on your page and on anyone’s', () => {
  const { strategy } = give({ conditions: [CROSS, HOT], hours: [8, 16], numbers: [{ field: 'stopPct', value: 1.5 }] })
  const { settings, extras } = rulesOf(strategy, 'words', { best: [], mistakes: [] }, [])
  const keys = inOrder(settings, extras, x => x.key as string, x => x.key.replace('said-', ''))
  assert.deepEqual(keys.slice(0, 6), ['sides', 'entry', 'trend', 'hours', 'leave', 'stop'])
  assert.deepEqual([keys.length, new Set(keys).size], [settings.length + extras.length, keys.length], 'each of them once')
  const theirs = toldOf(strategy as never, null).rules
  assert.ok(theirs.length >= settings.length)
  assert.deepEqual(theirs.map(x => x.key).filter(k => /leave|stop/.test(k)).map(k => k.replace('said-', '')), ['leave', 'stop'])
})

test('once it’s over, what closed it is said as it was then', () => {
  const then = (left?: string) => `${ended({ by: 'real', reason: 'rule' })} after 4 h${leftThen(left)}.`
  assert.equal(then('RSI is over 70 on the 1-hour chart'), 'Its rule closed it after 4 h: RSI was over 70 on the 1-hour chart.')
  assert.equal(then('the 9 EMA crossed below the 21 EMA and price is below the 200 EMA on the 1-hour chart'), 'Its rule closed it after 4 h: the 9 EMA crossed below the 21 EMA and price was below the 200 EMA on the 1-hour chart.')
  assert.equal(then('MACD has fallen 3 candles in a row on the 4-hour chart'), 'Its rule closed it after 4 h: MACD had fallen 3 candles in a row on the 4-hour chart.')
  assert.equal(then('price isn’t up 5% or more over the last 24 hours'), 'Its rule closed it after 4 h: price wasn’t up 5% or more over the last 24 hours.')
  assert.equal(then('it’s 20:00 UTC'), 'Its rule closed it after 4 h, at 20:00 UTC.')
  assert.equal(then('4 hours have passed'), 'Its rule closed it after 4 h.')
  assert.equal(then('1 hour has passed'), 'Its rule closed it after 4 h.')
  assert.equal(then(), 'Its rule closed it after 4 h.')
})

test('turned around on the opposite cross: out and in on the same candle, after a loss too; a wait you ask for still holds', () => {
  const m = market('SOL', 7)
  // Quick averages, so that many of its trades lose.
  const [quick, slow] = [val('ema', '15m', 3), val('ema', '15m', 8)]
  const at = (side: 'long' | 'short', is: 'crosses-above' | 'crosses-below', o: Partial<Cond> = {}): Cond => ({ ...cond(quick, is, slow, o), side })
  const FLIP = [at('long', 'crosses-above'), at('short', 'crosses-below'), at('long', 'crosses-below', { for: 'leaving' }), at('short', 'crosses-above', { for: 'leaving' })]
  const made = (o: Partial<WordsDraft> = {}) => give({ sides: ['long', 'short'], conditions: FLIP, pairs: ['SOL'], numbers: [{ field: 'stopPct', value: 8 }, { field: 'tradesADay', value: 6 }], ...o })
  const flips = (r: ReturnType<typeof made>) => {
    const { list } = pastRun({ s: r.strategy, markets: [m], to: END, marginUsd: 25, leverage: 1 })
    const all = [...list].reverse()
    const lost = all.filter((t, i) => t.how === 'rule' && t.pnl! < 0 && i + 1 < all.length && Math.floor(t.exitAt! / 86_400) === Math.floor(all[i + 1].at / 86_400))
    return { lost: lost.length, on: lost.filter(t => all.some(x => x.at === t.exitAt && x.side !== t.side)).length }
  }
  const plain = made()
  assert.equal(text(plain, 'wait'), 'After a stop, wait 60 minutes.')
  assert.ok(onlyStops(plain.strategy))
  const on = flips(plain)
  assert.ok(on.lost >= 8 && on.on >= on.lost * 0.8, `${on.on} of ${on.lost} turned around after a loss`)
  // Asked for, the wait is after any loss, and it says so.
  const asked = made({ numbers: [{ field: 'stopPct', value: 8 }, { field: 'tradesADay', value: 6 }, { field: 'waitMinutes', value: 120 }] })
  assert.equal(text(asked, 'wait'), 'After a loss, wait 120 minutes.')
  assert.equal(flips(asked).on, 0)
  // Shorter than it can wait is a wait you asked for all the same.
  const ten = made({ numbers: [{ field: 'waitMinutes', value: 10 }] })
  assert.deepEqual([ten.strategy.anyLoss, ten.strategy.cooldownMin, text(ten, 'wait')], [true, 15, 'After a loss, wait 15 minutes.'])
  // So is one of your own rules, over a strategy someone passed on to you.
  const { by: _by, lines: _lines, ...theirs } = plain.strategy
  const rule = (active: boolean): CoachRule => ({ key: 'wait-after-loss', text: '', why: '', source: 'lesson', at: 0, active, value: 90 })
  assert.deepEqual([[], [rule(true)], [rule(false)]].map(rs => onlyStops(asTraded(theirs, null, rs))), [true, false, true])
  // No wait at all isn't a wait after any loss.
  assert.ok(onlyStops(made({ numbers: [{ field: 'waitMinutes', value: 0 }] }).strategy))
  // Without a way out it's what it always was.
  assert.equal(text(give({ conditions: [CROSS] }), 'wait'), 'After a loss, wait 60 minutes.')
  // On its page, and once an edit takes the way out with its signal.
  const wait = (s: typeof plain.strategy) => rulesOf(s, 'words', { best: [], mistakes: [] }, []).settings.find(x => x.key === 'wait')!.said.join('').replace(/ /g, ' ')
  assert.deepEqual([wait(plain.strategy), wait(asked.strategy)], ['After a stop it waits an hour.', 'After a loss it waits 2 hours.'])
  const { own: _, ...rest } = plain.strategy
  const back = { ...rest, entry: 'level' as const, own: undefined }
  assert.equal(restated(plain.strategy, [{ to: back, by: 'edit' }]).lines!.find(l => l.key === 'said-wait')?.text, 'After a loss, wait 60 minutes.')
})
