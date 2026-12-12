import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dollarsAt, MIN_DAYS, movesOf, worstFor, wouldLiquidate } from '../lib/markets/moves'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`)

/** Closes from a list of daily moves, starting at 100. */
const path = (moves: number[]) => moves.reduce<number[]>((cs, m) => [...cs, cs[cs.length - 1] * (1 + m)], [100])

test('too few days says nothing', () => {
  assert.equal(movesOf(path(Array(MIN_DAYS - 1).fill(0.01))), null)
  assert.ok(movesOf(path(Array(MIN_DAYS).fill(0.01))))
})

test('a market that moves the same every day: normal and rough are that move', () => {
  const m = movesOf(path(Array(40).fill(0.02)))!
  near(m.normal, 0.02)
  near(m.rough, 0.02)
  near(m.worstUp, 0.02)
  near(m.worstDown, 0) // never fell
  assert.equal(m.days, 40)
})

test('normal is the median move either way; rough is the 1-in-20 move', () => {
  // 19 quiet days of ±1% and one day of −10%: the median is 1%, and only the crash is past the 95th percentile.
  const moves = [...Array.from({ length: 19 }, (_, i) => (i % 2 ? 0.01 : -0.01)), -0.1]
  const m = movesOf(path(moves))!
  near(m.normal, 0.01)
  near(m.worstDown, -0.1)
  near(m.worstUp, 0.01)
  // 20 sorted moves: rank 18.05 of 0..19, between 0.01 and 0.10.
  near(m.rough, 0.01 + (0.1 - 0.01) * 0.05)
})

test('bad closes are skipped, not read as moves', () => {
  const cs = path(Array(25).fill(0.01))
  cs.splice(5, 0, 0, NaN)
  const m = movesOf(cs)!
  near(m.normal, 0.01, 1e-6)
  assert.ok(m.worstDown > -0.5)
})

test('the worst day is a fall for a long and a rise for a short', () => {
  const m = movesOf(path([...Array(20).fill(0.01), -0.2, 0.3]))!
  near(worstFor(m, 'long'), -0.2)
  near(worstFor(m, 'short'), 0.3)
})

test('dollars at leverage, never more than the margin', () => {
  near(dollarsAt(0.038, 10, 5), 1.9)
  near(dollarsAt(-0.182, 10, 5), 9.1)
  near(dollarsAt(0.3, 10, 5), 10) // liquidation takes all of it, and no more
  assert.equal(wouldLiquidate(-0.2, 0.19), true)
  assert.equal(wouldLiquidate(0.1, 0.19), false)
})
