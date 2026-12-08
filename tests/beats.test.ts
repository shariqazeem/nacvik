import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillForward, pickTf, type ReplayTrade } from '../lib/client/replay'
import { beatsOf, levelsAt, mineOf, pathOf, simulate } from '../lib/course/beats'
import type { Candle } from '../lib/markets/types'

const H = 3_600_000
const T0 = Date.UTC(2026, 11, 1, 0)
const M5 = 300_000
/** Candles from a list of closes; each opens at the last close and spans ±0.2%. */
const series = (closes: number[], bar = H): Candle[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return { ts: T0 + i * bar, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v: 1 }
  })
const trade = (over: Partial<ReplayTrade>): ReplayTrade => ({
  key: 't1', who: 'you', symbol: 'SOL', marketId: 'pac-SOL', side: 'long', leverage: 3, margin: 10, size: 30,
  entry: 100, exit: 98, stop: 98, target: null, openedAt: (T0 + 30 * H) / 1000, closedAt: (T0 + 33 * H) / 1000,
  pnl: -0.63, reason: 'stop', hi: 101, lo: 98, fees: 0.03, atLevel: false, chased: true, withTrend: true, move1h: 0.025, note: null, ...over,
})

test('one-minute candles for a trade under 25 minutes', () => {
  assert.equal(pickTf(70), '1m')
  assert.equal(pickTf(24 * 60), '1m')
  assert.equal(pickTf(3600), '5m')
})

test('holes in the feed are filled forward from the last close, to the end too', () => {
  const cs = series([100, 101, 102], M5)
  const holed = [cs[0], cs[2]]
  const { candles, filled } = fillForward(holed, '5m', cs[2].ts + 3 * M5)
  // One hole inside, and the two candles that start before the window's end.
  assert.equal(filled, 3)
  assert.deepEqual(candles.map(c => c.ts - T0), [0, M5, 2 * M5, 3 * M5, 4 * M5])
  assert.equal(candles[1].c, 100)
  assert.equal(candles[1].h, 100)
  assert.equal(candles[3].c, 102)
})

test('the path: the page’s readings when they cover the trade, candle closes otherwise', () => {
  const cs = series(Array(40).fill(100))
  const t = trade({})
  const fromCandles = pathOf(t, cs, '1h')
  assert.equal(fromCandles.src, 'From 1-hour mark-price candles')
  assert.equal(fromCandles.pts[0].p, 100)
  assert.equal(fromCandles.pts.at(-1)!.p, 98)
  const open = t.openedAt * 1000
  const samples = Array.from({ length: 40 }, (_, i) => ({ ms: open + 2000 * (i + 1), p: 100 - i * 0.01 }))
  const fromPage = pathOf({ ...t, closedAt: (open + 90_000) / 1000 }, cs, '1h', samples)
  assert.equal(fromPage.src, 'Prices as this page saw them, every 2 s')
  assert.ok(fromPage.pts.length >= 42)
})

test('a limit that never fills says so, and a stop counts before a take profit in the same candle', () => {
  const cs = series([...Array(31).fill(100), 101, 102, 103, 104, 105])
  const t = trade({ side: 'long' })
  const never = simulate({ t, cs, f: '1h', size: 30, entry: { limit: 95, until: T0 + 40 * H }, stop: null, stopPct: 0.02, target: null, close: null })
  assert.equal(never.fill, null)
  const both: Candle[] = [...series(Array(31).fill(100)), { ts: T0 + 31 * H, o: 100, h: 104, l: 96, c: 100, v: 1 }]
  const s = simulate({ t, cs: both, f: '1h', size: 30, entry: { ms: t.openedAt * 1000, p: 100 }, stop: 97, target: 103, close: null })
  assert.equal(s.exit?.how, 'stop')
  assert.equal(s.exit?.p, 97)
})

