import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FIRST_ACCOUNT } from '../lib/course/first'
import { FIRST_SPEED, FirstRun, paceOf, type FirstCandles, type FirstMarket } from '../lib/course/firstrun'
import { FIRST_KEPT } from '../lib/course/kept'
import { hoursOf } from '../lib/markets/history'
import type { Candle } from '../lib/markets/types'

/**
 * A visitor's first minute as the page runs it: one clock for every market, standing still while they decide; a trade
 * that ends where its lines were touched whatever the frame rate; trades that are kept; and a day that ends.
 */

const M5 = 300_000
const M15 = 900_000
const H1 = 3_600_000
const T0 = Date.UTC(2026, 11, 21, 0, 0)
const SOL: FirstMarket = { id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }
const BTC: FirstMarket = { id: 'pac-BTC', symbol: 'BTC', maxLeverage: 50 }

/** A walk that doesn't change from run to run. */
function walk(seed: number, n: number, start: number, vol: number): number[] {
  let a = seed
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out = [start]
  while (out.length < n) out.push(out[out.length - 1] * (1 + (rnd() - 0.5) * vol))
  return out
}
const bars = (closes: number[], step: number): Candle[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return { ts: T0 + i * step, o, h: Math.max(o, c) * 1.0005, l: Math.min(o, c) * 0.9995, c, v: 1 }
  })
/** Four days of five-minute candles, with the quarter hours and hours made from the same prices. */
function prices(seed: number, start = 100, vol = 0.004): FirstCandles {
  const m5 = bars(walk(seed, 4 * 288, start, vol), M5)
  const m15: Candle[] = []
  for (let i = 0; i < m5.length; i += 3) {
    const three = m5.slice(i, i + 3)
    m15.push({ ts: three[0].ts, o: three[0].o, h: Math.max(...three.map(c => c.h)), l: Math.min(...three.map(c => c.l)), c: three[2].c, v: 3 })
  }
  return { m5: m5.slice(-500), m15, h1: hoursOf(m15) }
}
const END = T0 + 4 * 86_400_000
const run = (candles = prices(1)) => {
  const r = new FirstRun()
  assert.equal(r.load(SOL, candles), true)
  return r
}
/** Opens one with lines this far away. */
const go = (r: FirstRun, side: 'long' | 'short', away: number, far = away * 2) => {
  const p = r.now.price!
  const s = side === 'long' ? 1 : -1
  return r.open({ side, margin: 100, lev: 3, stop: p * (1 - s * away), target: p * (1 + s * far) })
}
const until = (r: FirstRun, ok: () => boolean, ms = 16) => {
  for (let i = 0; i < 40_000 && !ok(); i++) r.step(ms)
  assert.ok(ok(), 'it never happened')
}

test('it starts a day before now and stands still until a trade opens', () => {
  const r = run()
  assert.equal(r.now.clock, END - 86_400_000)
  assert.equal(r.now.market?.symbol, 'SOL')
  assert.ok(r.now.price! > 0 && !r.now.over && r.now.trade == null)
  assert.equal(r.now.balance, FIRST_ACCOUNT)
  for (let i = 0; i < 100; i++) r.step(16)
  assert.equal(r.now.clock, END - 86_400_000, 'no clock runs while you decide')
  assert.equal(go(r, 'long', 0.05), null)
  r.step(16)
  assert.equal(r.now.clock, END - 86_400_000 + 16 * 900, 'it starts slow')
  // A tab left in the background doesn't jump through hours at once.
  r.step(60_000, 900)
  assert.equal(r.now.clock, END - 86_400_000 + 116 * 900)
})

test('too few prices make no day, and nothing opens without them', () => {
  const r = new FirstRun()
  assert.equal(r.load(SOL, { m5: [], m15: [], h1: [] }), false)
  assert.equal(r.now.market, null)
  assert.match(String(r.open({ side: 'long', margin: 100, lev: 3, stop: 1, target: 2 })), /loading/)
  r.step(16)
  r.close()
  r.again()
  assert.equal(r.now.trades.length, 0)
})

test('a trade ends at the same price however fast the screen draws', () => {
  for (const seed of [2, 3, 5, 8, 13, 21]) {
    for (const side of ['long', 'short'] as const) {
      const ends = [4, 16, 33, 100].map(ms => {
        const r = run(prices(seed))
        assert.equal(go(r, side, 0.008), null)
        until(r, () => r.now.trades.length === 1, ms)
        const t = r.now.trades[0]
        return [t.how, t.exit, t.pnl]
      })
      for (const e of ends) assert.deepEqual(e, ends[0], `seed ${seed}, ${side}`)
    }
  }
})

