import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampDraft, AGENT_LIMITS, MIND_V } from '../lib/agent/mind'
import type { Strategy } from '../lib/agent/learn'

const base: Strategy = {
  markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }],
  sides: ['long'],
  withTrendOnly: true,
  entry: 'trend',
  maxMove1h: 0.04,
  leverage: 3,
  marginPct: 0.1,
  stopPct: 0.02,
  targetPct: 0.04,
  cooldownMin: 15,
  maxPerDay: 6,
  rules: [],
}

test('whatever Claude proposes, the strategy stays inside the hard limits', () => {
  const s = clampDraft(
    { headline: 'You trade SOL at 20×', rules: [{ text: 'Go big', why: 'It worked once', trades: [] }], markets: ['pac-DOGE'], sides: ['long', 'short'], entry: 'level', rsi: null, rangeH: null, withTrendOnly: false, leverage: 20, marginPct: 0.9, stopPct: 0.5, targetPct: 0.01, cooldownMin: 0, maxPerDay: 50 },
    base,
  )
  assert.ok(s.leverage <= AGENT_LIMITS.maxLeverage, `leverage ${s.leverage}`)
  assert.ok(s.marginPct <= 0.2 && s.stopPct <= 0.08 && s.maxPerDay <= 6 && s.cooldownMin >= 15)
  assert.ok(s.targetPct >= 1.5 * s.stopPct)
  // A market you've never traded never gets in.
  assert.deepEqual(s.markets.map(m => m.id), ['pac-SOL'])
  assert.equal(s.by, 'claude')
  assert.equal(s.headline, 'You trade SOL at 20×')
  assert.equal(s.v, MIND_V, 'which writing rules wrote it, so an older one is written again')
})

test('the stop always triggers before liquidation, lowering leverage if it has to', () => {
  const s = clampDraft({ headline: '', rules: [], markets: ['pac-SOL'], sides: ['long'], entry: 'trend', rsi: null, rangeH: null, withTrendOnly: true, leverage: 5, marginPct: 0.1, stopPct: 0.08, targetPct: 0.2, cooldownMin: 30, maxPerDay: 3 }, base)
  assert.ok(s.stopPct < 0.8 * (1 / s.leverage - 0.5 / 20), `stop ${s.stopPct} at ${s.leverage}×`)
})

test('the way in it writes is one its rules can find, with its own numbers kept to what it reads', () => {
  const d = { headline: '', rules: [], markets: [], sides: ['long' as const], withTrendOnly: false, leverage: 3, marginPct: 0.1, stopPct: 0.015, targetPct: 0.03, cooldownMin: 60, maxPerDay: 2 }
  const rsi = clampDraft({ ...d, entry: 'reversal', rsi: 25, rangeH: 12 }, base)
  assert.deepEqual([rsi.entry, rsi.rsi, rsi.rangeH], ['reversal', 25, undefined])
  assert.equal(clampDraft({ ...d, entry: 'reversal', rsi: 70, rangeH: null }, base).rsi, 30, 'over 70 for a short is under 30 for a long')
  assert.equal(clampDraft({ ...d, entry: 'reversal', rsi: null, rangeH: null }, base).rsi, undefined, 'the usual one isn’t written')
  assert.equal(clampDraft({ ...d, entry: 'breakout', rsi: null, rangeH: 20 }, base).rangeH, 24)
  assert.equal(clampDraft({ ...d, entry: 'breakout', rsi: null, rangeH: 1 }, base).rangeH, 4)
})
