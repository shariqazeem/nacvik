import assert from 'node:assert/strict'
import test from 'node:test'
import { standsIn } from '../components/app/stands'
import { readingOf } from '../components/screens/money/reading'
import { stepOf, waitOf } from '../components/screens/money/rise'

type Me = NonNullable<Parameters<typeof readingOf>[1]>
const me = (trades: number, history: Partial<NonNullable<Me['history']>> | null) =>
  ({
    you: { open: [], closed: [], stats: { trades, wins: 0, pnl: 0 } },
    history: history && { importing: false, running: false, trades: 0, elsewhere: 0, read: 0, first: null, markets: 0, syncedAt: 1, error: null, fills: 0, complete: true, ...history },
  }) as unknown as Me
const busy = { importing: true, running: true, syncedAt: null }

test('before the account is here nobody knows anything', () => {
  assert.deepEqual(readingOf(true, null), { waiting: true, going: false, first: false, failed: false, got: 0, unsure: true })
  assert.equal(readingOf(true, me(38, {})).got, 0)
})
test('your trades are known long before the server is done with them', () => {
  const r = readingOf(false, me(38, busy))
  assert.equal(r.got, 38)
  assert.equal(r.going, true)
  assert.equal(r.unsure, false)
})
test('only the first time nobody knows how many there are', () => {
  const first = (h: Parameters<typeof me>[1], m = 3) => readingOf(false, me(m, h)).first
  assert.equal(first(busy), true)
  assert.equal(first({ importing: true, running: false, syncedAt: 1 }), true, 'all of it is in, and it still reads the chart at each entry')
  assert.equal(first({ running: true, syncedAt: 1 }), false, 'the same look for something new that comes every two minutes')
  assert.equal(first({}), false)
  assert.equal(first({ error: 'x', syncedAt: null }), false, 'it failed: that is said, not that it reads')
})
test('it only knows there are none once it has looked', () => {
  assert.equal(readingOf(false, me(0, busy)).unsure, true)
  assert.equal(readingOf(false, me(0, { syncedAt: null })).unsure, true)
  const none = readingOf(false, me(0, {}))
  assert.deepEqual([none.unsure, none.going, none.failed, none.got], [false, false, false, 0])
})
test('an address Pacifica has never heard of has no trades there: nobody waits for its history', () => {
  const none = { account: null }
  const there = { account: { balance: 0, equity: 0, available: 0, withdrawable: 0 } }
  const unread = { account: null, stale: { account: true } }
  const says = (real: Parameters<typeof readingOf>[2], m = me(0, busy)) => {
    const { unsure, going, failed } = readingOf(false, m, real)
    return { unsure, going, failed }
  }
  assert.deepEqual(says(none), { unsure: false, going: false, failed: false })
  // With an account it looks, and without an answer nobody knows.
  assert.deepEqual(says(there), { unsure: true, going: true, failed: false })
  assert.deepEqual(says(unread), { unsure: true, going: true, failed: false })
  assert.deepEqual(says(null), { unsure: true, going: true, failed: false })
  // Nothing to read can't fail; and what has been read counts, whatever is said about the account.
  assert.equal(says(none, me(0, { error: 'x', syncedAt: null })).failed, false)
  assert.equal(says(unread, me(0, { error: 'x', syncedAt: null })).failed, true)
  assert.equal(readingOf(false, me(38, busy), none).going, true)
  assert.equal(readingOf(true, null, none).unsure, true)
})
test('all of them once it has counted, more than the account sends', () => {
  assert.equal(readingOf(false, me(100, { trades: 312 })).got, 312)
})
test('no answer, or an error, is said; an error it is past is not', () => {
  assert.equal(readingOf(false, null).failed, true)
  assert.equal(readingOf(false, null, null, true).failed, false)
  assert.equal(readingOf(false, me(0, { error: 'x', syncedAt: null })).failed, true)
  assert.equal(readingOf(false, me(0, { error: 'x', running: true, syncedAt: null })).failed, false)
})

test('the step that reads them comes once it is known whether there are any', () => {
  const says = (now: Partial<Parameters<typeof standsIn>[0]>) => {
    const { at, signed } = standsIn({ asked: 'read', was: null, stranger: false, steps: true, unsure: true, late: false, ...now })
    return signed ? `${at}, kept` : at
  }
  // The page opened signed in: it stays as it is, and only what there is to say comes over it.
  assert.equal(says({}), null)
  assert.equal(says({ steps: false, unsure: false }), null)
  assert.equal(says({ unsure: false }), 'read')
  assert.equal(says({ late: true }), 'read', 'it takes long: then it says that it reads')
  // You've just signed: the way in stays until then.
  assert.equal(says({ was: 'connect' }), 'connect, kept')
  assert.equal(says({ was: 'connect', steps: false, unsure: false }), 'connect, kept')
  assert.equal(says({ was: 'connect', unsure: false }), 'read')
  assert.equal(says({ was: 'connect', late: true }), 'read')
  // Once it stands there it stays.
  assert.equal(says({ was: 'read' }), 'read')
  // Nothing else waits for that, only for its drawings; and without an account the way in comes first.
  assert.equal(says({ asked: 'deposit' }), 'deposit')
  assert.equal(says({ asked: 'deposit', steps: false }), null)
  assert.equal(says({ asked: 'connect', steps: false }), 'connect')
  assert.equal(says({ asked: 'deposit', stranger: true }), null)
  assert.equal(says({ asked: null }), null)
})

const all = (to: number) => {
  let ms = 0
  const each: number[] = []
  for (let n = 0; n < to; n += stepOf(to)) each.push(waitOf(n, to)), (ms += waitOf(n, to))
  return { ms, each }
}
test('the count takes about three seconds, however many there are', () => {
  for (const n of [12, 20, 38, 64, 100, 312, 1000, 5000]) {
    const { ms } = all(n)
    assert.ok(ms > 2400 && ms < 4200, `${n}: ${Math.round(ms)} ms`)
  }
  assert.ok(all(1).ms <= 420)
  assert.ok(all(3).ms <= 1260)
})
test('slow at first, fast through the middle, slow into the last', () => {
  const { each } = all(38)
  assert.ok(each[0] > each[18] * 2.5 && each[37] > each[18] * 2.5)
  assert.ok(Math.min(...each) >= 34)
})
