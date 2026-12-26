import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Candle, Tf } from '../lib/markets/types'

/**
 * A chart's candles (lib/markets/charts.ts): read once for everybody, kept running by the live prices, and read again
 * behind what's shown once a candle has closed. A page of candles is the dearest thing a screen asks of Pacifica, so
 * what's counted here is how often it's asked.
 */

const { chartCandle, chartCandles, chartNow, chartPrices, forgetCharts, hearChart } = await import('../lib/markets/charts')
const { priorityNow } = await import('../lib/markets/pacbudget')

const H = 3_600_000
const TEN = Date.UTC(2026, 11, 24, 10)
const realNow = Date.now
let now = TEN
after(() => {
  Date.now = realNow
})

/** The exchange: hour candles that open at 100 + the hour of the day, up to now. */
let asked: { symbol: string; tf: string; n: number; lane: string | undefined }[] = []
let says: (rows: Candle[]) => Candle[] = r => r
let answers: () => Promise<void> = async () => {}
const hour = (ts: number): Candle => {
  const p = 100 + ((ts / H) % 24)
  return { ts, o: p, h: p + 2, l: p - 2, c: p + 1, v: 5 }
}
const read = async (symbol: string, tf: Tf, n: number) => {
  asked.push({ symbol, tf, n, lane: priorityNow() })
  const last = Math.floor(now / H) * H
  await answers()
  return says(Array.from({ length: n }, (_, i) => hour(last - (n - 1 - i) * H)))
}
const price = (mark: number, symbol = 'SOL') => chartPrices(new Map([[symbol, { mark, at: now }]]))
/** Time passes with a price every 3 seconds, as the stream sends them. */
const pass = (ms: number, mark: number, symbol?: string) => {
  const end = now + ms
  while (now + 3_000 <= end) {
    now += 3_000
    price(mark, symbol)
  }
  now = end
}
const settle = () => new Promise(r => setTimeout(r, 5))
const get = (n = 200, tf: Tf = '1h', symbol = 'SOL') => chartCandles(symbol, tf, n, read)
const last = (rows: Candle[]) => rows[rows.length - 1]

beforeEach(() => {
  forgetCharts()
  asked = []
  says = r => r
  answers = async () => {}
  now = TEN + 20 * 60_000
  Date.now = () => now
})

test('one read serves every length, every screen and everybody', async () => {
  const [a, b, c] = await Promise.all([get(200), get(500), get(160)])
  assert.deepEqual([a.length, b.length, c.length], [200, 500, 160])
  assert.deepEqual(asked, [{ symbol: 'SOL', tf: '1h', n: 500, lane: undefined }])
  for (let i = 0; i < 100; i++) {
    pass(20_000, 111)
    await get(i % 2 ? 200 : 500)
  }
  assert.equal(asked.length, 1, 'thirty-three minutes, a hundred looks, no other read')
  await get(200, '4h')
  await get(200, '1h', 'BTC')
  assert.deepEqual(asked.slice(1).map(x => `${x.symbol} ${x.tf}`), ['SOL 4h', 'BTC 1h'])
})

test('the price moves the candle that is forming, and opens the next one when it’s over', async () => {
  const first = await get()
  assert.deepEqual(last(first), hour(TEN))
  pass(3_000, 115)
  pass(3_000, 104)
  pass(3_000, 109)
  const moved = await get()
  assert.deepEqual(last(moved), { ts: TEN, o: 110, h: 115, l: 104, c: 109, v: 5 })
  assert.deepEqual(last(first), hour(TEN), 'what was handed out stays as it was')
  assert.deepEqual(moved.slice(0, -1), first.slice(0, -1))
  // Past eleven: a new candle opens at the first price, and the one before stays where it closed.
  pass(TEN + H - 1_000 - now, 109)
  pass(3_000, 108)
  pass(3_000, 107)
  const next = await get()
  assert.equal(next.length, 200)
  assert.deepEqual(next.slice(-2), [
    { ts: TEN, o: 110, h: 115, l: 104, c: 109, v: 5 },
    { ts: TEN + H, o: 108, h: 108, l: 107, c: 107, v: 0 },
  ])
  assert.equal(asked.length, 1)
})

