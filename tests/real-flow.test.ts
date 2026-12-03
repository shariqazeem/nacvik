import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Real money end to end, with no money: every action runs through the real server code against a
 * throwaway database, and fetch is replaced so nothing leaves this process. Every write Pacifica would
 * receive (approve, leverage, orders, closes, withdrawals) is caught here, checked, and answered the way
 * Pacifica answers. Keys are made in the test and thrown away.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-real-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SOLANA_RPC = 'http://rpc.invalid'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

type Sent = { url: string; body: Record<string, unknown> }
const sent: Sent[] = []
const now = Date.now()
const dayStart = Math.floor(now / 86_400_000) * 86_400_000
let account: Record<string, unknown> | null = null
/** One stale answer for the next account read only, the way two Pacifica endpoints can disagree for a moment. */
let accountOnce: Record<string, unknown> | null = null
let positions: Record<string, unknown>[] = []
let openOrders: Record<string, unknown>[] = []
let points = [
  { account_equity: '30', pnl: '0', timestamp: dayStart - 900_000 },
  { account_equity: '30', pnl: '0', timestamp: dayStart },
]
let history: Record<string, unknown>[] = []
/** How Pacifica answers the next withdrawal: takes it, refuses it, or never answers. */
let withdrawAnswer: 'ok' | 'reject' | 'silent' = 'ok'

// SOL in a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const MARK = 70.84
const h1 = Array.from({ length: 160 }, (_, i) => {
  const c = MARK - (159 - i) * 0.07
  return { t: now - (160 - i) * 3_600_000, o: c - 0.03, h: c + 0.05, l: c - 0.08, c, v: 1 }
})
const m15 = Array.from({ length: 120 }, (_, i) => {
  const line = MARK - (119 - i) * 0.002
  return { t: now - (120 - i) * 900_000, o: line, h: line + 0.2, l: line - 0.2, c: line + (i % 2 ? 0.15 : -0.15), v: 1 }
})
Object.assign(m15[118], { o: MARK - 0.052, l: MARK - 0.302, c: MARK + 0.048, h: MARK + 0.098 })
const kline = (rows: typeof h1) => rows.map(k => ({ t: k.t, o: String(k.o), h: String(k.h), l: String(k.l), c: String(k.c), v: String(k.v) }))

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (url.startsWith('http://rpc.invalid')) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: [{ err: null, confirmationStatus: 'finalized' }] } }))
  if (method !== 'GET') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    sent.push({ url, body })
    if (url.endsWith('/agent/bind') || url.endsWith('/account/leverage')) return reply({})
    if (url.endsWith('/account/withdraw')) {
      if (withdrawAnswer === 'silent') throw new TypeError('fetch failed')
      if (withdrawAnswer === 'reject') return reply('Insufficient balance', 400)
      return reply({ batch_nonce: 7, requested_amount: body.amount, fee_amount: '1.000000' })
    }
    if (url.endsWith('/orders/create_market')) {
      positions = body.reduce_only ? [] : [{ symbol: body.symbol, side: body.side, amount: body.amount, entry_price: '70.90', margin: '0', funding: '0', isolated: false, liquidation_price: '49.10', created_at: Date.now() }]
      return reply({ order_id: 5000 + sent.length })
    }
    throw new Error(`blocked ${method} ${url}`)
  }
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: '70.84', mid: '70.84', oracle: '70.84', funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (url.includes('/account/settings')) return reply({ margin_settings: [{ symbol: 'SOL', isolated: false, leverage: 3 }] })
  if (url.includes('/account/balance/history')) return reply(history)
  if (url.includes('/account?')) {
    const a = accountOnce ?? account
    accountOnce = null
    return a ? reply(a) : reply('Account not found', 404)
  }
  if (url.includes('/positions?')) return reply(positions)
  if (url.includes('/orders?')) return reply(openOrders)
  if (url.includes('/portfolio?')) return reply(points)
  if (url.includes('/kline?')) return reply(kline(url.includes('interval=1h') ? h1 : m15))
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')

