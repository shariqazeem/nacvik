import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillPrice, grossPnl, hitLiquidation, liquidationPrice, maintenanceRate, slippage, stopProblem } from '../lib/practice/math'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`)

test('liquidation: 10x long on a 20x market sits 7.5% below entry', () => {
  close(maintenanceRate(20), 0.025)
  close(liquidationPrice(100, 'long', 10, 20), 92.5)
  close(liquidationPrice(100, 'short', 10, 20), 107.5)
})

test('liquidation at max leverage still leaves room', () => {
  close(liquidationPrice(100, 'long', 20, 20), 97.5)
  assert.equal(hitLiquidation('long', 97.5, 97.4), true)
  assert.equal(hitLiquidation('long', 97.5, 97.6), false)
})

test('fills: opening a long pays up, closing it sells lower', () => {
  close(fillPrice(100, 'long', 0.001, true), 100.1)
  close(fillPrice(100, 'long', 0.001, false), 99.9)
  close(fillPrice(100, 'short', 0.001, true), 99.9)
  close(fillPrice(100, 'short', 0.001, false), 100.1)
})

test('pnl both ways', () => {
  close(grossPnl('long', 2, 100, 110), 20)
  close(grossPnl('short', 2, 100, 110), -20)
})

test('slippage grows with size on thin tokens, capped at 3%', () => {
  assert.equal(slippage('perp', 1_000_000), 0.0002)
  close(slippage('token', 1_000, 1_000_000), 0.0005)
  close(slippage('token', 10_000, 100_000), 0.03)
})

test('stops must sit on the right side and before liquidation', () => {
  assert.equal(stopProblem('long', 100, 92.5, 95, 110), null)
  assert.match(stopProblem('long', 100, 92.5, 101, null)!, /below/)
  assert.match(stopProblem('long', 100, 92.5, 90, null)!, /liquidation/)
  assert.match(stopProblem('short', 100, 107.5, null, 101)!, /below/)
})

test('funding: under a tenth of a cent an hour is said in words, never $0.000', async () => {
  const { fundingLine } = await import('../components/nacvik/trade/useArm')
  assert.equal(fundingLine(0.000224), 'Funding costs this trade less than $0.001 an hour at today’s rate.')
  assert.equal(fundingLine(-0.0002), 'Funding pays this trade less than $0.001 an hour at today’s rate.')
  assert.equal(fundingLine(0.0123), 'Funding costs this trade $0.012 an hour at today’s rate.')
  assert.equal(fundingLine(-0.25), 'Funding pays this trade $0.25 an hour at today’s rate.')
})

test('money under a cent shows a tenth of a cent; just under, once rounded, is a plain cent', async () => {
  const { fine } = await import('../components/nacvik/trade/Cards')
  assert.equal(fine(0.0096), '+$0.01')
  assert.equal(fine(-0.0094), '−$0.009')
  assert.equal(fine(0.0002), '$0.00')
  assert.equal(fine(0.37, false), '$0.37')
})