test('a closed candle is read again behind what’s shown: once, a moment after it closed, after everyone else’s reads', async () => {
  await get()
  pass(TEN + H + 7_000 - now, 109)
  await get()
  await settle()
  assert.equal(asked.length, 1, 'seven seconds after: Pacifica may still be writing it')
  pass(3_000, 109)
  let go = () => {}
  answers = () => new Promise<void>(r => (go = r))
  const at = [await get(), await get(500), await get()]
  await settle()
  assert.equal(asked.length, 2, 'one read for the three')
  assert.equal(asked[1].lane, 'background')
  assert.equal(at[0][198].c, 109, 'nobody waited for it')
  pass(3_000, 112.5)
  go()
  await settle()
  const now2 = await get()
  assert.deepEqual(now2.slice(-2), [hour(TEN), { ...hour(TEN + H), h: 113, l: 109, c: 112.5 }], 'as Pacifica wrote it, and the one forming at the price now')
  for (let i = 0; i < 20; i++) {
    pass(60_000, 112)
    await get()
  }
  await settle()
  assert.equal(asked.length, 2, 'and not again until the next one closes')
})

test('a closed candle Pacifica doesn’t show yet is asked for every 20 seconds, and a market that stopped once a candle', async () => {
  await get()
  // It leaves out what came after ten.
  says = rows => rows.filter(c => c.ts <= TEN)
  pass(TEN + H + 3_000 - now, 109)
  pass(3_000, 112)
  pass(3_000, 109)
  await get()
  await settle()
  assert.equal(asked.length, 2)
  assert.deepEqual(last(await get()), { ts: TEN + H, o: 109, h: 112, l: 109, c: 109, v: 0 }, 'the one forming stays on the chart meanwhile, with all it did')
  pass(12_000, 109)
  await get()
  await settle()
  assert.equal(asked.length, 2)
  pass(9_000, 109)
  await get()
  await settle()
  assert.equal(asked.length, 3)
  // Minutes later it still doesn't: from then on once an hour is enough.
  for (let i = 0; i < 90; i++) {
    pass(30_000, 109)
    await get()
    await settle()
  }
  assert.ok(asked.length <= 12, `${asked.length} reads in 45 minutes`)
  const n = asked.length
  for (let i = 0; i < 20; i++) {
    pass(30_000, 109)
    await get()
    await settle()
  }
  assert.ok(asked.length - n <= 1)
})

test('after a hole in the prices the candles are read again before they’re shown', async () => {
  await get()
  pass(5 * 60_000, 109)
  now += 40_000
  price(109)
  const rows = await get()
  assert.equal(asked.length, 2, 'what happened in those 40 seconds isn’t known')
  assert.equal(asked[1].lane, undefined, 'somebody is waiting for this one')
  assert.equal(last(rows).c, 109)
  pass(10 * 60_000, 108)
  await get()
  assert.equal(asked.length, 2, 'and then it runs again')
})

test('with no live prices they’re read every 20 seconds for short candles, every minute for the others', async () => {
  await get(200, '15m')
  await get(200, '1h')
  now += 19_000
  await get(200, '15m')
  assert.equal(asked.length, 2)
  now += 2_000
  await get(200, '15m')
  await get(200, '1h')
  assert.equal(asked.length, 3)
  now += 40_000
  await get(200, '1h')
  assert.equal(asked.length, 4)
})

test('Pacifica doesn’t answer: what’s here goes on, stands in for a hole of minutes, and only with nothing at all does it fail', async () => {
  await get()
  const down = async () => {
    throw new Error('Pacifica is busy; read later')
  }
  answers = down
  pass(TEN + H + 9_000 - now, 109)
  assert.equal(last(await get()).ts, TEN + H)
  await settle()
  assert.equal(asked.length, 2)
  pass(6_000, 108)
  assert.equal(last(await get()).c, 108, 'refused: it stays on the prices')
  await settle()
  assert.equal(asked.length, 2, 'and isn’t asked for again at once')
  now += 70_000
  assert.equal(last(await get()).c, 108, 'a minute without prices either: the chart still draws')
  now += 5 * 60_000
  await assert.rejects(get(), /busy/)
  await assert.rejects(get(200, '1h', 'BTC'), /busy/)
  assert.equal(chartNow('BTC', '1h', 200, read), null)
})

test('charts that are due at the same moment are read one after the other', async () => {
  const names = ['SOL', 'BTC', 'ETH', 'HYPE']
  for (const s of names) await get(200, '1h', s)
  const end = TEN + H + 9_000
  while (now < end) {
    now = Math.min(now + 3_000, end)
    chartPrices(new Map(names.map(s => [s, { mark: 109, at: now }])))
  }
  let open = 0
  let most = 0
  answers = async () => {
    most = Math.max(most, ++open)
    await settle()
    open--
  }
  await Promise.all(names.map(s => get(200, '1h', s)))
  await new Promise(r => setTimeout(r, 80))
  assert.deepEqual([asked.length, most], [8, 1])
})