// The first version's tables and rows, before anything new touches them.
db().exec(`
  CREATE TABLE live_accounts (wallet TEXT PRIMARY KEY, agent_wallet TEXT NOT NULL, agent_sealed TEXT NOT NULL, bound_at INTEGER, status TEXT NOT NULL DEFAULT 'off', limits TEXT NOT NULL, day INTEGER, day_start_equity REAL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE live_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, amount TEXT NOT NULL, notional REAL NOT NULL, leverage INTEGER NOT NULL, stop TEXT, target TEXT, why TEXT, order_id INTEGER, error TEXT, at INTEGER NOT NULL);
  INSERT INTO live_accounts VALUES ('OLD_ON', 'A1', 'x', 1, 'on', '{}', NULL, NULL, 1, 1), ('OLD_PAUSED', 'A2', 'x', 1, 'paused', '{}', NULL, NULL, 1, 1);
  INSERT INTO live_orders (wallet, symbol, side, amount, notional, leverage, at) VALUES ('OLD_ON', 'SOL', 'long', '0.1', 7, 3, 1);
`)

const real = await import('../lib/live/real')
const { messageFor } = await import('../lib/live/sign')

const owner = nacl.sign.keyPair()
const wallet = bs58.encode(owner.publicKey)
const sign = (message: string, key = owner.secretKey) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), key))
const writes = () => sent.length
/** A minute passes for the orders already sent (Pacifica shows a new position within seconds). */
const aMinuteLater = () => db().prepare('UPDATE live_orders SET at = at - 60 WHERE wallet = ?').run(wallet)

