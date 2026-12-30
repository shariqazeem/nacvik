import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import { NextRequest } from 'next/server'
import nacl from 'tweetnacl'
import { at, Exchange, nextDay, opened, ownClock, pass, settle, sleep, type Goes, type Limit } from './exchange'

/**
 * Orders of yours that wait at a price (lib/live/atprice.ts, atpricewatch.ts), against a made-up exchange (./exchange.ts):
 * one fills in one piece, in parts, or never; answers come late or not at all; a cancel crosses a fill; the exchange cancels
 * one itself, won't take its take profit, or shows its lists late; the process starts again in between. Whatever happens, a
 * position never stands without a stop for longer than those answers take, nothing is there twice, and you hear how it ended.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-atprice-'))
Object.assign(process.env as Record<string, string>, { DB_FILE: path.join(dir, 'test.db'), COINGECKO_API_KEY: 'test-only-not-a-key', SESSION_SECRET: 'test-only-secret-that-is-long-enough', NODE_ENV: 'test', PAC_STREAM: 'on', PACIFICA_BUILDER_CODE: 'NACVIK', PACIFICA_BUILDER_FEE: '0.0003' })
delete process.env.ANTHROPIC_API_KEY
const realClock = ownClock()
after(() => {
  realClock()
  fs.rmSync(dir, { recursive: true, force: true })
})
Object.assign(globalThis, { __streamFills: true })
opened(new Exchange())

const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { ensurePush } = await import('../lib/push/notify')
const { resetBudget } = await import('../lib/markets/pacbudget')
const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
const real = await import('../lib/live/real')
const table = await import('../lib/live/atprice')
const watch = await import('../lib/live/atpricewatch')
const { accountRow, ensure, isBound } = await import('../lib/live/store')
const route = await import('../app/api/real/route')

// ---- the engine, an account, and what you do ----

let engine: ReturnType<typeof setInterval> | null = null
const broke: unknown[] = []
/** The engine's round, every three seconds (engine/main.ts). */
const engineOn = () => {
  engine ??= setInterval(() => void watch.watchAtPrice().catch(e => broke.push(e)), 3_000)
}
/** It stops, and what it had in mind is gone. */
function engineOff() {
  if (engine) clearInterval(engine)
  engine = null
  ;(globalThis as unknown as { __pacStream: { listeners: Set<unknown> } }).__pacStream.listeners.clear()
  ;(globalThis as unknown as { __atPrice: { listening: boolean } }).__atPrice.listening = false
  watch.forgetWatch()
}

/** An account with $100 and trading approved, on an exchange of its own. By its limits a trade can lose $2, and the day stops at −$5. */
async function account(o: { stream?: boolean; engine?: boolean } = {}): Promise<Exchange> {
  engineOff()
  // Nothing of the one before it is left to follow.
  ensure()
  table.toFollow()
  db().exec('DELETE FROM live_orders; DELETE FROM live_at_price')
  await nextDay()
  const ex = new Exchange()
  ex.stream = o.stream ?? true
  opened(ex)
  resetBudget()
  ensureUser(ex.wallet)
  await approve(ex)
  ensurePush()
  db().prepare("INSERT INTO push_subs (endpoint, wallet, p256dh, auth, at) VALUES (?, ?, 'x', 'x', ?)").run(`https://push.invalid/${ex.wallet}`, ex.wallet, now())
  ex.sent = []
  if (o.engine ?? true) engineOn()
  return ex
}
const sign = (ex: Exchange, message: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), ex.keys.secretKey))
async function approve(ex: Exchange) {
  const p = real.prepareBind(ex.wallet, { declared: true })
  await settle(real.completeBind(ex.wallet, sign(ex, p.message), p.timestamp, p.expiryWindow, { declared: true }))
}

/** A long on SOL, which is at $70.84: $20 at 3× once it's at $70, a stop 2% under that. It could lose $1.54. */
const ASK = { symbol: 'SOL', side: 'long' as 'long' | 'short', marginUsd: 20, leverage: 3, price: 70, stopPrice: 68.6, targetPrice: 73 as number | null }
/** The same on Bitcoin, at $100,000. */
const BTC = { symbol: 'BTC', price: 99_000, stopPrice: 97_020, targetPrice: null }
const placing = (ex: Exchange, o: Partial<typeof ASK> = {}) => real.placeAtPrice(ex.wallet, { ...ASK, ...o })
const place = (ex: Exchange, o: Partial<typeof ASK> = {}) => settle(placing(ex, o))
const market = (ex: Exchange, o: Partial<Omit<typeof ASK, 'price'>> = {}, who: 'you' | 'agent' = 'you') => real.placeOrder(ex.wallet, who, { symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4, ...o })
const cancel = (ex: Exchange, id: number) => settle(watch.cancelAtPrice(ex.wallet, id))
/** What it says no with. */
const no = (p: Promise<unknown>) => settle(p).then(() => 'it went', (e: Error) => e.message)

const row = (id: number) => table.atPriceById(id)!
type Order = { id: number; who: string; symbol: string; side: string; amount: string; notional: number; leverage: number; stop: string | null; target: string | null; why: string | null; log: string | null; state: string; order_id: number | null; client_id: string | null; fill: number | null; pos_ms: number | null; at: number; reduce_only: number; close_reason: string | null }
const orders = (ex: Exchange) => db().prepare('SELECT * FROM live_orders WHERE wallet = ? ORDER BY id').all(ex.wallet) as Order[]
const opens = (ex: Exchange) => orders(ex).filter(o => !o.reduce_only)
const told = (ex: Exchange) => db().prepare('SELECT title, body FROM push_outbox WHERE wallet = ? ORDER BY id').all(ex.wallet) as { title: string; body: string }[]
const view = (ex: Exchange) => table.atPriceView(ex.wallet, isBound(accountRow(ex.wallet)))
const waits = (ex: Exchange) => ex.orders.filter(o => o.on)
const lines = (ex: Exchange, symbol: 'SOL' | 'BTC' | 'HYPE' = 'SOL') => ({ stop: ex.working(symbol, 'stop').map(x => x.price), target: ex.working(symbol, 'take').map(x => x.price) })
/** Its first order there. */
const its = (ex: Exchange): Limit => ex.orders[0]

/** Whatever happened: what filled of each is one trade of yours, as big as the exchange has it, and nothing in here broke. */
function right(ex: Exchange, bareMs = 700) {
  for (const o of ex.orders.filter(x => x.body.tif)) {
    const rows = opens(ex).filter(x => x.order_id === o.id)
    assert.equal(rows.length, o.filled > 0 ? 1 : 0, `order ${o.id} is there ${rows.length} times`)
    if (rows.length) assert.deepEqual([Number(rows[0].amount), rows[0].who, rows[0].state, rows[0].client_id], [o.filled, 'you', 'sent', o.client])
  }
  assert.ok(ex.longestBare() <= bareMs, `a position stood ${ex.longestBare()} ms without a stop`)
  assert.deepEqual(broke, [])
}
/** Nothing is left to do about any of its orders. */
const over = (ex: Exchange) => {
  assert.deepEqual(table.waitingFor(ex.wallet), [])
  assert.deepEqual(waits(ex), [])
}

// ---- placing ----

test('it goes out with its stop and take profit, waits a month at most, and is nowhere among your orders', async () => {
  const ex = await account({ engine: false })
  const { id, orderId } = await place(ex)
  const [{ body }] = ex.posts('/orders/create')
  assert.equal(orderId, its(ex).id)
  const { client_order_id, order_expiry, stop_loss, take_profit, account: _a, agent_wallet: _w, signature: _s, timestamp, expiry_window: _e, ...rest } = body as Record<string, unknown> & { stop_loss: Record<string, unknown>; take_profit: Record<string, unknown> }
  assert.deepEqual(rest, { symbol: 'SOL', price: '70.00', amount: '0.85', side: 'bid', tif: 'GTC', reduce_only: false })
  assert.equal(client_order_id, row(id).client_id)
  assert.ok(Number(order_expiry) - Number(timestamp) > 29.9 * 86_400_000 && Number(order_expiry) - Number(timestamp) < 30 * 86_400_000)
  assert.deepEqual([stop_loss.stop_price, stop_loss.trigger_price_type, take_profit.stop_price, take_profit.trigger_price_type], ['68.60', 'mark_price', '73.00', 'mark_price'])
  assert.deepEqual(ex.posts('/account/leverage').map(x => x.body.leverage), [3])
  assert.deepEqual(orders(ex), [])
  const o = row(id)
  assert.deepEqual([o.state, o.order_id, o.worst_usd, o.notional, o.equity, o.done_at], ['waiting', orderId, 1.54, 59.5, 100, null])
  const [v] = view(ex)
  assert.deepEqual({ ...v, at: 0, expiresAt: 0 }, { id, symbol: 'SOL', side: 'long', price: 70, marginUsd: 20, leverage: 3, notional: 59.5, stop: 68.6, target: 73, worstUsd: 1.54, at: 0, expiresAt: 0, filled: 0, is: 'waiting', words: 'It waits until SOL falls to $70.00.', endedAt: null })
  assert.ok(v.expiresAt - v.at > 29.9 * 86_400 && v.expiresAt - v.at <= 30 * 86_400)
  right(ex)
})

test('a short waits over the price', async () => {
  const ex = await account({ engine: false })
  const { id } = await place(ex, { side: 'short', price: 72, stopPrice: 73.44, targetPrice: 69 })
  assert.equal(its(ex).side, 'short')
  assert.equal(ex.posts('/orders/create')[0].body.side, 'ask')
  assert.equal(view(ex)[0].words, 'It waits until SOL rises to $72.00.')
  assert.equal(row(id).worst_usd, 1.55)
})

test('it’s checked at its own price, like every order of yours: the wrong side, its size, its stop and your limits', async () => {
  const ex = await account({ engine: false })
  assert.equal(await no(placing(ex, { price: 71 })), 'SOL is at $70.84 already. Open it now, or pick a price under that.')
  assert.equal(await no(placing(ex, { price: 70.84 })), 'SOL is at $70.84 already. Open it now, or pick a price under that.')
  assert.equal(await no(placing(ex, { side: 'short', price: 70, stopPrice: 71.4, targetPrice: null })), 'SOL is at $70.84 already. Open it now, or pick a price over that.')
  assert.equal(await no(placing(ex, { price: NaN })), 'Pick a price for your order.')
  assert.equal(await no(placing(ex, { price: 0 })), 'Pick a price for your order.')
  assert.equal(await no(placing(ex, { side: 'up' as 'long' })), 'Pick long or short.')
  assert.equal(await no(placing(ex, { marginUsd: 3 })), 'The smallest SOL order is $10. $3 at 3× comes to $8.40.')
  assert.equal(await no(placing(ex, { stopPrice: 67 })), 'This trade could lose $2.90 at its stop. Your limit is $2 a trade (2% of your account). Make it smaller or move the stop closer.')
  assert.equal(await no(placing(ex, { leverage: 6 })), 'Your limit is 5×. You can change it in your limits.')
  // Under the price now, over the price it waits for.
  assert.match(await no(placing(ex, { stopPrice: 70.4 })), /stop/i)
  assert.equal(await no(placing(ex, { stopPrice: 69.95 })), 'Put the stop at least 0.2% from the price.')
  assert.equal(await no(placing(ex, { marginUsd: 95, leverage: 1, stopPrice: 69.4, symbol: 'DOGE' })), 'DOGE isn’t a market here.')
  ex.waits('HYPE', 'long', 29, 700)
  assert.equal(await no(placing(ex, { marginUsd: 40, leverage: 1, stopPrice: 69.5 })), 'Not enough free USDC: $29.99 free.')
  ex.ends(ex.orders[0])
  assert.deepEqual(ex.sent, [])
  assert.deepEqual(db().prepare('SELECT 1 FROM live_at_price WHERE wallet = ?').all(ex.wallet), [])
  // A price between two steps of the market: a long never pays more than you said, a short never sells for less.
  await place(ex, { price: 70.018 })
  await place(ex, { symbol: 'BTC', side: 'short', price: 101_000.4, stopPrice: 103_000, targetPrice: null })
  assert.deepEqual(ex.orders.slice(1).map(o => o.price), [70.01, 101_001])
})

test('one to a market, both ways round: a second one, an order that goes out now, and your agent’s', async () => {
  const ex = await account({ engine: false })
  await place(ex)
  assert.equal(await no(placing(ex, { price: 69 })), 'Your SOL order at $70.00 is still waiting. Cancel it first.')
  assert.equal(await no(market(ex)), 'Your SOL order at $70.00 is still waiting. Cancel it first.')
  assert.equal(await no(market(ex, {}, 'agent')), 'You have an order waiting on SOL, so your agent leaves it alone.')
  // Elsewhere it's free.
  await settle(market(ex, { symbol: 'BTC', stopPrice: 98_500 }))
  await pass(10_000)
  assert.equal(await no(placing(ex, { ...BTC, price: 98_000, stopPrice: 96_500 })), 'Your BTC position is already open. Close it first.')
  // One you placed on the exchange's own app holds its market too.
  ex.waits('HYPE', 'long', 29, 30)
  assert.equal(await no(placing(ex, { symbol: 'HYPE', price: 28, stopPrice: 27.5, targetPrice: null })), 'You have an order waiting on HYPE on the exchange’s own app. Cancel it there first.')
  assert.equal(ex.posts('/orders/create').length, 1)
  assert.equal(ex.posts('/orders/create_market').length, 1)
})

test('two at once: one goes, on two screens or two ways of ordering', async () => {
  const ex = await account({ engine: false })
  const [a, b] = await settle(Promise.all([no2(placing(ex)), no2(placing(ex, { price: 69.5 }))]))
  assert.deepEqual([a, b].filter(x => x === 'it went').length, 1)
  assert.ok([a, b].includes('An order on SOL is already on its way.'), `${a} / ${b}`)
  assert.equal(waits(ex).length, 1)
  const [c, d] = await settle(Promise.all([no2(placing(ex, BTC)), no2(market(ex, { symbol: 'BTC', stopPrice: 98_500 }))]))
  assert.equal([c, d].filter(x => x === 'it went').length, 1, `${c} / ${d}`)
  assert.equal(ex.orders.filter(o => o.symbol === 'BTC').length + ex.held.length, 1)
})
/** The same as `no`, inside something that's waited for already. */
const no2 = (p: Promise<unknown>) => p.then(() => 'it went', (e: Error) => e.message)

