import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHART_KINDS, CHART_STOPS, chartBy, chartKey, chartOf, chartSetup, onlyIts, signalBy, type ChartKind, type ChartSetup } from '../lib/agent/chartsetup'
import { problemOf, type OwnTf } from '../lib/agent/own'
import { readySetup } from '../lib/agent/readymade'
import { SETUPS, setupBy, setupOf } from '../lib/agent/setups'

/**
 * A setup from an indicator on your chart (lib/agent/chartsetup.ts): what it trades is what it says, and its key and its
 * words are each worked out from the other, so nothing else has to be kept.
 */

const P = (symbol: string) => ({ id: `pac-${symbol}`, symbol, maxLeverage: 50 })
const PAIRS = ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC'].map(P)
const TFS: OwnTf[] = ['15m', '1h', '4h', '1d']
/** Each kind at its usual length, and at others people use, up to the least and the most it takes. */
const AT: Record<ChartKind, { n: number[]; k?: number }[]> = {
  ema: [{ n: [21] }, { n: [2] }, { n: [200] }, { n: [9, 21] }, { n: [50, 200] }, { n: [9, 21, 200] }, { n: [15, 30, 60] }, { n: [2, 5, 16] }],
  sma: [{ n: [20] }, { n: [50] }, { n: [50, 200] }, { n: [7, 25, 99] }],
  vwap: [{ n: [] }],
  bollinger: [{ n: [20], k: 2 }, { n: [20], k: 2.5 }, { n: [50], k: 2 }, { n: [10], k: 1.5 }, { n: [100], k: 4 }],
  supertrend: [{ n: [10], k: 3 }, { n: [7], k: 2 }, { n: [14], k: 3 }, { n: [10], k: 1.5 }],
  ichimoku: [{ n: [] }],
  range: [{ n: [20] }, { n: [55] }, { n: [2] }, { n: [500] }],
  yesterday: [{ n: [] }],
  rsi: [{ n: [14] }, { n: [7] }, { n: [21] }, { n: [30] }],
  macd: [{ n: [] }],
  stochastic: [{ n: [14] }, { n: [5] }, { n: [20] }],
  'stoch-rsi': [{ n: [14] }, { n: [21] }],
  mfi: [{ n: [14] }, { n: [20] }],
}
const any = CHART_KINDS.flatMap(kind => AT[kind].flatMap(at => TFS.filter(tf => !(kind === 'vwap' && tf === '1d')).flatMap(tf => ['SOL', 'kBONK', '1000X'].map((on): ChartSetup => ({ kind, ...at, tf, on })))))
/** Each on any pair, and on its own alone. */
const all = [...any, ...any.map((s): ChartSetup => ({ ...s, only: true }))]

test('its key and its words are the same setup, whichever you have', () => {
  const [keys, words] = [new Set<string>(), new Set<string>()]
  for (const s of all) {
    const key = chartKey(s)
    assert.deepEqual(chartBy(key), s, key)
    const said = chartSetup(s)
    assert.equal(said.key, key)
    assert.deepEqual(chartOf(said.words), s, `${key}: ${said.words}`)
    keys.add(key)
    words.add(said.words)
    // The rest of the app asks for it like for any other setup.
    assert.deepEqual([setupBy(key), setupOf(said.words)], [said, said])
    // Short enough for the ring's line, a row and an address, and no name one of the five has.
    assert.ok(said.name.length <= 17 && said.says.length <= 62 && key.length <= 60, `${key}: ${said.name}, ${said.says}`)
    assert.ok(!SETUPS.some(x => x.name === said.name || x.words === said.words))
  }
  assert.deepEqual([keys.size, words.size], [all.length, all.length], 'no two are the same')
})

test('on its own pair, or on any: the same setup, and an alert is only ever on one chart', () => {
  const [any, only] = ['ema9x21-1h-SOL', 'ema9x21-1h-SOL-only'] as const
  assert.deepEqual([onlyIts(any, true), onlyIts(only, true), onlyIts(any, false), onlyIts(only, false)], [only, only, any, any])
  assert.deepEqual([chartBy(any)?.only, chartBy(only)?.only], [undefined, true])
  const [a, o] = [chartSetup(chartBy(any)!), chartSetup(chartBy(only)!)]
  assert.deepEqual([a.name, a.says], [o.name, o.says])
  assert.deepEqual([a.words.slice(-21), o.words.slice(-9)], ['Any pair, SOL first.', 'Only SOL.'].map((w, i) => ` ${w}`.slice(i ? 1 : 0)))
  assert.deepEqual([signalBy(any)?.on, signalBy(only), signalBy('dip')], ['SOL', null, null])
  for (const k of ['ema9x21-1h-SOL-ONLY', 'ema9x21-1h-SOL-only-only', 'ema9x21-1h--only', 'dip-only']) assert.equal(chartBy(k), null, k)
})

