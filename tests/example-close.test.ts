import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exampleClose, EX_HELD_MS } from '../lib/client/example-close'
import { runbackOf } from '../lib/client/runback'
import { factsOf } from '../lib/client/facts'
import type { Candle } from '../lib/markets/types'

const FIVE = 300_000
const T0 = 1_800_000_000_000

/** Five-minute candles from T0, one close each; highs and lows a hair around the close unless given. */
const fives = (closes: number[], lows: Record<number, number> = {}): Candle[] =>
  closes.map((c, i) => ({ ts: T0 + i * FIVE, o: c, h: c * 1.0005, l: lows[i] ?? c * 0.9995, c, v: 1 }))

const base = { marketId: 'pac-SOL', symbol: 'SOL', m15: [] as Candle[], h1: [] as Candle[], feeRate: 0.0004, funding: 0.00001 }

test('closed by hand on the last reading, two hours after the entry, with fees and funding counted', () => {
  const closes = [...Array(30).fill(100), ...Array(30).fill(101)]
  const m5 = fives(closes)
  const now = T0 + 60 * FIVE + 1000 // every candle has closed
  const ex = exampleClose({ ...base, m5, now })!
  assert.ok(ex)
  assert.equal(ex.how, 'hand')
  assert.equal(ex.closed.how, 'you')
  assert.equal(ex.lesson.reason, 'manual')
  assert.equal(ex.closed.entry, closes[59 - 24])
  assert.equal(ex.closed.exit, 101)
  assert.equal((ex.lesson.closed_at! - ex.lesson.opened_at) * 1000, EX_HELD_MS)
  // $20 at 3×: $60 of SOL.
  const qty = 60 / ex.closed.entry
  const move = (101 - ex.closed.entry) * qty
  const fees = 60 * 0.0004 + qty * 101 * 0.0004
  const funding = 0.00001 * 2 * 60
  assert.ok(Math.abs(ex.lesson.pnl! - (move - fees - funding)) < 1e-9)
  assert.ok(Math.abs(ex.closed.pnl - ex.lesson.pnl!) < 1e-12)
  // The result card's own sum: the move is the result plus fees plus funding paid.
  assert.ok(Math.abs(ex.lesson.pnl! + ex.lesson.fee_open + ex.lesson.fee_close! + ex.lesson.funding - move) < 1e-9)
  // Enough readings for a real path, and a little before the entry.
  const rb = runbackOf({ side: 'long', entry: ex.closed.entry, exit: 101, openedAt: ex.closed.openedAt! * 1000, closedAt: ex.closed.at * 1000, how: ex.how, samples: ex.samples, fmt: p => p.toFixed(2) })
  assert.equal(rb.short, false)
  assert.ok(rb.before.length >= 11)
})

test('five-minute candles with gaps (nothing traded) still give a two-hour hold, by the clock', () => {
  // Every third candle missing.
  const m5 = fives(Array.from({ length: 90 }, (_, i) => 100 + i * 0.01)).filter((_, i) => i % 3 !== 1)
  const now = T0 + 90 * FIVE
  const ex = exampleClose({ ...base, m5, now })!
  const held = (ex.lesson.closed_at! - ex.lesson.opened_at) * 1000
  assert.ok(held >= EX_HELD_MS && held < EX_HELD_MS + 2 * FIVE, `held ${held / 60000} min`)
})

test('a market too quiet for a path gets no example', () => {
  // One reading every 20 minutes: about six inside two hours.
  const m5 = fives(Array(60).fill(100)).filter((_, i) => i % 4 === 0)
  assert.equal(exampleClose({ ...base, m5, now: T0 + 60 * FIVE }), null)
})

test('a candle that reaches the stop closes it there, inside that candle', () => {
  const closes = Array(60).fill(100)
  const i0 = 59 - 24
  const m5 = fives(closes, { [i0 + 15]: 97.5 })
  const ex = exampleClose({ ...base, m5, now: T0 + 60 * FIVE })!
  assert.equal(ex.how, 'stop')
  assert.equal(ex.closed.how, 'order')
  assert.equal(ex.lesson.reason, 'stop')
  assert.equal(ex.closed.exit, 98)
  assert.equal(ex.closed.stop, 98)
  assert.equal(ex.closed.at * 1000, T0 + (i0 + 15) * FIVE + FIVE / 2)
  // The stop held the loss near 2% of $60, plus fees.
  assert.ok(ex.lesson.pnl! < -1.2 && ex.lesson.pnl! > -1.3)
  assert.equal(ex.lesson.lo, 97.5)
})

test('the candle still forming is never read, and too little history gives no example', () => {
  const closes = Array(60).fill(100)
  closes[59] = 200 // forming: no close yet
  const ex = exampleClose({ ...base, m5: fives(closes), now: T0 + 59 * FIVE + 1000 })!
  assert.notEqual(ex.closed.exit, 200)
  assert.equal(exampleClose({ ...base, m5: fives(Array(25).fill(100)), now: T0 + 100 * FIVE }), null)
})

test('its lessons are read the way a real trade is: the size at the stop, how it ended, and no account share claimed', () => {
  const ex = exampleClose({ ...base, m5: fives(Array(60).fill(100)), now: T0 + 60 * FIVE })!
  const facts = factsOf(ex.lesson, [ex.lesson])
  const size = facts.find(f => f.key === 'size')!
  assert.equal(size.value, '$1.20 at the stop')
  assert.ok(!size.line.includes('of your account'))
  assert.equal(facts.find(f => f.key === 'exits')!.value, 'By hand')
})