test('a chart nobody has looked at for an hour is let go', async () => {
  await get()
  pass(61 * 60_000, 109)
  assert.equal(chartNow('SOL', '1h', 200, read), null)
})

// ================================================================ Pacifica's own candle of a chart

const word = (x: Candle, symbol = 'SOL', tf: Tf = '1h') => chartCandle(symbol, tf, x)

test('a chart that’s followed shows the exchange’s own candle, and a read of it is never due', async () => {
  await get()
  now += 1_000
  word({ ts: TEN, o: 110, h: 118.5, l: 103.25, c: 111, v: 640 })
  // The price that comes with every market’s is older, and moves nothing while the candle itself comes.
  price(109)
  assert.deepEqual(last(await get()), { ts: TEN, o: 110, h: 118.5, l: 103.25, c: 111, v: 640 })
  for (let k = 0; k < 3; k++) {
    const at = TEN + k * H
    for (let t = now; t < at + H; t += 5_000) {
      now = t
      word({ ts: at, o: 110, h: 119, l: 103, c: 112 + k, v: 700 })
    }
    // Its last word comes after the next one's first, just after the hour.
    now = at + H + 650
    word({ ts: at + H, o: 112 + k, h: 112 + k, l: 112 + k, c: 112 + k, v: 1 })
    word({ ts: at, o: 110, h: 119.5, l: 103, c: 112.5 + k, v: 701 })
    now += 10_000
    word({ ts: at + H, o: 112 + k, h: 113 + k, l: 112 + k, c: 113 + k, v: 3 })
    const rows = await get()
    await settle()
    assert.deepEqual(rows.slice(-2), [
      { ts: at, o: 110, h: 119.5, l: 103, c: 112.5 + k, v: 701 },
      { ts: at + H, o: 112 + k, h: 113 + k, l: 112 + k, c: 113 + k, v: 3 },
    ])
  }
  assert.equal(asked.length, 1)
})

test('without the last word on a candle, it’s read again once it has closed; with a whole one missing, before it’s shown', async () => {
  await get()
  now = TEN + H - 4_000
  word({ ts: TEN, o: 110, h: 118, l: 103, c: 111, v: 640 })
  now = TEN + H + 9_000
  word({ ts: TEN + H, o: 111, h: 112, l: 111, c: 112, v: 2 })
  await get()
  await settle()
  assert.deepEqual(asked.map(x => x.lane), [undefined, 'background'])
  // Two hours nobody heard a word of.
  now = TEN + 3 * H + 60_000
  word({ ts: TEN + 3 * H, o: 111, h: 112, l: 111, c: 112, v: 2 })
  await get()
  assert.equal(asked.length, 3)
  assert.equal(asked[2].lane, undefined, 'whoever looks waits for it')
})

test('when the candles stop coming, the prices move the chart again', async () => {
  await get()
  word({ ts: TEN, o: 110, h: 118, l: 103, c: 111, v: 640 })
  pass(3_000, 90)
  assert.equal(last(await get()).c, 111)
  pass(6_000, 90)
  assert.deepEqual(last(await get()), { ts: TEN, o: 110, h: 118, l: 90, c: 90, v: 640 })
  assert.equal(asked.length, 1)
})

test('whoever listens hears a chart move, from its own candle or from the price, until they stop', async () => {
  await get()
  const heard: Candle[] = []
  const stop = hearChart('SOL', '1h', c => heard.push(c))
  const other: Candle[] = []
  hearChart('SOL', '15m', c => other.push(c))
  price(107)
  word({ ts: TEN, o: 110, h: 118, l: 103, c: 111, v: 640 })
  price(200)
  assert.deepEqual(heard.map(c => [c.c, c.v]), [[107, 5], [111, 640]])
  // A chart nobody has read yet can be listened to as well.
  word({ ts: TEN, o: 1, h: 1, l: 1, c: 1, v: 1 }, 'SOL', '15m')
  assert.equal(other.length, 1)
  stop()
  word({ ts: TEN, o: 110, h: 118, l: 103, c: 112, v: 641 })
  assert.equal(heard.length, 2)
})
