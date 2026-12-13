import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextStep, type NextIn } from '../lib/agent/next'

const base: NextIn = { wallet: true, funded: true, coming: false, closed: 0, open: null, ask: null, its: null, state: 'learning', count: '0 of 5 trades', says: 'I learn from your trades and the marks you draw.' }

test('signed out: lesson one, tried on the live chart with nothing placed', () => {
  const n = nextStep({ ...base, wallet: false })
  assert.equal(n.key, 'connect')
  assert.equal(n.cta, 'Try lesson one')
  assert.equal(n.lesson, 1)
})

test('Start here before any money: signed out or not yet funded, with no trades, until it is done or skipped', () => {
  const n = nextStep({ ...base, wallet: false, start: 0 })
  assert.deepEqual([n.key, n.eyebrow, n.cta, n.to], ['start', 'Start here · 7 steps', 'Start here', 'start'])
  assert.deepEqual([nextStep({ ...base, funded: false, start: 3 }).eyebrow, nextStep({ ...base, funded: false, start: 3 }).cta], ['Start here · step 4 of 7', 'Continue'])
  assert.equal(nextStep({ ...base, funded: false, start: null }).key, 'fund', 'done or skipped')
  assert.equal(nextStep({ ...base, funded: false, closed: 2, start: 0 }).key, 'fund', 'your trades already teach it')
  assert.equal(nextStep({ ...base, start: 0 }).key, 'lesson', 'funded: lesson one, for real')
  assert.equal(nextStep({ ...base, funded: false, start: 0, ask: { symbol: 'SOL', side: 'long' } }).key, 'answer', 'what is waiting still comes first')
  assert.equal(nextStep({ ...base, funded: false, coming: true, start: 0 }).key, 'coming')
})

test('what is waiting comes first: its question, then your open trade, then its own', () => {
  const s = { ...base, ask: { symbol: 'SOL', side: 'long' as const }, open: { symbol: 'BTC', side: 'short' as const, pnl: -0.2 }, its: { symbol: 'ETH', side: 'long' as const, pnl: 0.1 } }
  assert.equal(nextStep(s).key, 'answer')
  assert.equal(nextStep({ ...s, ask: null }).key, 'open')
  assert.equal(nextStep({ ...s, ask: null }).title, 'Open, −$0.20 now.')
  assert.equal(nextStep({ ...s, ask: null, open: null }).key, 'its-open')
})

test('money before lessons: on its way, then add USDC', () => {
  assert.equal(nextStep({ ...base, funded: false, coming: true }).key, 'coming')
  assert.equal(nextStep({ ...base, funded: false }).to, 'deposit')
})

test('the five lessons in order, then where your agent is: learning, ready, trading', () => {
  assert.equal(nextStep({ ...base, closed: 2 }).eyebrow, 'Next · Lesson 3 of 5 · Cost')
  assert.equal(nextStep({ ...base, closed: 2 }).cta, 'Start lesson 3')
  assert.match(nextStep({ ...base, closed: 2 }).sub, /Your agent learns from it too\.$/)
  const l = nextStep({ ...base, closed: 5, count: '6 of 10 practice trades', says: 'I’m practising your strategy: 4 more practice trades, then I’ll tell you if I’m ready.' })
  assert.equal(l.key, 'learning')
  assert.equal(l.eyebrow, 'Learning · 6 of 10 practice trades')
  assert.equal(l.title, 'I’m practising your strategy: 4 more practice trades, then I’ll tell you if I’m ready.')
  assert.equal(l.to, 'agent')
  const r = nextStep({ ...base, closed: 7, state: 'ready', count: 'Ready to unlock' })
  assert.equal(r.key, 'ready')
  assert.equal(r.title, 'Your agent says it’s ready.')
  assert.equal(r.cta, 'See why')
  assert.equal(nextStep({ ...base, closed: 9, state: 'trading' }).key, 'own')
})
