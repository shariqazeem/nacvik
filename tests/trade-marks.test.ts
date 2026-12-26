import assert from 'node:assert/strict'
import test from 'node:test'
import { aboutMark, cameWords } from '../components/screens/trade/marks'

const H = 3_600_000
/** Hours of candles that go through these closes, each a little wider than its step. */
const hours = (closes: number[]) => closes.map((c, i) => ({ ts: 1_700_000_000_000 + i * H, h: Math.max(c, closes[i - 1] ?? c) + 0.05, l: Math.min(c, closes[i - 1] ?? c) - 0.05, c }))
const o = { its: [] as number[], tol: 0.003, now: 1_700_000_000 + 40 * 3600, price: null as number | null }

test('what price did there, in one sentence', () => {
  const h = (came: number, turned: number, through: number, now = false) => cameWords({ came, turned, through, now }, 'in 5 days')
  assert.equal(h(0, 0, 0), 'Price hasn’t come to it in 5 days')
  assert.equal(h(1, 1, 0), 'Price came to it once in 5 days and turned')
  assert.equal(h(1, 0, 1), 'Price came to it once in 5 days and went through')
  assert.equal(h(2, 2, 0), 'Price came to it twice in 5 days and turned both times')
  assert.equal(h(4, 4, 0), 'Price came to it 4 times in 5 days and turned every time')
  assert.equal(h(3, 2, 1), 'Price came to it 3 times in 5 days, turned twice and went through once')
  assert.equal(h(1, 0, 0, true), 'Price came to it once in 5 days and is there now')
  assert.equal(h(3, 1, 1, true), 'Price came to it 3 times in 5 days, turned once, went through once and is there now')
})

test('a level both of you have is one level', () => {
  const cs = hours(Array.from({ length: 48 }, () => 60))
  const its = [57.58, 61]
  assert.deepEqual(aboutMark({ kind: 'level', price: 57.62 }, { ...o, its, hourly: cs }), { title: 'Your level at 57.62', why: 'It has 57.58, the same level' })
  assert.equal(aboutMark({ kind: 'level', price: 57.58 }, { ...o, its, hourly: cs }).why, 'It has this one too')
  assert.equal(aboutMark({ kind: 'level', price: 55 }, { ...o, its, hourly: cs }).why, 'Price hasn’t come to it in 2 days')
})

test('a zone and a line say where they are, and what price did there', () => {
  // Down to 57, up again, and through it the second time.
  const cs = hours([60, 59, 58, 57, 58, 59, 60, 59, 58, 57, 56, 55, 54, 53])
  const zone = aboutMark({ kind: 'zone', price: 56.8, price2: 57.2 }, { ...o, hourly: cs })
  assert.equal(zone.title, 'Your zone, 56.80 to 57.20')
  assert.equal(zone.why, 'Price came to it twice in a day, turned once and went through once')
  assert.equal(aboutMark({ kind: 'zone', price: 56.8, price2: 57.2 }, { ...o, its: [57], hourly: cs }).why, 'Its level at 57.00 is in it')
  const t = (i: number) => cs[i].ts / 1000
  const line = aboutMark({ kind: 'trend', price: 50, price2: 51, t1: t(1), t2: t(5) }, { ...o, now: t(13), hourly: cs })
  assert.equal(line.title, 'Your line, at 53.00 now')
  assert.match(line.why!, /since its first point/)
})

test('a note says itself', () => {
  assert.deepEqual(aboutMark({ kind: 'note', price: 57, t1: 1_700_000_000, text: 'Bounced here twice' }, { ...o, hourly: [] }), { title: 'Your note', why: '“Bounced here twice”' })
})

test('a Fib says how much of the move price has taken back', () => {
  const up = { kind: 'fib' as const, price: 50, price2: 60, t1: 1_700_000_000, t2: 1_700_036_000 }
  const why = (price: number | null, m = up) => aboutMark(m, { ...o, hourly: [], price }).why
  assert.equal(aboutMark(up, { ...o, hourly: [], price: 56 }).title, 'Your Fib, 0.618 at 53.82')
  assert.equal(why(56), 'Price has taken back 40% of the move')
  assert.equal(why(61), 'Price has gone on, above where it ended')
  assert.equal(why(49.5), 'Price has taken all of the move back')
  assert.equal(why(null), undefined)
  const down = { ...up, price: 60, price2: 50 }
  assert.equal(why(56, down), 'Price has taken back 60% of the move')
  assert.equal(why(49, down), 'Price has gone on, below where it ended')
})
