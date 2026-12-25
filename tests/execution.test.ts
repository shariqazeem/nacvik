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
const { UnseenCloseError } = await import('../lib/live/real')
const { addsUp, leftToClose, stillOpen } = await import('../lib/live/own')
const { stale } = await import('../lib/agent/read')
const { stepsOf } = await import('../lib/agent/steps')

const W = 'Exec1111111111111111111111111111111111111111'
type Fill = { orderId: number; clientId?: string | null; symbol: string; side: 'open_long' | 'open_short' | 'close_long' | 'close_short'; amount: number; price: number; entry: number; fee: number; pnl: number; cause: string; at: number }
const fill = (orderId: number, side: Fill['side'], amount: number, price: number, atMs: number, clientId: string | null = null): Fill => ({ orderId, clientId, symbol: 'SOL', side, amount, price, entry: price, fee: 0, pnl: 0, cause: 'normal', at: atMs })
const STOP = { order_id: 1, symbol: 'SOL', side: 'ask' as const, price: '0', initial_amount: '0', stop_price: '69.42', order_type: 'stop_loss_market', reduce_only: true, created_at: 0 }
const position = (atMs: number, o: Record<string, unknown> = {}) => ({ symbol: 'SOL', side: 'bid', amount: '0.32', entry_price: '70.9', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: atMs, ...o })

test('an order the exchange didn’t confirm is found by the id it went out with, in full or in part, and never in another’s fills', () => {
  const at = 1_800_000_000 * 1000 + 300
  // One you sent a moment later, the same side and amount, isn't it; nor is a fill that carries no id.
  assert.equal(closes.fillOfOrder('its-own', [fill(1, 'open_long', 0.32, 70, at, 'yours'), fill(2, 'open_long', 0.32, 70, at)]), null)
  // Two fills of the one order: found, at their average price.
  assert.deepEqual(closes.fillOfOrder('its-own', [fill(3, 'open_long', 0.32, 71, at, 'yours'), fill(4, 'open_long', 0.2, 70, at, 'its-own'), fill(4, 'open_long', 0.12, 70.5, at + 10, 'its-own')]), { orderId: 4, price: 70.1875, amount: 0.32 })
  assert.equal(closes.fillOfOrder(null, [fill(5, 'open_long', 0.32, 70, at)]), null)
})

