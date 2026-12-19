import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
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
// CoinGecko's price for the check before every real order: answered here (see `cg` below).
process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
// Claude's yes or no is answered by the tests that need one: with no Claude, no agent trades.
delete process.env.ANTHROPIC_API_KEY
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
/** Pacifica's balance history not answering. */
let balanceDown = false
/** Pacifica never answering the next market order (it may still fill). */
let orderSilent = false
/** Pacifica leaving a closed position's stop and take profit open; refusing to cancel one; skipping the next stop. */
let keepStopsOnClose = false
let cancelRefused = false
let noStopOnce = false
/** How Pacifica answers the next withdrawal: takes it, refuses it, or never answers. */
let withdrawAnswer: 'ok' | 'reject' | 'silent' = 'ok'
/** CoinGecko's SOL price for the price check, or down; and how many times it was asked. */
const CG_SOL = 70.8
let cg: { usd: number; down: boolean } = { usd: CG_SOL, down: false }
let cgAsked = 0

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
      if (orderSilent) {
        orderSilent = false
        throw new TypeError('fetch failed')
      }
      positions = body.reduce_only ? [] : [{ symbol: body.symbol, side: body.side, amount: body.amount, entry_price: '70.90', margin: '0', funding: '0', isolated: false, liquidation_price: '49.10', created_at: Date.now() }]
      const id = 5000 + sent.length
      // Pacifica keeps the stop and take profit as their own reduce-only orders on the closing side, and (as its
      // public accounts show) clears them when the position closes; the tests can turn either off.
      if (body.reduce_only) {
        if (!keepStopsOnClose) openOrders = openOrders.filter(o => o.symbol !== body.symbol)
      } else {
        const closing = body.side === 'bid' ? 'ask' : 'bid'
        const child = (n: number, type: string, stop: string) => ({ order_id: id * 10 + n, symbol: body.symbol, side: closing, price: '0', initial_amount: '0', stop_price: stop, order_type: type, reduce_only: true, created_at: Date.now() })
        const sl = body.stop_loss as { stop_price: string } | undefined
        const tp = body.take_profit as { stop_price: string } | undefined
        if (sl && !noStopOnce) openOrders = [...openOrders, child(1, 'stop_loss_market', sl.stop_price)]
        if (tp) openOrders = [...openOrders, child(2, 'take_profit_market', tp.stop_price)]
        noStopOnce = false
      }
      return reply({ order_id: id })
    }
    if (url.endsWith('/orders/stop/cancel')) {
      if (cancelRefused) return reply('Order not found', 400)
      openOrders = openOrders.filter(o => o.order_id !== body.order_id)
      return reply({})
    }
    throw new Error(`blocked ${method} ${url}`)
  }
  if (url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) {
    cgAsked++
    if (cg.down) throw new TypeError('fetch failed')
    return new Response(JSON.stringify(url.includes('ids=solana') ? { solana: { usd: cg.usd } } : {}), { headers: { 'content-type': 'application/json' } })
  }
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: '70.84', mid: '70.84', oracle: '70.84', funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (url.includes('/account/settings')) return reply({ margin_settings: [{ symbol: 'SOL', isolated: false, leverage: 3 }] })
  if (url.includes('/account/balance/history')) return balanceDown ? reply('Internal error', 500) : reply(history)
  if (url.includes('/account?')) {
    const a = accountOnce ?? account
    accountOnce = null
    return a ? reply(a) : reply('Account not found', 404)
  }
  if (url.includes('/positions?')) return reply(positions)
  if (url.includes('/orders?')) return reply(openOrders)
  if (url.includes('/portfolio?')) return reply(points)
  if (/\/kline(\/mark)?\?/.test(url)) return reply(kline(url.includes('interval=1h') ? h1 : m15))
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { forgetKept } = await import('../lib/agent/proven')
const { ensureUser } = await import('../lib/practice/book')

// The first version's tables and rows, before anything new touches them.
db().exec(`
  CREATE TABLE live_accounts (wallet TEXT PRIMARY KEY, agent_wallet TEXT NOT NULL, agent_sealed TEXT NOT NULL, bound_at INTEGER, status TEXT NOT NULL DEFAULT 'off', limits TEXT NOT NULL, day INTEGER, day_start_equity REAL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE live_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, amount TEXT NOT NULL, notional REAL NOT NULL, leverage INTEGER NOT NULL, stop TEXT, target TEXT, why TEXT, order_id INTEGER, error TEXT, at INTEGER NOT NULL);
  INSERT INTO live_accounts VALUES ('OLD_ON', 'A1', 'x', 1, 'on', '{}', NULL, NULL, 1, 1), ('OLD_PAUSED', 'A2', 'x', 1, 'paused', '{}', NULL, NULL, 1, 1);
  INSERT INTO live_orders (wallet, symbol, side, amount, notional, leverage, at) VALUES ('OLD_ON', 'SOL', 'long', '0.1', 7, 3, 1);
`)

const real = await import('../lib/live/real')
const { savePast } = await import('../lib/agent/past')
const { messageFor } = await import('../lib/live/sign')
const inbox = await import('../lib/agent/inbox')
const coach = await import('../lib/agent/coach')
const { verdictDeps } = await import('../lib/agent/verdict')
const { stepsOf } = await import('../lib/agent/steps')
const { forgetSpotPrices } = await import('../lib/coingecko')
const push = await import('../lib/push/notify')
const { fillsOf } = await import('../lib/live/history')
const { utcDay } = await import('../lib/live/limits')

const owner = nacl.sign.keyPair()
const wallet = bs58.encode(owner.publicKey)
const sign = (message: string, key = owner.secretKey) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), key))
const writes = () => sent.length
/** What waits to be sent to your phone, of one kind. */
const notices = (kind: string) => db().prepare('SELECT key, title, body FROM push_outbox WHERE wallet = ? AND kind = ? ORDER BY id').all(wallet, kind) as { key: string; title: string; body: string }[]
/** A minute passes for the orders already sent (Pacifica shows a new position within seconds). */
const aMinuteLater = () => db().prepare('UPDATE live_orders SET at = at - 60 WHERE wallet = ?').run(wallet)

