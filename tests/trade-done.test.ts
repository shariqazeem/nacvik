import assert from 'node:assert/strict'
import test from 'node:test'
import { doneIn, doneOf, endWords, justEnded, learnedFrom, longWords, movedWords, pastOf, ranWords, strandOf, windowOf } from '../components/screens/after/done'
import { dayRing, dayTrades, isDay } from '../components/screens/past/day'
import { ranOf } from '../components/screens/past/play'
import type { Closed } from '../components/venue/store'
import type { FirstTrade } from '../lib/course/first'
import { TAKER_FEE } from '../lib/practice/math'
import type { PositionView } from '../lib/views'

const closed = (o: Partial<Closed> = {}): Closed => ({ symbol: 'SOL', marketId: 'pac-SOL', side: 'long', margin: 20, lev: 3, entry: 60, at: 1_766_500_000, pnl: 0.93, how: 'order', exit: 61, openedAt: 1_766_493_000, stop: 59, target: 63, ...o })
const fill = (o: Partial<PositionView> = {}) => ({ id: 12, symbol: 'SOL', side: 'long', margin: 20, leverage: 3, size: 60, entry: 60.01, exit: 60.98, stop: 59, target: 63, fee_open: 0.024, fee_close: 0.025, funding: 0.01, opened_at: 1_766_493_000, closed_at: 1_766_500_003, pnl: 0.911, reason: 'manual', ...o }) as unknown as PositionView

test('a trade that has just left the account: worked out from the last price, and it says so', () => {
  const d = doneOf(closed({ how: 'you' }), null, 0.0007)
  assert.equal(d.sure, false)
  assert.equal(d.id, null)
  assert.equal(d.pnl, 0.93)
  assert.equal(d.how, 'you')
  assert.ok(Math.abs(d.fees - 60 * 0.0007 * (1 + 61 / 60)) < 1e-9)
  assert.equal(d.closedAt - d.openedAt!, 7_000_000)
})

test('how it ended, before its fill says: the line it closed at, and only when it was right there', () => {
  const how = (o: Partial<Closed>) => doneOf(closed(o), null, 0).how
  assert.equal(how({ exit: 59.02 }), 'stop')
  assert.equal(how({ exit: 62.9 }), 'target')
  assert.equal(how({ exit: 61 }), 'gone', 'nowhere near a line: by hand on pacifica.fi, or by its leverage. Its fill says which')
  assert.equal(how({ exit: 59.02, how: 'you' }), 'you')
  assert.equal(how({ stop: null, target: null }), 'gone')
})

test('once its fill has been read, every number is the fill’s', () => {
  const d = doneOf(closed(), fill(), 0.5)
  assert.deepEqual([d.sure, d.id, d.pnl, d.entry, d.exit, d.how, d.held], [true, 12, 0.911, 60.01, 60.98, 'you', 0.01])
  assert.ok(Math.abs(d.fees - 0.049) < 1e-9, 'not the page’s own guess at them')
  assert.equal(doneOf(closed(), fill({ reason: 'liquidated' }), 0).how, 'liquidated')
  assert.equal(doneOf(closed(), fill({ pnl: null }), 0).sure, false, 'a lesson without a result isn’t one yet')
  // The same trade keeps its name, or it would be wound into the ring twice.
  assert.equal(doneOf(closed(), null, 0).key, d.key)
})

const day: FirstTrade = { symbol: 'SOL', side: 'short', margin: 100, lev: 3, entry: 58, at: 1_766_400_000_000, stop: 59, target: null, firstStop: 59, liq: 76, hi: 59, lo: 57.4, level: null, exit: 59, closedAt: 1_766_403_600_000, how: 'stop', pnl: -5.41 }
test('one of a practice day, in the same shape', () => {
  const d = doneIn(day)
  assert.deepEqual([d.how, d.pnl, d.sure, d.id], ['stop', -5.41, true, null])
  assert.ok(Math.abs(d.fees - 300 * TAKER_FEE * (1 + 59 / 58)) < 1e-9)
  assert.equal(doneIn({ ...day, how: 'now' }).how, 'day')
  assert.equal(doneIn({ ...day, how: 'hand' }).how, 'you')
})

test('one of a practice day plays back like any other, from this browser alone', () => {
  const [newest, first] = dayTrades([day, { ...day, at: day.at + 7_200_000, closedAt: day.closedAt! + 7_200_000, how: 'hand', exit: 57.6, pnl: 1.89 }])
  assert.equal(first.id, 'd1766400000')
  assert.ok(isDay(first.id) && isDay(newest.id) && !isDay('y12') && !isDay('p34') && !isDay('SOL'))
  assert.deepEqual([first.by, first.side, first.pnl, first.reason, first.closedAt! - first.at], ['you', 'short', -5.41, 'stop', 3600])
  assert.deepEqual([newest.reason, newest.pnl], ['manual', 1.89])
  // The one its page is made of: the same lines, the same result, and both fees in what's between the move and the result.
  const r = ranOf(first.view!)!
  assert.deepEqual([r.entry, r.stop, r.target, r.exit, r.lev, r.margin, r.pnl], [58, 59, null, 59, 3, 100, -5.41])
  assert.equal(r.from, day.at)
  assert.ok(Math.abs(first.view!.fee_open + first.view!.fee_close! - doneIn(day).fees) < 0.005)
  // In the ring it keeps the name it flew in with, so it's the same strand on both pages.
  assert.deepEqual(dayRing([day]).loops.map(l => l.id), [first.loop])
})

test('how it ended and how long it took, in words', () => {
  assert.equal(endWords({ how: 'stop' }), 'It hit your stop.')
  assert.equal(endWords({ how: 'you' }), 'You closed it.')
  assert.equal(endWords({ how: 'gone' }), 'It has closed.')
  const min = 60_000
  assert.deepEqual([20_000, 42 * min, 60 * min, 116 * min, 47 * 60 * min, 72 * 60 * min].map(longWords), ['1 min', '42 min', '1 h', '1 h 56 min', '47 h', '3 days'])
})

