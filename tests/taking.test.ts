import assert from 'node:assert/strict'
import { test } from 'node:test'
import { goesBy, without } from '../components/screens/money/taking'
import { cents } from '../lib/client/format'

/** Taking USDC out, while your account is read every few seconds (components/screens/money/taking.ts). */

test('all of it is out, and the account is read without it before anyone has answered: the step stands as you left it', () => {
  const asked = { text: '24.30', free: 24.3 }
  assert.deepEqual(goesBy({ text: '24.30', free: 24.3 }, asked), { ...asked, empty: false, lifts: -24.3 })
  // What was never typed is worked out from what's free, and that's nothing now.
  assert.deepEqual(goesBy({ text: '', free: 0 }, asked), { ...asked, empty: false, lifts: 0 })
  // Nothing is out any more, and only then is there nothing.
  assert.deepEqual([goesBy({ text: '', free: 0 }, null).empty, goesBy({ text: '1', free: 1 }, null).empty, goesBy({ text: '1.5', free: 1.5 }, null).empty], [true, true, false])
})

test('a part of it: the picture takes it off once, by us or by the account, and never by both', () => {
  const asked = { text: '40', free: 100 }
  assert.equal(goesBy({ text: '40', free: 100.02 }, asked).lifts, -40) // a trade that's open moved it by cents
  assert.equal(goesBy({ text: '40', free: 59.97 }, asked).lifts, 0)
  assert.deepEqual([without(100, 40, 99.5), without(100, 40, 60.4)], [false, true])
})

test('while it’s only typed the picture goes along, and never below nothing', () => {
  assert.deepEqual([goesBy({ text: '40', free: 100 }, null).lifts, goesBy({ text: '400', free: 100 }, null).lifts], [-40, -100])
})

test('all of it is all of it: an amount keeps its last cent, and never gets one more than there is', () => {
  for (let c = 0; c <= 300_000; c++) if (cents(c / 100) !== c / 100) assert.equal(cents(c / 100), c / 100)
  assert.deepEqual([cents(19.99), cents(19.9899), cents(0.009), cents(212.4 / 2), cents(212.41 / 2)], [19.99, 19.98, 0, 106.2, 106.2])
})