/** Its practice trades: closed, with practice money on live prices, each one you answered ("Would you take it?"). */
/** A passing test on past prices for the rules it trades now, then the switch: unlocking needs both. */
const PAST_OK = { days: 30, trades: 8, wins: 5, pnl: 2.4, worstDay: -1.59, markets: ['SOL'], from: 0, to: 0, list: [], open: 0, marginUsd: 25, leverage: 3, curve: [0, 2.4] }
function unlock(mode: Parameters<typeof real.setAgentMode>[1]) {
  savePast(wallet, PAST_OK)
  real.setAgentMode(wallet, mode)
  // Each test sets its own strategy whole: the rules its real trades keep start from it (lib/agent/proven.ts).
  forgetKept(wallet)
  // Its earlier trades in these tests have no position behind them: closed even, as the engine's close reader
  // (watchReal, before every look) would record them. A trade it can't see the end of holds its next look.
  db().prepare("UPDATE live_orders SET closed_at = at + 60, exit = 0, pnl = 0, close_reason = 'closed' WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NULL").run(wallet)
}
function agentCalls(n: number) {
  const t = nowSec() - 20_000
  for (let i = 0; i < n; i++)
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
         VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 25, 75, 1, 70, 49, 68.6, 72.8, 0.03, 0, ?, 'closed', ?, ?, 72.8, 0.03, 2.94, 'target', 72.8, 70, ?)`,
      )
      .run(wallet, t + i * 100, t + i * 100, t + i * 100 + 50, JSON.stringify({ stopPct: 0.02, review: { verdict: i % 2 ? 'no' : 'yes', reason: null, at: t + i * 100 + 60 } }))
}
function cleanTrade(i: number) {
  const t = nowSec() - 10_000 + i * 100
  db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
       VALUES (?, 'you', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, ?, 'closed', ?, ?, 71, 0.06, 1.9, 'target', 71, 70, ?)`,
    )
    .run(wallet, t, t, t + 50, JSON.stringify({ riskPct: 0.05, stopPct: 0.02, chased: false, lastResult: null, sinceLastMin: null, sizeVsLast: null }))
}

test('old rows read the new way: on and paused are off (trading on its own is earned again), old orders are your agent’s', async () => {
  const v = await real.realView('OLD_ON')
  assert.equal(v.agentMode, 'off')
  assert.equal(v.orders[0].who, 'agent')
  assert.equal((await real.realView('OLD_PAUSED')).agentMode, 'off')
})

test('signed in: real money is open at once, and nothing trades without an approved key', async () => {
  ensureUser(wallet)
  // Old practice rows gate nothing now.
  for (let i = 0; i < 2; i++) cleanTrade(i)
  const v = await real.realView(wallet)
  assert.equal(v.state, 'open')
  assert.equal(v.account, null)
  assert.equal(v.key.bound, false)
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /Approve trading first/)
  assert.throws(() => real.setAgentMode(wallet, 'ask'), /Approve trading first/)
  assert.equal(writes(), 0)
})

let agentWallet = ''
test('approve trading: your wallet signs the exact message, checked here before Pacifica sees it', async () => {
  // Without your declaration (18 or older, not where Pacifica isn't available): refused before your wallet
  // is asked to sign, with no key made.
  const declareFirst = /Tick that you’re 18 or older and don’t live in a restricted country\.$/
  assert.throws(() => real.prepareBind(wallet), declareFirst)
  assert.equal(db().prepare('SELECT 1 FROM live_accounts WHERE wallet = ?').get(wallet), undefined)
  const p = real.prepareBind(wallet, { declared: true })
  agentWallet = p.agentWallet
  assert.equal(p.account, wallet)
  assert.equal(p.message, messageFor('bind_agent_wallet', { agent_wallet: p.agentWallet }, p.timestamp, p.expiryWindow))
  // A key made before there was a declaration (production has none): the bind itself refuses without one.
  db().prepare('UPDATE live_accounts SET declared_at = NULL WHERE wallet = ?').run(wallet)
  await assert.rejects(real.completeBind(wallet, sign(p.message), p.timestamp, p.expiryWindow), declareFirst)
  await assert.rejects(real.completeBind(wallet, sign(p.message, nacl.sign.keyPair().secretKey), p.timestamp, p.expiryWindow, { declared: true }), /isn’t from the wallet you signed in with/)
  assert.equal(writes(), 0)
  await real.completeBind(wallet, sign(p.message), p.timestamp, p.expiryWindow, { declared: true })
  const bind = sent.at(-1)!
  assert.match(bind.url, /\/agent\/bind$/)
  assert.equal(bind.body.account, wallet)
  assert.equal(bind.body.agent_wallet, p.agentWallet)
  const v = await real.realView(wallet)
  assert.equal(v.key.bound, true)
  assert.equal(v.key.agentWallet, p.agentWallet)
  assert.ok(typeof v.declaredAt === 'number' && v.declaredAt > 0)
  assert.ok(db().prepare("SELECT 1 FROM live_key_log WHERE wallet = ? AND action = 'approved'").get(wallet))
})

test('every limit is checked on the server, and nothing is sent when one fails', async () => {
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /Add USDC/)
  account = { balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30', taker_fee: '0.0004', positions_count: 0 }
  points.push({ account_equity: '30', pnl: '0', timestamp: now - 60_000 })
  const before = writes()
  const no = (ask: Parameters<typeof real.placeOrder>[2], re: RegExp) => assert.rejects(real.placeOrder(wallet, 'you', ask), re)
  // Your limits, by default: 2% of the account at a stop ($0.60 on $30), 5× at most.
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 6, stopPct: 0.02 }, /Your limit is 5×/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /could lose \$1\.54 at its stop\. Your limit is \$0\.60 a trade \(2% of your account\)/)
  // A looser limit applies at once: 5% is $1.50 on $30 (a $19 trade at 3× with a 2% stop is up to $1.47 at it).
  assert.equal(real.setMyLimits(wallet, { riskPct: 0.05 }).later, null)
  assert.equal(real.myLimitsOf(wallet).now.riskPct, 0.05)
  assert.equal(real.myLimitsOf(wallet).next, null)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3 }, /needs a stop loss/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 75 }, /stop loss goes below/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.32 }, /liquidat/)
  await no({ symbol: 'SOL', side: 'long', marginUsd: 3, leverage: 3, stopPct: 0.02 }, /smallest SOL order is \$10/)
  await no({ symbol: 'NOPE', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /isn’t a market here/)
  account = { ...account, available_to_spend: '5' }
  await no({ symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02 }, /Not enough free USDC: \$5.00 free/)
  account = { ...account, available_to_spend: '30' }
  assert.equal(writes(), before)
})

test('your real order: leverage set with the key, then the market order with its stop and take profit', async () => {
  const res = await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02, targetPct: 0.04, log: { because: 'trend', edits: [{ word: 'lev', from: 5, to: 3 }] } }, { waitFill: true })
  const [lev, order] = sent.slice(-2)
  assert.match(lev.url, /\/account\/leverage$/)
  assert.equal(lev.body.leverage, 3)
  assert.equal(lev.body.symbol, 'SOL')
  assert.match(order.url, /\/orders\/create_market$/)
  assert.equal(order.body.account, wallet)
  assert.equal(order.body.agent_wallet, agentWallet)
  assert.equal(order.body.amount, '0.80')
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
  assert.ok(Math.abs(p.upnl! - (70.84 - 70.9) * 0.8) < 1e-9)
  assert.equal(v.orders[0].who, 'you')
  assert.equal(v.orders[0].why, 'With the trend.')
  assert.equal(v.orders[0].kind, 'open')
  // A second tap right away: refused before anything is read or sent.
  const before = writes()
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }), /already on its way/)
  aMinuteLater()
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'short', marginUsd: 10, leverage: 2, stopPct: 0.02 }), /Your SOL position is already open/)
  assert.equal(writes(), before)
})

