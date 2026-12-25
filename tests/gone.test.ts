import assert from 'node:assert/strict'
import test from 'node:test'
import { fillOf, goneOf } from '../components/venue/gone'
import type { RealPosition } from '../lib/client/real'
import type { PositionView } from '../lib/views'

const T = 1_766_500_000
const open = (o: Partial<RealPosition> = {}) => ({ symbol: 'SOL', side: 'long', amount: 1, entry: 60, openedAt: T, who: 'you', ...o }) as RealPosition
const fill = (id: number, closedAt: number | null, o: Partial<PositionView> = {}) => ({ id, symbol: 'SOL', side: 'long', opened_at: T, closed_at: closedAt, pnl: id, ...o }) as unknown as PositionView
const gone = (o: Partial<Parameters<typeof fillOf>[0]> = {}) => ({ symbol: 'SOL', side: 'long' as const, at: T + 600, openedAt: T, seen: T + 590, ...o })
const idOf = (p: PositionView | null) => p?.id ?? null

test('a trade is over when no reading shows it, whoever it’s called by then', () => {
  assert.deepEqual(goneOf([open()], []).map(p => p.symbol), ['SOL'])
  assert.deepEqual(goneOf([open()], [open()]), [])
  // Your agent's trade passed for yours until its order had its number: it's still open.
  assert.deepEqual(goneOf([open()], [open({ who: 'agent' })]), [])
  // Yours closed, and it opened the other way round there since.
  assert.equal(goneOf([open()], [open({ who: 'agent', side: 'short' })]).length, 1)
  assert.deepEqual(goneOf([open(), open({ symbol: 'BTC' })], [open()]).map(p => p.symbol), ['BTC'])
})

test('what it made is its own fill’s, however late the page noticed', () => {
  // The page slept for two hours: it closed ten minutes in.
  assert.equal(idOf(fillOf(gone({ at: T + 7_200 }), [fill(1, T + 600)])), 1)
  // Its fill hasn't been read yet, and the one before it isn't it.
  assert.equal(fillOf(gone(), [fill(1, T - 100, { opened_at: T - 900 })]), null)
  // Two in a row on one market, newest first: each has its own result.
  const both = [fill(2, T + 1_500, { opened_at: T + 900 }), fill(1, T + 600)]
  assert.equal(idOf(fillOf(gone({ at: T + 1_600 }), both)), 1)
  assert.equal(idOf(fillOf(gone({ at: T + 1_600, openedAt: T + 900 }), both)), 2)
  // Another market, the other way round, or still open: not it.
  assert.equal(fillOf(gone(), [fill(1, T + 600, { symbol: 'BTC' }), fill(2, T + 600, { side: 'short' }), fill(3, null)]), null)
})

test('nobody said when it opened: the first that closed after it was last seen open', () => {
  const both = [fill(2, T + 1_500), fill(1, T + 600)]
  assert.equal(idOf(fillOf(gone({ openedAt: null, seen: T + 590, at: T + 7_200 }), both)), 1)
  assert.equal(idOf(fillOf(gone({ openedAt: null, seen: T + 1_490, at: T + 1_510 }), both)), 2)
  // Never seen twice: when it was noticed has to do.
  assert.equal(idOf(fillOf(gone({ openedAt: null, seen: undefined, at: T + 610 }), both)), 1)
})