test('without trading approved, or on someone else’s order, nothing goes', async () => {
  const ex = await account({ engine: false })
  assert.equal(await no(real.placeAtPrice('guest_x', { ...ASK })), 'Connect your Solana wallet to trade.')
  const { id } = await place(ex)
  const other = nacl.sign.keyPair()
  assert.equal(await no(watch.cancelAtPrice(bs58.encode(other.publicKey), id)), 'That order isn’t here any more.')
  assert.equal(await no(watch.cancelAtPrice(ex.wallet, 999_999)), 'That order isn’t here any more.')
  ensureUser(bs58.encode(other.publicKey))
  assert.equal(await no(real.placeAtPrice(bs58.encode(other.publicKey), { ...ASK })), 'Approve trading first: one signature in your wallet.')
})

test('the exchange says no: you hear why, nothing waits, and the market is free again', async () => {
  const ex = await account()
  ex.goes('/orders/create', { status: 400, reason: 'Invalid order size' })
  assert.equal(await no(placing(ex, { targetPrice: null })), 'The order didn’t go through: Invalid order size.')
  assert.deepEqual(view(ex).map(o => [o.is, o.words]), [['failed', 'The order didn’t go through: Invalid order size.']])
  over(ex)
  await place(ex)
  await pass(20_000)
  assert.deepEqual(view(ex).map(o => o.is), ['waiting', 'failed'])
  assert.deepEqual(told(ex), [])
  right(ex)
})

test('a full window turns it away: it goes once more while its signature is good, and else not at all', async () => {
  const ex = await account({ engine: false })
  ex.window = 2
  ex.goes('/orders/create', 'limited')
  await place(ex)
  assert.equal(waits(ex).length, 1)
  assert.deepEqual(new Set(ex.posts('/orders/create').map(x => x.body.client_order_id)).size, 1)
  ex.window = 30
  ex.goes('/orders/create', 'limited', 'limited')
  assert.match(await no(placing(ex, BTC)), /^The order didn’t go through: /)
  assert.equal(waits(ex).length, 1)
  assert.equal(table.waitingFor(ex.wallet).length, 1)
})

test('Nacvik’s code turned down: it goes without, as an order of its own, and the approval is asked for again', async () => {
  const ex = await account({ engine: false })
  db().prepare("UPDATE live_accounts SET builder_ok = 'NACVIK:0.0003' WHERE wallet = ?").run(ex.wallet)
  ex.goes('/orders/create', { status: 403, reason: 'Builder code not approved for this account' })
  const { id } = await place(ex)
  const [a, b] = ex.posts('/orders/create').map(x => x.body)
  assert.deepEqual([a.builder_code, b.builder_code], ['NACVIK', undefined])
  assert.notEqual(a.client_order_id, b.client_order_id)
  assert.equal(row(id).client_id, b.client_order_id)
  assert.equal((accountRow(ex.wallet) as unknown as { builder_ok: string | null }).builder_ok, null)
  // Its worst case has the fee in it, so with the code the same order could lose a little more.
  assert.ok(row(id).worst_usd > 1.54)
})

// ---- it fills in one piece ----

for (const stream of [true, false]) {
  test(`it fills whole ${stream ? 'with' : 'without'} the live stream: a trade of yours, its attached stop at work, and you hear of it`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    await pass(65_000)
    const from = at()
    ex.to('SOL', 70)
    const [fill] = its(ex).events.filter(e => e.event_type === 'fulfill_limit')
    await pass(stream ? 2_000 : 20_000)
    const [o] = opens(ex)
    assert.deepEqual([o.who, o.symbol, o.side, o.amount, o.leverage, o.stop, o.target, o.state, o.order_id, o.client_id, o.fill, o.notional], ['you', 'SOL', 'long', '0.85', 3, '68.60', '73.00', 'sent', its(ex).id, its(ex).client, 70, 59.5])
    assert.deepEqual([o.pos_ms, o.at], [fill.created_at, Math.floor(from / 1000)])
    await pass(20_000)
    assert.deepEqual([row(id).how, row(id).said], ['filled', 'Your SOL order at $70.00 filled: $20 at 3×.'])
    assert.equal(ex.posts('/positions/tpsl').length, 0)
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
    assert.deepEqual(told(ex), [{ title: 'Your SOL long is open', body: 'It filled at $70.00: $20 at 3×, stop $68.60.' }])
    assert.deepEqual(view(ex).map(v => [v.is, v.filled]), [['filled', 1]])
    await pass(11 * 60_000)
    assert.deepEqual(view(ex), [])
    assert.equal(told(ex).length, 1)
    over(ex)
    right(ex, 0)
  })
}

test('a price of three digits: what you hear names that one, not a rounded one', async () => {
  const ex = await account()
  const { id } = await place(ex, { symbol: 'HYPE', side: 'short', price: 30.123, stopPrice: 30.6, targetPrice: 29 })
  await pass(10_000)
  ex.to('HYPE', 30.123)
  await pass(10_000)
  assert.equal(row(id).said, 'Your HYPE order at $30.123 filled: $20 at 3×.')
  assert.deepEqual(told(ex).map(t => t.body), ['It filled at $30.123: $20 at 3×, stop $30.60.'])
  right(ex, 0)
})

test('a trade it opened is yours like any other: it shows as yours, and its stop ends it', async () => {
  const ex = await account()
  await place(ex)
  ex.to('SOL', 70)
  await pass(10_000)
  const v = await settle(real.realView(ex.wallet))
  assert.equal(v.positions.length, 1)
  assert.deepEqual([v.positions[0].who, v.positions[0].stop, v.positions[0].target], ['you', 68.6, 73])
  assert.deepEqual(v.atPrice.map(o => o.is), ['filled'])
  assert.equal(await no(market(ex)), 'Your SOL position is already open. Close it first.')
  ex.to('SOL', 68.5)
  await pass(5_000)
  assert.deepEqual(ex.held, [])
  right(ex, 0)
})

test('it fills while the engine is away: found when it’s back, with the time it really filled', async () => {
  const ex = await account({ engine: false })
  const { id } = await place(ex)
  await pass(60_000)
  const from = at()
  ex.to('SOL', 69.9)
  await pass(20 * 60_000)
  assert.equal(row(id).filled, 0)
  engineOn()
  await pass(20_000)
  assert.deepEqual([row(id).how, opens(ex)[0].pos_ms, opens(ex)[0].fill], ['filled', from, 70])
  assert.equal(told(ex).length, 1)
  over(ex)
  right(ex, 0)
})

test('it fills, and its trade has closed again before anyone looked', async () => {
  const ex = await account({ engine: false })
  const { id } = await place(ex)
  await pass(60_000)
  ex.to('SOL', 70)
  await pass(30_000)
  ex.to('SOL', 73.1)
  assert.deepEqual(ex.held, [])
  engineOn()
  await pass(30_000)
  assert.equal(row(id).how, 'filled')
  assert.deepEqual(told(ex), [{ title: 'Your SOL order filled', body: 'It filled at $70.00, and the trade has closed again.' }])
  assert.equal(ex.posts('/positions/tpsl').length, 0)
  over(ex)
  right(ex, 0)
})

test('the price there already as it arrives: it fills at once, and is a trade like any other', async () => {
  const ex = await account()
  ex.as('/orders/create', () => (ex.marks.SOL = 69.95))
  const { id } = await place(ex)
  await pass(20_000)
  assert.equal(row(id).how, 'filled')
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  over(ex)
  right(ex, 0)
})

// ---- it fills in parts ----

for (const stream of [true, false]) {
  test(`it fills in three parts ${stream ? 'with' : 'without'} the live stream: the first has a stop at once, and it stays one trade`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    // Near its price, so without the stream it's looked at in every round.
    ex.marks.SOL = 70.05
    await pass(65_000)
    ex.parts = { shares: [0.3, 0.3, 0.4], every: 20_000 }
    ex.to('SOL', 70)
    await pass(stream ? 3_000 : 6_000)
    assert.deepEqual([lines(ex), row(id).done_at], [{ stop: [68.6], target: [73] }, null])
    if (stream) assert.deepEqual([view(ex)[0].is, view(ex)[0].words], ['filling', '$6.12 of your $20 filled at $70.00. Its stop is at $68.60.'])
    assert.equal(opens(ex).length, 1)
    await pass(10_000)
    assert.equal(await no(market(ex)), 'Your SOL order at $70.00 is filling right now. Try again in a minute.')
    await pass(60_000)
    assert.deepEqual([row(id).how, row(id).filled, opens(ex)[0].amount, opens(ex)[0].notional], ['filled', 0.85, '0.85', 59.5])
    // Its own, and the one that came with the order and works since all of it has filled.
    assert.ok(lines(ex).stop.every(p => p === 68.6) && lines(ex).stop.length >= 1)
    assert.deepEqual([ex.posts('/positions/tpsl').length, ex.posts('/orders/cancel').length], [1, 0])
    assert.deepEqual(told(ex), [{ title: 'Your SOL long is open', body: 'It filled at $70.00: $20 at 3×, stop $68.60.' }])
    over(ex)
    right(ex, stream ? 700 : 3_600)
  })
}

for (const cancelled of ['gone', 'stays', 'frees'] as const) {
  for (const stream of [true, false]) {
    test(`only part of it fills ${stream ? 'with' : 'without'} the live stream: a stop at once, the rest cancelled after a minute, what filled kept (what came with the order: ${cancelled})`, async () => {
      const ex = await account({ stream })
      ex.cancelled = cancelled
      const { id } = await place(ex)
      ex.marks.SOL = 70.05
      await pass(65_000)
      ex.parts = { shares: [0.4], every: 0 }
      ex.to('SOL', 70)
      await pass(50_000)
      assert.deepEqual([row(id).done_at, lines(ex).stop, waits(ex).length], [null, [68.6], 1])
      await pass(40_000)
      assert.deepEqual([row(id).how, row(id).said], ['part', '$8 of your $20 filled at $70.00. The rest was taken back.'])
      assert.equal(opens(ex)[0].amount, '0.34')
      assert.ok(lines(ex).stop.length >= 1 && lines(ex).stop.every(p => p === 68.6))
      assert.ok(lines(ex).target.length >= 1 && lines(ex).target.every(p => p === 73))
      assert.deepEqual(told(ex), [{ title: 'Part of your SOL order filled', body: '$8 of your $20 filled at $70.00. The rest was taken back. Your stop is at $68.60.' }])
      assert.equal(ex.posts('/positions/tpsl').length, 1)
      assert.equal(ex.posts('/orders/cancel').length, 1)
      over(ex)
      right(ex, stream ? 700 : 3_600)
    })
  }
}

test('part of it fills within three seconds of placing it, before anybody listens: seen on the engine’s next round', async () => {
  const ex = await account()
  await place(ex)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(20_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  right(ex, 3_600)
})

test('all of it fills within moments, in parts: what came with it works from then on, and nothing more is sent', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  ex.parts = { shares: [0.3, 0.3, 0.4], every: 60 }
  ex.to('SOL', 70)
  await pass(10_000)
  assert.deepEqual([row(id).how, ex.posts('/positions/tpsl').length, lines(ex)], ['filled', 0, { stop: [68.6], target: [73] }])
  right(ex)
})

test('a burst of ten parts takes one stop and one take profit, not ten', async () => {
  const ex = await account()
  await place(ex)
  await pass(65_000)
  ex.parts = { shares: Array(9).fill(0.1), every: 60 }
  ex.to('SOL', 70)
  await pass(20_000)
  assert.ok(ex.posts('/positions/tpsl').length <= 2, `${ex.posts('/positions/tpsl').length} sent`)
  assert.equal(opens(ex).length, 1)
  assert.equal(Number(opens(ex)[0].amount), its(ex).filled)
  right(ex)
})

test('a short that fills in parts, on a market with small steps: its stop is over the price, and the sums come out even', async () => {
  const ex = await account()
  const { id } = await place(ex, { symbol: 'BTC', side: 'short', price: 101_000, stopPrice: 103_000, targetPrice: 97_000 })
  await pass(10_000)
  ex.parts = { shares: [0.17, 0.05, 0.31, 0.02], every: 900 }
  ex.to('BTC', 101_000)
  await pass(8_000)
  assert.deepEqual(lines(ex, 'BTC'), { stop: [103_000], target: [97_000] })
  await pass(80_000)
  const [o] = opens(ex)
  assert.deepEqual([row(id).how, o.side, Number(o.amount), ex.position('BTC')?.amount], ['part', 'short', its(ex).filled, its(ex).filled])
  over(ex)
  right(ex)
})

test('two fill in parts at once, on two markets: each has its stop', async () => {
  const ex = await account()
  await place(ex)
  await place(ex, BTC)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  ex.to('BTC', 99_000)
  await pass(3_000)
  assert.deepEqual([lines(ex).stop, lines(ex, 'BTC').stop], [[68.6], [97_020]])
  await pass(90_000)
  assert.equal(ex.posts('/positions/tpsl').length, 2)
  assert.deepEqual(told(ex).map(t => t.title).sort(), ['Part of your BTC order filled', 'Part of your SOL order filled'])
  over(ex)
  right(ex)
})

test('a part reaches its take profit within the minute: the rest is cancelled then, or it would open one again', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(15_000)
  ex.to('SOL', 73.2)
  assert.deepEqual(ex.held, [])
  await pass(15_000)
  assert.deepEqual([waits(ex), row(id).how], [[], 'part'])
  assert.deepEqual(told(ex), [{ title: 'Your SOL order filled', body: '$8 of your $20 filled at $70.00. The rest was taken back. What filled has closed again.' }])
  over(ex)
  right(ex)
})

test('the price is back at your order an hour after a first part: that part is a trade by then, and the rest is gone', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.5], every: 0 }
  ex.to('SOL', 70)
  await pass(200)
  ex.parts = null
  ex.marks.SOL = 70.5
  await pass(3_600_000)
  ex.to('SOL', 69.9)
  await pass(10_000)
  assert.deepEqual([row(id).how, its(ex).filled, ex.position('SOL')?.amount], ['part', 0.42, 0.42])
  over(ex)
  right(ex)
})