test('close: a reduce-only market order for the whole position, nothing attached', async () => {
  await real.closePosition(wallet, 'SOL')
  const close = sent.at(-1)!
  assert.match(close.url, /\/orders\/create_market$/)
  assert.equal(close.body.reduce_only, true)
  assert.equal(close.body.side, 'ask')
  assert.equal(close.body.amount, '0.80')
  assert.equal(close.body.stop_loss, undefined)
  assert.equal(close.body.take_profit, undefined)
  openOrders = []
  const v = await real.realView(wallet)
  assert.equal(v.positions.length, 0)
  assert.equal(v.orders[0].kind, 'close')
  await assert.rejects(real.closePosition(wallet, 'SOL'), /no open SOL position/)
})

test('an order Pacifica never answers may still fill: that market waits two minutes, so a second tap can’t double it', async () => {
  aMinuteLater()
  const order = { symbol: 'SOL', side: 'long' as const, marginUsd: 6, leverage: 3, stopPct: 0.02 }
  orderSilent = true
  await assert.rejects(real.placeOrder(wallet, 'you', order), /may or may not have gone through/)
  const row = db().prepare('SELECT state, error FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) as { state: string; error: string }
  assert.equal(row.state, 'unknown')
  const before = writes()
  await assert.rejects(real.placeOrder(wallet, 'you', order), /may still be going through\. Check your positions; you can try again in two minutes\./)
  assert.equal(writes(), before, 'nothing sent while it may still fill')
  // Two minutes on, with no position on Pacifica: the market is open again.
  db().prepare('UPDATE live_orders SET at = at - 121 WHERE wallet = ?').run(wallet)
  await real.placeOrder(wallet, 'you', order)
  assert.match(sent.at(-1)!.url, /\/orders\/create_market$/)
  await real.closePosition(wallet, 'SOL')
  openOrders = []
  aMinuteLater()
})

test('a stop or take profit left on a market by a position that’s gone is cancelled before a new one opens there', async () => {
  aMinuteLater()
  keepStopsOnClose = true
  const order = { symbol: 'SOL', side: 'long' as const, marginUsd: 6, leverage: 3, stopPct: 0.02, targetPct: 0.04 }
  try {
    await real.placeOrder(wallet, 'you', order)
    await real.closePosition(wallet, 'SOL')
    const left = openOrders.filter(o => o.symbol === 'SOL').map(o => o.order_id)
    assert.equal(left.length, 2, 'Pacifica kept the old stop and take profit')
    // Pacifica refuses to cancel: nothing opens.
    aMinuteLater()
    cancelRefused = true
    const n = sent.length
    await assert.rejects(real.placeOrder(wallet, 'you', order), /^Error: An old stop on SOL is still open and didn’t cancel: .+\. Try again in a moment\. If it’s still there, cancel it on pacifica\.fi with this wallet\.$/)
    assert.equal(sent.slice(n).filter(x => x.url.endsWith('/orders/create_market')).length, 0)
    cancelRefused = false
    // It cancels both, signed by the trading key, before the new position opens; only the new stop and take profit remain.
    aMinuteLater()
    const m = sent.length
    await real.placeOrder(wallet, 'you', order)
    const after = sent.slice(m)
    const cancels = after.filter(x => x.url.endsWith('/orders/stop/cancel'))
    assert.deepEqual(cancels.map(x => x.body.order_id), left)
    for (const c of cancels) {
      const { account: _a, agent_wallet: _w, signature, timestamp, expiry_window, ...data } = c.body
      assert.deepEqual(data, { symbol: 'SOL', order_id: c.body.order_id })
      assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(messageFor('cancel_stop_order', data, Number(timestamp), Number(expiry_window))), bs58.decode(String(signature)), bs58.decode(agentWallet)))
    }
    assert.ok(after.findIndex(x => x.url.endsWith('/orders/create_market')) > after.findLastIndex(x => x.url.endsWith('/orders/stop/cancel')))
    const now2 = openOrders.filter(o => o.symbol === 'SOL')
    assert.equal(now2.length, 2)
    assert.ok(now2.every(o => !left.includes(o.order_id)))
    keepStopsOnClose = false
    await real.closePosition(wallet, 'SOL')
  } finally {
    keepStopsOnClose = false
    cancelRefused = false
    openOrders = []
    aMinuteLater()
  }
})

test('your agent: learning, ready, unlocked; asking first is yours to choose; a proposal is placed or skipped by you', async () => {
  // This browser gets notifications from here on.
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  push.subscribe(wallet, { endpoint: 'https://fcm.googleapis.com/fcm/send/real-flow', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } })
  assert.throws(() => real.setAgentMode(wallet, 'auto'), /write your strategy after/)
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db()
    .prepare('INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, ?, ?, 5, 1, ?) ON CONFLICT(wallet) DO UPDATE SET status = excluded.status, learned = excluded.learned')
    .run(wallet, 'ready', JSON.stringify({ strategy }), nowSec())
  // It practises first: ten practice trades on its strategy, and they have to beat luck, before it says it's ready.
  assert.throws(() => real.setAgentMode(wallet, 'ask'), /practising your strategy: 10 more practice trades/)
  agentCalls(9)
  assert.throws(() => real.setAgentMode(wallet, 'auto'), /1 more practice trade,/)
  assert.equal((await real.realView(wallet)).agentMode, 'off')
  agentCalls(1)
  // Its rules are tested on past prices before it says it's ready.
  assert.throws(() => real.setAgentMode(wallet, 'ask'), /testing my rules on the last 30 days/)
  savePast(wallet, PAST_OK)
  // Ready: you unlock it, here asking you before each trade.
  real.setAgentMode(wallet, 'ask')
  assert.equal((await real.realView(wallet)).agentMode, 'ask')
  assert.ok((db().prepare('SELECT unlocked_at FROM live_accounts WHERE wallet = ?').get(wallet) as { unlocked_at: number | null }).unlocked_at)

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
  assert.equal(notices('fill').length, 0, 'a proposal you placed yourself: no notification')
  await real.closePosition(wallet, 'SOL')

  const c = propose()
  db().prepare('UPDATE live_proposals SET expires_at = ? WHERE id = ?').run(nowSec() - 1, c)
  await assert.rejects(real.answerProposal(wallet, c, 'place'), /expired/)
  // Unlocked, on its own or asking first is yours to choose: nothing more to earn.
  unlock('auto')
  assert.equal((await real.realView(wallet)).agentMode, 'auto')
  real.setAgentMode(wallet, 'off')
  assert.equal((await real.realView(wallet)).agentMode, 'off')
  assert.equal((db().prepare('SELECT unlocked_at FROM live_accounts WHERE wallet = ?').get(wallet) as { unlocked_at: number | null }).unlocked_at, null)
})

