import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Nacvik's fee end to end, with no money: the builder code set on the server, the approval your wallet signs
 * (checked here before Pacifica sees it), the code on your orders, closes and moved stops once approved, and one
 * Pacifica refuses because of the code going once more without it. fetch is replaced so nothing leaves this
 * process; keys are made in the test and thrown away.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-builder-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SOLANA_RPC = 'http://rpc.invalid'
process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
process.env.PACIFICA_BUILDER_CODE = 'NACVIK'
process.env.PACIFICA_BUILDER_FEE = '0.0003'
delete process.env.ANTHROPIC_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

type Sent = { url: string; body: Record<string, unknown> }
const sent: Sent[] = []
const now = Date.now()
const dayStart = Math.floor(now / 86_400_000) * 86_400_000
const account = { balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30', taker_fee: '0.0004', positions_count: 0 }
let positions: Record<string, unknown>[] = []
let openOrders: Record<string, unknown>[] = []
const points = [
  { account_equity: '30', pnl: '0', timestamp: dayStart - 900_000 },
  { account_equity: '30', pnl: '0', timestamp: dayStart },
  { account_equity: '30', pnl: '0', timestamp: now - 60_000 },
]
/** Pacifica refusing the next order that carries the code, the way it answers an approval below the code's rate. */
let refuseCode = false
/** Something that happens while Pacifica turns that order down. */
let onRefused: (() => void) | null = null
/** How Pacifica answers the next approval: takes it, or doesn't know the code. */
let approveAnswer: 'ok' | 'unknown' = 'ok'

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (url.startsWith('http://rpc.invalid')) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: [{ err: null, confirmationStatus: 'finalized' }] } }))
  if (method !== 'GET') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    sent.push({ url, body })
    if (url.endsWith('/agent/bind') || url.endsWith('/account/leverage')) return reply({})
    if (url.endsWith('/account/builder_codes/approve')) return approveAnswer === 'ok' ? reply({}) : reply('Builder code not found', 404)
    if (url.endsWith('/orders/create_market')) {
      if (body.builder_code && refuseCode) {
        refuseCode = false
        onRefused?.()
        onRefused = null
        return reply('Builder code not approved for this account', 403)
      }
      positions = body.reduce_only ? [] : [{ symbol: body.symbol, side: body.side, amount: body.amount, entry_price: '70.90', margin: '0', funding: '0', isolated: false, liquidation_price: '49.10', created_at: Date.now() }]
      if (body.reduce_only) openOrders = []
      else {
        const sl = body.stop_loss as { stop_price: string } | undefined
        if (sl) openOrders = [{ order_id: 9, symbol: body.symbol, side: body.side === 'bid' ? 'ask' : 'bid', price: '0', initial_amount: '0', stop_price: sl.stop_price, order_type: 'stop_loss_market', reduce_only: true, created_at: Date.now() }]
      }
      return reply({ order_id: 5000 + sent.length })
    }
    if (url.endsWith('/positions/tpsl')) {
      if (body.builder_code && refuseCode) {
        refuseCode = false
        onRefused?.()
        onRefused = null
        return reply('Builder code not approved for this account', 403)
      }
      const { stop_price } = body.stop_loss as { stop_price: string }
      openOrders = [{ order_id: 100 + sent.length, symbol: body.symbol, side: body.side, price: '0', initial_amount: '0', stop_price, order_type: 'stop_loss_market', reduce_only: true, created_at: Date.now() }]
      return reply({})
    }
    if (url.endsWith('/orders/stop/cancel')) {
      openOrders = openOrders.filter(o => o.order_id !== body.order_id)
      return reply({})
    }
    throw new Error(`blocked ${method} ${url}`)
  }
  if (url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) return new Response(JSON.stringify(url.includes('ids=solana') ? { solana: { usd: 70.8 } } : {}), { headers: { 'content-type': 'application/json' } })
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: '70.84', mid: '70.84', oracle: '70.84', funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (url.includes('/account/settings')) return reply({ margin_settings: [{ symbol: 'SOL', isolated: false, leverage: 3 }] })
  if (url.includes('/account/balance/history')) return reply([])
  if (url.includes('/account?')) return reply(account)
  if (url.includes('/positions?')) return reply(positions)
  if (url.includes('/orders?')) return reply(openOrders)
  if (url.includes('/portfolio?')) return reply(points)
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const real = await import('../lib/live/real')
const { messageFor } = await import('../lib/live/sign')