test('the exchange doesn’t take the stop of a part at first: it’s sent again until one stands', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.goes('/positions/tpsl', { status: 500, reason: 'Internal error' }, 'lost', 'gateway-lost')
  ex.to('SOL', 70)
  await pass(30_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  assert.equal(ex.posts('/positions/tpsl').length, 4)
  await pass(75_000)
  assert.equal(row(id).how, 'part')
  over(ex)
  // One that got no answer is waited for two and a half seconds.
  right(ex, 7_000)
})

test('a look at its orders that never answers doesn’t hold the stop up', async () => {
  const ex = await account()
  const { id } = await place(ex)
  // The market is at its price, so its list is read every few seconds; and then that hangs.
  ex.marks.SOL = 70.05
  await pass(30_000)
  ex.hangs.add('/orders')
  await pass(7_000)
  ex.fillIt(its(ex), 0.3)
  await pass(1_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  ex.hangs.clear()
  await pass(90_000)
  assert.deepEqual([row(id).how, row(id).filled], ['part', 0.3])
  over(ex)
  right(ex, 700)
})

for (const [where, mark, within] of [['the market at its price', 70.05, 7_500], ['the market away from it', 70.84, 22_500]] as const)
  test(`the live stream is there and has stopped saying what changes, ${where}: a part is found all the same, and has its stop`, async () => {
    const ex = await account()
    const { id } = await place(ex)
    ex.marks.SOL = mark
    await pass(40_000)
    ex.deaf = true
    // Its own events are late too: the position itself says when it opened.
    ex.late.events = 60_000
    const from = at()
    ex.fillIt(its(ex), 0.3)
    await pass(within)
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
    assert.ok(Math.abs(row(id).first_ms! - from) < 2_000, `${row(id).first_ms! - from} ms from when it filled`)
    // The stream shows no position, and that isn't the same as none: the rest has its minute.
    await pass(55_000 - within)
    assert.deepEqual([row(id).back, waits(ex).length, ex.reads.some(r => r.path.startsWith('/orders/history_by_id'))], [null, 1, false])
    await pass(150_000)
    assert.deepEqual(told(ex), [{ title: 'Part of your SOL order filled', body: '$7.06 of your $20 filled at $70.00. The rest was taken back. Your stop is at $68.60.' }])
    over(ex)
    right(ex, within)
  })

test('the live stream still shows a position that closed long ago: an order placed there since isn’t taken back for it', async () => {
  const ex = await account()
  ex.byHand('SOL', 'long', 30, 69)
  await pass(20_000)
  ex.deaf = true
  ex.to('SOL', 68.9)
  assert.deepEqual(ex.held, [])
  ex.marks.SOL = 70.84
  await pass(5_000)
  const { id } = await place(ex)
  await pass(120_000)
  assert.deepEqual([row(id).back, waits(ex).length], [null, 1])
  // One that's really there is another matter.
  ex.byHand('SOL', 'long', 30, 69)
  await pass(60_000)
  assert.equal(row(id).said, 'You have a SOL position open now, so your SOL order at $70.00 was taken back.')
  over(ex)
})

test('it still shows that position, and part of the order placed there since fills: known by when that filled, not by the old one', async () => {
  const ex = await account()
  ex.byHand('SOL', 'long', 30, 69)
  await pass(60_000)
  ex.deaf = true
  ex.to('SOL', 68.9)
  ex.marks.SOL = 70.05
  await pass(5_000)
  const { id } = await place(ex)
  await pass(20_000)
  const from = at()
  ex.fillIt(its(ex), 0.3)
  await pass(9_000)
  assert.deepEqual([row(id).first_ms, opens(ex)[0].pos_ms, lines(ex).stop], [from, from, [68.6]])
  await pass(150_000)
  over(ex)
  right(ex, 7_000)
})

for (const [stream, names] of [[true, 'closing'], [true, 'own'], [false, 'closing'], [false, 'own']] as const)
  test(`you go the other way there on the exchange’s own app, and part of it fills before anybody saw, ${stream ? 'with' : 'without'} the live stream, positions named by their ${names} side: nothing of it goes onto yours`, async () => {
    const ex = await account({ stream })
    ex.names = names
    const { id } = await place(ex)
    ex.marks.SOL = 70.05
    await pass(30_000)
    ex.byHand('SOL', 'short', 60, 74)
    await pass(700)
    ex.fillIt(its(ex), 0.3)
    await pass(30_000)
    // What's left of yours stands as you left it, with your stop.
    const p = ex.position('SOL')!
    assert.deepEqual([p.side, p.amount, lines(ex).stop], ['short', 0.56, [74]])
    assert.equal(row(id).said, '$7.06 of your $20 filled at $70.00. The rest was taken back.')
    assert.deepEqual(told(ex).map(x => x.body), ['$7.06 of your $20 filled at $70.00. The rest was taken back. What filled has closed again.'])
    over(ex)
    right(ex)
  })

test('nobody says yet when a part of it filled: it’s asked again within seconds, not at the next look', async () => {
  const ex = await account()
  await place(ex)
  ex.marks.SOL = 70.05
  await pass(40_000)
  ex.deaf = true
  ex.late.events = ex.late.positions = 9_000
  const from = at()
  ex.fillIt(its(ex), 0.3)
  await pass(16_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  assert.deepEqual(opens(ex).map(o => o.pos_ms), [from])
  await pass(200_000)
  over(ex)
  right(ex, 15_000)
})

test('its list of orders doesn’t answer: you hear that nobody can say whether a part has its stop, and one it took isn’t sent again over yours', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.down.add('/orders')
  ex.fillIt(its(ex), 0.3)
  await pass(5_000)
  assert.deepEqual([lines(ex).stop, told(ex)], [[68.6], []])
  // You move it there yourself.
  for (const x of ex.working('SOL', 'stop')) x.price = 69.2
  await pass(45_000)
  assert.deepEqual(told(ex), [{ title: 'Your SOL long may have no stop yet', body: 'Part of your SOL order at $70.00 filled, and the exchange doesn’t say whether it has a stop. Nacvik keeps asking, and you can close the trade any time.' }])
  assert.deepEqual([lines(ex).stop, ex.posts('/positions/tpsl').length], [[69.2], 1])
  ex.down.clear()
  await pass(100_000)
  assert.deepEqual(told(ex).map(t => t.body).slice(1), ['$7.06 of your $20 filled at $70.00. The rest was taken back. Your stop is at $69.20.'])
  assert.deepEqual(lines(ex).stop, [69.2])
  over(ex)
  right(ex)
})

test('its answer to the stop never comes, though it took it: seen on its list, and not sent twice', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.goes('/positions/tpsl', 'unheard')
  ex.to('SOL', 70)
  await pass(40_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  assert.equal(ex.posts('/positions/tpsl').length, 1)
  right(ex)
})

test('its answer to the stop is a no, and comes too late: what goes next is the next try, and nothing more of that one', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.goes('/positions/tpsl', { status: 400, reason: 'Invalid take profit', ms: 4_000 })
  ex.fillIt(its(ex), 0.3)
  await pass(20_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length, lines(ex)], [2, { stop: [68.6], target: [73] }])
  right(ex, 4_000)
})

test('it names a position by its own side: the stop goes once more that way', async () => {
  const ex = await account()
  ex.names = 'own'
  await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(5_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  right(ex)
})

test('it won’t have the take profit on a part: the stop goes without it', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.goes('/positions/tpsl', { status: 400, reason: 'Invalid take profit' })
  ex.to('SOL', 70)
  await pass(5_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [] })
  await pass(75_000)
  assert.deepEqual(told(ex).map(t => t.body), ['$8 of your $20 filled at $70.00. The rest was taken back. Your stop is at $68.60. It has no take profit: the exchange didn’t take it.'])
  over(ex)
  right(ex)
})

test('it won’t have it on all of it either: you hear that there’s none', async () => {
  const ex = await account()
  ex.goes('/orders/create', { status: 400, reason: 'Invalid take profit price' })
  await place(ex, { price: 68, stopPrice: 66.7, targetPrice: 70 })
  await pass(10_000)
  // Each time it's sent with one: then the stop goes alone.
  ex.goes('/positions/tpsl', ...Array<Goes[]>(12).fill([{ status: 400, reason: 'Invalid take profit price' }, 'ok']).flat())
  ex.to('SOL', 68)
  await pass(60_000)
  assert.deepEqual([lines(ex).stop.every(p => p === 66.7), lines(ex).target], [true, []])
  assert.match(told(ex)[0].body, /stop \$66\.70\. It has no take profit: the exchange didn’t take it\.$/)
  assert.equal(told(ex).length, 1)
  right(ex, 0)
})

test('Nacvik’s code turned down on the stop of a part: it goes once more without', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  db().prepare("UPDATE live_accounts SET builder_ok = 'NACVIK:0.0003' WHERE wallet = ?").run(ex.wallet)
  ex.goes('/positions/tpsl', { status: 403, reason: 'Builder code not approved for this account' })
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  assert.deepEqual(ex.posts('/positions/tpsl').map(x => [x.body.builder_code, x.went === 'ok']), [['NACVIK', false], [undefined, true]])
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  assert.equal((accountRow(ex.wallet) as unknown as { builder_ok: string | null }).builder_ok, null)
  right(ex)
})

for (const stream of [true, false])
  test(`right after a part of it filled ${stream ? 'with' : 'without'} the live stream, the list of positions is from before that: it isn’t taken for closed`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    ex.marks.SOL = 70.05
    await pass(30_000)
    ex.late.positions = 4_500
    ex.goes('/positions/tpsl', { status: 500, reason: 'Internal error' })
    ex.fillIt(its(ex), 0.3)
    await pass(stream ? 4_000 : 7_000)
    assert.deepEqual([lines(ex).stop, row(id).back, waits(ex).length], [[68.6], null, 1])
    await pass(90_000)
    assert.deepEqual(told(ex).map(t => t.title), ['Part of your SOL order filled'])
    over(ex)
    right(ex, stream ? 2_000 : 5_000)
  })

for (const stream of [true, false])
  test(`a part fills onto a position you’ve just opened there yourself, ${stream ? 'with' : 'without'} the live stream: the stop you set on that one stays`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    ex.marks.SOL = 70.05
    await pass(30_000)
    ex.byHand('SOL', 'long', 30, 66)
    await pass(1_500)
    ex.fillIt(its(ex), 0.3)
    await pass(5_000)
    assert.deepEqual([lines(ex).stop, ex.posts('/positions/tpsl').length], [[66], 0])
    // What it cost is what its own part did, whatever yours had cost.
    assert.deepEqual([row(id).filled, row(id).fill], [0.3, 70])
    await pass(90_000)
    assert.deepEqual(lines(ex).stop, [66])
    // That one is the stop you hear of, not the order's own.
    assert.deepEqual(told(ex).map(t => t.body), ['$7.06 of your $20 filled at $70.00. The rest was taken back. Your stop is at $66.00.'])
    over(ex)
  })

test('no stop was taken for it, you closed it and opened another there: that one is left alone', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill({ status: 500, reason: 'Internal error' }))
  ex.fillIt(its(ex), 0.3)
  // Its tries come every ten seconds by now: in between, what it opened closes, and another opens.
  await pass(21_000)
  const n = ex.posts('/positions/tpsl').length
  assert.ok(n >= 5)
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  assert.deepEqual(ex.held, [])
  ex.byHand('SOL', 'long', 40)
  ex['plan'].clear()
  await pass(100_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length, lines(ex).stop, ex.position('SOL')!.amount], [n, [], 0.56])
  assert.equal(row(id).how, 'part')
  over(ex)
})

test('what filled closes within the second and you open one there two seconds later: neither its stop nor its take profit goes onto that', async () => {
  // Part of it filled and has no stop yet, and you open another size, or the same; or all of it did, and the exchange hadn't taken its take profit.
  for (const [part, usd, size] of [[true, 40, 0.56], [true, 0.3 * 70.84, 0.3], [false, 40, 0.56]] as const) {
    const ex = await account()
    if (!part) ex.goes('/orders/create', { status: 400, reason: 'Invalid take profit price' })
    await place(ex)
    await pass(20_000)
    // Its answers take a while, so its tries go on for some seconds.
    ex.goes('/positions/tpsl', { status: 500, reason: 'Internal error', ms: part ? 500 : 2_500 })
    ex.fillIt(its(ex), part ? 0.3 : undefined)
    await pass(200)
    ex.byHand('SOL', 'short', its(ex).filled * ex.marks.SOL)
    assert.deepEqual(ex.held, [])
    await pass(2_000)
    ex.byHand('SOL', 'long', usd, part ? null : 66)
    await pass(90_000)
    assert.deepEqual([ex.position('SOL')?.amount, lines(ex)], [size, { stop: part ? [] : [66], target: [] }], part ? `a part, then ${size}` : 'all of it')
    assert.equal(waits(ex).length, 0)
  }
})

test('what filled had closed when that was last known, and then no list answers: one you open there gets nothing of it', async () => {
  const ex = await account({ stream: false })
  await place(ex)
  await pass(20_000)
  // It closes as its stop is on the way there. The positions say so, and from then on nothing answers for a while.
  ex.as('/positions/tpsl', () => {
    ex.byHand('SOL', 'short', its(ex).filled * ex.marks.SOL)
    ex.as('/orders', () => {
      ex.byHand('SOL', 'long', 40, null)
      for (const path of ['/orders', '/positions']) ex.down.add(path)
    })
  })
  ex.fillIt(its(ex), 0.3)
  await pass(60_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex), ex.posts('/positions/tpsl').length], [0.56, { stop: [], target: [] }, 1])
  ex.down.clear()
  await pass(90_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex), ex.posts('/positions/tpsl').length], [0.56, { stop: [], target: [] }, 1])
})