test('the price check: Pacifica against CoinGecko before every real order; apart by more than 1% is refused', async () => {
  const propose = () =>
    Number(
      db()
        .prepare("INSERT INTO live_proposals (wallet, symbol, market_id, side, margin_usd, leverage, stop, target, worst_usd, why, at, expires_at) VALUES (?, 'SOL', 'pac-SOL', 'long', 8, 3, 69.42, 73.67, 0.5, 'Price dipped to $70.10 and closed back above it.', ?, ?)")
        .run(wallet, nowSec(), nowSec() + 600).lastInsertRowid,
    )
  const lastOrder = () => db().prepare('SELECT id, who, state, error, order_id FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) as { id: number; who: string; state: string; error: string | null; order_id: number | null }
  const logged = (row: number) => db().prepare("SELECT job, text, skipped FROM agent_steps WHERE wallet = ? AND key IN (?, ?)").all(wallet, `pc:${row}`, `o:${row}`) as { job: string; text: string; skipped: number }[]
  const firstRow = (db().prepare('SELECT COALESCE(MAX(id), 0) AS n FROM live_orders').get() as { n: number }).n
  aMinuteLater()

  // 1.4% apart: your order isn't placed, the reason is kept, and nothing reaches Pacifica.
  forgetSpotPrices()
  cg = { usd: 69.85, down: false }
  let before = writes()
  await assert.rejects(
    real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02 }),
    (e: Error) => e.message === 'Nacvik’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.',
  )
  assert.equal(writes(), before)
  let o = lastOrder()
  assert.deepEqual([o.who, o.state, o.order_id, o.error], ['you', 'failed', null, 'Nacvik’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.'])
  assert.deepEqual(logged(o.id), [{ job: 'read', text: 'SOL $70.84 on Nacvik, $69.85 on CoinGecko: 1.4% apart, so your order wasn’t placed.', skipped: 1 }])

  // CoinGecko asked once a minute at most: the same price again, no new request.
  const asked = cgAsked
  await assert.rejects(real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02 }), /disagree by 1\.4%/)
  assert.equal(cgAsked, asked)

  // CoinGecko down: your own order goes, and the log says it went without the check.
  forgetSpotPrices()
  cg = { usd: CG_SOL, down: true }
  const mine = await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02 })
  assert.deepEqual(mine.check, { symbol: 'SOL', pacifica: 70.84, coingecko: null, gap: null, result: 'down' })
  assert.equal(sent.at(-1)!.body.side, 'bid')
  assert.deepEqual(logged(mine.row), [{ job: 'read', text: 'SOL $70.84 on Nacvik. CoinGecko didn’t answer, so your order went without the check.', skipped: 0 }])
  await real.closePosition(wallet, 'SOL')

  // Your agent's order needs the check to pass: with CoinGecko down it waits, and the proposal stays yours to place.
  const p = propose()
  aMinuteLater()
  before = writes()
  await assert.rejects(real.answerProposal(wallet, p, 'place'), (e: Error) => e.message === 'CoinGecko didn’t answer, and your agent places real orders only when Nacvik’s price matches CoinGecko’s. Try again in a minute.')
  assert.equal(writes(), before)
  o = lastOrder()
  assert.deepEqual([o.who, o.state, o.error?.startsWith('CoinGecko didn’t answer')], ['agent', 'failed', true])
  assert.deepEqual(logged(o.id), [{ job: 'place', text: 'I didn’t place my SOL long: CoinGecko didn’t answer, and I place real orders only when the two prices agree.', skipped: 1 }])
  assert.equal((await real.realView(wallet)).proposals[0]?.id, p)
  // In the log once: the refusal is its place step, so no second "couldn't place" line.
  assert.equal(stepsOf(wallet, { account: 'real' }).filter(x => x.ref?.orderId === o.id).length, 1)

  // Apart by more than 1%: refused the same way.
  forgetSpotPrices()
  cg = { usd: 71.9, down: false }
  await assert.rejects(real.answerProposal(wallet, p, 'place'), /^Error: Nacvik’s price and CoinGecko’s disagree by 1\.5% right now/)
  assert.deepEqual(logged(lastOrder().id), [{ job: 'place', text: 'I didn’t place my SOL long: SOL $70.84 on Nacvik, $71.90 on CoinGecko, 1.5% apart.', skipped: 1 }])

  // Within 1%: placed, and the check is in the log beside the order.
  forgetSpotPrices()
  cg = { usd: CG_SOL, down: false }
  aMinuteLater()
  const res = await real.answerProposal(wallet, p, 'place')
  assert.ok(res?.orderId)
  assert.deepEqual(logged(res!.row).find(x => x.job === 'read'), { job: 'read', text: 'SOL $70.84 on Nacvik, $70.80 on CoinGecko.', skipped: 0 })
  await real.closePosition(wallet, 'SOL')
  // The refusals made your agent wait on SOL, and its order counts against its day: the next tests start as they were.
  db().prepare('DELETE FROM live_orders WHERE id > ?').run(firstRow)
})

test('no Claude, no trade: without Claude the agent proposes nothing and places nothing, whatever its strategy finds', async () => {
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  const before = writes()
  let asked = 0
  const callTrade = verdictDeps.callTrade
  verdictDeps.callTrade = async () => {
    asked++
    return { take: true, why: 'Never asked.' }
  }
  for (const mode of ['ask', 'auto'] as const) {
    unlock(mode)
    aMinuteLater()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  }
  verdictDeps.callTrade = callTrade
  // It read SOL and its strategy found the setup; with no Claude to say yes, nothing came of it.
  assert.ok(stepsOf(wallet, { account: 'real' }).some(x => x.job === 'read' && x.text.startsWith('I read SOL')))
  assert.equal(asked, 0)
  assert.equal(writes(), before)
  assert.equal((await real.realView(wallet)).proposals.length, 0)
  real.setAgentMode(wallet, 'off')
})

test('the engine: off does nothing; ask writes one proposal and never orders; auto places through the same checks', async () => {
  // Claude says yes to what the strategy found, in the strategy's words.
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  verdictDeps.callTrade = async setup => ({ take: true, why: (setup as { setup: { found: string } }).setup.found })
  after(() => {
    delete process.env.ANTHROPIC_API_KEY
    verdictDeps.callTrade = callTrade
  })
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  const before = writes()
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })

  unlock('ask')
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
  const ask = notices('ask')
  assert.deepEqual([ask.length, ask[0].key, ask[0].title], [1, `ask:real:${p[0].id}`, 'Your agent asks: long SOL'])
  assert.match(ask[0].body, /^Real money: \$3\.55 at 3×, at most −\$0\.\d\d\. It waits 10 minutes for your answer\.$/)

  unlock('auto')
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
  // On its own: you hear about it, with the fill.
  assert.deepEqual(notices('fill'), [{ key: `fill:real:${v.orders[0].id}`, title: 'Your agent went long SOL', body: 'Real money: $3.55 at 3×, filled at $70.90, stop $69.42.' }])
  // One position per market: the next look leaves SOL alone.
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  await real.closePosition(wallet, 'SOL')
  real.setAgentMode(wallet, 'off')
  // Claude's yes stands for ten minutes; the next test asks afresh.
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
})