test('chasing a run with no level behind it: its version is no trade, priced against yours', () => {
  const cs = series([...Array(29).fill(97.5), 100, 100.2, 99.4, 98.6, 98, 97.6, 97.4])
  const t = trade({})
  const b = beatsOf(t, { kind: 'habit', habit: 'chase' }, cs, '1h')
  assert.match(b.setup.line, /^Before you opened: .*a 2\.5% run\.$/)
  assert.equal(b.deciding.line, 'You opened 2.5% into a run. Cost $0.63.')
  assert.equal(b.deciding.ruler?.label, '+2.5% in an hour')
  assert.equal(b.mine?.kind, 'skip')
  assert.equal(b.mine?.say, 'Mine: no trade here. A run, and no level.')
  assert.equal(b.mine?.compare, 'Mine: no trade. $0 instead of −$0.63. No money.')
})

test('chasing with a level behind: it waits for the level, and says when price never came back', () => {
  // A floor at 97.2 that held twice, then a run to 100 that never comes back.
  const cs = series([...Array(29).fill(98.2), 98.4, 100, 100.4, 100.8, 101, 101.3, 101.6])
  cs[8].l = 97.2
  cs[18].l = 97.25
  const lv = levelsAt(cs, 30, 100)
  assert.ok(lv.some(l => l.role === 'support' && Math.abs(l.price - 97.2) < 0.1), JSON.stringify(lv))
  const t = trade({ reason: 'manual', exit: 101.3, stop: 98, pnl: 0.36, closedAt: (T0 + 34 * H) / 1000 })
  const m = mineOf(t, { kind: 'habit', habit: 'chase' }, cs, '1h', lv, 0.025)!
  assert.equal(m.kind, 'level')
  assert.equal(m.say, 'Mine: wait for $97.25, the level.')
  assert.equal(m.compare, 'Price never came back. Mine: no trade, $0.')
})

test('a stop between the entry and the level: its stop sits past the level and survives the test', () => {
  // A floor at 98 that held twice; the long's stop at 99 is hit by a test of 98.3, then price recovers to 103.
  const cs = series([...Array(30).fill(100.6), 100, 99.2, 100, 101.5, 103, 103, 103])
  cs[8].l = 98
  cs[18].l = 98.05
  cs[31].l = 98.3
  const t = trade({ entry: 100, stop: 99, exit: 99, pnl: -0.33, reason: 'stop', atLevel: false, chased: false, move1h: 0, closedAt: (T0 + 31.5 * H) / 1000 })
  const lv = levelsAt(cs, 30, 100)
  const m = mineOf(t, { kind: 'course', basic: 'stop' }, cs, '1h', lv, 0)!
  assert.equal(m.kind, 'stop')
  assert.ok(m.mark.p < 98 && m.mark.p > 97.5, `stop at ${m.mark.p}`)
  assert.ok(m.pnl! > t.pnl, `its ${m.pnl} vs your ${t.pnl}`)
  assert.match(m.compare, /^Mine: stop at \$97\.\d\d, still open here\. \+\$\d\.\d\d instead of −\$0\.33\. No money\.$/)
})

test('a winning trade: when its version does worse, it says so', () => {
  const cs = series([...Array(30).fill(100), 101, 102, 103, 104])
  const t = trade({ leverage: 5, margin: 10, size: 50, exit: 103, stop: 98, pnl: 1.4, reason: 'manual', chased: false, move1h: 0 })
  const m = mineOf(t, { kind: 'course', basic: 'leverage' }, cs, '1h', [], 0)!
  assert.equal(m.kind, 'lev')
  assert.equal(m.compare, 'Mine: 3×. +$0.84 instead of +$1.40. Yours did better.')
  assert.equal(m.worse, true)
})

test('its own trades and calls have no second version', () => {
  const cs = series(Array(40).fill(100))
  assert.equal(mineOf(trade({ who: 'agent' }), { kind: 'course', basic: 'stop' }, cs, '1h', [], 0), null)
  assert.equal(mineOf(trade({ call: true }), { kind: 'course', basic: 'stop' }, cs, '1h', [], 0), null)
})