/** The exchange, standing in for one test: its fills, its open positions (`count`: how many the account says there are) and orders (`noList`: it answers without them). Any write fails the test. */
async function exchange<T>(o: { fills?: Fill[]; count?: number; positions?: Record<string, unknown>[]; open?: Record<string, unknown>[]; down?: boolean; noList?: boolean }, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    assert.equal((init?.method ?? 'GET').toUpperCase(), 'GET', `nothing is sent, was ${url}`)
    if (o.down) return new Response('busy', { status: 503 })
    const [from, to] = [Number(url.searchParams.get('start_time') ?? 0), Number(url.searchParams.get('end_time') ?? Infinity)]
    const data = url.pathname.endsWith('/trades/history')
      ? (o.fills ?? []).filter(f => f.at >= from && f.at < to).map(f => ({ order_id: f.orderId, client_order_id: f.clientId ?? null, symbol: f.symbol, side: f.side, amount: String(f.amount), price: String(f.price), entry_price: String(f.entry), fee: String(f.fee), pnl: String(f.pnl), cause: f.cause, created_at: f.at }))
      : url.pathname.endsWith('/account')
        ? { positions_count: o.count ?? (o.positions ?? []).length }
      : url.pathname.endsWith('/positions')
        ? (o.positions ?? [])
        : url.pathname.endsWith('/orders')
          ? (o.open ?? [])
          : assert.fail(`not expected: ${url}`)
    return new Response(JSON.stringify({ success: true, data: o.noList ? null : data, error: null, code: null, has_more: false, next_cursor: null }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = real
  }
}

/** An order of ours whose answer never came, and how it stands now. */
const unconfirmed = (w: string, who: 'you' | 'agent', clientId: string | null, at: number, state = 'unknown') =>
  Number(
    db()
      .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, error, client_id, at) VALUES (?, ?, 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', ?, 'The exchange didn’t answer in time.', ?, ?)")
      .run(w, who, state, clientId, at).lastInsertRowid,
  )
const orderNow = (id: number) => db().prepare('SELECT state, order_id, fill, error FROM live_orders WHERE id = ?').get(id) as { state: string; order_id: number | null; fill: number | null; error: string | null }
const NOT_FOUND = 'It didn’t go through: the exchange shows no fill for it.'

test('found in the fills it is its trade, with its place line; not found minutes on, it didn’t go through', async () => {
  ensure()
  const t = now()
  const filled = unconfirmed(W, 'agent', 'filled', t - 310)
  const never = unconfirmed(W, 'you', 'never', t - 330)
  const restarted = unconfirmed(W, 'agent', 'restarted', t - 20, 'sending')
  // Its fill came 300 ms after it went out. Nothing for the other one, though it went out in the same two minutes.
  assert.equal(await exchange({ fills: [fill(9001, 'open_long', 0.32, 70.9, (t - 310) * 1000 + 300, 'filled')] }, () => closes.reconcileOrders()), 1)
  assert.deepEqual(orderNow(filled), { state: 'sent', order_id: 9001, fill: 70.9, error: null })
  assert.deepEqual(orderNow(never), { state: 'failed', order_id: null, fill: null, error: NOT_FOUND })
  // Still sending a moment ago: not looked at yet.
  assert.equal(orderNow(restarted).state, 'sending')
  const placed = stepsOf(W, { account: 'real' }).find(x => x.job === 'place')
  assert.match(placed!.text, /^I placed my SOL long: \$7\.47 at 3×, stop \$69\.42\. The exchange was slow to confirm it\.$/)
})

test('an order nobody confirmed is found however long ago it went out, in full or in part; a read that fails settles nothing', async () => {
  ensure()
  const w = 'Slow1111111111111111111111111111111111111111'
  const at = now() - 3 * 3_600
  const full = unconfirmed(w, 'agent', 'full', at)
  // The exchange is down, or answers with no list at all: an hour of that and it's still not known, so nothing is put down as failed.
  await exchange({ down: true }, () => closes.reconcileOrders())
  await exchange({ noList: true }, () => closes.reconcileOrders())
  assert.equal(orderNow(full).state, 'unknown')
  assert.equal(await exchange({ fills: [fill(9501, 'open_long', 0.32, 70.9, at * 1000 + 700, 'full')] }, () => closes.reconcileOrders()), 1)
  assert.deepEqual(orderNow(full), { state: 'sent', order_id: 9501, fill: 70.9, error: null })
  // Half of it filled: its id says whose it is, whatever the amount.
  const part = unconfirmed(w, 'agent', 'part', at)
  assert.equal(await exchange({ fills: [fill(9502, 'open_long', 0.16, 71, at * 1000 + 900, 'part')] }, () => closes.reconcileOrders()), 1)
  assert.deepEqual(orderNow(part), { state: 'sent', order_id: 9502, fill: 71, error: null })
  // The same side and amount in the same minute from an order of yours: yours, so its own never went through.
  const never = unconfirmed(w, 'agent', 'never', at)
  assert.equal(await exchange({ fills: [fill(9503, 'open_long', 0.32, 71, at * 1000 + 900, 'yours')] }, () => closes.reconcileOrders()), 0)
  assert.equal(orderNow(never).state, 'failed')
})

test('it isn’t put down as failed while its history may only be late: not in the first minutes, nor with a position open that could be its own', async () => {
  ensure()
  const w = 'Late1111111111111111111111111111111111111111'
  const t = now()
  const soon = unconfirmed(w, 'agent', 'soon', t - 240)
  await exchange({}, () => closes.reconcileOrders())
  assert.equal(orderNow(soon).state, 'unknown', 'four minutes on, it asks again')
  db().prepare('UPDATE live_orders SET at = ? WHERE id = ?').run(t - 330, soon)
  await exchange({ positions: [position((t - 5_000) * 1000)] }, () => closes.reconcileOrders())
  assert.equal(orderNow(soon).state, 'failed', 'a position that opened long before it says nothing about it')

  // Six minutes on and no fill, but a position opened as it went out: its history is late, and then it's there.
  const at = t - 360
  const late = unconfirmed(w, 'agent', 'late', at)
  const open = [position(at * 1000 + 400)]
  assert.equal(await exchange({ positions: open }, () => closes.reconcileOrders()), 0)
  assert.equal(orderNow(late).state, 'unknown')
  const clock = Date.now
  try {
    Date.now = () => clock() + 60_000
    assert.equal(await exchange({ positions: open, fills: [fill(9601, 'open_long', 0.32, 70.9, at * 1000 + 400, 'late')] }, () => closes.reconcileOrders()), 1)
  } finally {
    Date.now = clock
  }
  assert.deepEqual(orderNow(late), { state: 'sent', order_id: 9601, fill: 70.9, error: null })
  // A quarter of an hour on, that position is one you opened yourself.
  const yours = unconfirmed(w, 'agent', 'yours-instead', t - 901)
  await exchange({ positions: [position((t - 901) * 1000 + 30_000)] }, () => closes.reconcileOrders())
  assert.deepEqual(orderNow(yours), { state: 'failed', order_id: null, fill: null, error: NOT_FOUND })
})

test('an empty answer never ends a trade that was seen open or filled, and an answer with no list in it ends nothing', async () => {
  ensure()
  const t = now()
  const w = 'Empty111111111111111111111111111111111111111'
  const sent = (o: { seen?: number | null; fill?: number | null }) =>
    Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, open_seen, fill, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9650, ?, ?, ?)").run(w, o.seen ?? null, o.fill ?? null, t - 3_600).lastInsertRowid)
  const [seen, filled, neither] = [sent({ seen: t - 60 }), sent({ fill: 70.9 }), sent({})]
  const ended = () => [seen, filled, neither].map(id => (db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(id) as { close_reason: string | null }).close_reason)
  await exchange({ noList: true }, () => closes.watchReal())
  assert.deepEqual(ended(), [null, null, null])
  await exchange({}, () => closes.watchReal())
  assert.deepEqual(ended(), [null, null, 'unfilled'])
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
})