test('no other spelling is one: a length it can’t read, the wrong order, a chart it doesn’t know', () => {
  const no = ['', 'dip', 'ema', 'ema-1h-SOL', 'ema21x9-1h-SOL', 'ema9x9-1h-SOL', 'ema9x21x50x200-1h-SOL', 'ema1-1h-SOL', 'ema201-1h-SOL', 'ema9.5-1h-SOL', 'ema021-1h-SOL', 'ema21-5m-SOL', 'ema21-8h-SOL', 'ema21-1h-', 'ema21-1h-SO L', 'ema21-1h-SOL ', 'EMA21-1h-SOL']
  const more = ['vwap-1d-SOL', 'vwap20-1h-SOL', 'macd12-1h-SOL', 'ichimoku9-1h-SOL', 'yesterday1-1h-SOL', 'bollinger20-1h-SOL', 'bollinger-1h-SOL', 'bollinger20x9-1h-SOL', 'bollinger20x2x3-1h-SOL', 'supertrend10x7-1h-SOL', 'rsi14x2-1h-SOL', 'rsi7x14-1h-SOL', 'rsi1-1h-SOL', 'volume-1h-SOL', 'adx14-1h-SOL', 'atr14-1h-SOL', 'constructor-1h-SOL', `ema21-1h-${'S'.repeat(60)}`]
  for (const k of [...no, ...more, null, undefined, 21, {}, ['ema21-1h-SOL']]) assert.deepEqual([chartBy(k), setupBy(k)?.key], [null, SETUPS.find(s => s.key === k)?.key], String(k))
})

test('words somebody has changed are their own', () => {
  const { words } = chartSetup(chartBy('ema9x21-1h-SOL')!)
  const changed = [words.replace('1.5%', '2%'), words.replace('3%', '4%'), words.replace('SOL first', 'SOL only'), words.replace('Any pair, SOL first', 'Only on SOL'), words.replace('Any pair, SOL first', 'only SOL'), words.replace(', SOL first', ''), words.replace('9 EMA', '9 SMA'), words.replace('1-hour', '1-minute'), words.replace(', and short when it crosses below', ''), `${words} `, ` ${words}`, words.toLowerCase(), words.replace('21', '9'), words.replace('Stop 1.5%, take profit 3%.', '')]
  for (const w of [...changed, '', null, undefined]) assert.deepEqual([chartOf(w), setupOf(w)], [null, null], String(w))
  // A change that makes it another one of these is that one.
  assert.equal(setupOf(words.replace('9 EMA', '12 EMA').replace('21 EMA', '26 EMA'))?.key, 'ema12x26-1h-SOL')
  assert.equal(setupOf(words.replace('SOL', 'BTC'))?.key, 'ema9x21-1h-BTC')
  assert.equal(setupOf(words.replace('Any pair, SOL first', 'Only SOL'))?.key, 'ema9x21-1h-SOL-only')
})

