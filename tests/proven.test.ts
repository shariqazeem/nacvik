import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * With real money it trades only rules its practice has proved: a change joins its real trades after five practice
 * trades at $0 or better; a change that only makes it safer joins at once; drift in a number isn't a change.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-proven-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { db } = await import('../lib/db')
const { diffRules, provenRules, waitingOf, PROVE_TRADES } = await import('../lib/agent/proven')
const { stepsOf } = await import('../lib/agent/steps')
type Strategy = Parameters<typeof diffRules>[0]

const base: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.015, targetPct: 0.03, cooldownMin: 30, maxPerDay: 4, rules: [] }
const W = 'Proven111111111111111111111111111111111111111'

test('what changed, and whether it only makes it safer', () => {
  assert.deepEqual(diffRules(base, { ...base, stopPct: 0.016, targetPct: 0.032 }), [], 'drift by a quarter or less is no change')
  assert.deepEqual(diffRules(base, { ...base, sides: ['long', 'short'] }), [{ key: 'sides', safer: false, words: 'both ways' }])
  assert.deepEqual(diffRules({ ...base, sides: ['long', 'short'] }, base), [{ key: 'sides', safer: true, words: 'long only' }])
  assert.deepEqual(diffRules(base, { ...base, withTrendOnly: true, stopPct: 0.01 }).map(d => [d.key, d.safer]), [['trend', true], ['stop', true]])
  assert.deepEqual(diffRules(base, { ...base, targetPct: 0.05 }).map(d => [d.key, d.safer, d.words]), [['target', false, 'take profit 5%']])
  assert.deepEqual(diffRules(base, { ...base, markets: [...base.markets, { id: 'pac-ETH', symbol: 'ETH', maxLeverage: 20 }] }).map(d => [d.key, d.safer, d.words]), [['markets', false, 'ETH too']])
  assert.deepEqual(diffRules(base, { ...base, leverage: 2, maxPerDay: 2, cooldownMin: 60 }).every(d => d.safer), true)
})

test('a change waits for five practice trades at $0 or better; one that only makes it safer joins at once', () => {
  const t = 1_800_000_000
  const unlocked = t - 86_400
  // Unlocked with the rules it was ready with: those are kept.
  assert.equal(provenRules(W, base, unlocked, t).strategy, base)
  // Your next trades add shorts: real trades keep long only, and it says so once.
  const both = { ...base, sides: ['long', 'short'] as Strategy['sides'] }
  const a = provenRules(W, both, unlocked, t + 60)
  assert.deepEqual(a.strategy.sides, ['long'])
  assert.deepEqual([a.waiting?.changes, a.waiting?.kept, a.waiting?.n, a.waiting?.need], [['both ways'], ['long only'], 0, PROVE_TRADES])
  provenRules(W, both, unlocked, t + 120)
  const held = stepsOf(W, { account: 'real' }).filter(x => x.text.startsWith('My rules changed (both ways)'))
  assert.equal(held.length, 1)
  assert.equal(held[0].text, 'My rules changed (both ways). My real trades keep long only until the new rules hold up in 5 practice trades at $0 or better.')

  // Its practice of the new rules: four trades, then a fifth that leaves it at −$0.10. Not proved.
  const practise = (pnl: number, i: number) =>
    db()
      .prepare("INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funded_at, status, opened_at, closed_at, pnl, reason, hi, lo) VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'short', 3, 20, 20, 60, 0.6, 100, 133, 101.5, 97, 0.024, ?, 'closed', ?, ?, ?, ?, 100, 100)")
      .run(W, t + 200 + i, t + 200 + i, t + 300 + i, pnl, pnl < 0 ? 'stop' : 'target')
  ;[0.4, -0.3, 0.2, -0.3].forEach(practise)
  assert.deepEqual(waitingOf(W, unlocked)?.n, 4)
  practise(-0.1, 4)
  const b = provenRules(W, both, unlocked, t + 600)
  assert.deepEqual([b.strategy.sides, b.waiting?.n, b.waiting?.pnl], [['long'], 5, -0.1])
  // A sixth puts it at $0 or better: the new rules join its real trades, said once.
  practise(0.3, 5)
  const c = provenRules(W, both, unlocked, t + 700)
  assert.deepEqual([c.strategy.sides, c.waiting], [['long', 'short'], null])
  assert.ok(stepsOf(W, { account: 'real' }).some(x => x.text === 'My new rules held up in practice: 6 trades, +$0.20. I use them with real money now.'))
  assert.equal(waitingOf(W, unlocked), null)

  // Only safer: one side, only with the 1-hour trend. At once.
  const safer = { ...both, sides: ['long'] as Strategy['sides'], withTrendOnly: true }
  assert.equal(provenRules(W, safer, unlocked, t + 800).strategy, safer)
  assert.ok(stepsOf(W, { account: 'real' }).some(x => x.text === 'My rules changed only to be safer (long only and only with the 1-hour trend), so my real trades use them at once.'))

  // Taken back and unlocked again: the rules it has then are the ones kept.
  const later = { ...safer, targetPct: 0.06 }
  assert.equal(provenRules(W, later, unlocked + 10_000, t + 900).strategy, later)
})
