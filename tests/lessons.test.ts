import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countOf, endOf, hoursOf, madeOn, stretches, type Hours } from '../components/screens/learn/hours'
import { daysOf, reached, settle as pulled } from '../components/screens/learn/days'
import { fromAnswers, fromTrades, moneyOf, SAYS, settle, STOP, type Course } from '../components/screens/learn/lessons'
import { markOf, turnedAt } from '../components/screens/learn/turned'
import { inOrder, sorted } from '../components/screens/markets/sort'
import { lossAtStop } from '../lib/live/limits'
import type { Candle, Market } from '../lib/markets/types'
import type { PositionView } from '../lib/views'

/** Learn, How a market moves and Markets: what they count and what they say it would have made (components/screens/learn). */

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 24, 2, 30)
const FEE = 0.0007
/** A day that goes from 0 to `to` in a straight line, with one hour that reaches further. */
const day = (to: number, o: { at?: number; hi?: number; lo?: number } = {}): Hours => {
  const c = Array.from({ length: 24 }, (_, i) => (to * (i + 1)) / 24)
  const hi = c.map((x, i) => Math.max(x, c[i - 1] ?? 0))
  const lo = c.map((x, i) => Math.min(x, c[i - 1] ?? 0))
  if (o.hi != null) hi[o.at ?? 0] = o.hi
  if (o.lo != null) lo[o.at ?? 0] = o.lo
  return { ts: 0, c, hi, lo }
}

test('its last thirty whole days: today isn’t one, and neither is a day with hours missing', () => {
  const [[a], [, b]] = stretches(NOW)
  assert.equal(b, Date.UTC(2026, 11, 24))
  assert.equal(b - a, 30 * DAY)
  const hours: Candle[] = Array.from({ length: 31 * 24 + 2 }, (_, i) => ({ ts: a - DAY + i * HOUR, o: 100, h: 102, l: 99, c: 101, v: 1 }))
  const days = hoursOf(hours, NOW)
  assert.equal(days.length, 30)
  assert.equal(days[0].ts, a)
  assert.ok(Math.abs(days[0].hi[3] - 0.02) < 1e-12 && Math.abs(days[0].lo[3] + 0.01) < 1e-12)
  const holed = hours.filter(c => c.ts < a + DAY + 5 * HOUR || c.ts >= a + 2 * DAY)
  assert.equal(hoursOf(holed, NOW).length, 29)
})

test('a day ends at the first of its ends, and an hour that reaches both ends at the worse one', () => {
  const long = { side: 'long' as const, stop: 0.02, target: 0.04, out: null }
  assert.equal(endOf(day(0.01), long).how, 'day')
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.03 }), long), { h: 5.5, at: -0.02, how: 'stop' })
  assert.deepEqual(endOf(day(0.01, { at: 5, hi: 0.05 }), long), { h: 5.5, at: 0.04, how: 'target' })
  assert.equal(endOf(day(0.01, { at: 5, hi: 0.05, lo: -0.03 }), long).how, 'stop')
  assert.equal(endOf(day(0.01, { at: 5, hi: 0.05 }), { ...long, side: 'short' }).how, 'stop')
  // At 20× it's over before the stop gets its turn; at 3× it isn't.
  assert.equal(endOf(day(0.01, { at: 5, lo: -0.06 }), { side: 'long', stop: 0.05, target: null, out: 0.03 }).how, 'out')
  assert.equal(endOf(day(0.01, { at: 5, lo: -0.06 }), { side: 'long', stop: 0.05, target: null, out: 0.3 }).how, 'stop')
  assert.deepEqual(countOf([day(0.01), day(-0.01, { at: 2, lo: -0.05 })], long), { n: 2, up: 1, stop: 1, target: 0, out: 0 })
})

test('what a day would have made has the fees in, and never loses more than went in', () => {
  const o = { margin: 100, size: 300, fee: FEE }
  assert.ok(Math.abs(madeOn({ h: 24, at: 0.01, how: 'day' }, 'long', o) - (3 - 300 * 2 * FEE)) < 1e-9)
  assert.ok(Math.abs(madeOn({ h: 24, at: 0.01, how: 'day' }, 'short', o) - (-3 - 300 * 2 * FEE)) < 1e-9)
  assert.equal(madeOn({ h: 3, at: -0.02, how: 'stop' }, 'long', o), -lossAtStop(300, 0.02, FEE))
  assert.equal(madeOn({ h: 3, at: -0.32, how: 'out' }, 'long', o), -100)
  assert.equal(madeOn({ h: 24, at: -0.9, how: 'day' }, 'long', o), -100)
})

test('what you put in follows from what a stop may cost, and fits in what you have', () => {
  const c: Course = { side: 'long', stop: 0.02, lev: 3, risk: 0.01, tool: 'level', target: 0.04 }
  assert.equal(moneyOf(c, { sized: false, lev: false, purse: 1000, fee: FEE }).size, 100)
  assert.equal(moneyOf(c, { sized: false, lev: true, purse: 1000, fee: FEE }).size, 300)
  const m = moneyOf(c, { sized: true, lev: true, purse: 1000, fee: FEE })
  assert.ok(m.loses <= 10 && m.loses > 9.7, `${m.loses}`)
  // A small balance with a wide stop and no leverage: never more than there is, its fee kept back.
  const small = moneyOf({ ...c, stop: 0.005, lev: 1, risk: 0.02 }, { sized: true, lev: true, purse: 25, fee: FEE })
  assert.ok(small.margin + small.size * FEE <= 25.0001 && small.margin > 20)
})

