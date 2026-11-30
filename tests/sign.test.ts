import { test } from 'node:test'
import assert from 'node:assert/strict'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { messageFor, signedRequest } from '../lib/live/sign'

test('the signed text matches Pacifica’s documented example byte for byte', () => {
  const data = { symbol: 'BTC', price: '100000', amount: '0.1', side: 'bid', tif: 'GTC', reduce_only: false, client_order_id: '12345678-1234-1234-1234-123456789abc' }
  const want =
    '{"data":{"amount":"0.1","client_order_id":"12345678-1234-1234-1234-123456789abc","price":"100000","reduce_only":false,"side":"bid","symbol":"BTC","tif":"GTC"},"expiry_window":5000,"timestamp":1748970123456,"type":"create_order"}'
  assert.equal(messageFor('create_order', data, 1748970123456, 5000), want)
})

test('nested objects are sorted too (take profit and stop loss)', () => {
  const m = messageFor('create_market_order', { symbol: 'SOL', stop_loss: { stop_price: '60', client_order_id: 'b' }, amount: '1' }, 1, 5000)
  assert.equal(m, '{"data":{"amount":"1","stop_loss":{"client_order_id":"b","stop_price":"60"},"symbol":"SOL"},"expiry_window":5000,"timestamp":1,"type":"create_market_order"}')
})

test('a signed request verifies with the signer’s public key and carries the fields at the top level', () => {
  const kp = nacl.sign.keyPair()
  const agent = nacl.sign.keyPair()
  const body = signedRequest({ type: 'create_market_order', data: { symbol: 'SOL', amount: '0.2', side: 'bid', slippage_percent: '0.5', reduce_only: false }, account: bs58.encode(kp.publicKey), agentWallet: bs58.encode(agent.publicKey), secretKey: agent.secretKey, timestamp: 42 })
  assert.equal(body.symbol, 'SOL')
  assert.equal(body.agent_wallet, bs58.encode(agent.publicKey))
  const msg = messageFor('create_market_order', { symbol: 'SOL', amount: '0.2', side: 'bid', slippage_percent: '0.5', reduce_only: false }, 42, 5000)
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(msg), bs58.decode(String(body.signature)), agent.publicKey))
})
