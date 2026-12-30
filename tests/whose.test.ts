import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atMost, endedWhole, firstFill, leftToClose, neverFilled, openedBy, openedByAnother, openedWith, settle, stillOpen } from '../lib/live/own'
import type { PacTrade } from '../lib/live/pacifica'

/**
 * Whose a position is, how much of it, and how a trade ended, from the exchange's lists alone (lib/live/own.ts): the corners
 * the whole trades in ./parts.test.ts and ./execution.test.ts don't come by, shorts above all.
 */

const T = 1_800_000_000
let ids = 0
const fill = (orderId: number, side: PacTrade['side'], amount: number, price: number, sec: number, o: Partial<PacTrade> = {}): PacTrade => ({ id: ++ids, orderId, clientId: null, symbol: 'SOL', side, amount, price, entry: price, fee: 0, pnl: 0, cause: 'normal', at: (T + sec) * 1000, ...o })
const long = { side: 'long' as const, orderId: 1, stop: 95, target: 110, at: T }
const short = { side: 'short' as const, orderId: 1, stop: 105, target: 90, at: T }

test('the position its order opened: that market, that side, about that moment; once seen, that one and no other', () => {
  const o = { symbol: 'SOL', side: 'long' as const, at: T }
  const p = (sec: number, more = {}) => ({ symbol: 'SOL', side: 'bid' as const, created_at: (T + sec) * 1000, ...more })
  for (const sec of [-10, 0, 120]) assert.equal(openedBy(o, p(sec)), true, `${sec} s`)
  for (const sec of [-11, 121]) assert.equal(openedBy(o, p(sec)), false, `${sec} s`)
  assert.equal(openedBy(o, p(1, { symbol: 'HYPE' })), false)
  assert.equal(openedBy(o, p(1, { side: 'ask' })), false)
  assert.equal(openedBy({ ...o, side: 'short' }, p(1, { side: 'ask' })), true)
  assert.equal(openedBy(o, p(1, { created_at: 0 })), false, 'nobody has said when')
  assert.equal(openedBy({ ...o, at: 5 }, p(1, { created_at: 0 })), false)
  // Seen open: one you opened half a minute later isn't it, and it stays the one however long its order took.
  const seen = { ...o, pos_ms: (T + 1) * 1000 }
  assert.deepEqual([openedBy(seen, p(1.2)), openedBy(seen, p(31)), openedBy({ ...o, pos_ms: (T + 400) * 1000 }, p(400))], [true, false, true])
})

test('another order opened it: its own opened an earlier one, or isn’t there while others account for all that’s open', () => {
  const p = (sec: number, amount = '0.5') => ({ created_at: (T + sec) * 1000, amount })
  const by = (...fills: PacTrade[]) => openedByAnother(long, fills, p(20))
  assert.equal(by(fill(2, 'open_long', 0.5, 100, 20)), true, 'its own never filled, and that one is all of it')
  assert.equal(by(fill(2, 'open_long', 0.2, 100, 20)), false, 'the rest can be its own, not in the history yet')
  assert.equal(by(), false, 'nothing says anything')
  assert.equal(by(fill(1, 'open_long', 0.5, 100, 20)), false, 'its own')
  assert.equal(by(fill(1, 'open_long', 0.5, 100, 0), fill(3, 'close_long', 0.5, 101, 9), fill(2, 'open_long', 0.5, 100, 20)), true, 'its own had closed')
  // Without a number of its own, whatever opened there since counts as its own.
  assert.equal(openedByAnother({ ...long, orderId: null }, [fill(2, 'open_long', 0.5, 100, 20)], p(20)), false)
})

test('what it may close is written in the lots of its order, also in whole ones, and counts what has gone since its last close', () => {
  assert.equal(leftToClose('5', '5', null), '5')
  assert.equal(leftToClose('12000', '7000', null), '7000')
  // Its close for 5 of the 10 there left 4 of them, as far as anyone saw; 4 have gone since. All of those can have been its own.
  assert.equal(leftToClose('5', '6', { amount: '5', held: '10', rest: 4, state: 'unknown' }), '1')
  assert.equal(leftToClose('5', '12', { amount: '5', held: '10', rest: 4, state: 'unknown' }), '4')
})