test('a lesson knows what you’ve kept, or what your newest trades did', () => {
  assert.deepEqual(fromAnswers({ sides: ['short'], stopPct: 0.025, lev: 3, risk: 0.0075, tool: 'trend' }).had, { sides: 'Short', stop: '2.5% away', lev: '3×', risk: '0.75% at risk', tool: 'Line' })
  const t = (o: Partial<PositionView>) => ({ side: 'long', leverage: 2, margin: 20, entry: 100, stop: null, target: null, context: null, ...o }) as PositionView
  const { had, course } = fromTrades([t({ stop: 98 }), t({ target: 104, stop: 99 })])
  assert.deepEqual(had, { sides: 'Long', stop: '2% away', lev: '2×', risk: '$20 in', exit: '4% away' })
  assert.deepEqual([course.stop, course.target, course.lev], [0.02, 0.04, 2])
  assert.deepEqual(fromTrades([]).had, {})
})

test('it only says what it counted', () => {
  const c: Course = { side: 'long', stop: 0.02, lev: 20, risk: 0.01, tool: 'level', target: 0.04 }
  const o = { symbol: 'SOL', c, money: moneyOf(c, { sized: true, lev: true, purse: 1000, fee: FEE }), purse: 1000, own: false, counts: null, plan: { side: 'long' as const, stop: 0.02, target: 0.04, out: 0.04 }, turned: null, past: false }
  for (const say of Object.values(SAYS)) assert.doesNotMatch(say(o), /undefined|NaN|null|\d+ of \d/)
  assert.match(SAYS.stop({ ...o, counts: { n: 30, up: 14, stop: 17, target: 6, out: 0 } }), /At 2%, 17 of 30 days would have hit it/)
  assert.match(SAYS.lev({ ...o, plan: { ...o.plan, out: 0.01 } }), /closed out before your stop.*keeps 5× at most/)
  assert.equal(settle(0.3, STOP), 0.05)
})

test('the level is on the side your stop is, near enough to go past, and drawn there', () => {
  // It turns at 98 again and again, and goes to 102 in between.
  const h1: Candle[] = Array.from({ length: 140 }, (_, i) => {
    const p = 100 + 2 * Math.sin((i / 20) * Math.PI * 2)
    return { ts: NOW - (140 - i) * HOUR, o: p, h: p + 0.1, l: p - 0.1, c: p, v: 1 }
  })
  const low = turnedAt(h1, 100, 'long')
  const high = turnedAt(h1, 100, 'short')
  assert.ok(low && Math.abs(low.price - 97.9) < 0.3 && low.n >= 2 && low.at.length === low.n, JSON.stringify(low))
  assert.ok(high && Math.abs(high.price - 102.1) < 0.3)
  assert.equal(turnedAt(h1.slice(-10), 100, 'long'), null)
  const zone = markOf(low, 'zone', h1, 'long')
  assert.ok(zone.price < low.price && zone.price2! > low.price)
  const line = markOf(low, 'trend', h1, 'long')
  assert.ok(line.t2! > line.t1! && line.t1! < 1e11)
})

test('how a market moves: the days that are over, and those that went as far as the line', () => {
  const days = daysOf([0, 1, 2].map(i => ({ ts: Date.UTC(2026, 11, 22 + i), o: 100, h: 103, l: 98 + i, c: 101, v: 1 })), NOW)
  assert.equal(days.length, 2)
  assert.deepEqual([reached(days[0], -0.02), reached(days[1], -0.02), reached(days[0], 0.03), reached(days[0], 0.031)], [true, false, true, false])
  assert.deepEqual([pulled(0.0001), pulled(-0.0001), pulled(-0.5), pulled(0.0154)], [0.002, -0.002, -0.12, 0.015])
})

test('markets sort by any column, and what isn’t known comes last', () => {
  const m = (symbol: string, change24h: number | null, volume24h: number) => ({ id: symbol, symbol, change24h, volume24h, price: 1, maxLeverage: 10 }) as unknown as Market
  const list = [m('B', 0.02, 5), m('A', null, 9), m('C', -0.01, 1), m('D', 0.02, 7)]
  const by = (o: Parameters<typeof sorted>[1]) => sorted(list, o).map(x => x.symbol).join('')
  assert.equal(by({ by: 'day', down: true }), 'DBCA')
  assert.equal(by({ by: 'day', down: false }), 'CDBA')
  assert.equal(by({ by: 'volume', down: true }), 'ADBC')
  assert.equal(by({ by: 'name', down: false }), 'ABCD')
})

test('the market you name is the first, whatever the table is sorted by: Enter opens that one', () => {
  const m = (symbol: string, change24h: number, volume24h: number) => ({ id: symbol, symbol, change24h, volume24h, price: 1, maxLeverage: 10 }) as unknown as Market
  // What's found for "eth", the closest first: Ethena's name begins with it.
  const some = [m('ETH', 0.019, 130), m('ETHFI', 0.01, 2), m('ENA', 0.021, 148)]
  const by = (o: Parameters<typeof sorted>[1], typed: string) => inOrder(some, o, typed).map(x => x.symbol)
  assert.deepEqual(by({ by: 'volume', down: true }, 'eth'), ['ETH', 'ETHFI', 'ENA'])
  assert.deepEqual(by({ by: 'day', down: true }, 'eth'), ['ETH', 'ENA', 'ETHFI'])
  assert.deepEqual(by({ by: 'day', down: false }, ' Eth '), ['ETH', 'ETHFI', 'ENA'])
  assert.deepEqual(by({ by: 'day', down: true }, 'et'), ['ENA', 'ETH', 'ETHFI'])
  assert.deepEqual(by({ by: 'volume', down: true }, ''), ['ENA', 'ETH', 'ETHFI'])
})
