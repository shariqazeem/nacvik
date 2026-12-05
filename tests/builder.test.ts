import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvalKey, approveData, builderFrom, builderRefused, feeWith, feeWords, MAX_BUILDER_FEE } from '../lib/live/builder'
import { approveBuilderBody, marketOrderData } from '../lib/live/pacifica'
import { messageFor } from '../lib/live/sign'
import { lossAtStop, marginForRisk } from '../lib/live/limits'

test('Nacvik charges nothing until the code and its rate are both set, and well-formed', () => {
  assert.equal(builderFrom({}), null)
  assert.equal(builderFrom({ code: 'NACVIK' }), null)
  assert.equal(builderFrom({ fee: '0.0003' }), null)
  assert.equal(builderFrom({ code: 'NA', fee: '0.0003' }), null, 'codes are 3 to 16 letters and digits')
  assert.equal(builderFrom({ code: 'NACVIK-1', fee: '0.0003' }), null)
  assert.equal(builderFrom({ code: 'NACVIK', fee: '3' }), null, 'a percent typed as a whole number is refused')
  assert.equal(builderFrom({ code: 'NACVIK', fee: '0.03%' }), null)
  assert.equal(builderFrom({ code: 'NACVIK', fee: '0' }), null)
  assert.equal(builderFrom({ code: 'NACVIK', fee: '0.002' }), null, `more than ${MAX_BUILDER_FEE} is a typo`)
  assert.deepEqual(builderFrom({ code: ' NACVIK ', fee: ' 0.0003 ' }), { code: 'NACVIK', rate: '0.0003', fee: 0.0003 })
  assert.deepEqual(builderFrom({ code: 'nacvik', fee: '.0005' }), { code: 'nacvik', rate: '0.0005', fee: 0.0005 })
  assert.deepEqual(builderFrom({ code: 'NACVIK', fee: '0.001' }), { code: 'NACVIK', rate: '0.001', fee: 0.001 })
})

test('the approval the wallet signs is exactly the code and its rate, never more', () => {
  const b = builderFrom({ code: 'NACVIK', fee: '0.0003' })!
  assert.deepEqual(approveData(b), { builder_code: 'NACVIK', max_fee_rate: '0.0003' })
  assert.equal(
    messageFor('approve_builder_code', approveData(b), 1748970123456, 30_000),
    '{"data":{"builder_code":"NACVIK","max_fee_rate":"0.0003"},"expiry_window":30000,"timestamp":1748970123456,"type":"approve_builder_code"}',
  )
  assert.deepEqual(approveBuilderBody({ account: 'ME', signature: 'SIG', timestamp: 1748970123456, expiryWindow: 30_000, builderCode: b.code, maxFeeRate: b.rate }), {
    account: 'ME',
    agent_wallet: null,
    signature: 'SIG',
    timestamp: 1748970123456,
    expiry_window: 30_000,
    builder_code: 'NACVIK',
    max_fee_rate: '0.0003',
  })
  // A new code or a new rate is a new approval.
  assert.notEqual(approvalKey(b), approvalKey(builderFrom({ code: 'NACVIK', fee: '0.0004' })!))
  assert.notEqual(approvalKey(b), approvalKey(builderFrom({ code: 'NACVIK2', fee: '0.0003' })!))
})

test('the code rides on the order’s signed data only when the account approved it', () => {
  const without = marketOrderData({ symbol: 'SOL', side: 'bid', amount: '0.2', slippagePct: '0.5', stopLoss: '120' }, () => 'x')
  assert.equal('builder_code' in without, false)
  const nulled = marketOrderData({ symbol: 'SOL', side: 'bid', amount: '0.2', slippagePct: '0.5', builderCode: null }, () => 'x')
  assert.equal('builder_code' in nulled, false)
  const withCode = marketOrderData({ symbol: 'SOL', side: 'bid', amount: '0.2', slippagePct: '0.5', stopLoss: '120', builderCode: 'NACVIK' }, () => 'x')
  assert.equal(withCode.builder_code, 'NACVIK')
  assert.equal((withCode.stop_loss as { builder_code?: string }).builder_code, undefined, 'at the top level, not on the stop')
  assert.match(messageFor('create_market_order', withCode, 1, 5000), /"builder_code":"NACVIK"/)
})

test('every worst case counts Nacvik’s fee once it’s approved', () => {
  const b = builderFrom({ code: 'NACVIK', fee: '0.0003' })!
  assert.equal(feeWith(0.0004, null), 0.0004)
  assert.ok(Math.abs(feeWith(0.0004, b) - 0.0007) < 1e-12)
  // $300 of size at a 2% stop: Nacvik's part is 3 cents a side.
  const plain = lossAtStop(300, 0.02, feeWith(0.0004, null))
  const withFee = lossAtStop(300, 0.02, feeWith(0.0004, b))
  assert.ok(Math.abs(withFee - plain - 300 * 0.0003 * 2) < 1e-9)
  // The most your limit allows shrinks a little with it, so the cap still holds.
  const most = marginForRisk({ riskUsd: 2, stopPct: 0.02, leverage: 3, fee: feeWith(0.0004, b) })
  assert.ok(lossAtStop(most * 3, 0.02, feeWith(0.0004, b)) <= 2 + 1e-9)
  assert.ok(most < marginForRisk({ riskUsd: 2, stopPct: 0.02, leverage: 3, fee: 0.0004 }))
})

test('the fee in words, and what counts as Pacifica refusing the code', () => {
  assert.equal(feeWords(0.0003), '0.03%')
  assert.equal(feeWords(0.0005), '0.05%')
  assert.equal(feeWords(0.001), '0.1%')
  assert.equal(feeWords(0.00025), '0.025%')
  assert.equal(builderRefused(403, 'Forbidden'), true)
  assert.equal(builderRefused(400, 'Builder code not approved'), true)
  assert.equal(builderRefused(404, 'builder code not found'), true)
  assert.equal(builderRefused(400, 'Insufficient balance'), false)
  assert.equal(builderRefused(undefined, 'timeout'), false)
})
