import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { heardOf, setHeard, whereIs } from '../components/app/ended'
import type { Reading } from '../components/screens/trade/fate'
import { presses } from '../components/screens/trade/meant'
import { createSent, hear, isSent, type Going } from '../components/screens/trade/sent'
import { steady } from '../components/screens/trade/steady'
import type { Pos } from '../components/venue/store'
import type { RealAtPrice, RealOrder } from '../lib/client/real'

/**
 * What you've sent, and an answer that comes when you're looking at something else. It changes its own and nothing else,
 * and what went wrong is always said somewhere.
 */

/** A book whose words in passing are kept instead of shown. */
function book<X extends object>() {
  const said: string[] = []
  const sent = createSent<X>((words, kind) => void said.push(`${kind}: ${words.replace('\u2060', '')}`))
  return { sent, said, is: (key: string) => sent.all()[key]?.is }
}
const settled = () => new Promise(r => setTimeout(r, 0))
const reading = (o: Partial<Reading> = {}): Reading => ({ open: [], orders: [], placing: [], waits: [], askedAt: Date.now(), whole: true, ...o })
type O = Going & { gap: number | null }
const order = (symbol: string, after = 0) => ({ of: symbol, symbol, whose: 'me', after, gap: null })

test('SOL is refused while you look at BTC: nothing of BTC changes, and it’s said in passing', async () => {
  const { sent, said, is } = book<O>()
  const leave = sent.visit('SOL')
  const sol = sent.send('SOL', order('SOL'))
  leave()
  sent.visit('BTC')
  const btc = sent.send('BTC', order('BTC'))
  await settled()
  const before = sent.all().BTC
  sol.refused('Not enough free USDC: $2.10 free.')
  assert.equal(sent.all().BTC, before)
  assert.equal(is('BTC'), 'going')
  assert.deepEqual(said, ['error: SOL: Not enough free USDC: $2.10 free.'])
  // Back on SOL, its reason stands there, and leaving it again is the end of it.
  assert.equal(is('SOL'), 'not')
  assert.equal(sent.all().SOL.words, 'Not enough free USDC: $2.10 free.')
  // What only one of them knows stays with it.
  btc.taken({ gap: 0.004 })
  assert.equal(sent.all().BTC.gap, 0.004)
  assert.equal(sent.all().SOL.gap, null)
  assert.equal(said.length, 1)
})

test('in front of you it’s said on the page and not twice; under a step or a list it’s said in passing too', () => {
  const { sent, said, is } = book<O>()
  sent.visit('SOL')
  sent.send('SOL', order('SOL')).refused('The price moved.')
  assert.equal(is('SOL'), 'not')
  assert.deepEqual(said, [])
  sent.cover(true)
  sent.send('SOL', order('SOL')).refused('The price moved.')
  assert.deepEqual(said, ['error: SOL: The price moved.'])
})

test('a stop that didn’t move is never silent: on another trade, on another page, or once it’s been put away', async () => {
  const { sent, said, is } = book<{ to: number }>()
  const line = { of: 'SOL:long', symbol: 'SOL', to: 56.2 }
  // You went on to BTC.
  let leave = sent.visit('SOL:long')
  const a = sent.send('SOL:long:stop', line)
  leave()
  leave = sent.visit('BTC:short')
  await settled()
  a.refused('The exchange was busy. Your stop is where it was.')
  assert.deepEqual(said.splice(0), ['error: SOL: The exchange was busy. Your stop is where it was.'])
  assert.equal(is('BTC:short:stop'), undefined)
  // You went to a page without a trade on it.
  leave()
  await settled()
  const b = sent.send('SOL:long:stop', line)
  b.refused('It didn’t move. Try again.')
  assert.deepEqual(said.splice(0), ['error: SOL: It didn’t move. Try again.'])
  // Its page has forgotten it, and the refusal comes after that.
  const c = sent.send('SOL:long:stop', line)
  sent.forget('SOL:long:stop')
  c.refused('It didn’t move. Try again.')
  assert.deepEqual(said.splice(0), ['error: SOL: It didn’t move. Try again.'])
})