test('its stop has been seen standing, and no list answers as the rest goes: it isn’t sent again, since what’s open there by then can be another one', async () => {
  const ex = await account({ stream: false })
  const { id } = await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(30_000)
  assert.deepEqual([lines(ex).stop, row(id).safe_at != null], [[68.6], true])
  const n = ex.posts('/positions/tpsl').length
  // What became of the order is known, and right after that nothing answers for a while.
  ex.as('/orders/history_by_id', () => void (ex.down.add('/orders'), ex.down.add('/positions')))
  await cancel(ex, id)
  assert.notEqual(row(id).done_at, null)
  await pass(80_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length, row(id).safe_at], [n, null])
  // Then it's looked at again, and stands.
  ex.down.clear()
  await pass(10_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length, lines(ex).stop, row(id).safe_at != null], [n, [68.6], true])
})

test('its stop was seen, you close what filled and open another some seconds later: that one keeps to itself', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  assert.deepEqual(lines(ex).stop, [68.6])
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  await pass(500)
  ex.byHand('SOL', 'long', 40)
  await cancel(ex, id)
  await pass(30_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex)], [0.56, { stop: [], target: [] }])
})

test('it filled onto a trade of yours that has its own stop, and no list answers as the rest goes: nothing of the order goes onto that', async () => {
  const ex = await account({ stream: false })
  const { id } = await place(ex)
  await pass(20_000)
  ex.byHand('SOL', 'long', 40, 66)
  ex.fillIt(its(ex), 0.3)
  await pass(30_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex).stop, row(id).safe_at != null, ex.posts('/positions/tpsl').length], [0.86, [66], true, 0])
  ex.as('/orders/history_by_id', () => void (ex.down.add('/orders'), ex.down.add('/positions')))
  await cancel(ex, id)
  await pass(80_000)
  assert.deepEqual([lines(ex).stop, ex.posts('/positions/tpsl').length], [[66], 0])
})

test('you close what filled, and no list answers when more of it fills: that has its stop within the second', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  for (const path of ['/orders', '/positions', '/account']) ex.down.add(path)
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  ex.fillIt(its(ex), 0.2)
  await pass(1_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex).stop], [0.2, [68.6]])
})

test('you close what filled, more of it fills, and nobody can say whether that has a stop: you hear of it', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  ex.goes('/orders/cancel', ...Array<Goes>(400).fill('lost'))
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  await pass(10_000)
  assert.deepEqual(told(ex).filter(n => /no stop/.test(n.title)), [])
  for (const path of ['/orders', '/positions', '/account']) ex.down.add(path)
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill('lost'))
  ex.fillIt(its(ex), 0.2)
  await pass(60_000)
  assert.equal(told(ex).filter(n => /may have no stop yet/.test(n.title)).length, 1)
})

test('what filled is known to have closed, and then nothing answers: you aren’t told that it may have no stop', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(100)
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  await pass(1_000)
  for (const path of ['/orders', '/positions', '/account']) ex.down.add(path)
  await pass(90_000)
  assert.deepEqual(told(ex).filter(n => /no stop/.test(n.title)), [])
})

test('the exchange dates its position some seconds after the fill that opened it: it has its stop all the same', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.goes('/positions/tpsl', { status: 500, reason: 'Internal error' })
  ex.fillIt(its(ex), 0.3)
  ex.held[0].at += 4_000
  ex.earns(0)
  await pass(3_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex).stop], [0.3, [68.6]])
})

test('its fill is told late, when that has closed and you have opened another there: nothing of it goes onto that', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.together = []
  ex.fillIt(its(ex), 0.3)
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  await pass(2_000)
  ex.byHand('SOL', 'long', 40)
  ex.tellsAll()
  await pass(30_000)
  assert.deepEqual([its(ex).filled, ex.position('SOL')?.amount, lines(ex)], [0.3, 0.56, { stop: [], target: [] }])
})

test('only the list tells of its fill, every answer is slow, and you have traded on by then: what’s open there is known for yours', async () => {
  const ex = await account({ stream: false })
  await place(ex)
  await pass(20_000)
  ex.takes = 700
  ex.as('/orders', () => {
    ex.fillIt(its(ex), 0.3)
    ex.as('/positions', () => ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL))
    ex.as('/orders/history_by_id', () => ex.byHand('SOL', 'long', 40))
  })
  await pass(60_000)
  assert.deepEqual([its(ex).filled, ex.position('SOL')?.amount, lines(ex)], [0.3, 0.56, { stop: [], target: [] }])
})

test('what filled has closed, and the order ends in the moment that’s seen: one you open there right after is left alone', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  // Its answers take a while, so its first tries go on for some seconds.
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill({ status: 500, reason: 'Internal error', ms: 500 }))
  ex.fillIt(its(ex), 0.3)
  const filled = at()
  // As the exchange says that nothing is there, more than five seconds on, the rest of the order is gone too, and you open one.
  let n = -1
  const once = () => {
    if (at() - filled < 5_000) return void ex.as('/positions', once)
    its(ex).on = false
    table.endAtPrice(id, 'part', 'It’s over.')
    n = ex.posts('/positions/tpsl').length
    ex['plan'].clear()
    void sleep(100).then(() => ex.byHand('SOL', 'long', 40))
  }
  ex.as('/positions', once)
  await pass(500)
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  assert.deepEqual(ex.held, [])
  await pass(8_000)
  assert.ok(n >= 1 && ex.position('SOL')?.amount === 0.56, `${n}`)
  await pass(60_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length, lines(ex).stop], [n, []])
})

test('no price can be read: the stop of a part doesn’t wait for one, and its take profit goes with it', async () => {
  const ex = await account()
  await place(ex)
  await pass(20_000)
  ex.hangs.add('/info/prices')
  ex.fillIt(its(ex), 0.3)
  await pass(2_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  right(ex, 1_200)
})

test('a part found long after it filled: one look whether something stands on it, and its stop goes', async () => {
  const ex = await account({ stream: false })
  await place(ex)
  // Right after a look, with the market away from its price: the next one is twenty seconds off.
  await pass(26_000)
  const looks = () => ex.reads.filter(r => r.path.startsWith('/orders?')).map(r => r.at)
  const before = looks().at(-1)!
  ex.fillIt(its(ex), 0.3)
  await pass(23_000)
  const found = looks().find(t => t > before)!
  assert.ok(found - before > 15_000, 'it was looked at sooner than this test wants')
  assert.ok(ex.posts('/positions/tpsl')[0].at - found < 1_200, `${ex.posts('/positions/tpsl')[0].at - found} ms from the look to its stop`)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
})

test('what came with the order stays behind when it’s cancelled, and still names it: that’s no stop, and it’s given one', async () => {
  const ex = await account()
  ex.cancelled = 'stays'
  const { id } = await place(ex)
  await pass(10_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(60).fill({ status: 500, reason: 'Internal error' }))
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  await cancel(ex, id)
  assert.deepEqual([waits(ex), ex.lines.filter(x => x.kind === 'stop' && x.parent === its(ex).id).length, lines(ex).stop], [[], 1, []])
  await pass(30_000)
  const n = ex.posts('/positions/tpsl').length
  await pass(30_000)
  assert.ok(ex.posts('/positions/tpsl').length > n, 'it has stopped sending one')
  ex['plan'].clear()
  await pass(11_000)
  assert.deepEqual(lines(ex).stop, [68.6])
  over(ex)
})

test('what one left behind is no stop of a trade you open there later: you see that trade’s own, move it freely, and the next order clears it away', async () => {
  const ex = await account()
  ex.cancelled = 'stays'
  const { id } = await place(ex)
  await pass(10_000)
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  await cancel(ex, id)
  await settle(real.closePosition(ex.wallet, 'SOL', 'you'))
  await pass(20_000)
  const left = () => ex.lines.filter(x => x.parent === its(ex).id).map(x => x.price).sort()
  assert.deepEqual([left(), ex.held], [[68.6, 73], []])
  // One on the exchange's own app, with a stop further away than the one left behind.
  ex.byHand('SOL', 'long', 30, 66)
  await pass(10_000)
  real.forgetReads(ex.wallet)
  const [p] = (await settle(real.realView(ex.wallet))).positions
  assert.deepEqual([p.stop, p.target], [66, null])
  // Closer than its own is closer, whatever the other one says.
  await settle(real.moveLine(ex.wallet, 'SOL', 'stop', 67))
  assert.deepEqual([lines(ex), left()], [{ stop: [67], target: [] }, [68.6, 73]])
  await settle(real.closePosition(ex.wallet, 'SOL', 'you'))
  await pass(20_000)
  await settle(market(ex))
  assert.deepEqual([left(), lines(ex).stop], [[], [69.4]])
  assert.deepEqual(broke, [])
})

for (const stream of [true, false])
  test(`it fills for less than your price ${stream ? 'with' : 'without'} the live stream: what it cost is what’s kept`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    ex.marks.SOL = 70.05
    await pass(30_000)
    // Two parts told in one message, whichever of them comes first in it.
    const began = at()
    for (const newestFirst of [true, false]) {
      ex.together = []
      ex.fillIt(its(ex), 0.15, 69.8)
      await pass(40)
      ex.fillIt(its(ex), 0.05, 69.4)
      ex.tellsAll(newestFirst)
      await pass(6_000)
      const [o] = opens(ex)
      assert.deepEqual([row(id).filled, o.fill, o.amount], newestFirst ? [0.2, 69.7, '0.20'] : [0.4, 69.7, '0.40'])
    }
    assert.equal(row(id).first_ms, began)
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
    ex.fillIt(its(ex), 0.45, 70)
    await pass(12_000)
    assert.deepEqual([row(id).how, opens(ex)[0].amount, Math.abs(opens(ex)[0].fill! - ex.position('SOL')!.entry) < 1e-6], ['filled', '0.85', true])
    right(ex, stream ? 700 : 3_600)
  })

test('no stop is taken at all: it keeps at it, and you hear of it', async () => {
  const ex = await account()
  await place(ex)
  ex.parts = { shares: [0.4], every: 0 }
  ex.goes('/positions/tpsl', ...Array<Goes>(200).fill({ status: 500, reason: 'Internal error' }))
  ex.to('SOL', 70)
  await pass(50_000)
  assert.deepEqual(told(ex), [{ title: 'Your SOL long has no stop yet', body: 'Your SOL order at $70.00 filled, and the exchange hasn’t taken a stop for it. Nacvik keeps trying, and you can close the trade any time.' }])
  assert.deepEqual([view(ex)[0].is, view(ex)[0].words], ['filling', '$8 of your $20 filled at $70.00. Its stop is being set.'])
  const n = ex.posts('/positions/tpsl').length
  await pass(10 * 60_000)
  // Not all the time: about once a minute by now.
  assert.ok(ex.posts('/positions/tpsl').length - n < 60, `${ex.posts('/positions/tpsl').length - n} more`)
  ex['plan'].clear()
  await pass(70_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  await pass(70_000)
  assert.deepEqual(told(ex).map(t => t.title), ['Your SOL long has no stop yet', 'Part of your SOL order filled'])
  over(ex)
})

test('the price goes past the stop before one stands: what filled is closed, and the rest goes first', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.parts = { shares: [0.4], every: 0 }
  ex.goes('/positions/tpsl', ...Array<Goes>(200).fill({ status: 500, reason: 'Internal error' }))
  ex.as('/positions/tpsl', () => {
    ex.parts = { shares: [], every: 0 }
    ex.to('SOL', 68.2)
  })
  ex.to('SOL', 70)
  await pass(20_000)
  assert.deepEqual([ex.held, waits(ex)], [[], []])
  const close = ex.posts('/orders/create_market')
  assert.deepEqual(close.map(x => [x.body.reduce_only, x.body.amount]), [[true, '0.34']])
  assert.ok(ex.sent.findIndex(x => x.path === '/orders/cancel') < ex.sent.findIndex(x => x.path === '/orders/create_market'))
  assert.equal(orders(ex).at(-1)!.why ?? '', 'SOL was past the stop of your order at $70.00 before the exchange had one, so Nacvik closed what had filled.')
  assert.equal(row(id).how, 'part')
  await pass(60_000)
  assert.equal(ex.posts('/orders/create_market').length, 1)
  over(ex)
  right(ex, 7_500)
})

// ---- the take profit it doesn't take with the order ----

test('you had added to it yourself when the price went past the stop: only what the order filled is closed, once', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill({ status: 500, reason: 'Internal error' }))
  ex.fillIt(its(ex), 0.3)
  await pass(100)
  ex.byHand('SOL', 'long', 14)
  await pass(3_000)
  // It falls through its price without filling any more of it.
  ex.parts = { shares: [], every: 0 }
  ex.to('SOL', 68.2)
  await pass(60_000)
  assert.deepEqual(ex.posts('/orders/create_market').map(x => [x.body.reduce_only, x.body.amount]), [[true, '0.30']])
  assert.equal(ex.position('SOL')?.amount, 0.2)
  assert.deepEqual(waits(ex), [])
  assert.deepEqual(broke, [])
})

/** Part of it filled and has no stop, you added to it yourself, and the price goes past its stop: SOL at $68.20, 0.30 of the 0.50 there is this order's. */
async function pastWithYours() {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill({ status: 500, reason: 'Internal error' }))
  ex.fillIt(its(ex), 0.3)
  await pass(100)
  ex.byHand('SOL', 'long', 14)
  await pass(3_000)
  ex.parts = { shares: [], every: 0 }
  ex.to('SOL', 68.2)
  // The exchange takes a stop again from its close on: one the price has passed closes everything at once.
  ex.as('/orders/create_market', () => ex['plan'].delete('/positions/tpsl'))
  return { ex, id }
}

test('its part is closed past its stop, and the exchange takes stops again: that stop doesn’t go onto what’s yours', async () => {
  const { ex, id } = await pastWithYours()
  await pass(60_000)
  assert.deepEqual(ex.posts('/orders/create_market').map(x => x.body.amount), ['0.30'])
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex)], [0.2, { stop: [], target: [] }])
  assert.deepEqual([row(id).how, row(id).safe_at != null, row(id).stands], ['part', true, null])
  assert.deepEqual(broke, [])
})