test('its position is known from the first look at it: one you open on that side moments after its own closed never hides how it ended', async () => {
  ensure()
  const t = now()
  const w = 'Again111111111111111111111111111111111111111'
  const at = t - 100
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9670, ?)").run(w, at).lastInsertRowid)
  const row = (x = id) => db().prepare('SELECT pos_ms, close_reason, pnl FROM live_orders WHERE id = ?').get(x) as { pos_ms: number | null; close_reason: string | null; pnl: number | null }
  const opened = fill(9670, 'open_long', 0.32, 70.9, at * 1000 + 300)
  await exchange({ positions: [position(at * 1000 + 300)], open: [STOP], fills: [opened] }, () => closes.watchReal())
  assert.deepEqual(row(), { pos_ms: at * 1000 + 300, close_reason: null, pnl: null })
  // Its stop filled, and within the same two minutes you opened one like it, with a stop of its own.
  const after = { positions: [position((at + 60) * 1000, { amount: '1.5' })], open: [STOP], fills: [opened, { ...fill(9671, 'close_long', 0.32, 69.4, (at + 40) * 1000), pnl: -0.49 }, fill(9672, 'open_long', 1.5, 69.5, (at + 60) * 1000)] }
  assert.equal(await exchange(after, () => closes.watchReal()), 1)
  assert.deepEqual([row().close_reason, row().pnl], ['stop', -0.49])
  // The same when no look caught its own open: the fills say it had closed before yours opened.
  const w2 = 'Again211111111111111111111111111111111111111'
  const other = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9670, ?)").run(w2, at).lastInsertRowid)
  assert.equal(await exchange(after, () => closes.watchReal()), 1)
  assert.equal(row(other).close_reason, 'stop')
})