test('a reason that came up just as you left is said once more; one you’ve had time to read isn’t', async () => {
  const { sent, said, is } = book<O>()
  const leave = sent.visit('SOL')
  sent.send('SOL', order('SOL')).refused('The price moved.')
  // You go on from it at once: it stays where it is.
  sent.read('SOL')
  assert.equal(is('SOL'), 'not')
  // The page only starts over: nothing's over yet.
  leave()
  const again = sent.visit('SOL')
  await settled()
  assert.equal(is('SOL'), 'not')
  assert.deepEqual(said, [])
  again()
  await settled()
  assert.equal(is('SOL'), undefined)
  assert.deepEqual(said.splice(0), ['error: SOL: The price moved.'])

  const last = sent.visit('SOL')
  sent.send('SOL', order('SOL')).refused('The price moved.')
  const real = Date.now
  Date.now = () => real() + 5_000
  try {
    last()
    await settled()
  } finally {
    Date.now = real
  }
  assert.equal(is('SOL'), undefined)
  assert.deepEqual(said, [])
})

test('a newer one has taken its place: the older answer is nothing to it', () => {
  const { sent, said } = book<{ to: number }>()
  sent.visit('SOL:long')
  const first = sent.send('SOL:long:stop', { of: 'SOL:long', symbol: 'SOL', to: 56.2 })
  const second = sent.send('SOL:long:stop', { of: 'SOL:long', symbol: 'SOL', to: 56.4 })
  first.refused('It didn’t move. Try again.')
  first.done()
  assert.equal(sent.all()['SOL:long:stop'].is, 'going')
  assert.equal(sent.all()['SOL:long:stop'].to, 56.4)
  second.done()
  assert.equal(sent.all()['SOL:long:stop'].is, 'done')
  assert.deepEqual(said, [])
})

test('nobody knows yet: it waits, the account decides, and it’s told where you are', async () => {
  const { sent, said, is } = book<O>()
  const leave = sent.visit('SOL')
  const sol = sent.send('SOL', order('SOL', 7))
  leave()
  sent.visit('BTC')
  sent.send('BTC', order('BTC', 7))
  await settled()
  sol.unsure('The exchange hasn’t answered yet. Your account will show whether your order opened.')
  assert.equal(is('SOL'), 'going')
  assert.equal(is('BTC'), 'going')
  assert.deepEqual(said.splice(0), ['error: SOL: The exchange hasn’t answered yet. Your account will show whether your order opened.'])
  const words = () => 'Your SOL long is open'
  // The server is still at it.
  hear(sent, 'you', 'me', reading({ askedAt: Date.now() + 60_000, placing: ['SOL', 'BTC'] }), words)
  assert.equal(is('SOL'), 'going')
  // Someone else's account says nothing about it.
  hear(sent, 'you', 'another', reading({ askedAt: Date.now() + 60_000 }), words)
  assert.equal(is('SOL'), 'going')
  hear(sent, 'you', 'me', reading({ open: [{ symbol: 'SOL', by: 'you' }], placing: ['BTC'] }), words)
  assert.equal(is('SOL'), 'done')
  assert.equal(is('BTC'), 'going')
  assert.deepEqual(said, ['ok: Your SOL long is open'])
})

test('left while it was still going: off the page, and what becomes of it is still said', () => {
  const { sent, said, is } = book<O>()
  sent.visit('SOL')
  const s = sent.send('SOL', order('SOL', 3))
  s.unsure('Nobody knows.')
  sent.leave('SOL')
  assert.equal(is('SOL'), 'left')
  const row = { id: 4, who: 'you', symbol: 'SOL', kind: 'open', error: 'The exchange never filled it.' } as unknown as RealOrder
  hear(sent, 'you', 'me', reading({ orders: [row] }), () => 'open')
  assert.equal(is('SOL'), undefined)
  assert.deepEqual(said, ['error: SOL: The exchange never filled it.'])
})