test('switching your agent while its look is still asking Claude: to ask first, nothing is sent; to off, nothing is proposed', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  let switchTo: 'ask' | 'off' | null = null
  let asked = 0
  verdictDeps.callTrade = async setup => {
    asked++
    if (switchTo) unlock(switchTo)
    return { take: true, why: (setup as { setup: { found: string } }).setup.found }
  }
  const orderRows = () => (db().prepare('SELECT COUNT(*) AS n FROM live_orders WHERE wallet = ?').get(wallet) as { n: number }).n
  const fresh = () => {
    db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
    aMinuteLater()
  }
  try {
    positions = []
    const before = { writes: writes(), rows: orderRows(), asks: notices('ask').length }
    // On its own, switched to ask first while Claude was answering: the order that look was about to send isn't sent.
    fresh()
    unlock('auto')
    switchTo = 'ask'
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.equal(asked, 1, 'the look got as far as Claude')
    assert.deepEqual([writes(), orderRows()], [before.writes, before.rows], 'nothing reached Pacifica, and no order row')
    // Asking first, switched off while Claude was answering: no proposal, and nothing sent to your phone.
    fresh()
    switchTo = 'off'
    unlock('ask')
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.equal(asked, 2, 'the look got as far as Claude')
    assert.equal((await real.realView(wallet)).proposals.length, 0)
    assert.equal(notices('ask').length, before.asks)
    // A stored mode its earned steps don't reach (an old row): it acts only as far as the steps go, here not at all.
    fresh()
    switchTo = null
    db().prepare("UPDATE positions SET wallet = ? WHERE wallet = ? AND who = 'agent' AND status = 'closed'").run(`${wallet}-hidden`, wallet)
    db().prepare("UPDATE live_accounts SET status = 'auto' WHERE wallet = ?").run(wallet)
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.deepEqual([writes(), orderRows()], [before.writes, before.rows])
  } finally {
    db().prepare('UPDATE positions SET wallet = ? WHERE wallet = ?').run(wallet, `${wallet}-hidden`)
    db().prepare("UPDATE live_accounts SET status = 'off' WHERE wallet = ?").run(wallet)
    db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
    verdictDeps.callTrade = callTrade
    delete process.env.ANTHROPIC_API_KEY
  }
})

test('your agent’s trade with no stop on Pacifica is closed at once, and you hear about it; one with its stop is left alone', async () => {
  aMinuteLater()
  positions = []
  openOrders = []
  unlock('auto')
  const ask = { symbol: 'SOL', side: 'long' as const, marginUsd: 6, leverage: 3, stopPct: 0.02, targetPct: 0.04, why: 'Trend intact.', by: 'rules' as const }
  const firstRow = (db().prepare('SELECT COALESCE(MAX(id), 0) AS id FROM live_orders').get() as { id: number }).id
  try {
    noStopOnce = true
    await real.placeOrder(wallet, 'agent', ask, { waitFill: true })
    assert.equal(sent.at(-1)!.body.reduce_only, true, 'closed with a reduce-only order')
    assert.equal(positions.length, 0)
    assert.ok(stepsOf(wallet).some(x => x.text === 'My SOL long had no stop after it filled, so I closed it at once. Every trade I make has a stop.'))
    assert.equal(notices('close').at(-1)?.title, 'Your agent closed its SOL trade')
    const closeRow = db().prepare("SELECT who FROM live_orders WHERE wallet = ? AND reduce_only = 1 ORDER BY id DESC LIMIT 1").get(wallet) as { who: string }
    assert.equal(closeRow.who, 'agent')
    // With its stop on Pacifica, nothing is closed.
    aMinuteLater()
    const n = sent.length
    await real.placeOrder(wallet, 'agent', ask, { waitFill: true })
    assert.equal(sent.slice(n).filter(x => x.body.reduce_only === true).length, 0)
    assert.equal(positions.length, 1)
    await real.closePosition(wallet, 'SOL')
  } finally {
    noStopOnce = false
    real.setAgentMode(wallet, 'off')
    openOrders = []
    positions = []
    // Its orders don't count against today's trades in the tests that follow.
    db().prepare('DELETE FROM live_orders WHERE wallet = ? AND id > ?').run(wallet, firstRow)
    aMinuteLater()
  }
})

test('a setup your agent can’t size inside your limits is one step that says why, and asks Claude nothing', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => {
    asked++
    return { take: true, why: 'Never asked.' }
  }
  const kept = (db().prepare('SELECT mine FROM live_accounts WHERE wallet = ?').get(wallet) as { mine: string | null }).mine
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  try {
    // 0.5% of the $30 account is $0.15 a trade, and Pacifica's smallest SOL order loses more than that at a 2% stop.
    real.setMyLimits(wallet, { riskPct: 0.005 })
    unlock('ask')
    aMinuteLater()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    const said = stepsOf(wallet, { account: 'real' }).filter(x => x.job === 'propose' && x.text.startsWith('I passed on SOL: The smallest SOL order'))
    assert.equal(said.length, 1, 'once per setup, not every look')
    assert.match(said[0].text, /could lose \$0\.\d\d at my 2% stop, more than your \$0\.15 a trade\. With more USDC, or a higher limit, I can take trades like this\.$/)
    assert.equal(said[0].skipped, true)
    assert.equal(asked, 0)
    assert.equal((await real.realView(wallet)).proposals.length, 0)
  } finally {
    verdictDeps.callTrade = callTrade
    delete process.env.ANTHROPIC_API_KEY
    real.setAgentMode(wallet, 'off')
    db().prepare('UPDATE live_accounts SET mine = ? WHERE wallet = ?').run(kept, wallet)
  }
})

