import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { hush, news, saidNow, tell } from '../components/ui/tell'

/** The one line at the top of the page: an answer to a press comes at once, news waits for its turn, and none of it is lost. */

/** Everything that's said over the next seconds, in turn. null: nothing is. */
function watch(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_766_700_000_000 })
  return (sec: number) => {
    const out: (string | null)[] = [saidNow()?.words ?? null]
    for (let i = 0; i < sec * 10; i++) {
      t.mock.timers.tick(100)
      const w = saidNow()?.words ?? null
      if (w !== out[out.length - 1]) out.push(w)
    }
    return out
  }
}

test('two orders that end one after the other are both read: the second waits for the first', t => {
  const after = watch(t)
  news('Your SOL order filled.', 'ok')
  after(0.5)
  news('Your BTC order was taken back.')
  assert.deepEqual(after(2), ['Your SOL order filled.'])
  assert.deepEqual(after(10), ['Your SOL order filled.', null, 'Your BTC order was taken back.', null].filter((w, i) => w || i > 1))
})

test('an answer to a press takes its place at once, and news nobody could have read by then is said again after it', t => {
  const after = watch(t)
  news('Your SOL order filled.', 'ok')
  after(0.6)
  tell('Copied.')
  assert.equal(saidNow()?.words, 'Copied.')
  assert.deepEqual(after(12), ['Copied.', 'Your SOL order filled.', null])
  // Once it has stood there for a while, it's been read.
  news('Your SOL order filled.', 'ok')
  after(2)
  tell('Copied.')
  assert.deepEqual(after(12), ['Copied.', null])
})

test('news of two orders takes longer to read, and so it takes longer until it counts as read', t => {
  const after = watch(t)
  const both = 'Your SOL order at $58.90 filled: $20 at 3×. You lowered your limits, so your BTC order at $84,000 was cancelled.'
  news(both, 'ok')
  after(2)
  tell('Copied.')
  assert.deepEqual(after(16), ['Copied.', both, null])
  news(both, 'ok')
  after(4)
  tell('Copied.')
  assert.deepEqual(after(16), ['Copied.', null])
})

test('news never takes the place of what went wrong: it comes once that has been read', t => {
  const after = watch(t)
  tell('Your SOL order at $58.90 couldn’t be cancelled in time, and can still fill.', 'error')
  after(0.5)
  news('You took the key back, so your BTC order was cancelled.')
  assert.equal(after(5).length, 1)
  assert.deepEqual(after(12).filter(w => w).slice(1), ['You took the key back, so your BTC order was cancelled.'])
})

test('somebody else has signed in: what was still to be said of the last account isn’t said to them', t => {
  const after = watch(t)
  tell('Signed in.')
  news('Your SOL order filled.', 'ok')
  hush()
  assert.deepEqual(after(12), ['Signed in.', null])
  // Nor does it go on standing there.
  news('Your SOL order filled.', 'ok')
  hush()
  assert.deepEqual(after(12), [null])
})