test('the hours of a practice day are its prices’ and not yours, and they say so', () => {
  /** So many hours after the last midnight here. */
  const h = (n: number) => new Date().setHours(0, 0, 0, 0) + n * 3_600_000
  assert.equal(ranWords(h(-10), h(-10) + 11 * 60_000), '11 min of yesterday')
  assert.equal(ranWords(h(-15), h(-3.5)), '11 h 30 min of yesterday')
  assert.equal(ranWords(h(-3), h(0.5)), '3 h 30 min from yesterday')
  assert.equal(ranWords(h(0), h(0.001)), '1 min earlier today')
})

test('what it takes from it: how far the lines were, the leverage, and the level behind the stop when there was one', () => {
  const d = doneOf(closed(), null, 0)
  assert.deepEqual(learnedFrom(d, []), ['Stop 1.7% away, target 5.0%', '3×, long SOL'])
  assert.deepEqual(learnedFrom(d, [59.18, 62]), ['Stop 1.7% away, target 5.0%', '3×, just past 59.18, a level'])
  assert.deepEqual(learnedFrom(d, [58.9, 59.6]), ['Stop 1.7% away, target 5.0%', '3×, long SOL'], 'not one on the wrong side of the stop, and not one far from it')
  assert.deepEqual(learnedFrom(doneOf(closed({ stop: null, target: null }), null, 0), []), ['No stop', '3×, long SOL'])
  const s = doneIn(day)
  assert.deepEqual(learnedFrom(s, [58.85]), ['Stop 1.7% away', '3×, just past 58.85, a level'], 'a short’s stop is over its level')
})

test('what you did with its stop, from the account’s own notes', () => {
  const noted = (context: object | null) => doneOf(closed(), fill({ context } as unknown as Partial<PositionView>), 0)
  assert.deepEqual(movedWords(noted(null)), [])
  assert.deepEqual(movedWords(noted({ tightened: true })), ['You moved the stop closer'])
  assert.deepEqual(movedWords(noted({ tightened: true, breakeven: true })), ['You moved the stop up once you were ahead'])
  assert.deepEqual(movedWords(noted({ widened: true, tightened: true })), ['You moved the stop further away', 'It won’t copy that'], 'further away at any time is what it says')
  assert.deepEqual(movedWords(doneOf(closed(), null, 0)), [], 'nothing before its fill has been read')
  // A short on a practice day, its stop at 59 from the start.
  assert.deepEqual(movedWords(doneIn(day)), [])
  assert.deepEqual(movedWords(doneIn({ ...day, stop: 59.6 })), ['You moved the stop further away', 'It won’t copy that'])
  assert.deepEqual(movedWords(doneIn({ ...day, stop: 57.9 })), ['You moved the stop down once you were ahead'])
  assert.deepEqual(movedWords(doneIn({ ...day, stop: 58.4 })), ['You moved the stop closer'])
})

test('what flies into the ring, and what the chart draws of it', () => {
  const d = doneOf(closed(), null, 0)
  const straight = strandOf(d, 'y12', null, 900_000)
  assert.deepEqual(straight.path, [0, 1], 'without candles: from the open to the close, in units of what it risked')
  const cs = Array.from({ length: 10 }, (_, i) => ({ ts: d.openedAt! + i * 900_000, o: 60, h: 62, l: 59, c: 60 + Math.sin(i), v: 1 }))
  const bent = strandOf(d, 'y12', cs, 900_000)
  assert.equal(bent.path.length, 25)
  assert.equal(bent.path[24], 1)
  assert.equal(pastOf(d).kind, 'past')
  assert.equal(pastOf(d).openedAt, d.openedAt)
})

test('when nobody has said when it was opened, nothing claims to know', () => {
  for (const openedAt of [null, 0]) {
    const d = doneOf(closed({ openedAt }), null, 0)
    assert.equal(d.openedAt, null)
    // From the one price straight to the other, where it closed: both are sure.
    const p = pastOf(d)
    assert.equal(p.openedAt, p.closedAt)
    const cs = Array.from({ length: 10 }, (_, i) => ({ ts: d.closedAt - (10 - i) * 900_000, o: 60, h: 62, l: 59, c: 60 + Math.sin(i), v: 1 }))
    assert.deepEqual(strandOf(d, 'y12', cs, 900_000).path, [0, 1])
  }
})

test('one that has only just ended stays with the price, and later it’s shown where it was', () => {
  const tf = 900_000
  const d = { ...doneOf(closed(), null, 0), openedAt: 100 * tf, closedAt: 120.4 * tf }
  assert.equal(justEnded(d, 121.9 * tf, tf), true)
  assert.equal(justEnded(d, 122.5 * tf, tf), false)
  // Never before the newest candle there can be: the chart would look back at it instead (`elsewhere` in stage/chart/stand.ts).
  for (const now of [120.4, 120.999, 121, 121.5, 125]) assert.ok(windowOf(d, now * tf, tf)[1] > now * tf, `${now}`)
  assert.deepEqual(windowOf(d, 120.4 * tf, tf), windowOf(d, 120.9 * tf, tf), 'it changes once a candle')
  assert.deepEqual(windowOf(d, null, tf), [100 * tf, 120.4 * tf])
  // A short one has an hour and a half around it.
  assert.deepEqual(windowOf({ ...d, closedAt: 101 * tf }, null, tf), [100 * tf, 106 * tf])
  assert.deepEqual(windowOf({ ...d, openedAt: null }, null, tf), [116.4 * tf, 120.4 * tf])
})
