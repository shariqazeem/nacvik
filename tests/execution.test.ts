import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * How its real trades are carried out when the exchange is slow or something goes missing: an order the exchange
 * didn't confirm is found in the fills, an open trade's stop is checked on every look, and candles that stop early
 * give it nothing to act on. A throwaway database; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-exec-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { db, now } = await import('../lib/db')
const { ensure } = await import('../lib/live/store')
const closes = await import('../lib/live/closes')
const { stale } = await import('../lib/agent/read')
const { stepsOf } = await import('../lib/agent/steps')

const W = 'Exec1111111111111111111111111111111111111111'
type Fill = { orderId: number; symbol: string; side: 'open_long' | 'open_short' | 'close_long' | 'close_short'; amount: number; price: number; entry: number; fee: number; pnl: number; cause: string; at: number }
const fill = (orderId: number, side: Fill['side'], amount: number, price: number, atMs: number): Fill => ({ orderId, symbol: 'SOL', side, amount, price, entry: price, fee: 0, pnl: 0, cause: 'normal', at: atMs })

test('an order the exchange didn’t confirm is found by its opening fills: its side, after it went out, its amount', () => {
  const at = 1_800_000_000
  const o = { side: 'long' as const, amount: '0.32', at }
  // Before it went out, the other side, or another amount: not it.
  assert.equal(closes.matchFill(o, [fill(1, 'open_long', 0.32, 70, at * 1000 - 60_000), fill(2, 'open_short', 0.32, 70, at * 1000 + 500), fill(3, 'open_long', 0.5, 70, at * 1000 + 500)], new Set()), null)
  // Two fills of one order that add up to it: found, at their average price.
  assert.deepEqual(closes.matchFill(o, [fill(4, 'open_long', 0.2, 70, at * 1000 + 300), fill(4, 'open_long', 0.12, 70.5, at * 1000 + 310)], new Set()), { orderId: 4, price: 70.1875 })
  // An order id already on another row isn't taken twice.
  assert.equal(closes.matchFill(o, [fill(4, 'open_long', 0.32, 70, at * 1000 + 300)], new Set([4])), null)
})

test('found in the fills it is its trade, with its place line; not found two minutes on, it didn’t go through', async () => {
  ensure()
  const t = now()
  const insert = (who: 'you' | 'agent', state: string, at: number) =>
    Number(
      db()
        .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, error, at) VALUES (?, ?, 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', ?, 'The exchange didn’t answer in time.', ?)")
        .run(W, who, state, at).lastInsertRowid,
    )
  const filled = insert('agent', 'unknown', t - 90)
  const never = insert('you', 'unknown', t - 150)
  const restarted = insert('agent', 'sending', t - 20)
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    assert.match(url, /\/trades\/history\?/)
    const start = Number(new URL(url).searchParams.get('start_time'))
    // The agent's order filled 300 ms after it went out; nothing for the other one.
    const rows = start === (t - 90) * 1000 - 5_000 ? [{ order_id: 9001, symbol: 'SOL', side: 'open_long', amount: '0.32', price: '70.9', entry_price: '70.9', fee: '0.01', pnl: '0', cause: 'normal', created_at: (t - 90) * 1000 + 300 }] : []
    return new Response(JSON.stringify({ success: true, data: rows, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    assert.equal(await closes.reconcileOrders(), 1)
  } finally {
    globalThis.fetch = real
  }
  const row = (id: number) => db().prepare('SELECT state, order_id, fill, error FROM live_orders WHERE id = ?').get(id) as { state: string; order_id: number | null; fill: number | null; error: string | null }
  assert.deepEqual(row(filled), { state: 'sent', order_id: 9001, fill: 70.9, error: null })
  assert.deepEqual(row(never), { state: 'failed', order_id: null, fill: null, error: 'It didn’t go through: the exchange shows no fill for it.' })
  // Still sending a moment ago: not looked at yet.
  assert.equal(row(restarted).state, 'sending')
  const placed = stepsOf(W, { account: 'real' }).find(x => x.job === 'place')
  assert.match(placed!.text, /^I placed my SOL long: \$7\.47 at 3×, stop \$69\.42\. The exchange was slow to confirm it\.$/)
})

test('every open trade keeps its stop: missing on two looks, it closes the trade; a stop that just filled is left to the close reader', async () => {
  ensure()
  const t = now()
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9100, ?)").run(W, t - 600).lastInsertRowid)
  const row = () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0]
  const stop = { order_id: 1, symbol: 'SOL', side: 'ask' as const, price: '0', initial_amount: '0', stop_price: '69.42', order_type: 'stop_loss_market', reduce_only: true, created_at: 0 }
  const tp = { ...stop, order_id: 2, stop_price: '73.6', order_type: 'take_profit_market' }
  let closed = 0
  let open = true
  const deps = { ...closes.watchDeps }
  closes.watchDeps.close = async () => {
    closed++
    return { orderId: 1 }
  }
  closes.watchDeps.positions = async () => (open ? [{ symbol: 'SOL' }] : []) as never
  try {
    assert.equal(await closes.keepStop(row(), [stop, tp], t), 'ok')
    // Its take profit alone: no stop. The first look only notes it.
    assert.equal(await closes.keepStop(row(), [tp], t), 'seen')
    assert.equal(await closes.keepStop(row(), [tp], t + 20), 'seen')
    // The stop shows again: forgotten.
    assert.equal(await closes.keepStop(row(), [stop, tp], t + 30), 'ok')
    assert.equal(row().nostop_seen, null)
    // Missing on two looks a minute apart, the position still there: closed, and said.
    assert.equal(await closes.keepStop(row(), [tp], t + 60), 'seen')
    assert.equal(await closes.keepStop(row(), [tp], t + 120), 'closed')
    assert.equal(closed, 1)
    assert.ok(stepsOf(W, { account: 'real' }).some(x => x.text === 'My SOL long had no stop on the exchange any more, so I closed it. Every trade I make has a stop.'))
    // A stop that just filled: no stop and no position. Nothing to close.
    assert.equal(await closes.keepStop(row(), [], t + 180), 'seen')
    open = false
    assert.equal(await closes.keepStop(row(), [], t + 240), 'gone')
    assert.equal(closed, 1)
  } finally {
    Object.assign(closes.watchDeps, deps)
  }
})

test('candles that stop early give it no moment to act on', () => {
  const nowMs = 1_800_000_000_000
  const frame = 15 * 60_000
  assert.equal(stale([{ ts: nowMs - frame + 1_000 }], nowMs), false)
  assert.equal(stale([{ ts: nowMs - 40 * 60_000 }], nowMs), true)
  assert.equal(stale([{ ts: Math.floor((nowMs - 5 * 60_000) / 1000) }], nowMs), false, 'seconds read as seconds')
  assert.equal(stale([], nowMs), true)
})