for (const [how, closes] of [['unheard', ['0.30']], ['lost', ['0.30', '0.30']]] as const)
  test(`nobody answers that close (${how}): ${how === 'lost' ? 'once it can’t arrive any more it goes again' : 'it had gone through, so none goes after it'}, and yours stays`, async () => {
    const { ex, id } = await pastWithYours()
    ex.goes('/orders/create_market', how)
    await pass(120_000)
    const sent = ex.posts('/orders/create_market')
    assert.deepEqual(sent.map(x => x.body.amount), closes)
    if (sent.length > 1) assert.ok(sent[1].at - sent[0].at >= 10_000)
    assert.deepEqual([ex.position('SOL')?.amount, lines(ex), row(id).safe_at != null], [0.2, { stop: [], target: [] }, true])
    assert.deepEqual(broke, [])
  })

test('nobody answers that close, and you sell some of yours meanwhile: nothing more is closed that may be yours, and you hear that there’s no stop', async () => {
  const { ex } = await pastWithYours()
  ex.goes('/orders/create_market', 'lost')
  await pass(4_000)
  ex.byHand('SOL', 'short', 0.1 * ex.marks.SOL)
  await pass(120_000)
  assert.deepEqual(ex.posts('/orders/create_market').map(x => x.body.amount), ['0.30'])
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex)], [0.4, { stop: [], target: [] }])
  assert.deepEqual(told(ex).map(t => t.title), ['Your SOL long has no stop yet'])
})

test('a price of nothing isn’t one past its stop: nothing is closed for it', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.goes('/positions/tpsl', { status: 500, reason: 'Internal error' }, { status: 500, reason: 'Internal error' })
  ex.parts = { shares: [], every: 0 }
  ex.says.SOL = 0
  await pass(4_000)
  ex.fillIt(its(ex), 0.3)
  await pass(20_000)
  assert.deepEqual([ex.posts('/orders/create_market').length, ex.position('SOL')?.amount, lines(ex).stop], [0, 0.3, [68.6]])
})

// Whatever words it says no with.
for (const reason of ['Invalid take profit price', 'Invalid order'])
  test(`a take profit between the price and yours isn’t taken with it (“${reason}”): it goes without, and gets it once it has filled`, async () => {
    const ex = await account()
    ex.goes('/orders/create', { status: 400, reason })
    const { id } = await place(ex, { price: 68, stopPrice: 66.7, targetPrice: 70 })
    const [a, b] = ex.posts('/orders/create').map(x => x.body)
    assert.ok(a.take_profit && !b.take_profit && b.stop_loss)
    assert.notEqual(a.client_order_id, b.client_order_id)
    assert.deepEqual([row(id).no_target, row(id).target, view(ex)[0].target], [1, '70.00', 70])
    await pass(65_000)
    ex.to('SOL', 68)
    await pass(5_000)
    assert.deepEqual(lines(ex).target, [70])
    assert.ok(lines(ex).stop.length >= 1 && lines(ex).stop.every(p => p === 66.7))
    await pass(20_000)
    assert.deepEqual([row(id).how, told(ex).length], ['filled', 1])
    over(ex)
    right(ex, 0)
  })

test('that take profit is turned down on the position too, at first: it’s given it once more', async () => {
  const ex = await account()
  ex.goes('/orders/create', { status: 400, reason: 'Invalid take profit price' })
  await place(ex, { price: 68, stopPrice: 66.7, targetPrice: 70 })
  await pass(65_000)
  ex.goes('/positions/tpsl', { status: 400, reason: 'Invalid take profit price' })
  ex.to('SOL', 68)
  await pass(10_000)
  assert.deepEqual([ex.posts('/positions/tpsl').map(x => x.body.take_profit != null), lines(ex).target], [[true, false, true], [70]])
  right(ex, 0)
})

test('a reason that has nothing to do with its take profit is a no', async () => {
  const ex = await account({ engine: false })
  ex.goes('/orders/create', { status: 400, reason: 'Insufficient balance' })
  assert.equal(await no(placing(ex)), 'The order didn’t go through: Insufficient balance.')
  assert.equal(ex.posts('/orders/create').length, 1)
})

test('the exchange takes long over it, and you open a position there on its own app meanwhile: it doesn’t go', async () => {
  const ex = await account({ engine: false })
  ex.takes = 1_600
  ex.as('/account/leverage', () => ex.byHand('SOL', 'long', 30, 66))
  assert.equal(await no(placing(ex)), 'A SOL position opened just before your order went, so nothing was sent.')
  assert.deepEqual([ex.posts('/orders/create').length, table.waitingFor(ex.wallet)], [0, []])
})

test('two at once on two markets, and there’s only room for one under the day’s stop: one goes', async () => {
  const ex = await account({ engine: false })
  ex.earns(-2)
  const both = await settle(Promise.all([no2(placing(ex, { stopPrice: 68.2 })), no2(placing(ex, { ...BTC, stopPrice: 96_450 }))]))
  assert.equal(both.filter(x => x === 'it went').length, 1, both.join(' / '))
  assert.match(both.find(x => x !== 'it went')!, /^If this trade and your order waiting on (SOL|BTC) both hit their stops, the day would be down \$5\.7\d, past your day stop of −\$4\.90\. Make it smaller or move the stop closer\.$/)
  assert.equal(waits(ex).length, 1)
  right(ex)
})

// ---- no answer to it ----

for (const how of ['unheard', 'gateway-done'] as const) {
  test(`no answer, though it’s there (${how}): found by the id it went out with, and nothing else goes there meanwhile`, async () => {
    const ex = await account()
    ex.goes('/orders/create', how)
    assert.equal(await no(placing(ex)), 'The exchange didn’t answer in time, so your order may or may not be waiting there. Nacvik is looking it up.')
    if (how === 'gateway-done') {
      assert.deepEqual([view(ex)[0].is, view(ex)[0].words], ['unsure', 'The exchange hasn’t confirmed it yet. Nacvik is looking it up.'])
      assert.equal(await no(placing(ex)), 'Your SOL order at $70.00 may still be going through. Try again in a moment.')
    }
    await pass(10_000)
    const [o] = table.waitingFor(ex.wallet)
    assert.deepEqual([o.state, o.order_id], ['waiting', its(ex).id])
    ex.to('SOL', 70)
    await pass(5_000)
    assert.deepEqual([row(o.id).how, opens(ex).length], ['filled', 1])
    over(ex)
    right(ex, 0)
  })
}

for (const how of ['lost', 'gateway-lost'] as const) {
  test(`no answer, and it never got there (${how}): you’re told, once it’s sure, and the market is free again`, async () => {
    const ex = await account()
    ex.goes('/orders/create', how)
    await no(placing(ex))
    await pass(30_000)
    assert.deepEqual(view(ex).map(o => [o.is, o.words]), [['failed', 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.']])
    assert.deepEqual(told(ex), [{ title: 'Your SOL order isn’t there', body: 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.' }])
    over(ex)
    await place(ex)
    assert.equal(waits(ex).length, 1)
    right(ex)
  })
}

test('no answer, and it filled before anybody found it: a trade of yours all the same', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'gateway-done')
  ex.late.history = 20_000
  await no(placing(ex))
  await pass(1_000)
  ex.to('SOL', 70)
  await pass(60_000)
  const [o] = db().prepare('SELECT * FROM live_at_price WHERE wallet = ?').all(ex.wallet) as { how: string; filled: number }[]
  assert.deepEqual([o.how, o.filled], ['filled', 0.85])
  assert.deepEqual(told(ex).map(t => t.title), ['Your SOL long is open'])
  over(ex)
  right(ex, 0)
})

test('part of it filled before anybody found it: a stop as soon as it’s found', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'gateway-done')
  ex.parts = { shares: [0.4], every: 0 }
  await no(placing(ex))
  ex.to('SOL', 70)
  await pass(15_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  await pass(75_000)
  over(ex)
  right(ex, 3_600)
})

test('nobody has confirmed it, and the live stream tells of a fill on its market: it’s looked for at that moment', async () => {
  const ex = await account()
  const start = at()
  ex.goes('/orders/create', 'gateway-done')
  ex.late.orders = ex.late.history = 60_000
  await no(placing(ex))
  // Right after one of the engine's rounds, and just as the lists have it.
  await pass(6_300 - (at() - start))
  assert.equal(view(ex)[0].is, 'unsure')
  ex.late.orders = ex.late.history = 0
  ex.fillIt(its(ex), 0.3)
  await pass(1_500)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  await pass(75_000)
  over(ex)
  right(ex, 1_500)
})

test('part of it fills while the answer to placing it is still awaited: looked for at that moment, and its stop goes at once', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'unheard')
  const going = placing(ex)
  going.catch(() => {})
  // Longer than one of the engine's rounds: it knows of it, and its answer is still out.
  await pass(3_500)
  assert.deepEqual([waits(ex).length, view(ex)[0].is], [1, 'sending'])
  ex.fillIt(its(ex), 0.3)
  await pass(1_500)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  await pass(80_000)
  assert.deepEqual([view(ex)[0].is, opens(ex).length], ['part', 1])
  over(ex)
  right(ex, 1_500)
})

test('a fill of yours there while that answer is awaited: a few looks for it, and no more', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'lost')
  const going = placing(ex)
  going.catch(() => {})
  await pass(3_500)
  const from = ex.reads.length
  ex.byHand('SOL', 'long', 14, 66)
  await pass(14_000)
  assert.ok(ex.reads.slice(from).filter(r => r.path.startsWith('/orders/history')).length <= 5, JSON.stringify(ex.reads.slice(from).map(r => r.path.split('?')[0])))
  await pass(60_000)
  assert.deepEqual([lines(ex).stop, opens(ex)], [[66], []])
})

test('it hides from every list for a minute, then waits there after all: it’s cancelled, and you hear that too', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'gateway-done')
  Object.assign(ex.late, { orders: 120_000, history: 120_000 })
  await no(placing(ex))
  await pass(90_000)
  assert.equal(told(ex)[0].title, 'Your SOL order isn’t there')
  await pass(16 * 60_000)
  assert.deepEqual(waits(ex), [])
  assert.deepEqual(view(ex).map(o => o.words), [])
  assert.deepEqual(told(ex)[1], { title: 'Your SOL order was cancelled', body: 'Your SOL order at $70.00 had got to the exchange after all, so it was cancelled now.' })
  over(ex)
  right(ex)
})

test('it hides from every list for a minute, and fills: a trade of yours, with its stop', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'gateway-done')
  Object.assign(ex.late, { orders: 60_000, history: 60_000 })
  await no(placing(ex))
  await pass(50_000)
  assert.equal(told(ex)[0].title, 'Your SOL order isn’t there')
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(120_000)
  assert.equal(opens(ex).length, 1)
  assert.deepEqual(lines(ex).stop, [68.6])
  assert.deepEqual(waits(ex), [])
  right(ex, 15_000)
})

test('the web app stops right after it wrote it down: nothing went, and that’s how it ends', async () => {
  const ex = await account()
  const id = table.addAtPrice({ wallet: ex.wallet, symbol: 'SOL', side: 'long', price: '70', amount: '0.85', notional: 59.5, margin_usd: 20, leverage: 3, stop: '68.6', target: '73', worst_usd: 1.24, equity: 100, why: null, log: null, client_id: crypto.randomUUID(), expires_at: now() + 86_400 * 30 })
  await pass(30_000)
  assert.deepEqual([row(id).done_at, view(ex)[0].is], [null, 'sending'])
  await pass(60_000)
  assert.deepEqual([row(id).how, row(id).said], ['failed', 'It didn’t reach the exchange, so nothing waits there and nothing was bought or sold.'])
  assert.deepEqual(told(ex), [])
  over(ex)
})

test('the web app stops right after it sent it: it’s looked for as soon as no answer can come any more', async () => {
  const ex = await account()
  const { id } = await place(ex)
  // As the web app leaves it when it's gone before the exchange answers.
  db().prepare("UPDATE live_at_price SET state = 'sending', order_id = NULL WHERE id = ?").run(id)
  watch.forgetWatch()
  await pass(5_000)
  assert.equal(view(ex)[0].is, 'sending')
  ex.fillIt(its(ex), 0.3)
  await pass(16_000)
  assert.deepEqual([row(id).order_id, row(id).filled, lines(ex)], [its(ex).id, 0.3, { stop: [68.6], target: [73] }])
  await pass(75_000)
  over(ex)
  right(ex, 15_000)
})

test('it’s taken back while it’s on its way: you hear for what', async () => {
  const ex = await account({ engine: false })
  for (const [why, says] of [
    ['you', 'You cancelled it before it went out, so nothing was sent.'],
    ['sum', 'With today’s result and what’s open, your SOL order at $70.00 no longer fit under your day stop, so it was taken back.'],
    ['gone', 'SOL isn’t traded on the exchange any more, so your SOL order at $70.00 was taken back.'],
  ] as const) {
    ex.as('/account/leverage', () => table.takeItBack(table.waitingFor(ex.wallet)[0].id, why))
    assert.equal(await no(placing(ex)), says)
    assert.equal(view(ex)[0].words, says)
  }
  assert.deepEqual(ex.posts('/orders/create'), [])
  over(ex)
})

// ---- cancelling one ----

for (const on of [true, false]) {
  test(`you cancel it ${on ? 'with' : 'without'} the engine beside it: gone, said so, and the market is free at once`, async () => {
    const ex = await account({ engine: on })
    const { id } = await place(ex)
    await pass(30_000)
    const from = at()
    assert.deepEqual(await cancel(ex, id), { became: 'cancelled', words: 'You cancelled your SOL order at $70.00.' })
    assert.ok(at() - from < 3_000, `${at() - from} ms`)
    assert.equal(ex.posts('/orders/cancel').length, 1)
    assert.deepEqual(ex.lines, [])
    over(ex)
    await place(ex, { price: 69.5, stopPrice: 68.2 })
    await pass(10_000)
    assert.deepEqual(told(ex), [])
    // Once more, on another screen: how it ended.
    assert.deepEqual(await cancel(ex, id), { became: 'cancelled', words: 'You cancelled your SOL order at $70.00.' })
    right(ex)
  })
}

