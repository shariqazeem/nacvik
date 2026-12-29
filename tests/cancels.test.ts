import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heardOf, tellEnded } from '../components/app/ended'
import { createCancels, createPage, type Then } from '../components/screens/trade/cancels'
import type { Draft } from '../components/screens/trade/order'
import type { CancelledAtPrice, RealAtPrice } from '../lib/client/real'

/**
 * Cancelling an order that waits at a price, for good or to change it. The answer takes seconds, may never come, and the
 * order can fill meanwhile: it's never lost without a word, and never lands on another market.
 */

let ids = 700
const order = (o: Partial<RealAtPrice> = {}) => ({ id: ++ids, symbol: 'SOL', side: 'long', price: 58.9, marginUsd: 20, leverage: 3, stop: 57, target: 63, is: 'waiting', words: 'It waits until SOL falls to $58.90.', endedAt: null, ...o }) as RealAtPrice
/** Everything that was to happen in a moment has. The first number a machine writes can take longer than that moment, so it's three of them. */
const settled = async () => {
  for (let i = 0; i < 3; i++) await new Promise(r => setTimeout(r, 2))
}

/** The page of one market, with its order, and the server's answer when a test gives it. */
function bench() {
  const said: string[] = []
  const inHand: { d: Draft; was: string }[] = []
  const book = createCancels((words, kind) => void said.push(`${kind ?? 'plain'}: ${words.replaceAll('\u2060', '')}`))
  const at = { here: true, takes: true }
  const it = order()
  let [yes, no] = [(_: CancelledAtPrice) => {}, (_: Error) => {}]
  let asked = 0
  const run = (then: Then) => {
    // The page is about this order while it's there.
    book.asks.visit(book.keyOf(it.id))
    return book.run(it, then, {
      cancel: () => (asked++, new Promise<CancelledAtPrice>((a, b) => ([yes, no] = [a, b]))),
      here: () => at.here,
      onChange: (d, was) => at.takes && inHand.push({ d, was }) > 0,
    })
  }
  const was = new Map([[it.id, it]])
  return {
    book, said, inHand, at, it, run,
    times: () => asked,
    ask: () => book.asks.all()[book.keyOf(it.id)],
    async answers(became: CancelledAtPrice['became'], words: string) {
      yes({ became, words })
      await settled()
    },
    async fails(words: string) {
      no(new Error(words))
      await settled()
    },
    /** The next reading of the account. `after`: how long after now it was asked for (ms). */
    async reads(o: Partial<RealAtPrice> | null, after = 0) {
      const list = o ? [{ ...it, ...o } as RealAtPrice] : []
      tellEnded(was, list, (words, kind) => void said.push(`top ${kind}: ${words.replaceAll('\u2060', '')}`))
      book.read(list, Date.now() + after)
      await settled()
    },
  }
}
const DONE = 'You cancelled your SOL order at $58.90.'
const LOST = 'Nacvik didn’t answer. Check your connection and try again.'
const cancelled = { is: 'cancelled', words: DONE, endedAt: 1_766_700_000 } as const

test('Change it: once it’s cancelled the same order is in your hand, with what’s said if it’s put away unsent', async () => {
  const b = bench()
  void b.run('change')
  void b.run('change')
  assert.equal(b.times(), 1, 'one press is one cancel')
  assert.equal(b.ask().is, 'going')
  assert.deepEqual(b.inHand, [])
  await b.answers('cancelled', DONE)
  assert.deepEqual(b.inHand, [{ d: { side: 'long', amount: 20, lev: 3, stop: 57, target: 63, at: 58.9 }, was: 'Your SOL order at $58.90 is cancelled, so nothing waits there now.' }])
  assert.deepEqual(b.said, [])
  assert.equal(b.ask(), undefined)
  // The account says so a moment later: that's nothing new.
  await b.reads(cancelled)
  assert.deepEqual([b.said, b.inHand.length], [[], 1])
})

test('you went on to another market before the answer: nothing lands in your hand there, and you’re told', async () => {
  const b = bench()
  void b.run('change')
  b.at.here = false
  await b.answers('cancelled', DONE)
  assert.deepEqual(b.inHand, [])
  assert.deepEqual(b.said, [`plain: ${DONE}`])
  // The same when it can't be taken up there: another order of yours is on its way.
  const c = bench()
  void c.run('change')
  c.at.takes = false
  await c.answers('cancelled', DONE)
  assert.deepEqual(c.said, [`plain: ${DONE}`])
})

test('Cancel it needs no words in front of you, and has them when you’ve gone on', async () => {
  const b = bench()
  void b.run('leave')
  await b.answers('cancelled', DONE)
  assert.deepEqual(b.said, [])
  const c = bench()
  void c.run('leave')
  c.at.here = false
  await c.answers('cancelled', DONE)
  assert.deepEqual(c.said, [`plain: ${DONE}`])
})

test('it filled in that very moment: that’s what you hear, and nothing is in your hand', async () => {
  const b = bench()
  void b.run('change')
  await b.answers('filled', 'Your SOL order at $58.90 had already filled, so there was nothing left to cancel.')
  assert.deepEqual(b.inHand, [])
  assert.deepEqual(b.said, ['ok: Your SOL order at $58.90 had already filled, so there was nothing left to cancel.'])
  assert.equal(heardOf(b.it.id)?.is, 'filled')
  const c = bench()
  void c.run('change')
  await c.answers('part', '$8 of your $20 filled at $58.90. You cancelled the rest.')
  assert.deepEqual(c.said, ['ok: SOL: $8 of your $20 filled at $58.90. You cancelled the rest.'])
})