test('one at a price, and you’ve gone on: you hear how it stands now, once, and not that it waits when it has filled', () => {
  const row = (o: Partial<RealAtPrice> = {}) => ({ id: 900, symbol: 'SOL', side: 'long', price: 58.9, is: 'waiting', words: 'It waits until SOL falls to $58.90.', filled: 0, endedAt: null, ...o }) as RealAtPrice
  const there = (o: Partial<Going> = {}) => ({ ...order('SOL'), waits: { id: null, after: 899 }, ...o })
  const goes = (r: RealAtPrice, here = false) => {
    const { sent, said, is } = book<O>()
    sent.visit(here ? 'SOL' : 'BTC')
    sent.send('SOL', there())
    assert.ok(isSent(sent, r), 'until then the page that sent it tells of it')
    hear(sent, 'you', 'me', reading({ waits: [r] }), (s, its) => (s.waits ? whereIs(its) : 'open'))
    // One that was refused has been told here, so its end isn't said a second time.
    assert.equal(isSent(sent, r), r.is === 'unsure' || r.is === 'failed')
    return { said: said.map(w => w.replaceAll('\u2060', '')), is: is('SOL') }
  }
  const over = { endedAt: 1_766_700_000 }
  assert.deepEqual(goes(row()), { said: ['ok: Your SOL order waits at $58.90'], is: 'done' })
  assert.deepEqual(goes(row({ id: 901, is: 'filled', words: 'Your SOL order at $58.90 filled: $20 at 3×.', ...over })), { said: ['ok: Your SOL order at $58.90 filled: $20 at 3×.'], is: 'done' })
  assert.equal(heardOf(901)?.is, 'filled', 'nothing else says it a second time')
  assert.deepEqual(goes(row({ id: 902, is: 'filling', filled: 0.4, words: '$8 of your $20 filled at $58.90. Its stop is being set.' })), { said: ['ok: SOL: $8 of your $20 filled at $58.90. Its stop is being set.'], is: 'done' })
  assert.deepEqual(goes(row({ id: 903, is: 'failed', words: 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.', ...over })), { said: ['error: SOL: It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.'], is: 'not' })
  assert.deepEqual(goes(row({ id: 904, is: 'unsure', words: 'The exchange hasn’t confirmed it yet.' })), { said: [], is: 'going' })
  // In front of you the page shows it, and nothing is said.
  assert.deepEqual(goes(row({ id: 905 }), true), { said: [], is: 'done' })
  // You've cancelled it meanwhile, and know.
  setHeard(906, 'cancelled', 'You cancelled your SOL order at $58.90.')
  assert.deepEqual(goes(row({ id: 906, is: 'cancelled', words: 'You cancelled your SOL order at $58.90.', ...over })), { said: [], is: undefined })
})

test('refused, and a reading had caught it as it went out: the page has said why, so its end isn’t said again', () => {
  const sent = createSent<Going>(() => {})
  const row = (is: RealAtPrice['is']) => ({ id: 8, symbol: 'SOL', side: 'long', price: 58.9, is, words: 'Too large.', endedAt: is === 'failed' ? 5 : null }) as RealAtPrice
  const mine = sent.send('me:SOL', { of: 'SOL', symbol: 'SOL', whose: 'me', after: 0, waits: { id: null, after: 7 } })
  assert.ok(isSent(sent, row('sending')))
  mine.refused('Too large.')
  assert.ok(isSent(sent, row('failed')))
  assert.ok(!isSent(sent, { ...row('failed'), id: 7 }), 'not one from before')
  assert.ok(!isSent(sent, row('filled')))
})

test('given up on, and then the exchange has it after all: it’s on its way again', () => {
  const { sent, is } = book<O>()
  sent.visit('SOL')
  const s = sent.send('SOL', order('SOL'))
  s.refused('It didn’t reach the exchange. Nothing was bought.')
  assert.equal(is('SOL'), 'not')
  s.taken()
  assert.equal(is('SOL'), 'going')
  assert.equal(sent.all().SOL.words, null)
})

test('a trade that was there before the visit doesn’t become a new one while its beginning is being read', () => {
  const t = 1_766_500_000
  const pos = (o: Partial<Pos> = {}) => ({ symbol: 'SOL', side: 'short', by: 'agent', entry: 58.2, openedAt: t, ...o }) as Pos
  const from = new Map()
  const once = (p: Pos) => steady([p], from)[0]
  assert.equal(once(pos()).openedAt, t)
  // The stream says it's just been opened, and doesn't know by whom.
  const guess = once(pos({ openedAt: t + 7_000, by: 'you' }))
  assert.deepEqual([guess.openedAt, guess.by], [t, 'agent'])
  assert.deepEqual([once(pos({ openedAt: null, by: 'you' })).openedAt, once(pos()).by], [t, 'agent'])
  // The other way round: the guess came before the truth, and the truth counts.
  from.clear()
  once(pos({ openedAt: t + 7_000, by: 'you' }))
  const truth = once(pos())
  assert.deepEqual([truth.openedAt, truth.by], [t, 'agent'])
  // A few seconds between two sources are the same moment.
  assert.equal(once(pos({ openedAt: t + 4 })).openedAt, t)
  // At another price, or after the one before has gone, it's another trade.
  assert.equal(once(pos({ entry: 59, openedAt: t + 7_000 })).openedAt, t + 7_000)
  steady([], from)
  assert.equal(once(pos({ entry: 59, openedAt: t + 9_000 })).openedAt, t + 9_000)
  // Nobody has said it yet: then there's no time, and never 1970.
  steady([], from)
  assert.deepEqual([null, 0].map(openedAt => once(pos({ openedAt })).openedAt), [null, null])
  assert.equal(once(pos()).openedAt, t)
  assert.equal(once(pos({ openedAt: 0 })).openedAt, t)
})

/** A page that's pressed: every event at its own moment, and what `began` makes of the click that comes of it. */
function pressed(t: TestContext) {
  const page = new EventTarget()
  const began = presses(page)
  // Long into a visit. What happened has a moment of its own, and nothing here waits for it.
  const t0 = 1_000_000
  t.mock.method(performance, 'now', () => t0 + 20_000)
  const event = (type: string, at: number, more: object = {}) => Object.defineProperty(Object.assign(new Event(type), more), 'timeStamp', { value: t0 + at })
  const hear = (type: string, at: number, more?: object) => void page.dispatchEvent(event(type, at, more))
  const click = (at: number, detail: number) => Math.round(began(event('click', at, { detail })) - t0)
  return { hear, click, held: (at: number) => Math.round(began(event('', at)) - t0) }
}
/** Whether a press counts for what came at `seen`: useMeant's own rule. */
const counts = (began: number, seen: number, ms = 500) => began >= seen + ms

test('a press counts for what stood there when it began', t => {
  const { hear, click, held } = pressed(t)
  // A tap: the click comes with the end of it, and on some phones a little later.
  hear('pointerdown', 1_000)
  hear('pointerup', 1_090)
  assert.deepEqual([click(1_091, 1), click(1_390, 1)], [1_000, 1_000])
  // A finger that's still down, however long ago that was: its question ran out under it, or its trade opened.
  hear('pointerdown', 2_000)
  assert.equal(held(3_500), 2_000)
  hear('pointerup', 9_000)
  assert.equal(click(9_001, 1), 2_000)
  // A screen reader presses without a finger or a key, long after the last one or before there was any.
  assert.equal(click(15_000, 0), 15_000)
  assert.equal(pressed(t).click(4_000, 0), 4_000)
})

test('Enter held down is one press, however often it presses the button', t => {
  const { hear, click, held } = pressed(t)
  const enter = (at: number, repeat = false) => (hear('keydown', at, { key: 'Enter', repeat }), click(at, 0))
  // It opened the order. `Open long` stands there from 1,050 on, and the key is still down.
  assert.equal(enter(1_000), 1_000)
  for (let at = 1_500; at < 6_000; at += 33) assert.equal(counts(enter(at, true), 1_050), false)
  // Another key meanwhile changes nothing, and neither does the mouse.
  hear('keydown', 6_000, { key: 'Tab' })
  hear('keyup', 6_050, { key: 'Tab' })
  hear('pointerdown', 6_060)
  hear('pointerup', 6_070)
  assert.equal(counts(enter(6_100, true), 1_050), false)
  hear('keyup', 6_200, { key: 'Enter' })
  // Pressed again, it's a press.
  assert.equal(counts(enter(6_400), 1_050), true)
  // Space presses when it's let go, and a hold ends while it's still down.
  hear('keydown', 8_000, { key: ' ' })
  assert.equal(held(9_500), 8_000)
  hear('keyup', 9_600, { key: ' ' })
  assert.equal(click(9_600, 0), 8_000)
})

test('someone quick waits for one press at most', () => {
  const seen = 1_000
  // Nobody reads a new button and presses it within a quarter of a second, or notices a silence any sooner than that.
  for (let at = seen + 250; at < seen + 1_200; at += 7) for (const gap of [250, 400, 900]) assert.ok(counts(at, seen) || counts(at + gap, seen), `${at - seen} ms, then ${gap}`)
  // And the second half of a double tap, which began on what stood there before, never counts.
  for (let at = seen - 40; at < seen + 250; at += 7) assert.equal(counts(at, seen), false)
})