test('two screens cancel it at once: both hear that it’s gone', async () => {
  const ex = await account()
  const { id } = await place(ex)
  const both = await settle(Promise.all([watch.cancelAtPrice(ex.wallet, id), watch.cancelAtPrice(ex.wallet, id)]))
  assert.deepEqual(both.map(x => x.became), ['cancelled', 'cancelled'])
  over(ex)
  right(ex)
})

for (const stream of [true, false]) {
  test(`all of it fills as the cancel gets there, ${stream ? 'with' : 'without'} the live stream: it’s a trade, and you hear that there was nothing left to cancel`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    await pass(30_000)
    ex.as('/orders/cancel', () => ex.to('SOL', 70))
    assert.deepEqual(await cancel(ex, id), { became: 'filled', words: 'Your SOL order at $70.00 had already filled, so there was nothing left to cancel.' })
    await pass(20_000)
    assert.deepEqual([row(id).how, row(id).said, opens(ex).length], ['filled', 'Your SOL order at $70.00 filled: $20 at 3×.', 1])
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
    assert.deepEqual(told(ex).map(t => t.title), ['Your SOL long is open'])
    over(ex)
    right(ex, 0)
  })

  test(`some of it fills as the cancel gets there, ${stream ? 'with' : 'without'} the live stream: that part gets a stop of its own`, async () => {
    const ex = await account({ stream })
    const { id } = await place(ex)
    await pass(30_000)
    ex.as('/orders/cancel', () => ex.fillIt(its(ex), 0.34))
    assert.deepEqual(await cancel(ex, id), { became: 'part', words: '$8 of your $20 filled at $70.00. You cancelled the rest.' })
    await pass(20_000)
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
    assert.equal(opens(ex)[0].amount, '0.34')
    over(ex)
    right(ex, 1_000)
  })
}

test('no answer to the cancel, though it’s done: the exchange’s list says so', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.goes('/orders/cancel', 'unheard')
  assert.deepEqual(await cancel(ex, id), { became: 'cancelled', words: 'You cancelled your SOL order at $70.00.' })
  assert.equal(ex.posts('/orders/cancel').length, 1)
  over(ex)
  right(ex)
})

test('the cancel never gets there: you hear it isn’t sure yet, and it’s sent again until the order is gone', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.goes('/orders/cancel', 'lost', { status: 500, reason: 'Internal error' }, 'gateway-lost')
  assert.deepEqual(await cancel(ex, id), { became: 'leaving', words: 'The exchange hasn’t confirmed that it’s cancelled yet. Nacvik keeps at it, and until then it can still fill.' })
  assert.deepEqual([view(ex)[0].is, view(ex)[0].words], ['leaving', 'It’s being cancelled.'])
  assert.equal(await no(placing(ex)), 'Your SOL order at $70.00 is just being cancelled. Try again in a moment.')
  await pass(60_000)
  assert.deepEqual([row(id).how, row(id).said], ['cancelled', 'You cancelled your SOL order at $70.00.'])
  assert.ok(ex.posts('/orders/cancel').length <= 6, `${ex.posts('/orders/cancel').length} sent`)
  over(ex)
  right(ex)
})

test('the exchange’s list still shows it after the cancel: it isn’t called gone, nor cancelled over and over', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(30_000)
  ex.late.orders = 20_000
  assert.equal((await cancel(ex, id)).became, 'leaving')
  await pass(40_000)
  assert.equal(row(id).how, 'cancelled')
  assert.ok(ex.posts('/orders/cancel').length <= 8, `${ex.posts('/orders/cancel').length} sent`)
  over(ex)
  right(ex)
})

test('its events are late: nothing is said of how it ended before they’re there', async () => {
  const ex = await account({ stream: false })
  const { id } = await place(ex)
  await pass(30_000)
  Object.assign(ex.late, { events: 30_000 })
  ex.to('SOL', 70)
  await pass(20_000)
  assert.equal(row(id).done_at, null)
  await pass(60_000)
  assert.deepEqual([row(id).how, opens(ex).length, told(ex).length], ['filled', 1, 1])
  over(ex)
  right(ex, 0)
})

test('you cancel one the exchange hasn’t confirmed: it goes as soon as it shows', async () => {
  const ex = await account()
  ex.goes('/orders/create', 'gateway-done')
  ex.late.orders = ex.late.history = 8_000
  await no(placing(ex))
  const [{ id }] = table.waitingFor(ex.wallet)
  assert.deepEqual(await cancel(ex, id), { became: 'leaving', words: 'The exchange hasn’t confirmed this order yet. Nacvik cancels it as soon as it shows.' })
  await pass(60_000)
  assert.deepEqual([row(id).how, row(id).said], ['cancelled', 'You cancelled your SOL order at $70.00.'])
  over(ex)
  right(ex)
})

test('you cancel it before it went out: nothing goes', async () => {
  const ex = await account({ engine: false })
  ex.as('/account/leverage', () => table.takeItBack(table.waitingFor(ex.wallet)[0].id, 'you'))
  assert.equal(await no(placing(ex)), 'You cancelled it before it went out, so nothing was sent.')
  assert.deepEqual(ex.orders, [])
  over(ex)
})

// ---- how it ends without you ----

test('it runs out after its month', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.ends(its(ex), 'expired')
  await pass(70_000)
  assert.deepEqual([row(id).how, row(id).said], ['expired', 'Your SOL order at $70.00 waited 30 days and ran out.'])
  assert.deepEqual(told(ex), [{ title: 'Your SOL order ran out', body: 'Your SOL order at $70.00 waited 30 days and ran out.' }])
  over(ex)
  right(ex)
})

test('it runs out with part of it filled: that part stays, with its stop', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  ex.ends(its(ex), 'expired')
  await pass(20_000)
  assert.deepEqual([row(id).how, row(id).said], ['part', '$8 of your $20 filled at $70.00. The rest ran out.'])
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  over(ex)
  right(ex, 3_600)
})

test('the exchange cancels it itself: you’re told', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.ends(its(ex), 'force_cancel')
  await pass(70_000)
  assert.deepEqual([row(id).how, row(id).said], ['cancelled', 'The exchange cancelled your SOL order at $70.00.'])
  assert.deepEqual(told(ex), [{ title: 'Your SOL order was cancelled', body: 'The exchange cancelled your SOL order at $70.00.' }])
  over(ex)
  right(ex)
})

for (const some of [false, true])
  test(`you cancel it on the exchange’s own app${some ? ', with part of it filled' : ''}: that isn’t told as the exchange’s doing`, async () => {
    const ex = await account()
    const { id } = await place(ex)
    await pass(10_000)
    if (some) ex.fillIt(its(ex), 0.3)
    await pass(5_000)
    ex.ends(its(ex), 'cancel')
    await pass(70_000)
    assert.deepEqual([row(id).how, row(id).back, row(id).said], some ? ['part', null, '$7.06 of your $20 filled at $70.00. The rest was cancelled on the exchange.'] : ['cancelled', null, 'Your SOL order at $70.00 was cancelled on the exchange.'])
    assert.deepEqual(told(ex).map(t => t.title), [some ? 'Part of your SOL order filled' : 'Your SOL order was cancelled'])
    over(ex)
    right(ex)
  })

test('it’s gone from the exchange, and its own events say nothing any more: the list of the ones that are over does', async () => {
  const ex = await account()
  const { id } = await place(ex)
  const { id: btc } = await place(ex, BTC)
  await pass(10_000)
  ex.forgets = true
  ex.ends(its(ex), 'cancel')
  // Filled, with nobody telling: the stream has gone quiet too.
  ex.deaf = true
  ex.fillIt(ex.orders[1])
  await pass(60_000)
  assert.equal(row(id).done_at, null)
  await pass(240_000)
  assert.deepEqual([row(id).how, row(btc).how, lines(ex, 'BTC').stop], ['cancelled', 'filled', [97_020]])
  over(ex)
  right(ex)
})

test('you open a position there on the exchange’s own app: the order is taken back', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(30_000)
  ex.byHand('SOL', 'long', 30, 69)
  await pass(30_000)
  assert.deepEqual([row(id).how, row(id).said], ['cancelled', 'You have a SOL position open now, so your SOL order at $70.00 was taken back.'])
  assert.deepEqual(told(ex).map(t => t.title), ['Your SOL order was taken back'])
  over(ex)
  assert.equal(opens(ex).length, 0)
  right(ex)
})

test('its market leaves the exchange: it’s taken back', async () => {
  const ex = await account()
  const { id } = await place(ex)
  ex.listed = ['BTC', 'HYPE']
  await pass(25 * 60_000)
  assert.deepEqual([row(id).how, row(id).said], ['cancelled', 'SOL isn’t traded on the exchange any more, so your SOL order at $70.00 was taken back.'])
  over(ex)
})

test('one list of markets leaves its own out: it stays', async () => {
  const ex = await account()
  const { id } = await place(ex)
  // The list is kept for a while (lib/markets/pacifica.ts): the one read next has a hole in it, and the one after it hasn't.
  const reads = () => ex.reads.filter(r => r.path === '/info').length
  ex.listed = ['BTC', 'HYPE']
  for (const n = reads(); reads() === n; ) await pass(5_000)
  await pass(5 * 60_000)
  ex.listed = ['SOL', 'BTC', 'HYPE']
  await pass(15 * 60_000)
  assert.deepEqual([row(id).back, waits(ex).length], [null, 1])
})

// ---- the day ----

test('what waits counts in the day of every order after it, yours and your agent’s', async () => {
  const ex = await account({ engine: false })
  await place(ex, { stopPrice: 68.1 })
  await place(ex, { ...BTC, stopPrice: 96_300 })
  assert.deepEqual(table.waitingFor(ex.wallet).map(o => o.worst_usd), [1.97, 1.97])
  const HYPE = { symbol: 'HYPE', price: 29, stopPrice: 28.25, targetPrice: null }
  assert.equal(await no(placing(ex, HYPE)), 'If this trade and your orders waiting on BTC and SOL all hit their stops, the day would be down $5.84, past your day stop of −$5.00. Make it smaller or move the stop closer.')
  assert.equal(await no(market(ex, { symbol: 'HYPE', stopPrice: 29.3 })), 'If this trade and your orders waiting on BTC and SOL all hit their stops, the day would be down $5.69, past your day stop of −$5.00. Make it smaller or move the stop closer.')
  ex.earns(-0.5)
  assert.equal(await no(market(ex, { symbol: 'HYPE', marginUsd: 10, stopPrice: 29.4 }, 'agent')), 'if it and your orders waiting on BTC and SOL all hit their stops, the day would be down $5.22, past my day stop of −$5.00.')
  // With one of them gone there's room.
  await cancel(ex, table.waitingFor(ex.wallet)[0].id)
  await place(ex, HYPE)
  assert.equal(waits(ex).length, 2)
  ex.earns(0.5)
  // An order that's still going out counts the same.
  const both = await settle(Promise.all([no2(placing(ex, { ...BTC, stopPrice: 98_000 })), no2(market(ex, { symbol: 'BTC', stopPrice: 98_000 }))]))
  assert.equal(both.filter(x => x === 'it went').length, 1)
  right(ex)
})

test('what waits counts beside what’s open', async () => {
  const ex = await account({ engine: false })
  await place(ex)
  await settle(market(ex, { symbol: 'BTC', stopPrice: 97_400 }))
  assert.equal(await no(market(ex, { symbol: 'HYPE', stopPrice: 29.2 })), 'If this trade, your open ones and your order waiting on SOL all hit their stops, the day would be down $5.11, past your day stop of −$5.00. Make it smaller or move the stop closer.')
  assert.equal(await no(market(ex, { symbol: 'HYPE', stopPrice: 29.2 }, 'agent')), 'if it, the open trades and your order waiting on SOL all hit their stops, the day would be down $5.11, past my day stop of −$5.00.')
})

test('the day goes past its stop: every one is taken back within three minutes, and none goes after', async () => {
  const ex = await account()
  const a = await place(ex)
  await place(ex, BTC)
  await pass(120_000)
  assert.equal(waits(ex).length, 2)
  ex.earns(-5.4)
  await pass(135_000)
  assert.equal(row(a.id).said, 'The account reached your day stop, so your SOL order at $70.00 was taken back.')
  assert.deepEqual(told(ex).map(t => t.title).sort(), ['Real trading stopped for today', 'Your BTC order was taken back', 'Your SOL order was taken back'])
  over(ex)
  assert.equal(await no(placing(ex)), 'Trading has stopped for today: the account reached your day stop of −$5.00. It opens again at 00:00 UTC.')
  right(ex)
})

test('the day has stopped, seen by another look at the account: every one is taken back at once', async () => {
  const ex = await account()
  const a = await place(ex)
  const b = await place(ex, BTC)
  await pass(30_000)
  db().prepare('UPDATE live_accounts SET mine_stopped_day = ? WHERE wallet = ?').run(Math.floor(at() / 86_400_000), ex.wallet)
  await pass(6_000)
  assert.deepEqual([row(a.id).said, row(b.id).said], ['The account reached your day stop, so your SOL order at $70.00 was taken back.', 'The account reached your day stop, so your BTC order at $99,000 was taken back.'])
  over(ex)
  assert.equal(await no(placing(ex)), 'Trading has stopped for today: the account reached your day stop of −$5.00. It opens again at 00:00 UTC.')
  right(ex)
})

test('the day stops while the exchange is silent about the stop of a part: the rest is cancelled all the same, at once', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(4).fill('lost'))
  ex.fillIt(its(ex), 0.3)
  await pass(1_000)
  db().prepare('UPDATE live_accounts SET mine_stopped_day = ? WHERE wallet = ?').run(Math.floor(at() / 86_400_000), ex.wallet)
  await pass(4_600)
  assert.deepEqual([waits(ex), lines(ex).stop], [[], []])
  await pass(30_000)
  assert.equal(row(id).said, '$7.06 of your $20 filled at $70.00. The rest was taken back, because the account reached your day stop.')
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  over(ex)
})