test('no trade takes the day past its stop: what the open positions could still lose at their stops counts, for you and for your agent', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => {
    asked++
    return { take: true, why: 'Trend intact.' }
  }
  const kept = { account, history }
  const firstRow = (db().prepare('SELECT COALESCE(MAX(id), 0) AS id FROM live_orders').get() as { id: number }).id
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 3, marginPct: 0.5, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 10, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
  // A BTC long opened on Pacifica directly. With its stop $1,000 under the price it can lose $0.21 more from here;
  // with no stop, $4 more before it's liquidated at $80,000.
  const btc = { symbol: 'BTC', side: 'bid', amount: '0.0002', entry_price: '100000', margin: '0', funding: '0', isolated: false, liquidation_price: '80000', created_at: Date.now() }
  const btcStop = { order_id: 77, symbol: 'BTC', side: 'ask', price: '0', initial_amount: '0.0002', stop_price: '99000', order_type: 'stop_loss_market', reduce_only: true, created_at: now }
  try {
    account = { ...kept.account!, balance: '30', account_equity: '30', available_to_spend: '30', available_to_withdraw: '30' }
    history = []
    positions = [btc]
    openOrders = [btcStop]
    real.forgetReads(wallet)
    aMinuteLater()
    const before = writes()
    // Up to $1.50 a trade (5% of $30) and a $1.50 day stop (5%). $19 at 3× with a 2% stop is up to $1.47 at it:
    // alone it fits; beside the BTC trade, the day could end $1.68 down.
    await assert.rejects(
      real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 19, leverage: 3, stopPct: 0.02 }),
      /^Error: If this trade and your open ones all hit their stops, the day would be down \$1\.68, past your day stop of −\$1\.50\. Make it smaller or move the stop closer\.$/,
    )
    assert.equal(writes(), before, 'nothing sent')
    // $15 is up to $1.16: with the BTC trade's $0.21, the day ends no lower than −$1.37, so it goes.
    await real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 15, leverage: 3, stopPct: 0.02 })
    assert.equal(sent.at(-1)!.body.amount, '0.63')
    await real.closePosition(wallet, 'SOL')
    aMinuteLater()

    // With no stop on the BTC trade, it counts all the way to liquidation, and says so.
    positions = [btc]
    openOrders = []
    real.forgetReads(wallet)
    const n = writes()
    await assert.rejects(
      real.placeOrder(wallet, 'you', { symbol: 'SOL', side: 'long', marginUsd: 15, leverage: 3, stopPct: 0.02 }),
      /^Error: If this trade and your open ones all hit their stops, the day would be down \$5\.16, past your day stop of −\$1\.50\. Make it smaller or move the stop closer\. Your BTC position has no stop, so it counts all the way to liquidation\.$/,
    )
    assert.equal(writes(), n)

    // Your agent: the same room under its day stop, checked before Claude is asked. No room: a step that says why.
    unlock('ask')
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.equal(asked, 0, 'Claude is asked nothing')
    const pass = stepsOf(wallet, { account: 'real' }).find(x => x.job === 'propose' && x.skipped && x.text.startsWith('I passed on SOL: if it'))
    assert.equal(pass?.text, 'I passed on SOL: if it and the open trades all hit their stops, the day would be down $5.16, past my day stop of −$1.50. Your BTC position has no stop, so it counts all the way to liquidation.')
    // With the BTC stop back, there's room: Claude says yes, and the card's Today meter counts the BTC trade.
    openOrders = [btcStop]
    real.forgetReads(wallet)
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })
    assert.equal(asked, 1)
    const [p] = inbox.proposalsFor(wallet).filter(x => x.account === 'real')
    assert.deepEqual([p.marginUsd, p.worstUsd], [15, 1.16])
    assert.deepEqual(p.meters.find(m => m.label === 'Today'), { label: 'Today', used: 1.37, max: 1.5, unit: 'usd' })
    assert.equal(writes(), n, 'asking first never orders')
  } finally {
    verdictDeps.callTrade = callTrade
    delete process.env.ANTHROPIC_API_KEY
    real.setAgentMode(wallet, 'off')
    account = kept.account
    history = kept.history
    positions = []
    openOrders = []
    db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM live_orders WHERE wallet = ? AND id > ?').run(wallet, firstRow)
    real.forgetReads(wallet)
    aMinuteLater()
  }
})

test('real money with Claude: a no is a step with its reason; a yes is a proposal you coach, then place', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  after(() => {
    delete process.env.ANTHROPIC_API_KEY
    verdictDeps.callTrade = callTrade
  })
  let answerWith = { take: false, why: 'Funding is rich and the bounce is thin; not one your record takes.' }
  let calls = 0
  const seen: Record<string, unknown>[] = []
  verdictDeps.callTrade = async setup => {
    calls++
    seen.push(setup as Record<string, unknown>)
    return answerWith
  }
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 3, marginPct: 0.7, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
  unlock('ask')
  aMinuteLater()
  const before = writes()

  // No: nothing proposed, a step with Claude's reason, and the same setup doesn't ask again.
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.equal(calls, 1)
  const setup = seen[0] as { setup: { account: string }; account: { limits: unknown; thisTrade: { marginUsd: number } } }
  assert.equal(setup.setup.account, 'real USDC')
  // Its day stop is its −$10, or yours when tighter: 5% of the $30 the day started with.
  assert.deepEqual(setup.account.limits, { perTradeUsd: 25, maxLeverage: 3, dailyStopUsd: 1.5 })
  // 70% of $30 is $21, but at its 2% stop that could lose more than your $1.50 a trade: $19.14, the most that fits.
  assert.equal(setup.account.thisTrade.marginUsd, 19.14)
  const pass = stepsOf(wallet, { account: 'real' }).find(x => x.job === 'propose' && x.skipped)!
  assert.deepEqual([pass.text, pass.by], [`I passed on SOL: ${answerWith.why}`, 'claude'])
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.equal(calls, 1)

  // Yes: a proposal carrying Claude's reason, what the target makes, and every limit as a meter.
  answerWith = { take: true, why: 'Trend up and the dip held: your setup, at your size.' }
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })
  const [p] = inbox.proposalsFor(wallet).filter(x => x.account === 'real')
  assert.deepEqual({ marginUsd: p.marginUsd, leverage: p.leverage, by: p.by, why: p.why, stop: p.stop, target: p.target, was: p.was }, { marginUsd: 19.14, leverage: 3, by: 'claude', why: answerWith.why, stop: 69.42, target: 73.67, was: null })
  assert.ok(p.bestUsd! > 1 && p.worstUsd > 1)
  // Its limits, and yours: what one trade may lose at its stop, and today's stop (the tighter of yours and its −$10).
  assert.deepEqual(p.meters.map(m => [m.label, m.used, m.max]), [
    ['Per trade', 19.14, 25],
    ['Leverage', 3, 3],
    ['At the stop', p.worstUsd, 1.5],
    ['Today', p.worstUsd, 1.5],
    ['Stop vs liquidation', 2, p.meters[4].max],
  ])

  // Too big: ×0.6, rebuilt through the order checks. Too much leverage: one step down. Both keep it waiting.
  const a = await inbox.answer(wallet, 'real', p.id, 'smaller')
  assert.deepEqual([a.proposal?.marginUsd, a.proposal?.leverage, a.proposal?.was], [11.48, 3, { marginUsd: 19.14, leverage: 3 }])
  assert.equal(a.rule?.text, '$11.48 a trade.')
  assert.equal(a.reply, 'Too big. I’ve cut it to $11.48 and I’ll size the next ones the same.')
  assert.ok(a.proposal!.worstUsd < p.worstUsd)
  const b = await inbox.answer(wallet, 'real', p.id, 'less-leverage')
  assert.deepEqual([b.proposal?.marginUsd, b.proposal?.leverage, b.proposal?.was], [11.48, 2, { marginUsd: 11.48, leverage: 3 }])
  assert.deepEqual(b.proposal?.meters.slice(0, 2).map(m => [m.label, m.used, m.max]), [['Per trade', 11.48, 11.48], ['Leverage', 2, 2]])
  assert.equal(writes(), before, 'nothing sent to Pacifica while coaching')
  const c = coach.coached(wallet, strategy as never, 'real')
  assert.deepEqual([c.strategy.leverage, c.maxMarginUsd], [2, 11.48])

  // Place: the corrected trade goes out through the checked path, as your agent's, with Claude's reason.
  aMinuteLater()
  const placed = await inbox.answer(wallet, 'real', p.id, 'place')
  const [lev, order] = sent.slice(-2)
  assert.equal(lev.body.leverage, 2)
  assert.equal(order.body.amount, '0.32')
  assert.equal((order.body.stop_loss as { stop_price: string }).stop_price, '69.42')
  const row = db().prepare('SELECT id, who, by, why FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) as { id: number; who: string; by: string; why: string }
  assert.deepEqual(row, { id: placed.placed!.orderId!, who: 'agent', by: 'claude', why: answerWith.why })
  assert.match(placed.reply, /^Placed my SOL long: \$11\.48 at 2×, filled at \$70\.90, stop \$69\.42\.$/)
  const placeStep = stepsOf(wallet, { account: 'real' }).find(x => x.job === 'place' && x.ref?.orderId === row.id)!
  assert.deepEqual([placeStep.by, placeStep.ref?.proposalId], ['claude', p.id])

  await real.closePosition(wallet, 'SOL')
  // Its close, read as the engine's close reader would before the next look.
  db().prepare("UPDATE live_orders SET closed_at = at + 60, exit = 0, pnl = 0, close_reason = 'you' WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NULL").run(wallet)

  // At the smallest size Pacifica takes there's nothing smaller, and less leverage would fall under its $10.
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy: { ...strategy, marginPct: 0.1, maxPerDay: 6 } }), wallet)
  db().prepare('DELETE FROM coach_rules WHERE wallet = ?').run(wallet)
  forgetKept(wallet)
  aMinuteLater()
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })
  const [small] = inbox.proposalsFor(wallet).filter(x => x.account === 'real')
  assert.equal(small.marginUsd, 3.55)
  await assert.rejects(inbox.answer(wallet, 'real', small.id, 'smaller'), /already the smallest SOL trade at 3×/)
  await assert.rejects(inbox.answer(wallet, 'real', small.id, 'less-leverage'), /The smallest SOL order is \$10\. \$3\.55 at 2× comes to \$7\.0\d\./)
  assert.deepEqual(inbox.proposalsFor(wallet).filter(x => x.account === 'real').map(x => [x.marginUsd, x.leverage]), [[3.55, 3]], 'still waiting, unchanged')
  real.setAgentMode(wallet, 'off')
  db().prepare('DELETE FROM coach_rules WHERE wallet = ?').run(wallet)
})