test('the day hurries when nothing is near and slows as price comes to a line', () => {
  const t = { entry: 100, stop: 98, target: 104 }
  assert.equal(paceOf(t, 100, 0), FIRST_SPEED)
  assert.equal(paceOf(t, 100, 5_000), FIRST_SPEED * 4)
  assert.equal(paceOf(t, 98.1, 5_000), FIRST_SPEED)
  assert.equal(paceOf(t, 103.7, 5_000), FIRST_SPEED)
  assert.equal(paceOf(t, 100, 60_000), FIRST_SPEED * 10)
  assert.ok(paceOf({ ...t, target: null as never }, 100, 5_000) === FIRST_SPEED * 4)
  // Whatever the day, you see how it ended within half a minute.
  for (const seed of [2, 3, 5, 8, 13, 21, 34]) {
    const r = run(prices(seed))
    go(r, seed % 2 ? 'long' : 'short', 0.015)
    let ms = 0
    while (r.now.trades.length === 0) r.step(16), (ms += 16)
    assert.ok(ms < 30_000, `${ms} ms on seed ${seed}`)
  }
})

test('a closed trade is kept, counted into the practice money, and the next one starts where it ended', () => {
  const r = run(prices(4))
  assert.equal(go(r, 'long', 0.01), null)
  assert.match(String(go(r, 'long', 0.01)), /One trade at a time/)
  until(r, () => r.now.trades.length === 1)
  const first = r.now.trades[0]
  assert.equal(r.now.trade, null)
  assert.equal(r.now.pnl, null)
  assert.equal(r.now.balance, Math.round((FIRST_ACCOUNT + first.pnl!) * 100) / 100)
  assert.equal(r.now.clock, first.closedAt)
  assert.equal(go(r, 'short', 0.05), null)
  assert.equal(r.now.trade!.at, first.closedAt)
  for (let i = 0; i < 20; i++) r.step(16)
  const pnl = r.now.pnl!
  r.close()
  assert.equal(r.now.trades[1].how, 'hand')
  assert.ok(Math.abs(r.now.trades[1].pnl! - pnl) <= 0.005 + 1e-9, 'what it showed is what you get, to the cent')
})

test('another chart shows the same moment, and your trade goes on without it', () => {
  const r = run(prices(6))
  assert.equal(go(r, 'long', 0.03), null)
  for (let i = 0; i < 50; i++) r.step(16)
  // Its prices aren't here yet: SOL stays on screen until they are.
  r.show('BTC')
  assert.equal(r.now.market?.symbol, 'SOL')
  const { clock, mark } = r.now
  r.load(BTC, prices(7, 90_000))
  assert.equal(r.now.market?.symbol, 'BTC')
  assert.equal(r.now.clock, clock)
  assert.equal(r.now.mark, mark, 'the trade keeps its own price')
  assert.ok(r.now.price! > 50_000)
  r.step(16)
  assert.ok(r.now.mark! < 1000 && r.now.price! > 50_000)
  until(r, () => r.now.trades.length === 1)
  assert.equal(r.now.trades[0].symbol, 'SOL')
  assert.equal(r.now.market?.symbol, 'BTC')
  // The next is on the chart you're looking at.
  if (!r.now.over) {
    assert.equal(go(r, 'long', 0.02), null)
    assert.equal(r.now.trade!.symbol, 'BTC')
    assert.ok(r.now.trade!.entry > 50_000)
  }
})

test('the day ends: an open trade closes at the last price, and it can start over with your trades kept', () => {
  const r = run(prices(9, 100, 0.0004))
  assert.equal(go(r, 'long', 0.3, 0.6), null)
  until(r, () => r.now.trades.length === 1, 100)
  const t = r.now.trades[0]
  assert.equal(t.how, 'now')
  assert.equal(t.closedAt, END)
  assert.equal(r.now.over, true)
  assert.match(String(go(r, 'long', 0.01)), /whole day/)
  r.again()
  assert.equal(r.now.over, false)
  assert.equal(r.now.clock, END - 86_400_000)
  assert.equal(r.now.trades.length, 1)
  assert.equal(go(r, 'long', 0.01), null)
})

test('its practice shows only what had happened by the clock, on the rest of the same day', () => {
  let seen = 0
  for (const seed of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
    const r = run(prices(seed, 100, 0.012))
    assert.equal(go(r, 'long', 0.01), null)
    until(r, () => r.now.trades.length === 1)
    const from = r.now.clock
    assert.equal(r.now.its.length, 0)
    // The clock stands still again until you ask to watch.
    r.step(100)
    assert.equal(r.now.clock, from)
    r.run(true)
    while (r.now.clock < END) {
      r.step(100)
      for (const t of r.now.its) {
        assert.ok(t.at * 1000 >= from - M15 && t.at * 1000 <= r.now.clock, 'nothing from before your trade or after the clock')
        assert.ok(t.exitAt == null || t.exitAt * 1000 <= r.now.clock, 'no ending that hasn’t come')
        assert.equal(t.exitAt == null, t.pnl == null)
      }
    }
    seen += r.now.its.length
  }
  assert.ok(seen >= 3, `it should trade on some of these days: ${seen}`)
})