test('a position you open yourself is never taken for its own: not one on the other side, not one just like it', async () => {
  ensure()
  const t = now()
  const deps = { ...closes.watchDeps }
  closes.watchDeps.close = async () => assert.fail('it closed a position that is yours')
  after(() => Object.assign(closes.watchDeps, deps))
  for (const [i, side] of (['ask', 'bid'] as const).entries()) {
    const w = `Yours${i}11111111111111111111111111111111111111`
    const at = t - 3_600
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9600, ?)").run(w, at).lastInsertRowid)
    // Its stop filled ten minutes in. Half an hour later you opened one of your own there, bigger, with no stop.
    const its = [fill(9600, 'open_long', 0.32, 70.9, at * 1000 + 300), { ...fill(9601, 'close_long', 0.32, 69.4, (at + 600) * 1000), pnl: -0.49 }]
    const yours = { symbol: 'SOL', side, amount: '1.5', entry_price: '70', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: (at + 1_800) * 1000 }
    const look = () => exchange({ fills: [...its, fill(9700, side === 'bid' ? 'open_long' : 'open_short', 1.5, 70, (at + 1_800) * 1000)], positions: [yours], open: [] }, () => closes.watchReal())
    assert.equal(await look(), 1, 'its own close is read')
    assert.deepEqual(db().prepare('SELECT close_reason, pnl FROM live_orders WHERE id = ?').get(id), { close_reason: 'stop', pnl: -0.49 })
    for (let n = 0; n < 3; n++) assert.equal(await look(), 0)
  }
  // Yours on the same side, opened a moment after its own closed: the time alone can't tell them apart, the fills do.
  const at = t - 300
  const w = 'Quick111111111111111111111111111111111111111'
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, nostop_seen, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9800, ?, ?)").run(w, t - 120, at).lastInsertRowid)
  const fills = [fill(9800, 'open_long', 0.32, 70.9, at * 1000 + 300), { ...fill(9801, 'close_long', 0.32, 69.4, (at + 30) * 1000), pnl: -0.49 }, fill(9802, 'open_long', 1.5, 69.5, (at + 60) * 1000)]
  const yours = { symbol: 'SOL', side: 'bid', amount: '1.5', entry_price: '69.5', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: (at + 60) * 1000 }
  assert.equal(await exchange({ fills, positions: [yours], open: [] }, () => closes.watchReal()), 1)
  assert.equal((db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(id) as { close_reason: string }).close_reason, 'stop')
})

test('an order the exchange took and never filled is let go once its history goes on without it: a position you opened meanwhile was yours', async () => {
  ensure()
  const clock = Date.now
  const t = now()
  const at = t - 90
  const taken = (w: string) => Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9970, ?)").run(w, at).lastInsertRowid)
  const row = (id: number) => db().prepare('SELECT pos_ms, open_seen IS NOT NULL AS seen, close_reason, pnl FROM live_orders WHERE id = ?').get(id) as { pos_ms: number | null; seen: number; close_reason: string | null; pnl: number | null }
  try {
    // You saw nothing happen and placed the same trade yourself, twelve seconds later and bigger: never taken for its own.
    const w = 'Taken111111111111111111111111111111111111111'
    const bigger = taken(w)
    const yours = fill(9971, 'open_long', 1.5, 70.9, (at + 12) * 1000)
    await exchange({ positions: [position((at + 12) * 1000, { amount: '1.5' })], open: [STOP], fills: [yours] }, () => closes.watchReal())
    assert.deepEqual(row(bigger), { pos_ms: null, seen: 0, close_reason: null, pnl: null })
    // Ten minutes on there is still nothing of its own: there was no trade, and it says so.
    Date.now = () => clock() + 600_000
    await exchange({ positions: [position((at + 12) * 1000, { amount: '1.5' })], open: [STOP], fills: [yours] }, () => closes.watchReal())
    assert.deepEqual(row(bigger), { pos_ms: null, seen: 0, close_reason: 'unfilled', pnl: null })
    assert.equal(stepsOf(w, { account: 'real' }).find(x => x.job === 'place')?.text, 'The exchange took my SOL long and never filled it, so there was no trade.')

    // The same size, in the same second: it looks like its own while it's open. Once it has closed, the history tells.
    Date.now = clock
    const twin = taken('Taken211111111111111111111111111111111111111')
    const same = fill(9981, 'open_long', 0.32, 70.9, at * 1000 + 300)
    await exchange({ positions: [position(at * 1000 + 300)], open: [STOP], fills: [same] }, () => closes.watchReal())
    assert.deepEqual([row(twin).seen, row(twin).close_reason], [1, null])
    Date.now = () => clock() + 120_000
    await exchange({ fills: [] }, () => closes.watchReal())
    assert.equal(row(twin).close_reason, null, 'an empty answer says nothing')
    Date.now = () => clock() + 300_000
    await exchange({ fills: [same, fill(9982, 'close_long', 0.32, 71, (at + 70) * 1000)] }, () => closes.watchReal())
    assert.deepEqual([row(twin).close_reason, row(twin).pnl], ['unfilled', null])
  } finally {
    Date.now = clock
  }
})