test('with real money it waits after a loss as its rules say, waits for a close it can’t read yet, and needs today’s result', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  const callTrade = verdictDeps.callTrade
  verdictDeps.callTrade = async setup => ({ take: true, why: (setup as { setup: { found: string } }).setup.found })
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 40, rules: [] }
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy }), wallet)
  db().prepare('DELETE FROM coach_rules WHERE wallet = ?').run(wallet)
  const fresh = () => {
    db().prepare('DELETE FROM live_proposals WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
    real.forgetReads(wallet)
  }
  positions = []
  openOrders = []
  unlock('ask')
  // Its earlier trades here closed long ago.
  db().prepare("UPDATE live_orders SET closed_at = closed_at - 86400 WHERE wallet = ? AND who = 'agent' AND closed_at IS NOT NULL").run(wallet)
  try {
    // Its SOL trade stopped out a minute ago at −$0.42: it waits its 30 minutes, and says so once.
    const t = nowSec()
    const sol = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at, closed_at, exit, pnl, close_reason) VALUES (?, 'agent', 'SOL', 'long', '0.2', 14.2, 3, '69.42', '73.6', 'sent', 777001, ?, ?, 69.4, -0.42, 'stop')").run(wallet, t - 900, t - 60).lastInsertRowid)
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    const waits = stepsOf(wallet, { account: 'real' }).filter(x => x.text.startsWith('My SOL trade lost $0.42'))
    assert.equal(waits.length, 1)
    assert.match(waits[0].text, /, so I wait 30 minutes before my next one, as my rules say: until \d\d:\d\d UTC\.$/)

    // Its wait is over: the setup is proposed again.
    db().prepare('UPDATE live_orders SET closed_at = ? WHERE id = ?').run(t - 31 * 60, sol)
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })

    // A trade of its own whose position is gone, its close not read yet: it waits for the close before the next one.
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, state, order_id, at) VALUES (?, 'agent', 'ETH', 'long', '0.01', 30, 3, '2900', 'sent', 777002, ?)").run(wallet, t - 300)
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    db().prepare("UPDATE live_orders SET closed_at = ?, exit = 3000, pnl = 0.2, close_reason = 'target' WHERE order_id = 777002").run(t - 3_600)
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 1 })

    // Today's result can't be read: its day stop can't be checked, so it waits.
    balanceDown = true
    fresh()
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.ok(stepsOf(wallet, { account: 'real' }).some(x => x.text === 'I couldn’t read today’s result, so I can’t check my day stop. I’m waiting until I can.'))
  } finally {
    balanceDown = false
    verdictDeps.callTrade = callTrade
    delete process.env.ANTHROPIC_API_KEY
    db().prepare('DELETE FROM live_orders WHERE wallet = ? AND order_id IN (777001, 777002)').run(wallet)
    fresh()
    real.setAgentMode(wallet, 'off')
  }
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