test('trades made earlier come back, and the day goes on from the last one if it is still the same day', () => {
  const r = run(prices(4))
  go(r, 'long', 0.01)
  until(r, () => r.now.trades.length === 1)
  const [t] = r.now.trades
  const same = new FirstRun()
  same.load(SOL, prices(4), [t])
  assert.equal(same.now.clock, t.closedAt)
  assert.deepEqual(same.now.trades, [t])
  assert.equal(same.now.balance, r.now.balance)
  // A week later it's a new day: your trades stay, the clock starts over.
  const later = prices(4)
  const shift = (cs: Candle[]) => cs.map(c => ({ ...c, ts: c.ts + 7 * 86_400_000 }))
  const next = new FirstRun()
  next.load(SOL, { m5: shift(later.m5), m15: shift(later.m15), h1: shift(later.h1) }, [t])
  assert.equal(next.now.clock, END + 6 * 86_400_000)
  assert.equal(next.now.trades.length, 1)
  // Only so many are kept.
  const many = new FirstRun()
  many.load(SOL, prices(4), Array.from({ length: 50 }, () => t))
  assert.equal(many.now.trades.length, FIRST_KEPT)
})

test('it tells the page at once when something happens, and about ten times a second while the clock runs', () => {
  const r = run(prices(5))
  let told = 0
  const stop = r.subscribe(() => told++)
  go(r, 'long', 0.2)
  assert.equal(told, 1)
  const before = r.now
  for (let i = 0; i < 60; i++) r.step(16.7)
  assert.ok(told >= 9 && told <= 12, `${told} in a second`)
  assert.notEqual(r.now, before)
  told = 0
  r.move('stop', r.now.mark! * 0.9)
  assert.equal(told, 1)
  r.close()
  assert.equal(told, 2)
  stop()
  r.again()
  assert.equal(told, 2)
})

test('the hours an agent reads there are the ones that had closed by then', () => {
  const r = run(prices(3))
  const h = r.hours()
  assert.equal(h[h.length - 1].ts, END - 86_400_000 - H1)
  const { closed, forming } = r.chart(prices(3).m15, '15m')
  assert.equal(closed, 3 * 96)
  assert.ok(forming == null || forming.ts === END - 86_400_000)
})

test('the day can be looked at from its end back to its start, and a trade still opens where the day stands', () => {
  const candles = prices(8)
  const r = run(candles)
  assert.deepEqual(r.span, { from: END - 86_400_000, to: END })
  assert.equal(new FirstRun().span, null)
  const start = r.now.clock
  const price = r.now.price!
  let told = 0
  r.subscribe(() => told++)
  // The newest price first, then back, a frame at a time.
  r.stand(END)
  assert.equal(r.now.clock, END)
  assert.equal(r.now.price, candles.m5[candles.m5.length - 1].c)
  assert.equal(r.now.over, false, 'looking at the end of the day doesn’t end it')
  assert.equal(r.chart(candles.m15, '15m').closed, candles.m15.length)
  for (let i = 0; i <= 240; i++) {
    const at = END - (86_400_000 * i) / 240
    r.stand(at)
    assert.equal(r.now.clock, at)
    const { closed, forming } = r.chart(candles.m15, '15m')
    assert.ok(candles.m15[closed - 1].ts + M15 <= at && (forming == null || forming.ts <= at), 'nothing from after that moment')
  }
  assert.ok(told >= 24 && told <= 27, `the words are told about once an hour of the day: ${told}`)
  // No clock runs meanwhile, and nobody picks the moment: the trade opens where the day stands.
  r.stand(END - 3_600_000)
  r.run(true)
  r.step(16)
  assert.equal(r.now.clock, END - 3_600_000)
  r.run(false)
  assert.equal(go(r, 'long', 0.02), null)
  assert.equal(r.now.trade!.at, start)
  assert.equal(r.now.trade!.entry, price)
  // With one open there's nothing to look at but the clock.
  r.stand(END)
  assert.equal(r.now.clock, start)
  r.close()
  const after = r.now.clock
  r.stand(END - 7_200_000)
  r.stand(null)
  assert.equal(r.now.clock, after)
  r.stand(-5)
  assert.equal(r.now.clock, END - 86_400_000)
  r.again()
  assert.equal(r.now.clock, END - 86_400_000)
  assert.equal(go(r, 'short', 0.02), null)
})
