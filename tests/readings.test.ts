import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asksEvery, atServer, clockFrom, isLanding, serverNow } from '../lib/client/readings'
import type { RealAtPrice, RealView } from '../lib/client/real'

/** The server's clock, and how soon an account is read again. */

const now = 1_766_700_000_000
const order = (o: Partial<RealAtPrice>) => ({ id: 1, symbol: 'SOL', is: 'waiting', endedAt: null, ...o }) as RealAtPrice
const account = (o: Partial<RealView> = {}) => ({ state: 'open', day: 5, positions: [], atPrice: [], ...o }) as unknown as RealView

test('an account with something under way is read every 3 seconds, also while a trade that has just filled is about to show', () => {
  const every = (o?: Partial<RealView>) => asksEvery(account(o), 5, now)
  assert.equal(asksEvery(undefined, 5, now), 60_000)
  assert.equal(every({ state: 'signin' as RealView['state'] }), 60_000)
  assert.equal(every(), 10_000)
  assert.equal(every({ day: 4 }), 1_000, 'a new day has begun')
  assert.equal(every({ positions: [{}] as RealView['positions'] }), 3_000)
  assert.equal(every({ atPrice: [order({})] }), 3_000)
  assert.equal(every({ placing: ['SOL'] }), 3_000, 'the server is still at it, and nobody knows yet')
  for (const is of ['filled', 'part'] as const) {
    assert.equal(every({ atPrice: [order({ is, endedAt: now / 1000 - 20 })] }), 3_000, is)
    assert.equal(every({ atPrice: [order({ is, endedAt: now / 1000 - 50 })] }), 10_000, is)
  }
  assert.equal(every({ atPrice: [order({ is: 'cancelled', endedAt: now / 1000 - 1 })] }), 10_000)
})

test('only one that filled is about to show as a trade', () => {
  const at = now / 1000 - 5
  assert.deepEqual((['filled', 'part', 'cancelled', 'expired', 'failed'] as const).map(is => isLanding(order({ is, endedAt: at }), now)), [true, true, false, false, false])
  assert.equal(isLanding(order({ is: 'filling' }), now), false)
})

test('the server says what time it is, and a clock that’s off by minutes here changes nothing', () => {
  clockFrom(null)
  clockFrom('not a date')
  assert.ok(Math.abs(serverNow() - Date.now()) < 50)
  // To the second: a difference smaller than that is no difference.
  clockFrom(new Date(Date.now() + 900).toUTCString())
  assert.ok(Math.abs(serverNow() - Date.now()) < 50)
  clockFrom(new Date(Date.now() + 240_000).toUTCString())
  assert.ok(Math.abs(serverNow() - Date.now() - 240_000) < 1_100)
  assert.ok(Math.abs(atServer(1_000) - 241_000) < 1_100)
  clockFrom(new Date().toUTCString())
  assert.ok(Math.abs(serverNow() - Date.now()) < 1_100)
})
