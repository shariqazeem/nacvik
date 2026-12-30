import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aloneOf, CHART_KINDS, CHART_STOPS, chartBy, chartKey, chartOf, chartSetup, onlyIts, signalBy, withoutEach, WITH_KINDS, type ChartKind, type ChartSetup, type With, type WithKind } from '../lib/agent/chartsetup'
import { OWN_MOST, problemOf, type OwnTf } from '../lib/agent/own'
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
/** What can stand beside one, at usual lengths and others. */
const WITH: Record<WithKind, With[]> = {
  ema: [[9], [21], [50], [200], [9, 21], [21, 50], [9, 21, 200]].map(n => ({ kind: 'ema', n })),
  sma: [[20], [100], [50, 200], [7, 25, 99]].map(n => ({ kind: 'sma', n })),
  supertrend: [{ kind: 'supertrend', n: [10], k: 3 }, { kind: 'supertrend', n: [7], k: 2.5 }],
  ichimoku: [{ kind: 'ichimoku', n: [] }],
  vwap: [{ kind: 'vwap', n: [] }],
  macd: [{ kind: 'macd', n: [] }],
  rsi: [{ kind: 'rsi', n: [14] }, { kind: 'rsi', n: [7] }],
  mfi: [{ kind: 'mfi', n: [14] }, { kind: 'mfi', n: [20] }],
  stochastic: [{ kind: 'stochastic', n: [14] }, { kind: 'stochastic', n: [5] }],
  'stoch-rsi': [{ kind: 'stoch-rsi', n: [14] }, { kind: 'stoch-rsi', n: [21] }],
  bollinger: [{ kind: 'bollinger', n: [20] }, { kind: 'bollinger', n: [50] }],
  adx: [{ kind: 'adx', n: [14] }, { kind: 'adx', n: [20] }],
  volume: [{ kind: 'volume', n: [] }],
}
/** Every signal with each of them, then with more and more of them, as long as it can still be traded. */
const lists = [...WITH_KINDS.flatMap(k => WITH[k].map(w => [w])), ...WITH_KINDS.flatMap((_, i) => [2, 3, 4].filter(n => i + n <= WITH_KINDS.length).map(n => WITH_KINDS.slice(i, i + n).map((k, j) => WITH[k][(i + j) % WITH[k].length])))]
const beside = CHART_KINDS.flatMap(kind => [AT[kind][0], ...(kind === 'ema' ? [AT.ema[3], AT.ema[5]] : [])].flatMap(at => (['15m', '1h', '1d'] as const).flatMap(tf => lists.map((w): ChartSetup => ({ kind, ...at, with: w, tf, on: 'SOL' }))))).filter(s => chartBy(chartKey(s)))
/** Each on any pair, and on its own alone. */
const all = [...any, ...beside].flatMap((s): ChartSetup[] => [s, { ...s, only: true }])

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
    assert.ok(said.name.length <= 17 && (said.plus ?? '').length <= 15 && said.says.length <= 62 && key.length <= (s.with ? 100 : 60), `${key}: ${said.name}, ${said.plus}, ${said.says}`)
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