const owner = nacl.sign.keyPair()
const wallet = bs58.encode(owner.publicKey)
const sign = (message: string, key = owner.secretKey) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), key))
const writes = () => sent.length
const orders = () => sent.filter(s => s.url.endsWith('/orders/create_market'))
const aMinuteLater = () => db().prepare('UPDATE live_orders SET at = at - 120 WHERE wallet = ?').run(wallet)
let agentWallet = ''

test('trading approved first; the fee waits for its own signature, and orders go without the code until then', async () => {
  ensureUser(wallet)
  assert.throws(() => real.prepareBuilder('NOBODY'), /no fee|Approve trading first/i)
  await assert.rejects(real.completeBuilder(wallet, 'x', Date.now(), 30_000), /Approve trading first/)
  const p = real.prepareBind(wallet, { declared: true })
  agentWallet = p.agentWallet
  await real.completeBind(wallet, sign(p.message), p.timestamp, p.expiryWindow, { declared: true })
  const v = await real.realView(wallet)
  assert.deepEqual(v.builder, { fee: 0.0003, words: '0.03%', approved: false })

  await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 6, leverage: 3, stopPct: 0.02 }, { waitFill: true })
  assert.equal('builder_code' in orders().at(-1)!.body, false)
  await real.closePosition(wallet, 'SOL')
  assert.equal('builder_code' in orders().at(-1)!.body, false)
})

test('your wallet signs exactly the code and its rate, checked here before Pacifica sees it', async () => {
  const p = real.prepareBuilder(wallet)
  assert.equal(p.account, wallet)
  assert.equal(p.words, '0.03%')
  assert.equal(p.message, messageFor('approve_builder_code', { builder_code: 'NACVIK', max_fee_rate: '0.0003' }, p.timestamp, p.expiryWindow))
  const before = writes()
  await assert.rejects(real.completeBuilder(wallet, sign(p.message, nacl.sign.keyPair().secretKey), p.timestamp, p.expiryWindow), /isn’t from the wallet you signed in with/)
  await assert.rejects(real.completeBuilder(wallet, sign(p.message), p.timestamp - 200_000, p.expiryWindow), /expired/)
  assert.equal(writes(), before, 'nothing reaches Pacifica')

  // Pacifica not knowing the code: said plainly, nothing kept, trading untouched.
  approveAnswer = 'unknown'
  await assert.rejects(real.completeBuilder(wallet, sign(p.message), p.timestamp, p.expiryWindow), /Nacvik’s fee wasn’t approved: .*You can still trade/)
  assert.equal((await real.realView(wallet)).builder?.approved, false)
  approveAnswer = 'ok'

  const q = real.prepareBuilder(wallet)
  await real.completeBuilder(wallet, sign(q.message), q.timestamp, q.expiryWindow)
  const approve = sent.at(-1)!
  assert.match(approve.url, /\/account\/builder_codes\/approve$/)
  assert.deepEqual(approve.body, { account: wallet, agent_wallet: null, signature: sign(q.message), timestamp: q.timestamp, expiry_window: q.expiryWindow, builder_code: 'NACVIK', max_fee_rate: '0.0003' })
  real.forgetReads(wallet)
  assert.equal((await real.realView(wallet)).builder?.approved, true)
})

test('once approved, the code rides on every order and close, signed with it by the trading key', async () => {
  aMinuteLater()
  await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 6, leverage: 3, stopPct: 0.02 }, { waitFill: true })
  const order = orders().at(-1)!
  assert.equal(order.body.builder_code, 'NACVIK')
  assert.equal((order.body.stop_loss as Record<string, unknown>).builder_code, undefined)
  const { account: _a, agent_wallet: _w, signature, timestamp, expiry_window, ...data } = order.body
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(messageFor('create_market_order', data, Number(timestamp), Number(expiry_window))), bs58.decode(String(signature)), bs58.decode(agentWallet)))
  await real.closePosition(wallet, 'SOL')
  const close = orders().at(-1)!
  assert.equal(close.body.reduce_only, true)
  assert.equal(close.body.builder_code, 'NACVIK')
})

test('an order Pacifica refuses because of the code goes once more without it, and the approval is asked for again', async () => {
  aMinuteLater()
  refuseCode = true
  const before = orders().length
  const res = await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 6, leverage: 3, stopPct: 0.02 }, { waitFill: true })
  const [refused, again] = orders().slice(before)
  assert.equal(refused.body.builder_code, 'NACVIK')
  assert.equal('builder_code' in again.body, false)
  assert.notEqual(refused.body.client_order_id, again.body.client_order_id)
  assert.equal(orders().length, before + 2, 'sent once more, never more')
  assert.ok(res.orderId != null)
  real.forgetReads(wallet)
  assert.equal((await real.realView(wallet)).builder?.approved, false)
  // The close goes without the code now too.
  await real.closePosition(wallet, 'SOL')
  assert.equal('builder_code' in orders().at(-1)!.body, false)
})