test('a trade still open after three weeks is still followed; one whose end never comes is let go two weeks after it was last seen', async () => {
  ensure()
  const t = now()
  const w = 'Long1111111111111111111111111111111111111111'
  const at = t - 21 * 86_400
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, open_seen, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9900, ?, ?)").run(w, t - 1_200, at).lastInsertRowid)
  const open = fill(9900, 'open_long', 0.32, 70.9, at * 1000 + 300)
  const stop = { order_id: 1, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: '69.42', order_type: 'stop_loss_market', reduce_only: true, created_at: 0 }
  const seen = () => (db().prepare('SELECT open_seen FROM live_orders WHERE id = ?').get(id) as { open_seen: number }).open_seen
  await exchange({ positions: [{ symbol: 'SOL', side: 'bid', amount: '0.32', created_at: at * 1000 + 300 }], open: [stop] }, () => closes.watchReal())
  assert.ok(seen() >= t, 'seen open now')
  assert.equal(await exchange({ fills: [open, { ...fill(9901, 'close_long', 0.32, 73.7, (t - 60) * 1000), pnl: 0.88 }] }, () => closes.watchReal()), 1)
  assert.deepEqual(db().prepare('SELECT close_reason, pnl FROM live_orders WHERE id = ?').get(id), { close_reason: 'target', pnl: 0.88 })
  // Gone without a trace for more than two weeks: not read again.
  const lost = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, state, order_id, open_seen, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, 'sent', 9950, ?, ?)").run(w, t - 15 * 86_400, at).lastInsertRowid)
  await exchange({ down: true }, () => closes.watchReal())
  assert.equal((db().prepare('SELECT closed_at FROM live_orders WHERE id = ?').get(lost) as { closed_at: number | null }).closed_at, null)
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
  closes.watchDeps.close = async o => {
    assert.equal(o.id, id, 'the trade that lost its stop, and no other')
    closed++
    return { orderId: 1 }
  }
  closes.watchDeps.positions = async () => (open ? [{ symbol: 'SOL', side: 'bid', amount: '0.32', created_at: (t - 600) * 1000 + 300 }] : []) as never
  closes.watchDeps.fills = async () => [fill(9100, 'open_long', 0.32, 70.9, (t - 600) * 1000 + 300)] as never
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
    assert.ok(stepsOf(W, { account: 'real' }).some(x => x.text === 'My SOL long had no stop on the exchange, so I closed it. Every trade I make has a stop.'))
    // Its close went out and nothing answered to see it through: it says that, never "close it yourself", and looks again.
    const { close } = closes.watchDeps
    closes.watchDeps.close = async () => {
      throw new UnseenCloseError('The exchange took the close.')
    }
    assert.equal(await closes.keepStop(row(), [tp], t + 130), 'seen')
    assert.equal(await closes.keepStop(row(), [tp], t + 180), 'failed')
    assert.ok(stepsOf(W, { account: 'real' }).some(x => x.text === 'My SOL long had no stop on the exchange, so I sent its close. I look again in a minute to see that it went through.'))
    assert.ok(!stepsOf(W, { account: 'real' }).some(x => /Close it on your desk now/.test(x.text)))
    assert.ok(row().nostop_seen, 'still watched')
    closes.watchDeps.close = close
    // A stop that just filled: no stop and no position. Nothing to close.
    open = false
    assert.equal(await closes.keepStop(row(), [], t + 240), 'gone')
    assert.equal(closed, 1)
  } finally {
    Object.assign(closes.watchDeps, deps)
  }
})

