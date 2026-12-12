import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextStep, type NextIn } from '../lib/agent/next'

const base: NextIn = { wallet: true, funded: true, coming: false, closed: 0, open: null, ask: null, its: null, judge: 0, step: 0, calls: 0, yes: 0 }

test('signed out: lesson one, tried on the live chart with nothing placed', () => {
  const n = nextStep({ ...base, wallet: false })
  assert.equal(n.key, 'connect')
  assert.equal(n.cta, 'Try lesson one')
  assert.equal(n.lesson, 1)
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

test('the five lessons in order, then the strategy, the calls, the yeses, on its own', () => {
  assert.equal(nextStep({ ...base, closed: 2 }).eyebrow, 'Next · Lesson 3 of 5 · Cost')
  assert.equal(nextStep({ ...base, closed: 2 }).cta, 'Start lesson 3')
  assert.equal(nextStep({ ...base, closed: 5, step: 0 }).eyebrow, 'Your strategy')
  assert.equal(nextStep({ ...base, closed: 5, step: 1, calls: 2, judge: 1 }).cta, 'Judge it')
  assert.equal(nextStep({ ...base, closed: 5, step: 1, calls: 2, judge: 2 }).cta, 'Judge 2 calls')
  assert.equal(nextStep({ ...base, closed: 5, step: 1, calls: 2 }).key, 'calls')
  assert.equal(nextStep({ ...base, closed: 6, step: 2, yes: 1 }).sub, 'Two more yeses on real trades, then it can trade on its own.')
  assert.equal(nextStep({ ...base, closed: 9, step: 3 }).key, 'own')
})