test('with others beside it: one order, never its own kind, no more than it can hold', () => {
  const yes = ['rsi14~ema21x50-1h-SOL', 'rsi14~ema21x50~macd~volume-15m-SOL-only', 'ema9x21~supertrend10x3~vwap-4h-BTC', 'macd~bollinger20-1h-SOL', 'range20~adx14-1d-SOL', 'bollinger20x2~rsi7-1h-SOL', 'ema9x21x200~sma50x200~rsi14~volume-1h-SOL']
  for (const k of yes) assert.equal(setupBy(k)?.key, k)
  const no = ['rsi14~-1h-SOL', '~ema21-1h-SOL', 'rsi14~rsi7-1h-SOL', 'rsi14~macd~ema21-1h-SOL', 'rsi14~ema21~ema50-1h-SOL', 'rsi14~ema50x21-1h-SOL', 'rsi14~range20-1h-SOL', 'rsi14~yesterday-1h-SOL', 'rsi14~atr14-1h-SOL', 'rsi14~vwap-1d-SOL', 'rsi14~bollinger20x2-1h-SOL', 'rsi14~volume20-1h-SOL', 'rsi14+ema21-1h-SOL', 'volume~rsi14-1h-SOL', 'adx14~ema21-1h-SOL', 'ema9x21x200~sma7x25x99~supertrend10x3~vwap~macd-1h-SOL', 'rsi14~ema9x21x200-1h-SOL']
  for (const k of no) assert.equal(setupBy(k), null, k)
  // Its signal alone, on the pair it had; and an alert hears that one only.
  assert.deepEqual(['rsi14~ema21x50~macd-1h-SOL-only', 'rsi14~volume-1h-SOL', 'macd-1h-SOL'].map(k => aloneOf(k as Parameters<typeof aloneOf>[0])), ['rsi14-1h-SOL-only', 'rsi14-1h-SOL', 'macd-1h-SOL'])
  assert.deepEqual([signalBy('rsi14~ema21x50-1h-SOL'), signalBy('rsi14-1h-SOL')?.kind], [null, 'rsi'])
  const at = (k: string) => chartSetup(chartBy(k)!)
  assert.deepEqual([at(yes[0]), at(yes[1]), at(yes[5])].map(s => [s.name, s.plus, s.says]), [
    ['RSI 40/60', 'EMA 21/50', 'RSI 40/60, when EMA 21/50 agrees.'],
    ['RSI 40/60', '3 more', 'RSI 40/60, when the other three agree.'],
    ['Bollinger bounce', 'RSI', 'Bollinger bounce, when RSI agrees.'],
  ])
  const said = {
    'rsi14~ema21x50-1h-SOL-only': 'Buy when RSI crosses above 40 on the 1-hour chart while the 21 EMA is above the 50, and short when it crosses below 60 while the 21 EMA is below the 50. Stop 1.5%, take profit 3%. Only SOL.',
    'ema9x21~vwap~rsi14-15m-SOL': 'Buy when the 9 EMA crosses above the 21 EMA on the 15-minute chart while price is above VWAP and RSI is over 50, and short when it crosses below with both the other way round. Stop 1%, take profit 2%. Any pair, SOL first.',
    'bollinger20x2~rsi14~volume-1h-SOL-only': 'Buy when price closes back above the lower Bollinger band on the 1-hour chart while RSI is under 40, and short when it closes back below the upper one while RSI is over 60. Only while volume is over its average. Stop 1.5%, take profit 3%. Only SOL.',
    'macd~adx14~volume-1h-SOL-only': 'Buy when MACD crosses above its signal line on the 1-hour chart, and short when it crosses below. Only while ADX is over 25 and volume is over its average. Stop 1.5%, take profit 3%. Only SOL.',
    'ema9x21x200~supertrend10x3~rsi14-1h-SOL-only': 'Buy when the 9 EMA crosses above the 21 EMA on the 1-hour chart while price is above the 200 EMA, price is above Supertrend and RSI is over 50, and short when it crosses below while price is below the 200 EMA with the other two the other way round. Stop 1.5%, take profit 3%. Only SOL.',
  }
  // In a dip price isn't over what follows it closely yet; on its way up it is.
  Object.assign(said, {
    'rsi14~bollinger20-1h-SOL-only': 'Buy when RSI crosses above 30 on the 1-hour chart while price is below the middle Bollinger band, and short when it crosses below 70 while price is above the middle Bollinger band. Stop 1.5%, take profit 3%. Only SOL.',
    'macd~bollinger20-1h-SOL-only': 'Buy when MACD crosses above its signal line on the 1-hour chart while price is above the middle Bollinger band, and short when it crosses below while price is below the middle Bollinger band. Stop 1.5%, take profit 3%. Only SOL.',
    'rsi14~vwap~macd-15m-SOL-only': 'Buy when RSI crosses above 30 on the 15-minute chart while price is below VWAP and the MACD histogram is rising, and short when it crosses below 70 with both the other way round. Stop 1%, take profit 2%. Only SOL.',
    'mfi14~adx14-1h-SOL-only': 'Buy when Money flow crosses above 20 on the 1-hour chart, and short when it crosses below 80. Only while ADX is under 25. Stop 1.5%, take profit 3%. Only SOL.',
  })
  for (const [k, words] of Object.entries(said)) assert.equal(at(k).words, words, k)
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

test('what’s left when one comes off the chart', () => {
  assert.deepEqual(withoutEach('rsi14~ema21x50~volume-1h-SOL-only'), [
    { name: 'EMA 21/50', key: 'rsi14~volume-1h-SOL-only' },
    { name: 'volume', key: 'rsi14~ema21x50-1h-SOL-only' },
  ])
  assert.deepEqual(withoutEach('ema9x21~vwap-1h-SOL'), [{ name: 'VWAP', key: 'ema9x21-1h-SOL' }])
  assert.deepEqual(withoutEach('ema9x21-1h-SOL'), [])
  for (const key of ['rsi14~ema21x50~volume-1h-SOL', 'range20~bollinger20~adx14-4h-BTC-only'] as const) for (const x of withoutEach(key)) assert.ok(chartBy(x.key), x.key)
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
  // Beside a signal that goes with a move everything is on its side; beside one that waits for a turn, what shows the trend is, and the rest is where it can be then.
  const with_: Record<string, string> = {
    'ema9x21~vwap~macd~rsi14~volume-1h-SOL': 'Buy when the 9 EMA crosses above the 21 EMA, price is above the day’s VWAP, MACD is over its signal line, RSI is over 50 and volume is over its 20-candle average, on the 1-hour chart. Short when the 9 EMA crosses below the 21 EMA, price is below the day’s VWAP, MACD is under its signal line, RSI is under 50 and volume is over its 20-candle average, on the 1-hour chart.',
    'rsi14~ema21x50-1h-SOL': 'Buy when RSI crosses above 40 and the 21 EMA is above the 50 EMA, on the 1-hour chart. Short when RSI crosses below 60 and the 21 EMA is below the 50 EMA, on the 1-hour chart.',
    'rsi14~ema21-1h-SOL': 'Buy when RSI crosses above 30 and price is below the 21 EMA, on the 1-hour chart. Short when RSI crosses below 70 and price is above the 21 EMA, on the 1-hour chart.',
    'rsi14~ema200-1h-SOL': 'Buy when RSI crosses above 40 and price is above the 200 EMA, on the 1-hour chart. Short when RSI crosses below 60 and price is below the 200 EMA, on the 1-hour chart.',
    'rsi14~ema9x21-1h-SOL': 'Buy when RSI crosses above 30 and the 9 EMA is below the 21 EMA, on the 1-hour chart. Short when RSI crosses below 70 and the 9 EMA is above the 21 EMA, on the 1-hour chart.',
    'stochastic14~ichimoku~macd-1h-SOL': 'Buy when Stochastic crosses above its signal line, Stochastic is under 20, price is above the top of the Ichimoku cloud and the MACD histogram is rising, on the 1-hour chart. Short when Stochastic crosses below its signal line, Stochastic is over 80, price is below the bottom of the Ichimoku cloud and the MACD histogram is falling, on the 1-hour chart.',
    'mfi14~vwap~stoch-rsi14~adx14-1h-SOL': 'Buy when MFI crosses above 20, price is below the day’s VWAP, Stoch RSI is under 20 and ADX is under 25, on the 1-hour chart. Short when MFI crosses below 80, price is above the day’s VWAP, Stoch RSI is over 80 and ADX is under 25, on the 1-hour chart.',
    'range20~bollinger20~adx14-1h-SOL': 'Buy when price crosses above its 20-hour high, price is above the middle Bollinger band and ADX is over 25, on the 1-hour chart. Short when price crosses below its 20-hour low, price is below the middle Bollinger band and ADX is over 25, on the 1-hour chart.',
  }
  for (const [key, text] of Object.entries(with_)) assert.equal(says(key), text, key)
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
    assert.ok(conds.length >= 2 && conds.length <= OWN_MOST && conds.every(c => problemOf(c, { onePair: s.only === true }) == null), key)
    // As many on either side as its parts, so nothing was said twice or fell out.
    assert.deepEqual([strategy.own!.long!.length, strategy.own!.short!.length, strategy.own!.long![0].length], [1, 1, strategy.own!.short![0].length], key)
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