test('a trade of its own that the live stream leaves out is looked for on the exchange itself, and its missing stop is seen', async () => {
  ensure()
  const { streamAccount, watchAccount } = await import('../lib/markets/pacstream')
  const w = 'Deaf1111111111111111111111111111111111111111'
  const at = now() - 90
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9150, ?)").run(w, at).lastInsertRowid)
  const row = () => db().prepare('SELECT open_seen, nostop_seen, closed_at FROM live_orders WHERE id = ?').get(id) as { open_seen: number | null; nostop_seen: number | null; closed_at: number | null }
  // A connection that answers every ping and stopped saying what changed: it still has the account flat.
  class Deaf {
    static last: Deaf
    readyState = 1
    onopen: (() => void) | null = null
    onmessage: ((ev: { data: string }) => void) | null = null
    constructor() {
      Deaf.last = this
    }
    send() {}
    close() {}
  }
  const was = { socket: globalThis.WebSocket, stream: process.env.PAC_STREAM }
  Object.assign(globalThis, { WebSocket: Deaf })
  process.env.PAC_STREAM = 'on'
  try {
    watchAccount(w)
    Deaf.last.onopen?.()
    Deaf.last.onmessage?.({ data: JSON.stringify({ channel: 'account_positions', data: [], li: 1 }) })
    assert.deepEqual(streamAccount(w)?.positions, [])
    await exchange({ positions: [position(at * 1000 + 300)], open: [], fills: [fill(9150, 'open_long', 0.32, 70.9, at * 1000 + 300)] }, () => closes.watchReal())
    assert.ok(row().open_seen, 'seen open')
    assert.ok(row().nostop_seen, 'and with no stop')
    assert.equal(row().closed_at, null)
    assert.equal(streamAccount(w), null, 'that connection is let go')
  } finally {
    Object.assign(globalThis, { WebSocket: was.socket })
    if (was.stream == null) delete process.env.PAC_STREAM
    else process.env.PAC_STREAM = was.stream
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
  }
})

test('with the exchange’s window nearly spent, a missing stop is still seen, a close is still read, and an order is still found', async () => {
  ensure()
  const { noteRate, resetBudget } = await import('../lib/markets/pacbudget')
  const w = 'Spent111111111111111111111111111111111111111'
  const at = now() - 90
  const opened = fill(9160, 'open_long', 0.32, 70.9, at * 1000 + 300)
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9160, ?)").run(w, at).lastInsertRowid)
  const row = () => db().prepare('SELECT nostop_seen, closed_at FROM live_orders WHERE id = ?').get(id) as { nostop_seen: number | null; closed_at: number | null }
  const spent = () => {
    resetBudget()
    noteRate(new Headers({ ratelimit: '"credits";r=20;t=50' }), 200)
  }
  try {
    spent()
    await exchange({ positions: [position(at * 1000 + 300)], open: [], fills: [opened] }, () => closes.watchReal())
    assert.ok(row().nostop_seen, 'it saw that the stop is gone')
    spent()
    assert.equal(await exchange({ positions: [], open: [], fills: [opened, fill(9161, 'close_long', 0.32, 69.4, (now() - 30) * 1000)] }, () => closes.watchReal()), 1)
    assert.ok(row().closed_at)
    const lost = unconfirmed(w, 'agent', 'spent', now() - 200)
    spent()
    assert.equal(await exchange({ fills: [fill(9162, 'open_long', 0.32, 70.9, (now() - 200) * 1000 + 300, 'spent')] }, () => closes.reconcileOrders()), 1)
    assert.equal(orderNow(lost).state, 'sent')
  } finally {
    resetBudget()
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
  }
})

