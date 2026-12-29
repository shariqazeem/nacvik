import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claim, endedNow, goneWords, hasRead, onReading, overWords, setHeard, tellEnded, whereIs } from '../components/app/ended'
import { readingOf } from '../components/screens/trade/fate'
import { createSent, hear, type Going } from '../components/screens/trade/sent'
import type { RealAtPrice, RealView } from '../lib/client/real'

/** What became of orders that waited at a price, each said once, wherever you are in the app. */

const order = (id: number, o: Partial<RealAtPrice> = {}) => ({ id, symbol: 'SOL', side: 'long', price: 58.9, is: 'waiting', words: '', endedAt: null, ...o }) as RealAtPrice
const over = (id: number, is: RealAtPrice['is'] = 'filled', o: Partial<RealAtPrice> = {}) => order(id, { is, endedAt: 1_766_700_000, words: `Your SOL order ${id} is over.`, ...o })
const plain = (words: string) => words.replaceAll('\u2060', '')
/** A page that's open: what it's told with each reading of the account, and what it says at the top. */
function page() {
  const was = new Map<number, RealAtPrice>()
  const said: string[] = []
  return { said, reads: (...list: RealAtPrice[]) => tellEnded(was, list, (words, kind) => void said.push(`${kind}: ${plain(words)}`)) }
}

test('one that was waiting a moment ago and is over is said once', () => {
  const was = new Map<number, RealAtPrice>()
  const ids = (list: RealAtPrice[]) => endedNow(was, list).over.map(o => o.id)
  assert.deepEqual(ids([order(3), order(4)]), [])
  assert.deepEqual(ids([over(4), order(3)]), [4])
  assert.deepEqual(ids([over(4), order(3)]), [], 'and not again while the account still lists it')
  assert.deepEqual(ids([over(3, 'expired'), over(4)]), [3])
  assert.deepEqual(ids([]), [])
})

test('nobody answered, and you’ve gone to another page: your account settles it there too', () => {
  const said: string[] = []
  const sent = createSent<Going>((words, kind) => void said.push(`${kind}: ${plain(words)}`))
  const off = onReading((r, whose) => hear(sent, 'you', whose, readingOf(r), s => `${s.symbol} is open`))
  const t = Date.now()
  const real = (o: Partial<RealView> = {}) => ({ positions: [], orders: [], placing: [], atPrice: [], askedAt: t + 60_000, ...o }) as unknown as RealView
  sent.send('me:SOL', { of: 'me:SOL', symbol: 'SOL', whose: 'me', after: 0 }).unsure('Nobody knows yet.')
  sent.send('me:BTC', { of: 'me:BTC', symbol: 'BTC', whose: 'me', after: 0 }).unsure('Nobody knows yet.')
  said.length = 0
  hasRead(real({ positions: [{ symbol: 'BTC' }] as RealView['positions'] }), 'someone else')
  assert.deepEqual(said, [], 'not by somebody else’s account')
  hasRead(real({ positions: [{ symbol: 'BTC' }] as RealView['positions'] }), 'me')
  assert.deepEqual(said, ['error: SOL: It didn’t reach the exchange. Nothing was bought.', 'ok: BTC is open'])
  hasRead(real(), 'me')
  off()
  assert.equal(said.length, 2, 'each of them once')
})

test('one that was over before you came is no news, and neither is one you cancelled with a button here', () => {
  const p = page()
  p.reads(over(9), order(10))
  setHeard(10, 'cancelled', 'You cancelled your SOL order at $58.90.')
  p.reads(over(10, 'cancelled'), over(9))
  assert.deepEqual(p.said, [])
})

test('two that end in the same reading are both said, and three are one sentence', () => {
  const p = page()
  p.reads(order(21), order(22, { symbol: 'BTC' }))
  p.reads(over(21, 'filled', { words: 'Your SOL order at $58.90 filled: $20 at 3×.' }), over(22, 'cancelled', { symbol: 'BTC', words: 'You lowered your limits, so your BTC order at $84,000 was taken back.' }))
  assert.deepEqual(p.said, ['ok: Your SOL order at $58.90 filled: $20 at 3×. You lowered your limits, so your BTC order at $84,000 was taken back.'])
  const many = (...is: [RealAtPrice['is'], string][]) => overWords(is.map(([x, symbol], i) => over(100 + i, x, { symbol })))
  assert.equal(many(['cancelled', 'BTC'], ['filled', 'SOL'], ['cancelled', 'HYPE']), 'Your SOL order filled, and your BTC and HYPE orders were cancelled.')
  assert.equal(many(['cancelled', 'BTC'], ['cancelled', 'SOL'], ['cancelled', 'HYPE']), 'Your BTC, SOL and HYPE orders were cancelled.')
  assert.equal(many(['part', 'BTC'], ['filled', 'SOL'], ['expired', 'HYPE'], ['failed', 'ETH']), 'Your SOL order filled, your BTC order filled in part, your HYPE order ran out, and your ETH order never got to the exchange.')
})

test('a sentence that doesn’t say which one it’s about gets its name', () => {
  const p = page()
  p.reads(order(31))
  p.reads(over(31, 'part', { words: '$8 of your $20 filled at $58.90. The rest was taken back.' }))
  assert.deepEqual(p.said, ['ok: SOL: $8 of your $20 filled at $58.90. The rest was taken back.'])
})

test('the page slept while one ended, and the account doesn’t list it any more: you’re told where to look, once', () => {
  const p = page()
  p.reads(order(41), order(42, { symbol: 'BTC' }))
  p.reads(order(42, { symbol: 'BTC' }))
  p.reads(order(42, { symbol: 'BTC' }))
  assert.deepEqual(p.said, ['plain: Your SOL order at $58.90 isn’t waiting any more. Your trades show whether it filled.'])
  assert.equal(goneWords([order(1), order(2, { symbol: 'BTC' })]), 'Your SOL and BTC orders aren’t waiting any more. Your trades show whether they filled.')
})

test('someone on the page sees to it themselves: then nothing is said at the top, until they’re done', () => {
  const p = page()
  const theirs: number[] = []
  const done = claim(o => o.id === 51 && theirs.push(o.id) > 0)
  p.reads(order(51), order(52, { symbol: 'BTC' }))
  p.reads(over(51), over(52, 'filled', { symbol: 'BTC', words: 'Your BTC order filled.' }))
  assert.deepEqual(theirs, [51])
  assert.deepEqual(p.said, ['ok: Your BTC order filled.'])
  done()
  p.reads(order(53))
  p.reads(over(53))
  assert.deepEqual(p.said.slice(1), ['ok: Your SOL order 53 is over.'])
})

test('for someone who has gone on: what stands there now, and not what stood there when it was sent', () => {
  assert.equal(whereIs(order(61)), 'Your SOL order waits at $58.90')
  assert.equal(plain(whereIs(order(61, { is: 'filling', words: '$8 of your $20 filled at $58.90. Its stop is being set.' }))), 'SOL: $8 of your $20 filled at $58.90. Its stop is being set.')
  assert.equal(plain(whereIs(order(61, { is: 'leaving', words: 'It’s being cancelled.' }))), 'SOL: It’s being cancelled.')
  assert.equal(whereIs(over(61, 'filled', { words: 'Your SOL order at $58.90 filled: $20 at 3×.' })), 'Your SOL order at $58.90 filled: $20 at 3×.')
  assert.equal(whereIs(undefined), '', 'it’s off the list: nobody knows any more')
})