test('a bad day leaves no room for all of them: the newest goes first, and the others stay', async () => {
  const ex = await account()
  const a = await place(ex)
  const b = await place(ex, BTC)
  const c = await place(ex, { symbol: 'HYPE', price: 29, stopPrice: 28.42, targetPrice: null })
  await pass(60_000)
  assert.equal(waits(ex).length, 3)
  // −$2.90, and three times $1.55: past −$5, by more than one of them.
  ex.earns(-2.9)
  await pass(150_000)
  assert.deepEqual([row(a.id).done_at, row(b.id).how, row(c.id).how], [null, 'cancelled', 'cancelled'])
  assert.equal(row(c.id).said, 'With today’s result and what’s open, your HYPE order at $29.00 no longer fit under your day stop, so it was taken back.')
  assert.equal(waits(ex).length, 1)
  await pass(300_000)
  assert.equal(waits(ex).length, 1)
  right(ex)
})

test('money you take out leaves the balance before the exchange’s history says so: nothing is taken back for it', async () => {
  // Wherever in the engine's minute it goes.
  for (const wait of [5_000, 20_000, 35_000, 50_000]) {
    const ex = await account()
    await place(ex)
    await place(ex, BTC)
    await pass(120_000 + wait)
    ex.earns(-3)
    await pass(40_000)
    ex.flows.push({ amount: '-3', balance: '97', event_type: 'withdraw', created_at: at() - 40_000 })
    await pass(240_000)
    assert.deepEqual([waits(ex).length, told(ex)], [2, []], `${wait}`)
  }
})

test('it was over for something else a minute before, and that’s gone: money that leaves meanwhile is only noted', async () => {
  const ex = await account()
  await place(ex)
  await place(ex, BTC)
  await pass(120_000)
  // A trade of yours without a stop could take the day past it. You close it before the next look, and take some money out.
  ex.byHand('HYPE', 'long', 40)
  // For a minute its stop could still be on its way. The first look after that notes it.
  await pass(61_000)
  const { days } = (globalThis as unknown as { __atPrice: { days: Map<string, { at: number }> } }).__atPrice
  const looked = days.get(ex.wallet)!.at
  for (let i = 0; i < 90 && days.get(ex.wallet)!.at === looked; i++) await pass(1_000)
  assert.notEqual(days.get(ex.wallet)!.at, looked)
  await pass(50_000)
  ex.byHand('HYPE', 'short', ex.position('HYPE')!.amount * ex.marks.HYPE)
  assert.equal(ex.position('HYPE'), undefined)
  ex.earns(-3)
  await pass(30_000)
  ex.flows.push({ amount: '-3', balance: '97', event_type: 'withdraw', created_at: at() - 30_000 })
  await pass(240_000)
  assert.deepEqual([waits(ex).length, told(ex)], [2, []])
  // Lost, and not on its way anywhere: that counts a minute later all the same.
  ex.earns(-3)
  await pass(200_000)
  assert.deepEqual([waits(ex).length, told(ex).length], [1, 1])
})

/** Until its day has been looked at once more: that's each minute. */
async function dayLooked(ex: Exchange) {
  const { days } = (globalThis as unknown as { __atPrice: { days: Map<string, { at: number }> } }).__atPrice
  const looked = days.get(ex.wallet)?.at
  for (let i = 0; i < 90 && days.get(ex.wallet)?.at === looked; i++) await pass(1_000)
  assert.notEqual(days.get(ex.wallet)?.at, looked)
  await pass(4_000)
}

test('what the day fell by between two looks counts at the one after', async () => {
  const ex = await account()
  await place(ex)
  await place(ex, BTC)
  await pass(120_000)
  // Past it for a trade of yours without a stop. You close that before the next look, and it cost you $3.
  ex.byHand('HYPE', 'long', 40)
  await pass(61_000)
  await dayLooked(ex)
  ex.byHand('HYPE', 'short', ex.position('HYPE')!.amount * ex.marks.HYPE)
  ex.earns(-3)
  await dayLooked(ex)
  assert.deepEqual([waits(ex).length, told(ex)], [2, []], 'new, and only noted')
  await dayLooked(ex)
  assert.deepEqual([waits(ex).length, told(ex).length], [1, 1], 'still there a minute later')
})

test('past it for money on its way out, and by the next look for a trade of yours without a stop: that’s new, and only noted', async () => {
  const ex = await account()
  await place(ex)
  await place(ex, BTC)
  await pass(120_000)
  ex.earns(-3)
  await dayLooked(ex)
  ex.flows.push({ amount: '-3', balance: '97', event_type: 'withdraw', created_at: at() - 4_000 })
  ex.byHand('HYPE', 'long', 40)
  // For a minute its stop could still be on its way: that look says nothing.
  await dayLooked(ex)
  await dayLooked(ex)
  assert.deepEqual([waits(ex).length, told(ex)], [2, []])
  await dayLooked(ex)
  assert.equal(told(ex).length > 0, true, 'still there a minute later')
})

test('a day that everything fits again is forgotten: the next time it’s past it is a first one', async () => {
  const ex = await account()
  await place(ex)
  await place(ex, BTC)
  await pass(120_000)
  const past = async () => {
    ex.byHand('HYPE', 'long', 40)
    await pass(61_000)
    await dayLooked(ex)
  }
  await past()
  ex.byHand('HYPE', 'short', ex.position('HYPE')!.amount * ex.marks.HYPE)
  await dayLooked(ex)
  await past()
  assert.deepEqual([waits(ex).length, told(ex)], [2, []])
  await dayLooked(ex)
  assert.equal(told(ex).length > 0, true, 'and the look after that counts')
})

test('a few cents of fees take nothing back, and neither does a good day', async () => {
  const ex = await account()
  await place(ex, { stopPrice: 68.1 })
  await place(ex, { ...BTC, stopPrice: 96_300 })
  // $3.94 waits, so the day may lose $1.06 more: a cent or two past that is what fees do.
  ex.earns(-1.08)
  await pass(300_000)
  assert.equal(waits(ex).length, 2)
  ex.earns(4)
  await pass(300_000)
  assert.equal(waits(ex).length, 2)
  right(ex)
})

test('what filled of one isn’t counted twice', async () => {
  const ex = await account()
  await place(ex, { stopPrice: 68.1 })
  await place(ex, { ...BTC, stopPrice: 96_300 })
  ex.earns(-0.9)
  await pass(65_000)
  ex.parts = { shares: [0.5, 0.5], every: 30_000 }
  ex.to('SOL', 70)
  await pass(180_000)
  assert.deepEqual([waits(ex).map(o => o.symbol), ex.held.map(p => p.symbol)], [['BTC'], ['SOL']])
  right(ex)
})

// ---- your limits, and your key ----

test('you lower your limits: what’s over them is taken back, the rest stays', async () => {
  const ex = await account()
  const a = await place(ex, { stopPrice: 68.1 })
  const b = await place(ex, { ...BTC, leverage: 2, marginUsd: 20, stopPrice: 97_500 })
  await pass(10_000)
  real.setMyLimits(ex.wallet, { maxLeverage: 2 })
  await pass(10_000)
  assert.deepEqual([row(a.id).said, row(b.id).done_at], ['You lowered your limits, so your SOL order at $70.00 was taken back.', null])
  real.setMyLimits(ex.wallet, { riskPct: 0.005 })
  await pass(10_000)
  assert.equal(row(b.id).said, 'You lowered your limits, so your BTC order at $99,000 was taken back.')
  assert.equal(told(ex).length, 2)
  over(ex)
  right(ex)
})

test('you take the key back: they’re cancelled first, while there’s a key to do it with', async () => {
  const ex = await account()
  const a = await place(ex)
  await place(ex, BTC)
  const from = at()
  assert.deepEqual(await settle(watch.endKey(ex.wallet)), { took: true, left: null })
  assert.ok(at() - from < 4_000)
  assert.equal(row(a.id).said, 'You took the key back, so your SOL order at $70.00 was cancelled.')
  assert.equal(isBound(accountRow(ex.wallet)), false)
  await pass(30_000)
  assert.deepEqual(told(ex), [])
  over(ex)
  right(ex)
})

test('you take the key back: your agent stops before anything is waited for', async () => {
  const ex = await account({ engine: false })
  await place(ex)
  db().prepare("UPDATE live_accounts SET status = 'auto', unlocked_at = ? WHERE wallet = ?").run(now(), ex.wallet)
  const gone = watch.endKey(ex.wallet)
  const { status, unlocked_at } = accountRow(ex.wallet)!
  assert.deepEqual([status, unlocked_at, isBound(accountRow(ex.wallet)), waits(ex).length], ['off', null, true, 1])
  await settle(gone)
  assert.deepEqual([isBound(accountRow(ex.wallet)), waits(ex)], [false, []])
})

test('they can’t be cancelled in time: the key goes all the same, and you hear which ones can still fill', async () => {
  const ex = await account()
  const a = await place(ex)
  await place(ex, BTC)
  ex.goes('/orders/cancel', ...Array<Goes>(40).fill('lost'))
  const from = at()
  const { left } = await settle(watch.endKey(ex.wallet))
  assert.equal(left, 'Your BTC order at $99,000 and your SOL order at $70.00 couldn’t be cancelled in time, and can still fill. Cancel them on pacifica.fi with this wallet.')
  assert.ok(at() - from < 10_000, `${at() - from} ms`)
  assert.equal(isBound(accountRow(ex.wallet)), false)
  await pass(20_000)
  assert.deepEqual(view(ex).map(o => [o.is, o.words]), Array(2).fill(['waiting', 'It can still fill, and Nacvik has no key to cancel it with now. Cancel it on pacifica.fi with this wallet.']))
  assert.equal(await no(watch.cancelAtPrice(ex.wallet, a.id)), 'Approve trading again to cancel it here, or cancel it on pacifica.fi with this wallet.')
  // You cancel one there, and the other fills: both end as what became of them.
  ex.ends(ex.orders[1])
  await pass(70_000)
  ex.to('SOL', 70)
  await pass(70_000)
  assert.deepEqual([opens(ex).length, row(a.id).how], [1, 'filled'])
  over(ex)
  right(ex, 0)
})

test('part of it fills with no key left: you hear at once that its stop is yours to set', async () => {
  const ex = await account()
  await place(ex)
  ex.goes('/orders/cancel', ...Array<Goes>(40).fill('lost'))
  await settle(watch.endKey(ex.wallet))
  await pass(30_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(20_000)
  assert.deepEqual(db().prepare('SELECT kind FROM push_outbox WHERE wallet = ?').all(ex.wallet), [{ kind: 'stop' }])
  assert.deepEqual(told(ex), [{ title: 'Your SOL long has no stop yet', body: 'Your SOL order at $70.00 filled, and Nacvik has no key to set its stop with. Set one on pacifica.fi with this wallet, or close the trade there.' }])
  assert.deepEqual([view(ex)[0].is, view(ex)[0].words], ['filling', '$8 of your $20 filled at $70.00. The rest can still fill, and Nacvik has no key to cancel it with now. Cancel it on pacifica.fi with this wallet.'])
  // Approved again: it goes on where it was.
  ex['plan'].clear()
  await approve(ex)
  await pass(75_000)
  assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  assert.deepEqual(waits(ex), [])
  over(ex)
})

test('a withdrawal says what the orders you have waiting hold', async () => {
  const ex = await account({ engine: false })
  await place(ex)
  assert.match(await no(real.prepareWithdraw(ex.wallet, 95)), /^You can withdraw up to \$80\.17 right now: the rest is holding the orders you have waiting\.?$/)
})

// ---- a trade that's still filling, and yours to close or move ----

test('you close what has filled: the rest goes first, or it would open one again', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(10_000)
  await settle(watch.closeYours(ex.wallet, 'pac-SOL'))
  const [a, b] = [ex.sent.findIndex(x => x.path === '/orders/cancel'), ex.sent.findIndex(x => x.path === '/orders/create_market')]
  assert.ok(a >= 0 && a < b)
  assert.deepEqual([ex.held, waits(ex), row(id).how], [[], [], 'part'])
  await pass(60_000)
  assert.deepEqual(told(ex), [])
  assert.equal(ex.posts('/positions/tpsl').length, 1)
  over(ex)
  right(ex)
})

test('you close what has filled, and the rest fills all the same before its cancel gets there: that has a stop too', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(10_000)
  ex.goes('/orders/cancel', 'lost', 'lost')
  await settle(watch.closeYours(ex.wallet, 'SOL'))
  assert.deepEqual([ex.held, waits(ex).length], [[], 1])
  ex.fillIt(its(ex), 0.2)
  await pass(30_000)
  assert.deepEqual([ex.position('SOL')?.amount, lines(ex), waits(ex), row(id).how], [0.2, { stop: [68.6], target: [73] }, [], 'part'])
  // You had closed it: what opened after that is news to you.
  assert.deepEqual(told(ex), [{ title: 'Part of your SOL order filled', body: '$12.71 of your $20 filled at $70.00. The rest was taken back. Your stop is at $68.60.' }])
  over(ex)
  right(ex)
})

test('you close one that has nothing waiting: nothing but the close', async () => {
  const ex = await account()
  await settle(market(ex))
  await settle(watch.closeYours(ex.wallet, 'SOL'))
  assert.deepEqual([ex.held, ex.posts('/orders/cancel').length], [[], 0])
  // One that waits elsewhere, or has nothing of it filled, stays.
  await pass(130_000)
  await place(ex)
  assert.equal(await no(watch.closeYours(ex.wallet, 'SOL')), 'There’s no open SOL position any more.')
  assert.equal(waits(ex).length, 1)
})

test('you close a trade while the price doesn’t answer: the close goes at once, since that’s only written down', async () => {
  const ex = await account({ stream: false, engine: false })
  await settle(market(ex))
  await pass(30_000)
  ex.hangs.add('/info/prices')
  const from = at()
  const closing = real.closePosition(ex.wallet, 'SOL', 'you')
  await pass(1_000)
  const close = ex.posts('/orders/create_market').at(-1)!
  assert.ok(close.body.reduce_only === true && close.at - from < 500, `after ${close.at - from} ms`)
  await settle(closing)
  assert.deepEqual([ex.held, orders(ex).at(-1)!.state], [[], 'sent'])
})