test('the declaration: kept the first time per wallet; a deposit carries it and is never refused without it', async () => {
  const declaredAt = (w: string) => (db().prepare('SELECT declared_at FROM live_accounts WHERE wallet = ?').get(w) as { declared_at: number | null } | undefined)?.declared_at
  // This wallet declared when it approved trading; a later one doesn't move the time.
  const first = declaredAt(wallet)!
  real.recordDeclared(wallet, first + 999)
  assert.equal(declaredAt(wallet), first)
  assert.equal((await real.realView(wallet)).declaredAt, first)

  // A wallet that deposits before approving anything: recorded without the tick all the same; with it, the
  // time is kept in a row with no key yet, and approving trading later needs no second tick.
  const other = bs58.encode(nacl.sign.keyPair().publicKey)
  const deposits = () => (db().prepare("SELECT COUNT(*) AS n FROM live_activity WHERE wallet = ? AND kind = 'deposit'").get(other) as { n: number }).n
  real.recordDeposit(other, bs58.encode(nacl.randomBytes(64)), 25)
  assert.deepEqual([deposits(), declaredAt(other)], [1, undefined])
  real.recordDeposit(other, bs58.encode(nacl.randomBytes(64)), 25, { declared: true })
  const row = db().prepare('SELECT agent_wallet, agent_sealed, bound_at, declared_at FROM live_accounts WHERE wallet = ?').get(other) as { agent_wallet: string; agent_sealed: string; bound_at: number | null; declared_at: number }
  assert.deepEqual([deposits(), row.agent_wallet, row.agent_sealed, row.bound_at, typeof row.declared_at], [2, '', '', null, 'number'])
  const p = real.prepareBind(other)
  assert.match(p.agentWallet, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
  assert.equal(declaredAt(other), row.declared_at)
})

test('the day stop, yours (5% of the account by default): deposits and withdrawals don’t count, losses do, and it holds until tomorrow', async () => {
  // The day's first reading ($30) came before today's withdrawal ($12 out) and deposit ($25 in).
  db().prepare('UPDATE live_accounts SET day_start_ms = ? WHERE wallet = ?').run(Date.now() - 600_000, wallet)
  // A deposit Pacifica's history shows before the account does is not a loss: the stop is confirmed on a second read.
  accountOnce = { ...account!, account_equity: '18', balance: '18' }
  real.forgetReads(wallet)
  let v = await real.realView(wallet)
  assert.equal(v.today.stopped, false)
  assert.equal(v.today.pnl, 0)
  assert.equal((db().prepare('SELECT stopped_day FROM live_accounts WHERE wallet = ?').get(wallet) as { stopped_day: number | null }).stopped_day, null)
  // The day had $30, then $12 went out and $25 came in: your day stop is 5% of the $43 it has to trade, $2.15,
  // and your agent's is the tighter of yours and its −$10.
  assert.equal(v.today.stopUsd, 2.15)
  assert.equal(v.today.agentStopUsd, 2.15)
  // A point taken after the withdrawal and the deposit: down $1 on trading.
  points = [...points, { account_equity: '39', pnl: '-1', timestamp: Date.now() + 1 }]
  account = { ...account!, account_equity: '39', balance: '39' }
  real.forgetReads(wallet)
  v = await real.realView(wallet)
  assert.equal(v.today.pnl, -1)
  assert.equal(v.today.stopped, false)
  // Down $2.20.
  account = { ...account, account_equity: '37.8', balance: '37.8' }
  real.forgetReads(wallet)
  v = await real.realView(wallet)
  assert.equal(+(v.today.pnl ?? 0).toFixed(2), -2.2)
  assert.equal(v.today.mineStopped, true)
  assert.equal(v.today.stopped, true)
  assert.ok(db().prepare("SELECT 1 FROM events WHERE wallet = ? AND kind = 'live_stopped'").get(wallet))
  assert.deepEqual(notices('stop').map(n => [n.title, n.body]), [['Real trading stopped for today', 'Down $2.20, past the −$2.15 daily stop. It opens again at 00:00 UTC.']])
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

test('a new account’s first deposit is never a loss, before Pacifica has any equity history for it; dust is no day stop', async () => {
  const fresh = bs58.encode(nacl.sign.keyPair().publicKey)
  real.prepareBind(fresh, { declared: true })
  const kept = { points, account, history }
  const view = async () => {
    real.forgetReads(fresh)
    return (await real.realView(fresh)).today
  }
  try {
    // Pacifica has no equity points in an account's first minutes.
    points = []
    // Dust left after taking everything out: no day start, and no stop at $0.00 already crossed.
    account = { ...kept.account!, balance: '0.15', account_equity: '0.15', available_to_spend: '0.15', available_to_withdraw: '0.15' }
    history = []
    let t = await view()
    assert.deepEqual([t.stopped, t.mineStopped, t.stopUsd], [false, false, null])
    // $20 arrives: the day starts here, so the deposit is inside its first reading, not a loss.
    history = [{ amount: '20', balance: '20.15', pending_balance: '0', event_type: 'deposit', created_at: Date.now() - 5_000 }]
    account = { ...account, balance: '20.15', account_equity: '20.15', available_to_spend: '20.15', available_to_withdraw: '20.15' }
    t = await view()
    assert.deepEqual([t.pnl, t.stopped, t.mineStopped, t.stopUsd], [0, false, false, 1])
    // Another $10 later in the day: still not a loss, and the day stop grows with the money to trade.
    history = [{ amount: '10', balance: '30.15', pending_balance: '0', event_type: 'deposit', created_at: Date.now() + 120_000 }, ...history]
    account = { ...account, balance: '30.15', account_equity: '30.15', available_to_spend: '30.15', available_to_withdraw: '30.15' }
    t = await view()
    assert.deepEqual([t.pnl, t.stopped, t.stopUsd], [0, false, 1.5])
    // Down $1.60 on trading: past 5% of $30.15, confirmed on a second read, and it holds.
    account = { ...account, account_equity: '28.55' }
    t = await view()
    assert.deepEqual([+(t.pnl ?? 0).toFixed(2), t.mineStopped, t.stopped], [-1.6, true, true])
  } finally {
    points = kept.points
    account = kept.account
    history = kept.history
  }
})

test('when Pacifica’s balance history doesn’t answer, no day stop is decided on a guess', async () => {
  const fresh = bs58.encode(nacl.sign.keyPair().publicKey)
  real.prepareBind(fresh, { declared: true })
  const kept = { points, account, history }
  try {
    points = []
    history = []
    account = { ...kept.account!, balance: '20', account_equity: '20', available_to_spend: '20', available_to_withdraw: '20' }
    real.forgetReads(fresh)
    await real.realView(fresh)
    balanceDown = true
    account = { ...account, account_equity: '5' }
    real.forgetReads(fresh)
    const t = (await real.realView(fresh)).today
    assert.deepEqual([t.stopped, t.mineStopped], [false, false])
  } finally {
    balanceDown = false
    points = kept.points
    account = kept.account
    history = kept.history
  }
})

test('a withdrawal made on Pacifica a moment ago counts before a day stops: the stop is worked out on the same fresh history', async () => {
  const fresh = bs58.encode(nacl.sign.keyPair().publicKey)
  real.prepareBind(fresh, { declared: true })
  const kept = { points, account, history }
  const realNow = Date.now
  try {
    points = []
    history = []
    account = { ...kept.account!, balance: '40', account_equity: '40', available_to_spend: '40', available_to_withdraw: '40' }
    real.forgetReads(fresh)
    let t = (await real.realView(fresh)).today
    assert.deepEqual([t.pnl, t.stopped, t.stopUsd], [0, false, 2])
    // $20 taken out on Pacifica itself, then down $1.50 on trading. Six seconds on, the screen's next look reads the
    // account again but keeps the minute-old history from before the withdrawal, so at first it looks like −$21.50.
    history = [{ amount: '-20', balance: '20', pending_balance: '0', event_type: 'withdraw', created_at: Date.now() }]
    account = { ...account, balance: '18.5', account_equity: '18.5', available_to_spend: '18.5', available_to_withdraw: '18.5' }
    Date.now = () => realNow() + 6_000
    t = (await real.realView(fresh)).today
    // The second read is fresh: down $1.50, and the day had $20 left to trade, so its stop is $1 and it holds.
    assert.deepEqual([+(t.pnl ?? 0).toFixed(2), t.stopUsd, t.mineStopped, t.stopped], [-1.5, 1, true, true])
  } finally {
    Date.now = realNow
    points = kept.points
    account = kept.account
    history = kept.history
  }
})

test('take the key back: our only copy is deleted, the agent is off, a new approval makes a new key', async () => {
  unlock('ask')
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

test('guests and the signed out see no account', async () => {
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
  await assert.rejects(real.withdraw(w3, { amount: '5.00', timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature: sign(p.message, other.secretKey) }), /The withdrawal didn’t go through: Insufficient balance\./)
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