test('its own closed and you opened one there 40 seconds after it went out, with the history still behind: it closes none of yours', async () => {
  ensure()
  const t = now()
  const w = 'Behind11111111111111111111111111111111111111'
  const at = t - 240
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, nostop_seen, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9400, ?, ?)").run(w, t - 200, at).lastInsertRowid)
  const row = () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0]
  const own = fill(9400, 'open_long', 0.32, 70.9, at * 1000 + 300)
  const deps = { ...closes.watchDeps }
  closes.watchDeps.close = async () => assert.fail('it closed a position that is yours')
  closes.watchDeps.positions = async () => [{ symbol: 'SOL', side: 'bid', amount: '1.5', created_at: (at + 40) * 1000 }] as never
  // Its stop filled at 30 seconds and yours opened at 40: neither is in the history yet.
  closes.watchDeps.fills = async () => [own] as never
  try {
    for (const on of [0, 60, 300, 900]) assert.equal(await closes.keepStop(row(), [], t + on), 'gone', `${on} seconds on`)
    // The one it did open, with no stop, is closed.
    closes.watchDeps.positions = async () => [{ symbol: 'SOL', side: 'bid', amount: '0.32', created_at: at * 1000 + 380 }] as never
    const sent: string[] = []
    closes.watchDeps.close = async (_o, a) => (sent.push(a), { orderId: 1 })
    assert.equal(await closes.keepStop(row(), [], t + 910), 'closed')
    assert.deepEqual(sent, ['0.32'])
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
  }
})

test('a trade with no stop that you added to or closed some of waits for the history to say which part is its own, five minutes at most', async () => {
  ensure()
  const t = now()
  const w = 'Late1111111111111111111111111111111111111111'
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, nostop_seen, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9300, ?, ?)").run(w, t, t - 600).lastInsertRowid)
  const row = () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0]
  const at = (t - 600) * 1000 + 300
  const own = fill(9300, 'open_long', 0.32, 70.9, at)
  let shown = [own]
  let amount = '0.40'
  const sent: string[] = []
  const deps = { ...closes.watchDeps }
  closes.watchDeps.close = async (_o, a) => (sent.push(a), { orderId: 1 })
  closes.watchDeps.positions = async () => [{ symbol: 'SOL', side: 'bid', amount, created_at: at }] as never
  closes.watchDeps.fills = async () => shown as never
  try {
    // You added 0.22 and closed 0.14 of it, and the history shows neither yet.
    assert.equal(await closes.keepStop(row(), [], t + 60), 'seen')
    assert.equal(await closes.keepStop(row(), [], t + 240), 'seen')
    // Both there: 0.18 of its own is left, and only that is closed.
    shown = [own, fill(9301, 'open_long', 0.22, 71, at + 60_000), fill(9302, 'close_long', 0.14, 71, at + 90_000)]
    assert.equal(await closes.keepStop(row(), [], t + 250), 'closed')
    assert.deepEqual(sent, ['0.18'])
    // A history that never catches up doesn't leave it open with no stop: five minutes, then all it knows to be its own.
    db().prepare('UPDATE live_orders SET nostop_seen = ? WHERE id = ?').run(t, id)
    shown = [own]
    amount = '0.54'
    assert.equal(await closes.keepStop(row(), [], t + 299), 'seen')
    assert.equal(await closes.keepStop(row(), [], t + 300), 'closed')
    assert.deepEqual(sent, ['0.18', '0.32'])
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  const o = { side: 'long' as const, orderId: 9300, stop: null, target: null, at: t - 600 }
  assert.ok(addsUp(o, [own], '0.32'))
  assert.ok(!addsUp(o, [], '0.32'), 'nothing of its own there yet')
  assert.ok(addsUp(o, [fill(9299, 'close_long', 0.5, 70, at - 5_000), own], '0.32'), 'the position before it doesn’t count')
})

