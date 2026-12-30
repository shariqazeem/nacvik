import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chartBy } from '../lib/agent/chartsetup'
import { aboutCame } from '../components/screens/trade/line'
import { listed } from '../components/screens/trade/listed'
import { aboutStudy, asIn, heardWords, setupFrom } from '../components/screens/trade/studies'
import type { PriceAlert } from '../lib/alertplace'
import { onWords, type SetupOn, type TypedOn } from '../lib/client/alerts'

/** What the Trade page says of your alerts: beside an indicator, and in the list of all of them. */

const NOW = 1_798_540_000
const plain = (s: string | null | undefined) => s?.replaceAll('\u2060', '').replaceAll('\u00a0', ' ') ?? null
const price = (id: number, symbol: string, kind: PriceAlert['kind'], price: number, o: Partial<PriceAlert> = {}): PriceAlert => ({ id, symbol, kind, price, price2: null, t1: null, t2: null, side: 'down', was: price, at: NOW - 100, until: NOW + 100, ...o })
const signal = (key: string, told: number | null = null, side: SetupOn['side'] = null): SetupOn => ({ key: key as SetupOn['key'], told, side })

test('the list: the market you’re at first, indicators before prices, and prices from high to low', () => {
  const all = {
    setups: [signal('rsi14-4h-BTC'), signal('ema9x21-1h-SOL', NOW - 725, 'long')],
    alerts: [price(1, 'BTC', 'level', 80_000), price(2, 'SOL', 'level', 58.9), price(3, 'SOL', 'zone', 61.2, { side: 'up' }), price(4, 'kBONK', 'level', 0.0019)],
  }
  const rows = listed(all, 'SOL', s => ({ SOL: 60, BTC: 90_000 })[s] ?? null, NOW)
  assert.deepEqual(rows.map(r => [r.symbol, plain(r.words), plain(r.right)]), [
    ['SOL', '9/21 EMA cross, 1h', '12 min ago'],
    ['SOL', 'Zone at 61.20', '+2.00%'],
    ['SOL', 'Level at 58.90', '−1.83%'],
    ['BTC', 'RSI 30/70, 4h', null],
    ['BTC', 'Level at 80,000', '−11.1%'],
    // Its price isn't known yet: nothing is said about how far it is.
    ['kBONK', 'Level at 0.001900', null],
  ])
  assert.deepEqual(rows.map(r => r.href), ['/trade?m=pac-SOL&study=ema9x21-1h-SOL', '/trade?m=pac-SOL&line=61.2', '/trade?m=pac-SOL&line=58.9', '/trade?m=pac-BTC&study=rsi14-4h-BTC', '/trade?m=pac-BTC&line=80000', '/trade?m=pac-kBONK&line=0.0019'])
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
  // Marks are kept as KBONK, the exchange writes kBONK: it's the market you're at.
  assert.equal(listed(all, 'KBONK', () => null, NOW)[0].symbol, 'kBONK')
  assert.deepEqual(listed({ setups: [signal('nonsense-1h-SOL')], alerts: [] }, 'SOL', () => 60, NOW), [])
})

const words = (says: string, pairs: string[], o: Partial<TypedOn> = {}): TypedOn => ({ key: 'typed.1h.0123456789abcdef', told: null, side: null, says, pairs, came: [], ...o })
test('the list: a strategy you typed goes by its own words, and leads to them', () => {
  const row = (a: TypedOn, here = 'SOL') => {
    const [r] = listed({ setups: [signal('rsi14-4h-BTC'), a], alerts: [] }, here, () => 60, NOW).filter(x => x.id === a.key)
    return [r.symbol, plain(r.words), plain(r.right), r.href]
  }
  const long = 'Buy when the 9 EMA crosses above the 21 EMA on the 1-hour chart while RSI is over 50.'
  assert.deepEqual(row(words(long, ['SOL'])), ['SOL', 'Buy when the 9 EMA crosses above…', null, '/agent/words?again=typed.1h.0123456789abcdef'])
  assert.deepEqual(row(words('Buy new highs.', ['SOL', 'BTC', 'ETH'], { told: NOW - 200, side: 'long', came: [{ on: 'BTC', at: NOW - 200, side: 'long' }] })), ['3 pairs', 'Buy new highs', '3 min ago', '/agent/words?again=typed.1h.0123456789abcdef'])
  assert.equal(row(words('Buy when it goes over the line, with volume over its average.', ['SOL']))[1], 'Buy when it goes over the line…', 'and no comma at its end')
  assert.equal(row(words('', ['SOL'], { key: 'typed.1d.0123456789abcdef' }))[1], 'Your words, 1D')
  // On the market you're at it comes first, like everything there; one on several stands behind them.
  const order = (here: string) => listed({ setups: [words('One.', ['SOL', 'BTC']), signal('rsi14-4h-BTC'), words('Two.', ['SOL'], { key: 'typed.1h.fedcba9876543210' })], alerts: [] }, here, () => 60, NOW).map(r => r.symbol)
  assert.deepEqual([order('SOL'), order('BTC')], [['SOL', '2 pairs', 'BTC'], ['BTC', '2 pairs', 'SOL']])
})