test('what it trades is what it says, on both sides', () => {
  const says = (key: string) => {
    const { read } = readySetup(key as Parameters<typeof readySetup>[0], PAIRS)
    assert.deepEqual([read.leftOut, read.no ?? null], [[], null], key)
    return read.rules.find(r => r.key === 'entry')!.text
  }
  const want: Record<string, string> = {
    'ema21-1h-SOL': 'Buy when price crosses above the 21 EMA on the 1-hour chart. Short when price crosses below the 21 EMA on the 1-hour chart.',
    'sma50-4h-SOL': 'Buy when price crosses above the 50 SMA on the 4-hour chart. Short when price crosses below the 50 SMA on the 4-hour chart.',
    'ema9x21-15m-SOL': 'Buy when the 9 EMA crosses above the 21 EMA on the 15-minute chart. Short when the 9 EMA crosses below the 21 EMA on the 15-minute chart.',
    'ema9x21x200-1h-SOL': 'Buy when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA, on the 1-hour chart. Short when the 9 EMA crosses below the 21 EMA and price is below the 200 EMA, on the 1-hour chart.',
    'vwap-15m-SOL': 'Buy when price crosses above the day’s VWAP. Short when price crosses below the day’s VWAP.',
    'bollinger20x2-1h-SOL': 'Buy when price crosses above the lower Bollinger band on the 1-hour chart. Short when price crosses below the upper Bollinger band on the 1-hour chart.',
    'bollinger50x2.5-4h-SOL': 'Buy when price crosses above the lower Bollinger band (50, 2.5) on the 4-hour chart. Short when price crosses below the upper Bollinger band (50, 2.5) on the 4-hour chart.',
    'supertrend10x3-1h-SOL': 'Buy when price crosses above Supertrend on the 1-hour chart. Short when price crosses below Supertrend on the 1-hour chart.',
    'supertrend7x2-1h-SOL': 'Buy when price crosses above Supertrend (7, 2) on the 1-hour chart. Short when price crosses below Supertrend (7, 2) on the 1-hour chart.',
    'ichimoku-4h-SOL': 'Buy when price crosses above the top of the Ichimoku cloud on the 4-hour chart. Short when price crosses below the bottom of the Ichimoku cloud on the 4-hour chart.',
    'range20-1h-SOL': 'Buy when price crosses above its 20-hour high on the 1-hour chart. Short when price crosses below its 20-hour low on the 1-hour chart.',
    'yesterday-15m-SOL': 'Buy when price crosses above yesterday’s high. Short when price crosses below yesterday’s low.',
    'rsi14-1h-SOL': 'Buy when RSI crosses above 30 on the 1-hour chart. Short when RSI crosses below 70 on the 1-hour chart.',
    'rsi7-1h-SOL': 'Buy when RSI 7 crosses above 30 on the 1-hour chart. Short when RSI 7 crosses below 70 on the 1-hour chart.',
    'macd-1d-SOL': 'Buy when MACD crosses above its signal line on the daily chart. Short when MACD crosses below its signal line on the daily chart.',
    'stochastic14-1h-SOL': 'Buy when Stochastic crosses above its signal line and Stochastic is under 20, on the 1-hour chart. Short when Stochastic crosses below its signal line and Stochastic is over 80, on the 1-hour chart.',
    'stoch-rsi14-1h-SOL': 'Buy when Stoch RSI crosses above its signal line and Stoch RSI is under 20, on the 1-hour chart. Short when Stoch RSI crosses below its signal line and Stoch RSI is over 80, on the 1-hour chart.',
    'mfi14-1h-SOL': 'Buy when MFI crosses above 20 on the 1-hour chart. Short when MFI crosses below 80 on the 1-hour chart.',
  }
  for (const [key, text] of Object.entries(want)) assert.equal(says(key), text, key)
  assert.deepEqual([...new Set(Object.keys(want).map(k => chartBy(k)!.kind))].sort(), [...CHART_KINDS].sort(), 'every kind is in here')
})

test('every one of them can be traded: both sides, no more than its words say, and the stop its candles need', () => {
  for (const s of all.filter(s => s.on === 'SOL')) {
    const { key, words, says } = chartSetup(s)
    const { read } = readySetup(key, s.only ? PAIRS.slice(0, 1) : PAIRS)
    const { strategy, rules, leftOut } = read
    assert.deepEqual([leftOut, read.no ?? null], [[], null], key)
    assert.deepEqual([strategy.entry, strategy.sides, strategy.headline], ['own', ['long', 'short'], says])
    const conds = [...strategy.own!.long!.flat(), ...strategy.own!.short!.flat()]
    assert.ok(conds.length >= 2 && conds.every(c => problemOf(c, { onePair: s.only === true }) == null), key)
    const [stop, target] = CHART_STOPS[s.tf]
    assert.deepEqual([strategy.stopPct, strategy.targetPct], [stop / 100, target / 100], key)
    assert.ok(words.includes(`Stop ${stop}%, take profit ${target}%.`))
    // What it's told and what it isn't: only the entry, the pairs and those two are yours.
    assert.deepEqual(rules.filter(r => r.from === 'you').map(r => r.key), ['entry', 'pairs', 'stop', 'target'], key)
    const where = s.only ? 'Only SOL.' : 'Any pair, SOL first.'
    assert.equal(rules.find(r => r.key === 'pairs')!.text, where)
    assert.equal(strategy.lines!.find(l => l.key === 'said-pairs')!.text, where)
    assert.deepEqual([Boolean(strategy.only), strategy.markets.map(m => m.symbol)], s.only ? [true, ['SOL']] : [false, PAIRS.map(p => p.symbol)], key)
  }
})
