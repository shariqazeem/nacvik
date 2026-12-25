import assert from 'node:assert/strict'
import { test } from 'node:test'
import { itsWords, lastMove, tradesWords, until0 } from '../components/screens/account/words'
import { legOf } from '../components/screens/account/wire'
import { whyOld } from '../components/screens/money/have'
import { foundIn, saysOf, theirs } from '../components/screens/read/found'
import type { Finding } from '../lib/agent/learn'
import { sizeOut, type RealActivity, type RealView } from '../lib/client/real'
import { REAL_LIMITS } from '../lib/live/limits'
import type { PositionView } from '../lib/views'

/** What Account and Read any trader say about money: every sentence that depends on more than one number. */

const now = Math.floor(Date.now() / 1000)
const quiet = { pnl: 0, stopped: false, mineStopped: false, stopUsd: 10.6, agentStopUsd: 10 }
const real = (o: Partial<RealView> = {}) => ({ size: sizeOut(), limits: REAL_LIMITS, today: quiet, test: null, ...o })

test('how long a stopped day still is', () => {
  const at = (h: number, m: number, s = 0) => until0(Date.UTC(2026, 11, 24, h, m, s))
  assert.deepEqual([at(18, 48), at(19, 0), at(23, 48), at(23, 59, 30)], ['5 h 12 min', '5 h', '12 min', '1 min'])
})

test('what your agent may do with your money, and never more than that', () => {
  const said = (...a: Parameters<typeof itsWords>) => { const { words, more = '' } = itsWords(...a); return (words + more).replace('\u00a0', ' ') }
  assert.equal(said(real(), 'learning', false), 'It can’t use this yet')
  assert.equal(said(real(), 'learning', false, true), 'It can’t use this now') // it has traded with it before
  assert.equal(said(real(), 'ready', false), '$25 a trade, once you unlock it')
  assert.equal(said(real(), 'trading', true), 'It asks you before each trade')
  assert.equal(said(real(), 'trading', false), '$25 a trade, 3× at most')
  // Its day is over: at its own limit, or because yours is.
  assert.equal(said(real({ today: { ...quiet, stopped: true } }), 'trading', false), 'Done for today, at −$10')
  assert.equal(said(real({ today: { ...quiet, stopped: true, mineStopped: true } }), 'trading', false), 'It waits too, until 00:00 UTC')
  // A live test comes before all of it: it's real money while it still learns.
  const running = { id: 1, startedAt: now, until: now + 9, endedAt: null, end: null, trades: 3, open: 1, closed: 2, wins: 1, pnl: 0.4 }
  assert.equal(said(real({ test: running }), 'learning', false), 'Live test, 3 of 10 trades')
  assert.equal(said(real({ test: { ...running, endedAt: now } }), 'learning', false), 'It can’t use this yet')
  // What's left out where there's no room never turns the rest into something else.
  for (const [state, o] of [['ready', {}], ['trading', {}], ['trading', { today: { ...quiet, stopped: true } }]] as const) assert.match(itsWords(real(o), state, false).words, /^(\$25 a trade|Done for today)$/)
})

test('money in and out: what’s on its way comes first, and what failed says so', () => {
  const a = (kind: 'deposit' | 'withdraw', status: RealActivity['status'], amount: number, ago = 0) => ({ kind, status, amount, at: now - ago, tx: null }) as RealActivity
  const said = (list: RealActivity[], empty = false) => lastMove(list, empty).join('').replace('\u00a0', ' ')
  assert.equal(said([a('deposit', 'done', 200, 86400 * 400), a('withdraw', 'pending', 40, 60)]), '$40 on its way out')
  assert.equal(said([a('deposit', 'pending', 25000, 60)]), '$25,000 on its way in')
  assert.equal(said([{ ...a('deposit', 'pending', 25, 600), unsure: true }]), '$25 not confirmed yet')
  assert.equal(said([a('deposit', 'failed', 25)]), '$25 didn’t go through')
  assert.equal(said([a('withdraw', 'done', 61.2)]), '$61.20 out, today')
  assert.match(said([a('deposit', 'done', 200, 86400 * 9)]), /^\$200 in, \d+ \w+/)
  assert.deepEqual([said([], true), said([])], ['None yet', 'None here yet'])
})

test('a number nobody has read is never said, and an old one says it’s old', () => {
  assert.equal(whyOld({ state: 'here', all: 0, free: 0 }), null)
  assert.equal(whyOld({ state: 'reading', all: null, free: null }), null)
  assert.equal(whyOld({ state: 'silent', all: 188.2, free: 188.2 }), 'Pacifica isn’t answering. This is the last it said.')
  assert.equal(whyOld({ state: 'failed', all: null, free: null }), 'Nacvik isn’t answering. Trying again.')
})

test('how many trades a number is made of', () => {
  assert.deepEqual([tradesWords(1), tradesWords(14), tradesWords(160)], ['1 trade', '14 trades', '160 trades'])
})

test('a trade on the wire begins where the one before it ended, and ends at what it made after fees', () => {
  const p = (o: Partial<PositionView>) => ({ id: 1, side: 'long', entry: 100, exit: 102, stop: 98, size: 300, pnl: 5.79, ...o }) as PositionView
  for (const [q, path] of [
    [p({}), undefined],
    [p({}), [0, -0.4, 0.7, 1]],
    [p({ side: 'short', exit: 103, stop: 102, pnl: -9.42 }), [0, 0.6, -1.5]],
    [p({ stop: null, exit: 91, pnl: -27.4 }), undefined],
  ] as const) {
    const { went } = legOf(q, 'you', path as number[] | undefined)
    assert.ok(Math.abs(went[0]) < 1e-9 && Math.abs(went[went.length - 1] - q.pnl!) < 1e-9, `${went[0]} … ${went[went.length - 1]}`)
    assert.ok(went.every(Number.isFinite))
  }
})

test('someone else’s trades, told about them', () => {
  const f = (key: string, title: string, impact: number, n = 7) => ({ key, kind: impact > 0 ? 'edge' : 'mistake', title, detail: '', trades: Array.from({ length: n }, (_, i) => i), impact }) as Finding
  assert.equal(saysOf(f('revenge', 'You trade again right after a loss', -20)), '7 straight after a loss')
  assert.equal(saysOf(f('side', 'Your longs lose', -3)), '7 longs')
  assert.equal(saysOf(f('because-x', '“Breakout” pays', 3)), '7 for “Breakout”')
  const [pays, costs] = foundIn({ best: [f('with-trend', '', 2), f('at-level', '', 9), f('planned', '', 0)], mistakes: [f('chasing', 'You keep buying pumps', -1), f('revenge', '', -8)] })
  assert.deepEqual([pays.map(x => x.key), costs.map(x => x.key)], [['at-level', 'with-trend'], ['revenge', 'chasing']])
  assert.equal(theirs('You closed them while your stop was near. It cost you $3.'), 'They closed them while their stop was near. It cost them $3.')
})
