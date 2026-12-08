import { test } from 'node:test'
import assert from 'node:assert/strict'
import { breakEven, heldWords, MIN_POINTS, runbackOf } from '../lib/client/runback'
import { keepSample, samplesBetween } from '../lib/client/samples'
import { readyOf } from '../lib/agent/ready'
import type { Gates } from '../lib/agent/gates'

const fmt = (p: number) => p.toFixed(2)
const T0 = 1_800_000_000_000
/** Readings every two seconds from T0 (ms), one price each. */
const every2s = (prices: number[], from = T0) => prices.map((p, i) => ({ t: from + (i + 1) * 2000, p }))

test('a trade with fewer readings than a path needs says so, and draws only In and Out', () => {
  const samples = every2s([100, 100.1, 100.05])
  const r = runbackOf({ side: 'long', entry: 100, exit: 100.1, openedAt: T0, closedAt: T0 + 70_000, how: 'hand', samples, fmt })
  assert.equal(r.short, true)
  assert.deepEqual(r.path, [])
  assert.deepEqual(r.notes.map(n => n.kind), ['in', 'out'])
  assert.equal(r.line, '70 seconds. Too short to show a path.')
  assert.ok(samples.length < MIN_POINTS)
})

test('the worst point is read off the path: the lowest price for a long, held and closed by hand', () => {
  const prices = [100, 99.8, 99.6, 99.5, 99.7, 99.8, 99.9, 99.95, 99.9, 99.9, 99.92]
  const r = runbackOf({ side: 'long', entry: 100, exit: 99.9, openedAt: T0, closedAt: T0 + 24_000, how: 'hand', samples: every2s(prices), fmt })
  assert.equal(r.short, false)
  const worst = r.notes.find(n => n.kind === 'worst')!
  assert.equal(worst.p, 99.5)
  assert.equal(worst.text, '−0.5%, you held')
  assert.equal(r.line, 'It went 0.5% against you, you held, and you closed it 0.1% down.')
  assert.equal(r.path[0].p, 100)
  assert.equal(r.path[r.path.length - 1].p, 99.9)
})

test('for a short, the worst point is the highest price, and a stop says it closed the trade', () => {
  const prices = [100, 100.2, 100.4, 100.6, 100.8, 101, 101.2, 101.4, 101.6, 101.8, 101.9]
  const r = runbackOf({ side: 'short', entry: 100, exit: 102, openedAt: T0, closedAt: T0 + 24_000, how: 'stop', samples: every2s(prices), fmt })
  const worst = r.notes.find(n => n.kind === 'worst')!
  assert.equal(worst.p, 102)
  assert.equal(r.line, 'It went 2% against you and your stop closed it.')
  assert.equal(r.notes[r.notes.length - 1].text, 'Out 102.00, at your stop')
})

test('a trade that never went against you says so, with no worst note', () => {
  const prices = [100.1, 100.2, 100.3, 100.4, 100.5, 100.6, 100.7, 100.8, 100.9, 101, 101.1]
  const r = runbackOf({ side: 'long', entry: 100, exit: 101.2, openedAt: T0, closedAt: T0 + 24_000, how: 'target', samples: every2s(prices), fmt })
  assert.equal(r.notes.some(n => n.kind === 'worst'), false)
  assert.equal(r.line, 'It never went against you. Out 1.2% up, at your take profit.')
})

test('readings from before the entry are context, never part of the path', () => {
  const before = [{ t: T0 - 30_000, p: 98 }, { t: T0 - 10_000, p: 99 }]
  const inside = every2s([100, 100, 100, 100, 100, 100, 100, 100, 100, 100])
  const r = runbackOf({ side: 'long', entry: 100, exit: 100, openedAt: T0, closedAt: T0 + 22_000, how: 'hand', samples: [...before, ...inside], fmt })
  assert.deepEqual(r.before.map(s => s.p), [98, 99])
  assert.equal(r.path.some(s => s.p < 100), false)
  assert.equal(r.line, 'Price barely moved in 22 seconds. Out by hand.')
})

test('held time and the move a trade needed before it made anything, in words', () => {
  assert.equal(heldWords(1000), '1 second')
  assert.equal(heldWords(95_000), '2 minutes')
  assert.equal(heldWords(3 * 3_600_000), '3 hours')
  assert.equal(breakEven({ side: 'long', symbol: 'SOL', size: 10.32, fees: 0.008 }).line, 'SOL had to rise 0.08% before you made anything.')
  assert.equal(breakEven({ side: 'short', symbol: 'BTC', size: 100, fees: 0.08 }).line, 'BTC had to fall 0.08% before you made anything.')
})

test('the price is kept every couple of seconds per market: closer readings merge, an hour is kept', () => {
  const m = 'test-SOL'
  keepSample(m, 100, T0)
  keepSample(m, 100.5, T0 + 400) // under the gap: the newer price replaces the reading
  keepSample(m, 101, T0 + 2000)
  keepSample(m, Number.NaN, T0 + 4000) // never kept
  assert.deepEqual(samplesBetween(m, T0 - 1, T0 + 5000), [{ t: T0, p: 100.5 }, { t: T0 + 2000, p: 101 }])
  keepSample(m, 102, T0 + 61 * 60_000) // an hour later the oldest readings go
  assert.deepEqual(samplesBetween(m, 0, Number.MAX_SAFE_INTEGER).map(s => s.p), [102])
  assert.deepEqual(samplesBetween('test-other', 0, Number.MAX_SAFE_INTEGER), [])
})

const gates = (over: Partial<Gates>): Gates => ({ strategy: false, need: 5, calls: 0, callsToAsk: 5, toJudge: 0, judgedFrom: 0, approved: 0, approvedToAuto: 3, canAsk: false, canAuto: false, ...over })

test('the rail never shows fewer inked marks than the step the agent stands on', () => {
  const asking = readyOf({ gates: gates({ strategy: true, need: 0, calls: 2 }), strategy: true, step: 2, stranger: false })
  assert.deepEqual([asking.you, asking.calls], [5, 5])
  const own = readyOf({ gates: gates({ strategy: true, need: 0, calls: 1, approved: 1 }), strategy: true, step: 3, stranger: false })
  assert.deepEqual([own.you, own.calls, own.yes], [5, 5, 3])
})