test('beside the ring: what a notice of one brought you to the chart for', () => {
  // BTC came up since: SOL's own time and side still stand on SOL's chart.
  const a = words('Buy new highs.', ['SOL', 'BTC', 'kBONK'], {
    told: NOW - 20,
    side: 'short',
    came: [
      { on: 'BTC', at: NOW - 20, side: 'short' },
      { on: 'SOL', at: NOW - 190, side: 'long' },
      { on: 'kBONK', at: NOW - 7_300, side: 'long' },
    ],
  })
  assert.deepEqual(aboutCame(a, 'SOL', NOW), { title: 'Your setup came up', why: 'Going long by your rules, 3 min ago', href: '/agent/words?again=typed.1h.0123456789abcdef' })
  assert.equal(aboutCame(a, 'BTC', NOW)!.why, 'Going short by your rules, just now')
  assert.equal(aboutCame(a, 'KBONK', NOW)!.why, 'Going long by your rules, 2 h ago')
  // Nothing to say about a market it hasn't come up on, or once the alert is over.
  assert.deepEqual([aboutCame(a, 'ETH', NOW), aboutCame(null, 'SOL', NOW)], [null, null])
})

test('the page finds the alert on your words, however they were read since, and nobody else’s', () => {
  const [mine, other] = [words('Buy new highs.', ['SOL']), words('Sell new lows.', ['BTC'], { key: 'typed.1h.76543210abcdef01' })]
  const all = { setups: [{ key: 'rsi14-1h-SOL' as const, told: null, side: null }, other, mine] }
  assert.equal(onWords(all, 'typed.1h.0123456789abcdef'), mine)
  assert.equal(onWords(all, 'typed.1h.01234567ffffffff'), mine)
  for (const key of ['typed.15m.0123456789abcdef', 'typed.1h.0123456689abcdef', null, undefined] as const) assert.equal(onWords(all, key), null, String(key))
})

test('the list: a line of yours stands where it is by now', () => {
  const line = price(5, 'SOL', 'trend', 50, { price2: 55, t1: NOW - 7_200, t2: NOW - 3_600 })
  const [row] = listed({ setups: [], alerts: [line] }, 'SOL', () => 60, NOW)
  assert.deepEqual([plain(row.words), row.right, row.href], ['Line at 60.00', '0.00%', '/trade?m=pac-SOL&line=60'])
  // Fallen out of the prices there are, it still can be opened and taken back.
  const fallen = price(6, 'SOL', 'trend', 50, { price2: 1, t1: NOW - 7_200, t2: NOW - 3_600 })
  const [gone] = listed({ setups: [], alerts: [fallen] }, 'SOL', () => 60, NOW)
  assert.deepEqual([gone.words, gone.right, gone.href], ['Line', null, '/trade?m=pac-SOL&line=50'])
})

test('beside an indicator: what you’ll hear of, or when it last came up', () => {
  const words = (key: string, tf: Parameters<typeof heardWords>[1], told: number | null = null, side: SetupOn['side'] = null) => plain(heardWords(signal(key, told, side), tf, NOW))
  assert.equal(words('ema9x21-1h-SOL', '1h'), 'You’ll hear when the 9 crosses the 21')
  assert.equal(words('ema21-15m-SOL', '5m'), 'You’ll hear when SOL closes above or below the 21 EMA, on the 15-minute chart')
  assert.equal(words('ema9x21x200-1d-SOL', '1d'), 'You’ll hear when the 9 crosses above the 21 over the 200, or below it under the 200')
  assert.equal(words('ema9x21-1h-SOL', '1h', NOW - 725, 'long'), 'The 9 EMA crossed above the 21, 12 min ago')
  assert.equal(words('vwap-1h-SOL', '1h', NOW - 7_300, 'short'), 'SOL closed below the day’s VWAP, 2 h ago')
  assert.equal(words('rsi14-1h-SOL', '1h', NOW - 30, 'long'), 'RSI came back above 30, just now')
  assert.equal(words('nonsense', '1h'), null)
  const list = [{ id: 's1', kind: 'ema' as const, n: 9 }, { id: 's2', kind: 'ema' as const, n: 21 }]
  assert.equal(aboutStudy(list, 'ema').why, 'The average price of the last candles. The newest ones count most.')
  assert.equal(aboutStudy(list, 'ema', 'You’ll hear').why, 'You’ll hear')
})

test('opened from a notice, the chart has that indicator as it was asked for, and keeps the others', () => {
  const had = [{ id: 's1', kind: 'ema' as const, n: 50 }, { id: 's2', kind: 'macd' as const }, { id: 's3', kind: 'ema' as const, n: 200 }]
  for (const key of ['ema9x21-4h-SOL', 'bollinger50x2.5-1h-SOL', 'macd-1h-SOL', 'yesterday-15m-SOL', 'sma20x50x200-1d-BTC', 'supertrend7x2-1h-SOL']) {
    const s = chartBy(key)!
    const now = asIn(had, s)
    // It's the very setup the alert is on: its link says "Cancel alert", and not "Alert me".
    assert.equal(setupFrom(now, s.kind, s.tf, s.on, true), key)
    assert.equal(new Set(now.map(x => x.id)).size, now.length)
    for (const x of had) if (x.kind !== s.kind) assert.ok(now.includes(x), `${key} keeps the ${x.kind}`)
  }
  // Of four averages the two fastest cross on the side of the slowest: the one between has no part in it, and stays.
  const four = [9, 21, 50, 200].map((n, i) => ({ id: `s${i + 1}`, kind: 'ema' as const, n }))
  assert.equal(asIn(four, chartBy('ema9x21x200-4h-SOL')!), four)
  assert.deepEqual(['ema9x21-4h-SOL', 'ema9x21x50-4h-SOL'].map(key => asIn(four, chartBy(key)!).map(x => x.n)), [[9, 21], [9, 21, 50]])
})