test('a stop you move carries the code too, and goes once more without it when that’s what is refused', async () => {
  const q = real.prepareBuilder(wallet)
  await real.completeBuilder(wallet, sign(q.message), q.timestamp, q.expiryWindow)
  aMinuteLater()
  await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 6, leverage: 3, stopPct: 0.02 }, { waitFill: true })
  const moves = () => sent.filter(s => s.url.endsWith('/positions/tpsl'))
  assert.equal((await real.moveLine(wallet, 'SOL', 'stop', 70)).stop, 70)
  assert.deepEqual(moves().map(m => m.body.builder_code), ['NACVIK'])
  refuseCode = true
  assert.equal((await real.moveLine(wallet, 'SOL', 'stop', 70.2)).stop, 70.2)
  assert.deepEqual(moves().map(m => m.body.builder_code), ['NACVIK', 'NACVIK', undefined])
  assert.equal(openOrders.length, 1)
  real.forgetReads(wallet)
  assert.equal((await real.realView(wallet)).builder?.approved, false)

  // You take your key back in the moment between the two: the second one doesn't go.
  const again = real.prepareBuilder(wallet)
  await real.completeBuilder(wallet, sign(again.message), again.timestamp, again.expiryWindow)
  const held = db().prepare('SELECT bound_at FROM live_accounts WHERE wallet = ?').get(wallet) as { bound_at: number }
  refuseCode = true
  onRefused = () => void db().prepare('UPDATE live_accounts SET bound_at = NULL WHERE wallet = ?').run(wallet)
  await assert.rejects(real.moveLine(wallet, 'SOL', 'stop', 70.4), /^Error: Your trading key was taken back, so nothing was sent\.$/)
  assert.deepEqual(moves().slice(3).map(m => m.body.builder_code), ['NACVIK'])
  assert.deepEqual(openOrders.map(o => Number(o.stop_price)), [70.2])
  db().prepare('UPDATE live_accounts SET bound_at = ? WHERE wallet = ?').run(held.bound_at, wallet)
  await real.closePosition(wallet, 'SOL')
})

test('nothing goes a second time without its checks: your agent’s live test stopped, a position opened, or your limits changed since the first', async () => {
  const p = real.prepareBuilder(wallet)
  const approve = async () => {
    const q = real.prepareBuilder(wallet)
    await real.completeBuilder(wallet, sign(q.message), q.timestamp, q.expiryWindow)
    aMinuteLater()
    refuseCode = true
  }
  assert.ok(p.message)
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 15, maxPerDay: 6, rules: [] }
  db().prepare("INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, 'trading', ?, 5, 1, ?) ON CONFLICT(wallet) DO UPDATE SET status = 'trading', learned = excluded.learned").run(wallet, JSON.stringify({ trades: 6, needed: 0, strategy }), Math.floor(Date.now() / 1000))
  const its = { symbol: 'SOL', side: 'long' as const, marginUsd: 6, leverage: 3, stopPct: 0.02, targetPct: 0.04, why: 'Trend intact.', by: 'rules' as const }
  try {
    // You press Stop in the moment between the two.
    await approve()
    let test = await real.startTest(wallet)
    let before = orders().length
    onRefused = () => void real.stopTest(wallet)
    await assert.rejects(real.placeOrder(wallet, 'agent', { ...its, testId: test.id }), /^Error: My live test was stopped, so nothing was sent\.$/)
    assert.equal(orders().length, before + 1)
    assert.equal(positions.length, 0)

    // You open a position of your own there in that moment: it never adds to it.
    await approve()
    test = await real.startTest(wallet)
    before = orders().length
    const yours = { symbol: 'SOL', side: 'bid', amount: '0.4', entry_price: '70.90', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }
    onRefused = () => void (positions = [yours])
    await assert.rejects(real.placeOrder(wallet, 'agent', { ...its, testId: test.id }), /^Error: A SOL position opened just before my order went, so nothing was sent\.$/)
    assert.equal(orders().length, before + 1)
    assert.deepEqual(positions, [yours])
    positions = []
    real.stopTest(wallet)

    // Yours, with a tighter limit set meanwhile.
    await approve()
    before = orders().length
    onRefused = () => void real.setMyLimits(wallet, { maxLeverage: 2 })
    await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 6, leverage: 3, stopPct: 0.02 }), /^Error: Your limits changed while this order was on its way, so nothing was sent\.$/)
    assert.equal(orders().length, before + 1)
  } finally {
    onRefused = null
    refuseCode = false
    positions = []
    openOrders = []
  }
})
