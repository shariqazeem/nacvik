import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'
import type { Strategy } from '../lib/agent/learn'
import type { Own, OwnCond } from '../lib/agent/own'

/**
 * A strategy that found no trade says which part of it held it back: it's run again without each, and the one that would
 * have found the most is named in the words it was given in, with how near it came.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-without-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { heldBack, partsOf, nearest } = await import('../lib/agent/without')
const { pastRun } = await import('../lib/agent/backtest')

const M15 = 900_000
const end = Date.UTC(2026, 11, 28)
/** 38 days at $99 but for three hours at $101 each night from 02:00 UTC: price goes above $100 once a day. */
const m15: Candle[] = Array.from({ length: 38 * 96 }, (_, i) => {
  const ts = end - (38 * 96 - i) * M15
  const h = new Date(ts).getUTCHours()
  const p = h >= 2 && h < 5 ? 101 : 99
  return { ts, o: p, h: p + 0.05, l: p - 0.05, c: p, v: 100 }
})
const h1: Candle[] = Array.from({ length: 38 * 24 }, (_, k) => {
  const q = m15.slice(k * 4, k * 4 + 4)
  return { ts: q[0].ts, o: q[0].o, h: Math.max(...q.map(c => c.h)), l: Math.min(...q.map(c => c.l)), c: q[3].c, v: 400 }
})
const markets = [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }]
const num = (n: number) => ({ of: 'number' as const, tf: '15m' as const, n })
const price = (is: OwnCond['is'], n: number): OwnCond => ({ a: { of: 'close', tf: '15m' }, is, b: num(n) })
const s = (own: Own, more: Partial<Strategy> = {}) =>
  ({ markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'own', maxMove1h: 1, leverage: 3, marginPct: 0.1, stopPct: 0.01, targetPct: 0.04, cooldownMin: 0, maxPerDay: 6, rules: [], own, ...more }) as unknown as Strategy
const o = (own: Own, more: Partial<Strategy> = {}) => ({ s: s(own, more), markets, to: end, days: 30, marginUsd: 25, leverage: 3 })
const up = price('crosses-above', 100)

test('the test finds the crossing once a night', () => {
  const r = pastRun(o({ long: [[up]] }))
  assert.ok(r.trades >= 28 && r.trades <= 30, String(r.trades))
})

test('a condition that never came true is named, with how near it came', async () => {
  const x = o({ long: [[up, price('below', 50)]] })
  assert.equal(pastRun(x).trades, 0)
  const n = pastRun(o({ long: [[up]] }))
  assert.equal(await heldBack(x), `Without “price is below $50” it would have found ${n.trades + n.open}. Price went no lower than $99 there.`)
})

test('one that came true at times, but never with the rest, says that', async () => {
  // It goes above $100 as the 02:00 candle opens; above $100.5 and under $99.5 are never true at once.
  const said = await heldBack(o({ long: [[up, price('below', 99.5)]] }))
  assert.match(said!, /^Without “price is below \$99\.5” it would have found \d+\. It was true at times, but never together with the rest\.$/)
  // Alone there is no rest, and one that has to hold for a while may have been there without staying.
  assert.equal(nearest(price('above', 100), o({}), true), null)
  assert.equal(nearest({ ...price('above', 100), run: 20 }, o({})), null)
})

test('a cross that had to come first isn’t what it goes in on', async () => {
  const first: OwnCond = { ...up, last: 5, first: true, event: 1 }
  const x = o({ long: [[first, price('crosses-below', 50)]] })
  assert.deepEqual(partsOf(x.s).map(p => [p.words, p.signal]), [['“price crossed above $100 at most 5 candles before”', false], ['“price crosses below $50”', true]])
  // And what was so lately is measured by itself: price never got there.
  assert.match((await heldBack(o({ long: [[up, { ...price('below', 50), last: 5, event: 1 }]] })))!, /^Without “price was below \$50 within the last 5 candles” it would have found \d+\. Price went no lower than \$99 there\.$/)
})

test('the hours and the days you gave', async () => {
  const n = pastRun(o({ long: [[up]] }))
  assert.equal(await heldBack(o({ long: [[up]], hours: [[13, 18]] })), `Without “only between 13:00 and 18:00 UTC” it would have found ${n.trades + n.open}.`)
  // Each of them leaves the other in: with both in the way, neither is to blame alone.
  assert.equal(await heldBack(o({ long: [[up, price('below', 50)]], hours: [[13, 18]] })), null)
})

test('one condition alone says how near it came, and nothing where that says nothing', async () => {
  assert.equal(await heldBack(o({ long: [[price('crosses-above', 120)]] })), 'Price went no higher than $101 there.')
  assert.equal(await heldBack(o({ long: [[price('below', 80)]] })), 'Price went no lower than $99 there.')
  assert.equal(nearest({ a: { of: 'ema', tf: '1h', n: 9 }, is: 'crosses-above', b: { of: 'ema', tf: '1h', n: 21 } }, o({})), null)
  assert.equal(nearest(price('below', 80), { ...o({}), markets: [...markets, ...markets] }), null, 'a price on two pairs is two prices')
})

test('the signal is only named when nothing beside it is to blame', async () => {
  // Never above $200, and the rest is true all along: going in on the rest alone would have found one.
  const x = o({ long: [[price('crosses-above', 200), price('below', 100)]] })
  const said = await heldBack(x)
  assert.match(said!, /^Without “price crosses above \$200” it would have found (one|\d+)\. Price went no higher than \$101 there\.$/)
})

test('both ways round it is one part, in both its words', () => {
  const own: Own = { long: [[up, price('below', 50)]], short: [[price('crosses-below', 100), price('above', 150)]] }
  const parts = partsOf(s(own, { sides: ['long', 'short'], withTrendOnly: true } as Partial<Strategy>))
  assert.deepEqual(parts.map(p => p.words), ['“price crosses above $100” and “price crosses below $100”', '“price is below $50” and “price is above $150”', '“only with the 1-hour trend”'])
  assert.deepEqual([parts[1].s.own!.long![0].length, parts[1].s.own!.short![0].length], [1, 1])
  assert.equal(parts[2].s.withTrendOnly, false)
})

test('beside another way in, the last condition can go too', () => {
  const parts = partsOf(s({ also: true, long: [[price('below', 50)]] }, { entry: 'breakout' } as Partial<Strategy>))
  assert.deepEqual(parts.map(p => [p.words, p.s.own!.long]), [['“price is below $50”', undefined]])
  assert.deepEqual(partsOf(s({ long: [[up]] })), [])
})