test('your account can be faster than the answer: it’s done once, and the answer adds nothing', async () => {
  const b = bench()
  void b.run('change')
  await b.reads(cancelled)
  assert.equal(b.inHand.length, 1)
  await b.answers('cancelled', DONE)
  assert.equal(b.inHand.length, 1)
  assert.deepEqual(b.said, [])
})

test('the exchange hasn’t confirmed it: that stays on the page, and what you asked for is still done once it has', async () => {
  const words = 'The exchange hasn’t confirmed that it’s cancelled yet. Nacvik keeps at it, and until then it can still fill.'
  const b = bench()
  void b.run('change')
  await b.answers('leaving', words)
  assert.deepEqual([b.ask().is, b.ask().words, b.said], ['going', words, []])
  await b.reads({ is: 'leaving', words: 'It’s being cancelled.' }, 60_000)
  assert.equal(b.ask().is, 'going')
  await b.reads(cancelled, 63_000)
  assert.equal(b.inHand.length, 1)
  assert.deepEqual(b.said, [])
  // It filled instead, while you're somewhere else.
  const c = bench()
  void c.run('leave')
  await c.answers('leaving', words)
  c.at.here = false
  await c.reads({ is: 'filled', words: 'Your SOL order at $58.90 filled: $20 at 3×.', endedAt: 1_766_700_000 }, 3_000)
  assert.deepEqual(c.said, ['ok: Your SOL order at $58.90 filled: $20 at 3×.'])
  assert.deepEqual(c.inHand, [])
})

test('nobody answered: a reading from before it could have got there says nothing, and one from after decides', async () => {
  const b = bench()
  void b.run('change')
  await b.fails(LOST)
  assert.equal(b.ask().is, 'going')
  await b.reads({}, 1_000)
  assert.equal(b.ask().is, 'going')
  await b.reads({}, 3_200)
  assert.deepEqual([b.ask().is, b.ask().words], ['not', 'It wasn’t cancelled. Try again.'])
  assert.deepEqual(b.said, [])
  // From there on it's an order like any other: what becomes of it is said at the top.
  await b.reads({ is: 'filled', words: 'Your SOL order at $58.90 filled: $20 at 3×.', endedAt: 1_766_700_000 }, 9_000)
  assert.deepEqual(b.said, ['top ok: Your SOL order at $58.90 filled: $20 at 3×.'])
})

test('nobody answered, and part of it has filled: the rest wasn’t cancelled, and nothing asks you to press what isn’t there', async () => {
  const b = bench()
  void b.run('leave')
  await b.fails(LOST)
  assert.equal(b.ask()?.words, 'Nobody has answered yet. Your account will show whether it’s cancelled.')
  // Its trade is on the page now, and what becomes of the cancel is said at the top.
  b.book.asks.visit('a trade')
  await b.reads({ is: 'filling', filled: 0.4, words: '$8 of your $20 filled at $58.90.' }, 5_000)
  assert.deepEqual(b.said, ['error: SOL: The rest wasn’t cancelled, so it can still fill.'])
})

test('the page an answer comes back to: the same market also after a visit elsewhere, and never over a newer order there', () => {
  const page = createPage()
  const it = order()
  const d: Draft = { side: 'long', amount: 20, lev: 3, stop: 57, target: 63, at: 58.9 }
  const took: string[] = []
  const take = (whose: string) => (_: Draft, was: string) => took.push(`${whose}: ${was}`) > 0
  page.is({ at: 'me:SOL', list: [it], take: take('first') })
  // Away to Agent, and back: it's another page by then, of the same market.
  page.left('me:SOL')
  assert.deepEqual([page.here('me:SOL'), page.take('me:SOL', it, d, 'gone')], [false, false])
  page.is({ at: 'me:SOL', list: [it], take: take('second') })
  assert.deepEqual([page.here('me:SOL'), page.take('me:SOL', it, d, 'cancelled')], [true, true])
  // Another market's page, or somebody else's.
  assert.deepEqual([page.here('me:BTC'), page.take('me:BTC', it, d, 'gone')], [false, false])
  // One made on another device waits there meanwhile; one that's over, or on another market, is nothing to it.
  page.is({ at: 'me:SOL', list: [it, order()], take: take('third') })
  assert.equal(page.take('me:SOL', it, d, 'cancelled'), false)
  page.is({ at: 'me:SOL', list: [it, order({ endedAt: 5 }), order({ symbol: 'BTC' })], take: take('fourth') })
  assert.equal(page.take('me:SOL', it, d, 'cancelled'), true)
  assert.deepEqual(took, ['second: cancelled', 'fourth: cancelled'])
})

test('a plain no is said on the page, and the order waits on', async () => {
  const b = bench()
  void b.run('leave')
  await b.fails('You’re signed out. Connect your wallet again.')
  assert.deepEqual([b.ask().is, b.ask().words], ['not', 'You’re signed out. Connect your wallet again.'])
  assert.equal(heardOf(b.it.id), undefined)
  void b.run('leave')
  assert.equal(b.times(), 2, 'and it can be pressed again')
  await b.answers('cancelled', DONE)
})

test('somebody else is signed in by then: their account says nothing about it, and nothing is left waiting for it', async () => {
  const b = bench()
  void b.run('change')
  await b.fails(LOST)
  b.book.read([], Date.now() + 9_000)
  assert.equal(b.ask(), undefined)
  assert.deepEqual([b.said, b.inHand], [[], []])
})

test('it had never got to the exchange: the order is in your hand all the same, and you’re told why', async () => {
  const b = bench()
  void b.run('change')
  await b.answers('failed', 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.')
  assert.equal(b.inHand[0]?.was, 'Your SOL order at $58.90 is over, so nothing waits there now.')
  assert.deepEqual(b.said, ['plain: SOL: It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.'])
})