test('it closes only what is still its own: part of an order, part closed already, or a close that went out and isn’t in the history yet', () => {
  const t = 1_800_000_000
  // Nothing went out before: its own part, or what's left of the position when you closed some.
  assert.equal(leftToClose('0.26', '0.26', null, t), '0.26')
  assert.equal(leftToClose('0.26', '0.54', null, t), '0.26')
  assert.equal(leftToClose('0.26', '0.10', null, t), '0.10')
  assert.equal(leftToClose('0.00', '0.54', null, t), null)
  const last = { amount: '0.26', held: '0.54', state: 'sent' as const, at: t - 180 }
  // The exchange took its close three minutes ago: what's still there is what you added.
  assert.equal(leftToClose('0.26', '0.28', last, t), null)
  // Five minutes on with nothing gone from the position, it didn't fill, so it goes again; gone, it did.
  assert.equal(leftToClose('0.26', '0.54', { ...last, at: t - 400 }, t), '0.26')
  assert.equal(leftToClose('0.26', '0.28', { ...last, at: t - 400 }, t), null)
  // One that got no answer did what the position shows: all of it, none of it, or a part.
  assert.equal(leftToClose('0.26', '0.28', { ...last, state: 'failed' }, t), null)
  assert.equal(leftToClose('0.26', '0.54', { ...last, state: 'failed' }, t), '0.26')
  assert.equal(leftToClose('0.26', '0.44', { ...last, state: 'failed' }, t), '0.16')
  // One that filled in part left 0.29 of its 0.57, and you have added 1.34 since: the history still says 0.57 is its own.
  const part = { amount: '0.57', held: '0.57', rest: 0.29, state: 'unknown' as const, at: t - 190 }
  assert.equal(leftToClose('0.57', '1.63', part, t), '0.29')
  assert.equal(leftToClose('0.29', '1.63', part, t), '0.29')
  assert.equal(leftToClose('0.57', '0.20', part, t), '0.20')
  // Nobody saw what it did: as it was, it goes again; changed, the history has to say first; put down as not gone through, it goes.
  const unseen = { ...part, rest: null }
  assert.equal(leftToClose('0.57', '0.57', unseen, t), '0.57')
  for (const open of ['1.63', '0.40']) assert.equal(leftToClose('0.57', open, unseen, t), null)
  assert.equal(leftToClose('0.57', '1.63', { ...unseen, state: 'failed' }, t), '0.57')

  // From the fills: half of the order filled and a part of that has closed; what you added isn't its own.
  const o = { side: 'long' as const, orderId: 1, stop: null, target: null, at: t }
  const own = [fill(1, 'open_long', 0.13, 70, t * 1000)]
  assert.equal(stillOpen(o, [...own, fill(2, 'open_long', 0.2, 70, t * 1000 + 5_000)]), 0.13)
  assert.ok(Math.abs(stillOpen(o, [...own, fill(3, 'close_long', 0.05, 70, t * 1000 + 9_000)]) - 0.08) < 1e-9)
  assert.equal(stillOpen(o, [...own, fill(4, 'close_long', 0.33, 70, t * 1000 + 9_000)]), 0)
})

test('candles that stop early give it no moment to act on', () => {
  const nowMs = 1_800_000_000_000
  const frame = 15 * 60_000
  assert.equal(stale([{ ts: nowMs - frame + 1_000 }], nowMs), false)
  assert.equal(stale([{ ts: nowMs - 40 * 60_000 }], nowMs), true)
  assert.equal(stale([{ ts: Math.floor((nowMs - 5 * 60_000) / 1000) }], nowMs), false, 'seconds read as seconds')
  assert.equal(stale([], nowMs), true)
})