function cleanTrade(i: number) {
  const t = nowSec() - 10_000 + i * 100
  db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
       VALUES (?, 'you', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, ?, 'closed', ?, ?, 71, 0.06, 1.9, 'target', 71, 70, ?)`,
    )
    .run(wallet, t, t, t + 50, JSON.stringify({ riskPct: 0.05, stopPct: 0.02, chased: false, lastResult: null, sinceLastMin: null, sizeVsLast: null }))
}

test('old rows read the new way: on is auto, paused is off, old orders are your agent’s', async () => {
  const v = await real.realView('OLD_ON')
  assert.equal(v.agentMode, 'auto')
  assert.equal(v.orders[0].who, 'agent')
  assert.equal((await real.realView('OLD_PAUSED')).agentMode, 'off')
})

test('on the road: no orders, no key, no Pacifica reads, until five clean trades', async () => {
  ensureUser(wallet)
  for (let i = 0; i < 4; i++) cleanTrade(i)
  const v = await real.realView(wallet)
  assert.equal(v.state, 'road')
  assert.deepEqual(v.path, { clean: 4, needed: 5, ready: false })
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /opens after 5 clean practice trades. You have 4/)
  assert.throws(() => real.setAgentMode(wallet, 'ask'), /opens after 5/)
  assert.equal(writes(), 0)
})

test('open: the fifth clean trade opens real money; nothing trades without an approved key', async () => {
  cleanTrade(4)
  const v = await real.realView(wallet)
  assert.equal(v.state, 'open')
  assert.equal(v.account, null)
  assert.equal(v.key.bound, false)
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /Approve trading first/)
  assert.equal(writes(), 0)
})

let agentWallet = ''
test('approve trading: your wallet signs the exact message, checked here before Pacifica sees it', async () => {
  const p = real.prepareBind(wallet)
  agentWallet = p.agentWallet
  assert.equal(p.account, wallet)
  assert.equal(p.message, messageFor('bind_agent_wallet', { agent_wallet: p.agentWallet }, p.timestamp, p.expiryWindow))
  await assert.rejects(real.completeBind(wallet, sign(p.message, nacl.sign.keyPair().secretKey), p.timestamp, p.expiryWindow), /isn’t from the wallet you signed in with/)
  assert.equal(writes(), 0)
  await real.completeBind(wallet, sign(p.message), p.timestamp, p.expiryWindow)
  const bind = sent.at(-1)!
  assert.match(bind.url, /\/agent\/bind$/)
  assert.equal(bind.body.account, wallet)
  assert.equal(bind.body.agent_wallet, p.agentWallet)
  const v = await real.realView(wallet)
  assert.equal(v.key.bound, true)
  assert.equal(v.key.agentWallet, p.agentWallet)
  assert.ok(db().prepare("SELECT 1 FROM live_key_log WHERE wallet = ? AND action = 'approved'").get(wallet))
})

test('every limit is checked on the server, and nothing is sent when one fails', async () => {
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /Add USDC/)
  account = { balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30', taker_fee: '0.0004', positions_count: 0 }
  points.push({ account_equity: '30', pnl: '0', timestamp: now - 60_000 })
  const before = writes()
  const no = (ask: Parameters<typeof real.placeOrder>[2], re: RegExp) => assert.rejects(real.placeOrder(wallet, 'you', ask), re)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 26, leverage: 3, stopPct: 0.02 }, /up to \$25 each/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 5, stopPct: 0.02 }, /up to 3×/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3 }, /needs a stop loss/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 75 }, /stop loss goes below/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.32 }, /liquidat/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 3, leverage: 3, stopPct: 0.02 }, /smallest order is \$10/)
  await no({ symbol: 'NOPE', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /isn’t a market on Pacifica/)
  account = { ...account, available_to_spend: '5' }
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /Not enough free USDC on Pacifica: \$5.00 free/)
  account = { ...account, available_to_spend: '30' }
  assert.equal(writes(), before)
})

test('your real order: leverage set with the key, then the market order with its stop and take profit', async () => {
  const res = await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02, targetPct: 0.04, log: { because: 'trend', edits: [{ word: 'lev', from: 5, to: 3 }] } }, { waitFill: true })
  const [lev, order] = sent.slice(-2)
  assert.match(lev.url, /\/account\/leverage$/)
  assert.equal(lev.body.leverage, 3)
  assert.equal(lev.body.symbol, 'SOL')
  assert.match(order.url, /\/orders\/create_market$/)
  assert.equal(order.body.account, wallet)
  assert.equal(order.body.agent_wallet, agentWallet)
  assert.equal(order.body.amount, '0.84')
  assert.equal(order.body.side, 'bid')
  assert.equal(order.body.reduce_only, false)
  assert.deepEqual({ ...(order.body.stop_loss as object), client_order_id: 'x' }, { stop_price: '69.42', client_order_id: 'x', trigger_price_type: 'mark_price' })
  assert.equal((order.body.take_profit as { stop_price: string }).stop_price, '73.67')
  // Signed by the trading key over exactly these fields.
  const { account: _a, agent_wallet: _w, signature, timestamp, expiry_window, ...data } = order.body
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(messageFor('create_market_order', data, Number(timestamp), Number(expiry_window))), bs58.decode(String(signature)), bs58.decode(agentWallet)))
  assert.equal(res.orderId, 5000 + sent.length)
  assert.equal(res.fill, 70.9)

  openOrders = [
    { order_id: 1, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: '69.42', order_type: 'stop_loss_market', reduce_only: true, created_at: now },
    { order_id: 2, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: '73.67', order_type: 'take_profit_market', reduce_only: true, created_at: now },
  ]
  real.forgetReads(wallet)
  const v = await real.realView(wallet)
  const p = v.positions[0]
  assert.equal(p.symbol, 'SOL')
  assert.equal(p.side, 'long')
  assert.equal(p.who, 'you')
  assert.equal(p.stop, 69.42)
  assert.equal(p.target, 73.67)
  assert.equal(p.leverage, 3)
  assert.equal(p.liquidation, 49.1)
  assert.ok(Math.abs(p.upnl! - (70.84 - 70.9) * 0.84) < 1e-9)
  assert.equal(v.orders[0].who, 'you')
  assert.equal(v.orders[0].why, 'With the trend.')
  assert.equal(v.orders[0].kind, 'open')
  // A second tap right away: refused before anything is read or sent.
  const before = writes()
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /already on its way/)
  aMinuteLater()
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'short', marginUsd: 10, leverage: 2, stopPct: 0.02 }), /already have a SOL position/)
  assert.equal(writes(), before)
})

test('close: a reduce-only market order for the whole position, nothing attached', async () => {
  await real.closePosition(wallet, 'SOL')
  const close = sent.at(-1)!
  assert.match(close.url, /\/orders\/create_market$/)
  assert.equal(close.body.reduce_only, true)
  assert.equal(close.body.side, 'ask')
  assert.equal(close.body.amount, '0.84')
  assert.equal(close.body.stop_loss, undefined)
  assert.equal(close.body.take_profit, undefined)
  openOrders = []
  const v = await real.realView(wallet)
  assert.equal(v.positions.length, 0)
  assert.equal(v.orders[0].kind, 'close')
  await assert.rejects(real.closePosition(wallet, 'SOL'), /no open SOL position/)
})

test('your agent: off, ask me first, on its own; a proposal is placed or skipped by you', async () => {
  assert.throws(() => real.setAgentMode(wallet, 'ask'), /needs a strategy/)
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db()
    .prepare('INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, ?, ?, 5, 1, ?) ON CONFLICT(wallet) DO UPDATE SET status = excluded.status, learned = excluded.learned')
    .run(wallet, 'ready', JSON.stringify({ strategy }), nowSec())
  real.setAgentMode(wallet, 'ask')
  assert.equal((await real.realView(wallet)).agentMode, 'ask')

  const propose = () =>
    Number(
      db()
        .prepare("INSERT INTO live_proposals (wallet, symbol, market_id, side, margin_usd, leverage, stop, target, worst_usd, why, at, expires_at) VALUES (?, 'SOL', 'pac-SOL', 'long', 8, 3, 69.42, 73.67, 0.5, 'Price dipped to $70.10 and closed back above it.', ?, ?)")
        .run(wallet, nowSec(), nowSec() + 600).lastInsertRowid,
    )
  const a = propose()
  assert.equal((await real.realView(wallet)).proposals[0].id, a)
  const before = writes()
  await real.answerProposal(wallet, a, 'skip')
  assert.equal(writes(), before)
  await assert.rejects(real.answerProposal(wallet, a, 'place'), /You skipped this one/)
  assert.equal(real.skippedProposals(wallet)[0].symbol, 'SOL')

  const b = propose()
  aMinuteLater()
  await real.answerProposal(wallet, b, 'place')
  const order = sent.at(-1)!
  assert.equal(order.body.amount, '0.33')
  assert.equal((order.body.stop_loss as { stop_price: string }).stop_price, '69.42')
  const v = await real.realView(wallet)
  assert.equal(v.orders[0].who, 'agent')
  assert.equal(v.positions[0].who, 'agent')
  assert.equal(v.proposals.length, 0)
  await assert.rejects(real.answerProposal(wallet, b, 'place'), /already placed/)
  await real.closePosition(wallet, 'SOL')

  const c = propose()
  db().prepare('UPDATE live_proposals SET expires_at = ? WHERE id = ?').run(nowSec() - 1, c)
  await assert.rejects(real.answerProposal(wallet, c, 'place'), /expired/)
  real.setAgentMode(wallet, 'auto')
  assert.equal((await real.realView(wallet)).agentMode, 'auto')
  real.setAgentMode(wallet, 'off')
  assert.equal((await real.realView(wallet)).agentMode, 'off')
})

test('the engine: off does nothing; ask writes one proposal and never orders; auto places through the same checks', async () => {
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  const before = writes()
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })

  real.setAgentMode(wallet, 'ask')
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.equal(writes(), before)
  const p = (await real.realView(wallet)).proposals
  assert.equal(p.length, 1)
  // $30 × 10% is $3, raised to $3.55 so 0.15 SOL clears Pacifica's $10; its 5× comes down to 3×.
  assert.deepEqual({ side: p[0].side, marginUsd: p[0].marginUsd, leverage: p[0].leverage, stop: p[0].stop, target: p[0].target }, { side: 'long', marginUsd: 3.55, leverage: 3, stop: 69.42, target: 73.67 })
  assert.equal(p[0].expiresAt - p[0].at, 600)
  assert.ok(p[0].worstUsd > 0 && p[0].worstUsd < 0.3)
  assert.match(p[0].why, /trend is up/)

  real.setAgentMode(wallet, 'auto')
  assert.equal((await real.realView(wallet)).proposals.length, 0)
  aMinuteLater()
  assert.deepEqual(await real.liveTick(), { placed: 1, proposed: 0 })
  const [lev, order] = sent.slice(-2)
  assert.equal(lev.body.leverage, 3)
  assert.equal(order.body.amount, '0.15')
  assert.equal((order.body.stop_loss as { stop_price: string }).stop_price, '69.42')
  const v = await real.realView(wallet)
  assert.equal(v.orders[0].who, 'agent')
  assert.match(v.orders[0].why ?? '', /trend is up/)
  // One position per market: the next look leaves SOL alone.
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  await real.closePosition(wallet, 'SOL')
  real.setAgentMode(wallet, 'off')
})

test('withdraw: your own wallet signs; it goes to your own wallet; once only', async () => {
  await assert.rejects(real.prepareWithdraw(wallet, 1), /\$1 fee/)
  await assert.rejects(real.prepareWithdraw(wallet, 31), /You can withdraw up to \$30.00 right now/)
  const p = await real.prepareWithdraw(wallet, 12)
  assert.equal(p.amount, '12.00')
  assert.equal(p.message, messageFor('withdraw', { amount: '12.00' }, p.timestamp, p.expiryWindow))
  await assert.rejects(real.withdraw(wallet, { amount: '12.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature: sign(p.message, nacl.sign.keyPair().secretKey) }), /isn’t from the wallet/)
  await assert.rejects(real.withdraw(wallet, { amount: '13.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature: sign(p.message) }), /isn’t from the wallet/)
  const signature = sign(p.message)
  await real.withdraw(wallet, { amount: '12.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature })
  const w = sent.at(-1)!
  assert.match(w.url, /\/account\/withdraw$/)
  assert.deepEqual(w.body, { account: wallet, agent_wallet: null, signature, timestamp: p.timestamp, expiry_window: p.expiryWindow, amount: '12.00' })
  await assert.rejects(real.withdraw(wallet, { amount: '12.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature }), /already sent/)
  history = [{ amount: '-12', balance: '18', pending_balance: '0', event_type: 'withdraw', created_at: Date.now() }]
  account = { ...account!, balance: '18', account_equity: '18', available_to_spend: '18', available_to_withdraw: '18' }
  real.forgetReads(wallet)
  const v = await real.realView(wallet)
  assert.equal(v.today.pnl, 0)
  assert.deepEqual(v.activity.map(a => [a.kind, a.amount, a.status]), [['withdraw', 12, 'done']])
})

test('deposit: recorded from a confirmed transaction, done once Pacifica’s history shows it', async () => {
  assert.throws(() => real.recordDeposit(wallet, 'not-a-signature', 25), /isn’t a Solana transaction/)
  const tx = bs58.encode(nacl.randomBytes(64))
  real.recordDeposit(wallet, tx, 25)
  real.recordDeposit(wallet, tx, 25)
  let v = await real.realView(wallet)
  assert.deepEqual(v.activity.filter(a => a.kind === 'deposit').map(a => [a.tx, a.status]), [[tx, 'pending']])
  history = [{ amount: '25', balance: '43', pending_balance: '0', event_type: 'deposit', created_at: Date.now() }, ...history]
  account = { ...account!, balance: '43', account_equity: '43', available_to_spend: '43', available_to_withdraw: '43' }
  real.forgetReads(wallet)
  v = await real.realView(wallet)
  assert.equal(v.today.pnl, 0)
  assert.equal(v.today.stopped, false)
  assert.deepEqual(v.activity.filter(a => a.kind === 'deposit').map(a => [a.tx, a.status]), [[tx, 'done']])
})

test('the day’s −$10 stop: deposits and withdrawals don’t count, losses do, and it holds until tomorrow', async () => {
  // A deposit Pacifica's history shows before the account does is not a loss: the stop is confirmed on a second read.
  accountOnce = { ...account!, account_equity: '18', balance: '18' }
  real.forgetReads(wallet)
  let v = await real.realView(wallet)
  assert.equal(v.today.stopped, false)
  assert.equal(v.today.pnl, 0)
  assert.equal((db().prepare('SELECT stopped_day FROM live_accounts WHERE wallet = ?').get(wallet) as { stopped_day: number | null }).stopped_day, null)
  // A point taken after the withdrawal and the deposit: down $4 on trading.
  points = [...points, { account_equity: '39', pnl: '-4', timestamp: Date.now() + 1 }]
  account = { ...account!, account_equity: '39', balance: '39' }
  real.forgetReads(wallet)
  v = await real.realView(wallet)
  assert.equal(v.today.pnl, -4)
  assert.equal(v.today.stopped, false)
  // Down $10.50.
  account = { ...account, account_equity: '32.5', balance: '32.5' }
  real.forgetReads(wallet)
  v = await real.realView(wallet)
  assert.equal(v.today.pnl, -10.5)
  assert.equal(v.today.stopped, true)
  assert.ok(db().prepare("SELECT 1 FROM events WHERE wallet = ? AND kind = 'live_stopped'").get(wallet))
  aMinuteLater()
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /stopped for today/)
  // A bounce back doesn't reopen it today.
  account = { ...account, account_equity: '60', balance: '60' }
  real.forgetReads(wallet)
  assert.equal((await real.realView(wallet)).today.stopped, true)
  // Closing is never blocked.
  positions = [{ symbol: 'SOL', side: 'bid', amount: '0.14', entry_price: '70', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }]
  await real.closePosition(wallet, 'SOL')
  assert.equal(sent.at(-1)!.body.reduce_only, true)
})

test('take the key back: our only copy is deleted, the agent is off, a new approval makes a new key', async () => {
  real.setAgentMode(wallet, 'ask')
  const res = real.takeKeyBack(wallet)
  assert.deepEqual(res, { took: true })
  const row = db().prepare('SELECT agent_sealed, bound_at, status, taken_back_at FROM live_accounts WHERE wallet = ?').get(wallet) as { agent_sealed: string; bound_at: number | null; status: string; taken_back_at: number | null }
  assert.equal(row.agent_sealed, '')
  assert.equal(row.bound_at, null)
  assert.equal(row.status, 'off')
  assert.ok(row.taken_back_at)
  assert.ok(db().prepare("SELECT 1 FROM live_key_log WHERE wallet = ? AND action = 'taken-back'").get(wallet))
  assert.ok(db().prepare("SELECT 1 FROM events WHERE wallet = ? AND text = 'You took your agent’s key back.'").get(wallet))
  const v = await real.realView(wallet)
  assert.deepEqual(v.key, { bound: false, boundAt: null, agentWallet: null })
  assert.equal(v.agentMode, 'off')
  const before = writes()
  await assert.rejects(real.closePosition(wallet, 'SOL'), /Approve trading again/)
  assert.equal(writes(), before)
  assert.deepEqual(real.takeKeyBack(wallet), { took: false })
  assert.notEqual(real.prepareBind(wallet).agentWallet, agentWallet)
})

test('guests and the signed out see the road, never an account', async () => {
  assert.equal((await real.realView(null)).state, 'signed-out')
  const g = await real.realView('guest_0123456789abcdef01234567')
  assert.equal(g.state, 'guest')
  assert.equal(g.wallet, null)
  await assert.rejects(real.placeOrder('guest_0123456789abcdef01234567', 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /Connect your Solana wallet/)
})

test('two withdrawals of the same amount: each needs its own entry in Pacifica’s history', async () => {
  const other = nacl.sign.keyPair()
  const w2 = bs58.encode(other.publicKey)
  account = { ...account!, balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30' }
  history = []
  for (const i of [1, 2]) {
    if (i === 2) await new Promise(r => setTimeout(r, 5))
    const p = await real.prepareWithdraw(w2, 5)
    await real.withdraw(w2, { amount: '5.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature: sign(p.message, other.secretKey) })
  }
  history = [{ amount: '-5', balance: '25', pending_balance: '0', event_type: 'withdraw', created_at: Date.now() }]
  real.forgetReads(w2)
  let v = await real.realView(w2)
  assert.deepEqual(v.activity.map(a => [a.kind, a.status]), [['withdraw', 'pending'], ['withdraw', 'done']])
  history = [{ amount: '-5', balance: '20', pending_balance: '0', event_type: 'withdraw', created_at: Date.now() + 1 }, ...history]
  real.forgetReads(w2)
  v = await real.realView(w2)
  assert.deepEqual(v.activity.map(a => a.status), ['done', 'done'])
})

test('a withdrawal Pacifica refuses leaves nothing behind; one it never answers stays pending, then fails a day on', async () => {
  const other = nacl.sign.keyPair()
  const w3 = bs58.encode(other.publicKey)
  account = { ...account!, balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30' }
  history = []
  withdrawAnswer = 'reject'
  let p = await real.prepareWithdraw(w3, 5)
  await assert.rejects(real.withdraw(w3, { amount: '5.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature: sign(p.message, other.secretKey) }), /Pacifica didn’t take the withdrawal: Insufficient balance\./)
  assert.deepEqual((await real.realView(w3)).activity, [])
  withdrawAnswer = 'silent'
  await new Promise(r => setTimeout(r, 5))
  p = await real.prepareWithdraw(w3, 5)
  const signature = sign(p.message, other.secretKey)
  await assert.rejects(real.withdraw(w3, { amount: '5.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature }), /didn’t answer/)
  await assert.rejects(real.withdraw(w3, { amount: '5.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature }), /already sent/)
  withdrawAnswer = 'ok'
  let v = await real.realView(w3)
  assert.deepEqual(v.activity.map(a => [a.kind, a.status]), [['withdraw', 'pending']])
  db().prepare('UPDATE live_activity SET at = at - 86401 WHERE wallet = ?').run(w3)
  real.forgetReads(w3)
  v = await real.realView(w3)
  assert.deepEqual(v.activity.map(a => a.status), ['failed'])
})
