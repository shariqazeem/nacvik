import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanCheck, riskAtStop } from '../lib/graduation/rules'

const cleanFacts = { stopPct: 0.02, riskPct: 0.1, leverage: 3 }

test('a stop, sane risk and leverage: clean, whatever the PnL', () => {
  assert.deepEqual(cleanCheck(cleanFacts), { clean: true, broken: [] })
  assert.ok(Math.abs(riskAtStop(cleanFacts) - 0.006) < 1e-12)
})

test('each broken rule is named', () => {
  assert.deepEqual(cleanCheck({ ...cleanFacts, stopPct: null }).broken, ['stop', 'risk'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, leverage: 20 }).broken, ['leverage'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, widened: true }).broken, ['widened'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, lastResult: 'loss', sinceLastMin: 4, sizeVsLast: 2 }).broken, ['after-loss'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, reviewedNo: true }).broken, ['review'])
})