test('its fills are found by its order’s number, or by the moment it went out; what closed before that isn’t its own', () => {
  // An order nobody gave a number: the first fills on its side from when it went out.
  const unnamed = { ...long, orderId: null }
  const f = [fill(7, 'close_long', 0.2, 100, -20), fill(8, 'open_long', 0.3, 100, 1), fill(9, 'close_long', 0.1, 101, 60)]
  assert.ok(Math.abs(stillOpen(unnamed, f) - 0.2) < 1e-9)
  assert.ok(Math.abs(stillOpen({ ...long, orderId: 8 }, f) - 0.2) < 1e-9)
  assert.ok(Math.abs(stillOpen({ ...long, orderId: 8 }, f.slice(0, 2)) - 0.3) < 1e-9)
  // Before the history shows anything of it.
  const p = { created_at: (T + 1) * 1000 }
  assert.deepEqual([stillOpen(long, []), openedWith(long, [], p), firstFill(long, []), atMost(long, [], '0.3'), endedWhole(long, [])], [0, false, null, 0, false])
  // The number its trade goes by: the lowest of one moment, or none when the exchange gives none.
  assert.equal(firstFill(long, [fill(1, 'open_long', 0.1, 100, 1, { id: 12 }), fill(1, 'open_long', 0.1, 100, 1, { id: 11 }), fill(1, 'open_long', 0.1, 100, 2, { id: 10 })]), 11)
  assert.equal(firstFill(long, [fill(1, 'open_long', 0.1, 100, 1, { id: undefined })]), null)
})

test('an order that never filled: the history goes on without it. One of whose fills is there did fill', () => {
  const later = fill(5, 'open_long', 1, 100, 90)
  assert.deepEqual([neverFilled(long, []), neverFilled(long, [fill(5, 'open_long', 1, 100, 30)]), neverFilled(long, [later]), neverFilled(long, [fill(1, 'open_long', 0.3, 100, 1), later])], [false, false, true, false])
})

test('how it ended, for a short as for a long: at its stop, at its target, or at neither', () => {
  const end = (o: typeof long | typeof short | { side: 'long' | 'short'; orderId: number; stop: number | null; target: number | null; at: number }, price: number, more: Partial<PacTrade> = {}, rest = false) => {
    const s = settle(o, [fill(1, `open_${o.side}`, 0.3, 100, 1), fill(2, `close_${o.side}`, 0.3, price, 600, more)], new Set(), new Map(), rest)
    return typeof s === 'string' ? s : s.reason
  }
  assert.deepEqual([end(long, 95), end(long, 110), end(long, 101)], ['stop', 'target', 'closed'])
  assert.deepEqual([end(short, 105), end(short, 90), end(short, 99)], ['stop', 'target', 'closed'])
  // Without a target, or without a stop, it can't have been that.
  assert.deepEqual([end({ ...long, target: null }, 95), end({ ...long, target: null }, 140), end({ ...short, target: null }, 80)], ['stop', 'closed', 'closed'])
  assert.deepEqual([end({ ...long, stop: null }, 95), end({ ...short, stop: null }, 105)], ['closed', 'closed'])
  // The exchange says so itself.
  assert.deepEqual([end(long, 95, { cause: 'settlement' }), end(short, 105, { cause: 'market_liquidation' })], ['settled', 'liquidated'])
  // Both lines close all there is: with yours still open there it was neither, whatever the price.
  assert.deepEqual([end(long, 110, {}, true), end(short, 105, {}, true)], ['closed', 'closed'])
})

test('two fills of one moment stand in the order of their numbers, and fills without numbers in the order of time', () => {
  // You closed most of it as its stop took the rest, in the same millisecond. The exchange gives the newest first.
  const open = fill(1, 'open_long', 0.3, 100, 1)
  const [yours, stop] = [fill(7, 'close_long', 0.2, 95.1, 600), fill(8, 'close_long', 0.1, 95, 600)]
  const s = settle(long, [stop, yours, open], new Set([7]))
  assert.equal(typeof s === 'string' ? s : s.reason, 'stop')
  const bare = [fill(7, 'close_long', 0.3, 95, 600), fill(1, 'open_long', 0.3, 100, 1)].map(f => ({ ...f, id: undefined }))
  assert.equal(typeof settle(long, bare, new Set()), 'object')
})