test('its stop is yours to move once the order is over, and nothing puts the old one back', async () => {
  const ex = await account()
  await place(ex)
  await pass(10_000)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(20_000)
  assert.equal(await no(real.moveLine(ex.wallet, 'SOL', 'stop', 69)), 'Your SOL order at $70.00 is filling right now. Try again in a minute.')
  await pass(60_000)
  assert.deepEqual(waits(ex), [])
  await settle(real.moveLine(ex.wallet, 'SOL', 'stop', 69))
  watch.forgetWatch()
  await pass(120_000)
  assert.deepEqual(lines(ex), { stop: [69], target: [73] })
  right(ex)
})

// ---- started again in between ----

test('the engine starts again in the middle of it: the stop, the minute and the ending all still happen', async () => {
  for (const ms of [100, 400, 900, 2_000, 5_000, 30_000, 61_000]) {
    const ex = await account()
    const { id } = await place(ex)
    await pass(10_000)
    ex.parts = { shares: [0.4], every: 0 }
    ex.to('SOL', 70)
    await pass(ms)
    engineOff()
    await pass(15_000)
    engineOn()
    await pass(100_000)
    assert.equal(row(id).how, 'part', `started again after ${ms} ms`)
    assert.ok(lines(ex).stop.length >= 1 && lines(ex).stop.every(p => p === 68.6))
    assert.equal(told(ex).length, 1)
    over(ex)
    right(ex)
  }
})

test('it starts again, and you have opened another one there since: this order’s stop doesn’t go onto that', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(10_000)
  ex.goes('/positions/tpsl', ...Array<Goes>(400).fill({ status: 500, reason: 'Internal error' }))
  ex.fillIt(its(ex), 0.3)
  await pass(4_000)
  ex.ends(its(ex), 'cancel')
  await pass(15_000)
  assert.deepEqual([row(id).how, row(id).safe_at], ['part', null])
  engineOff()
  ex.byHand('SOL', 'short', 0.3 * ex.marks.SOL)
  assert.deepEqual(ex.held, [])
  await pass(30_000)
  ex.byHand('SOL', 'long', 14)
  ex['plan'].clear()
  const n = ex.posts('/positions/tpsl').length
  engineOn()
  await pass(90_000)
  assert.deepEqual([ex.posts('/positions/tpsl').length - n, lines(ex), ex.position('SOL')?.amount, row(id).safe_at != null], [0, { stop: [], target: [] }, 0.2, true])
})

test('it starts again before the stop of a part got there, and the list of positions is from before that part: it isn’t taken for closed', async () => {
  const ex = await account()
  const { id } = await place(ex)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(1_500)
  // As if it had ended right after it wrote down what filled: no stop got there, and none was seen.
  engineOff()
  ex.lines = ex.lines.filter(x => x.parent != null)
  ex.earns(0)
  db().prepare('UPDATE live_at_price SET safe_at = NULL WHERE id = ?').run(id)
  ex.late.positions = 4_000
  void watch.watchAtPrice()
  engineOn()
  await pass(9_000)
  assert.deepEqual([row(id).back, lines(ex).stop], [null, [68.6]])
  await pass(100_000)
  over(ex)
  right(ex, 4_500)
})

test('it starts again while one is being cancelled, and while nobody has confirmed another', async () => {
  const ex = await account()
  const a = await place(ex)
  ex.goes('/orders/create', 'gateway-done')
  await no(placing(ex, BTC))
  ex.goes('/orders/cancel', 'lost')
  await cancel(ex, a.id)
  engineOff()
  await pass(12_000)
  engineOn()
  await pass(60_000)
  assert.deepEqual([row(a.id).how, waits(ex).map(o => o.symbol), table.waitingFor(ex.wallet).map(o => o.state)], ['cancelled', ['BTC'], ['waiting']])
  right(ex)
})

// ---- what it costs, and the way to it ----

/** What a read costs of the exchange's window, about a hundred credits a minute that everybody shares: one, nine for an order's events, twelve for a page of history (measured 17 and 26 Dec). Prices come over a stream of their own. */
const credits = (path: string) => (path.startsWith('/info/prices') ? 0 : path.startsWith('/orders/history_by_id') ? 9 : /^\/(orders\/history|trades\/history|portfolio|account\/balance|account\/settings)/.test(path) ? 12 : 1)
/** What was spent since `from`: in a minute on average, in the dearest minute, and how many times the list of orders was read. */
function spent(ex: Exchange, from: number) {
  const all = [...ex.reads.map(r => ({ at: r.at, n: credits(r.path) })), ...ex.sent.map(x => ({ at: x.at, n: 1 }))].filter(r => r.at >= from)
  const sum = (rows: { n: number }[]) => rows.reduce((n, r) => n + r.n, 0)
  return {
    aMinute: sum(all) / ((at() - from) / 60_000),
    most: Math.max(0, ...all.map(a => sum(all.filter(b => b.at >= a.at && b.at < a.at + 60_000)))),
    looks: ex.reads.filter(r => r.at >= from && r.path.startsWith(`/orders?account=${ex.wallet}`)).length,
  }
}
const FIVE_MINUTES = 5 * 60_000

for (const stream of [true, false])
  test(`one that waits costs little of the exchange’s window, ${stream ? 'with' : 'without'} the live stream`, async () => {
    const ex = await account({ stream })
    await place(ex)
    await pass(60_000)
    let from = at()
    await pass(FIVE_MINUTES)
    const away = spent(ex, from)
    assert.ok(away.looks >= 12 && away.aMinute <= (stream ? 4 : 8), JSON.stringify(away))
    // The market is at its price, where it can fill any moment: every few seconds.
    ex.marks.SOL = 70.05
    await pass(30_000)
    from = at()
    await pass(FIVE_MINUTES)
    const there = spent(ex, from)
    assert.ok(there.looks >= (stream ? 45 : 90) && there.aMinute <= (stream ? 12 : 26), JSON.stringify(there))
    ex.marks.SOL = 71
    // Its lists are down: it doesn't ask over and over.
    ex.down.add('/orders').add('/positions')
    from = at()
    await pass(FIVE_MINUTES)
    assert.ok(spent(ex, from).aMinute <= 45, JSON.stringify(spent(ex, from)))
    right(ex)
  })

for (const stream of ['on', 'deaf', 'none'] as const)
  test(`at its dearest, with part of it filled, it leaves the window to everybody else too (the stream: ${stream})`, async () => {
    const at70 = async () => {
      const ex = await account({ stream: stream !== 'none' })
      await place(ex)
      ex.marks.SOL = 70.05
      await pass(30_000)
      ex.deaf = stream === 'deaf'
      return ex
    }
    const well = await at70()
    let from = at()
    well.fillIt(its(well), 0.3)
    await pass(90_000)
    assert.ok(spent(well, from).most <= (stream === 'on' ? 25 : 45), JSON.stringify(spent(well, from)))
    over(well)
    // The exchange takes no stop: that's when nothing is spared, and it's still not all there is.
    const ex = await at70()
    ex.goes('/positions/tpsl', ...Array<Goes>(2_000).fill({ status: 500, reason: 'Internal error' }))
    from = at()
    ex.fillIt(its(ex), 0.3)
    await pass(FIVE_MINUTES)
    const bad = spent(ex, from)
    assert.ok(bad.most <= (stream === 'on' ? 70 : 90) && bad.aMinute <= 45, JSON.stringify(bad))
  })

test('before this server goes back to a version that doesn’t know them: no new one is taken, and all that wait are taken back', async () => {
  const ex = await account()
  const { id: sol } = await place(ex)
  const { id: btc } = await place(ex, BTC)
  await pass(20_000)
  ex.fillIt(its(ex), 0.3)
  await pass(3_000)
  engineOff()
  process.env.AT_PRICE = '0'
  try {
    engineOn()
    const sent = ex.posts('/orders/create').length
    assert.equal(await no(placing(ex)), 'Orders at a price are paused right now, so nothing was sent.')
    assert.equal(ex.posts('/orders/create').length, sent)
    await pass(12_000)
    over(ex)
    assert.equal((db().prepare('SELECT COUNT(*) AS n FROM live_at_price WHERE done_at IS NULL').get() as { n: number }).n, 0)
    assert.deepEqual([row(sol).said, row(btc).said], ['$7.06 of your $20 filled at $70.00. The rest was taken back.', 'Orders at a price are paused right now, so your BTC order at $99,000 was taken back.'])
    assert.deepEqual(told(ex).map(x => x.title).sort(), ['Part of your SOL order filled', 'Your BTC order was taken back'])
    assert.deepEqual(db().prepare('SELECT DISTINCT kind FROM push_outbox WHERE wallet = ?').all(ex.wallet), [{ kind: 'order' }])
    // What filled is a trade like any other, with its own stop.
    assert.deepEqual(lines(ex), { stop: [68.6], target: [73] })
  } finally {
    delete process.env.AT_PRICE
  }
  right(ex)
})

test('however many accounts have one waiting, they share a fixed part of the window, and one at its price is looked at no less', async () => {
  const ex = await account()
  await place(ex)
  // Nine more, as the first: trading approved, and an order far from its price.
  const its = accountRow(ex.wallet)!
  const columns = Object.keys(its)
  for (let i = 0; i < 9; i++) {
    const wallet = bs58.encode(nacl.sign.keyPair().publicKey)
    ensureUser(wallet)
    db().prepare(`INSERT INTO live_accounts (${columns.join()}) VALUES (${columns.map(() => '?').join()})`).run(...columns.map(c => (c === 'wallet' ? wallet : (its as unknown as Record<string, unknown>)[c])))
    const id = table.addAtPrice({ wallet, symbol: 'SOL', side: 'long', price: '60', amount: '0.50', notional: 30, margin_usd: 10, leverage: 3, stop: '58.8', target: null, worst_usd: 0.8, equity: 100, why: null, log: null, client_id: crypto.randomUUID(), expires_at: now() + 86_400 * 30 })
    table.sentAs(id, crypto.randomUUID())
    table.itHas(id, 900_000 + i)
    ex.others.set(wallet, 900_000 + i)
  }
  ex.marks.SOL = 70.05
  await pass(90_000)
  const from = at()
  await pass(FIVE_MINUTES)
  const looks = ex.reads.filter(r => r.at >= from && r.path.startsWith('/orders?')).length
  const mine = spent(ex, from).looks
  assert.ok(mine >= 45 && looks - mine >= 30 && looks - mine <= 55, `${mine} looks at the one at its price, ${looks - mine} at the nine others`)
  assert.deepEqual(broke, [])
})

test('from the page: placed, seen, cancelled, closed and the key taken back, with the words it gets', async () => {
  const ex = await account()
  const challenge = newChallenge(ex.wallet, 'nacvik.test')
  const cookie = `${COOKIE}=${verifyChallenge(ex.wallet, challenge.nonce, sign(ex, challenge.message))}`
  const tap = async (body: Record<string, unknown>) => {
    const r = await settle(route.POST(new NextRequest('http://localhost/api/real', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })))
    return [r.status, await r.json()] as [number, Record<string, unknown>]
  }
  const ask = { action: 'at-price', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, price: 70, stopPrice: 68.6, targetPrice: 73 }
  assert.deepEqual(await tap({ ...ask, market: 'SOL' }), [400, { error: 'Real orders are for perp markets.' }])
  assert.deepEqual(await tap({ ...ask, price: undefined }), [400, { error: 'Pick a price for your order.' }])
  assert.deepEqual(await tap({ ...ask, wallet: 'someone else' }), [409, { error: 'You’re signed in with another wallet now, so nothing was sent. Look again, and then send it.' }])
  const [status, { id, orderId }] = await tap(ask)
  assert.deepEqual([status, orderId], [200, its(ex).id])
  const seen = await (await settle(route.GET(new NextRequest('http://localhost/api/real', { headers: { cookie } })))).json()
  assert.deepEqual(seen.atPrice.map((o: { id: number; is: string }) => [o.id, o.is]), [[id, 'waiting']])
  assert.deepEqual(await tap({ action: 'cancel-at-price', id: 'x' }), [400, { error: 'That order isn’t here any more.' }])
  assert.deepEqual(await tap({ action: 'cancel-at-price', id }), [200, { became: 'cancelled', words: 'You cancelled your SOL order at $70.00.' }])
  ex.goes('/orders/create', 'gateway-lost')
  assert.deepEqual(await tap(ask), [400, { error: 'The exchange didn’t answer in time, so your order may or may not be waiting there. Nacvik is looking it up.' }])
  await pass(30_000)
  await tap(ask)
  ex.parts = { shares: [0.4], every: 0 }
  ex.to('SOL', 70)
  await pass(5_000)
  assert.equal((await tap({ action: 'close', symbol: 'SOL' }))[0], 200)
  assert.deepEqual([ex.held, waits(ex)], [[], []])
  await pass(130_000)
  await tap({ ...ask, market: 'pac-BTC', price: 99_000, stopPrice: 97_020, targetPrice: null })
  assert.deepEqual(await tap({ action: 'take-back' }), [200, { ok: true, took: true, left: null }])
  over(ex)
  right(ex)
})

test('every way an exchange can fail, on every request, at each step: it always ends, with its stop on what filled', async () => {
  const HOW: Goes[] = ['lost', 'unheard', 'gateway-lost', 'gateway-done', 'limited', { status: 400, reason: 'Internal error' }]
  for (const path of ['/orders/create', '/orders/cancel', '/positions/tpsl', '/account/leverage'] as const) {
    for (const how of HOW) {
      for (const shares of [[1], [0.4], [0.3, 0.3, 0.4], []]) {
        const ex = await account()
        ex.goes(path, how)
        ex.parts = { shares, every: 7_000 }
        await no(placing(ex))
        await pass(4_000)
        if (shares.length) ex.to('SOL', 70)
        await pass(30_000)
        const [o] = table.waitingFor(ex.wallet)
        if (o) await no(watch.cancelAtPrice(ex.wallet, o.id))
        await pass(120_000)
        const name = `${path} ${typeof how === 'string' ? how : how.reason}, ${shares.join()}`
        assert.deepEqual([table.waitingFor(ex.wallet), waits(ex)], [[], []], name)
        assert.equal(ex.position('SOL') != null && !lines(ex).stop.length, false, `${name}: no stop`)
        assert.ok(ex.longestBare() < 4_500, `${name}: ${ex.longestBare()} ms without a stop`)
        right(ex, 4_500)
      }
    }
  }
})
