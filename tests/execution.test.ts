import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { kept, leaves } from './ledger'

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
const { CLOSED_IT, UnseenCloseError } = await import('../lib/live/real')
const { addsUp, asItWas, leftToClose, stillOpen } = await import('../lib/live/own')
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
async function exchange<T>(o: { fills?: Fill[]; reads?: number; count?: number; positions?: Record<string, unknown>[]; open?: Record<string, unknown>[]; down?: boolean; noList?: boolean }, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    assert.equal((init?.method ?? 'GET').toUpperCase(), 'GET', `nothing is sent, was ${url}`)
    if (o.down) return new Response('busy', { status: 503 })
    const [from, to] = [Number(url.searchParams.get('start_time') ?? 0), Number(url.searchParams.get('end_time') ?? Infinity)]
    if (url.pathname.endsWith('/trades/history')) o.reads = (o.reads ?? 0) + 1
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
  // However long that takes: it isn't given up while its position may be there. The history says so in the end, or it says
  // that the position is one you opened yourself. A fill of yours from later says nothing about it.
  for (const [who, min, fills, state] of [
    ['agent', 40, [], 'unknown'],
    ['you', 40, [], 'unknown'],
    ['agent', 40, [fill(9602, 'open_long', 0.1, 71, (t - 2_300) * 1000)], 'unknown'],
    ['agent', 40, [fill(9603, 'open_long', 0.32, 70.9, (t - 2_370) * 1000)], 'failed'],
    ['agent', 6, [fill(9603, 'open_long', 0.32, 70.9, (t - 330) * 1000)], 'failed'],
    ['agent', 40, [fill(9604, 'open_long', 0.32, 70.9, (t - 2_370) * 1000, 'its')], 'sent'],
  ] as const) {
    const id = unconfirmed(w, who, 'its', t - min * 60)
    await exchange({ positions: [position((t - min * 60 + 30) * 1000)], fills: [...fills] }, () => closes.reconcileOrders())
    assert.equal(orderNow(id).state, state, `${who} ${min} ${fills.length}`)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  // A close of yours is let go after a quarter of an hour: the position it was for is gone, by it or by its stop.
  const close = (ago: number) => Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, client_id, held, at) VALUES (?, 'you', 'SOL', 'long', '0.32', 22.4, 3, 1, 'unknown', 'c', '0.32', ?)").run(w, t - ago).lastInsertRowid)
  for (const [ago, state] of [[800, 'unknown'], [901, 'failed']] as const) {
    const id = close(ago)
    await exchange({}, () => closes.reconcileOrders())
    assert.equal(orderNow(id).state, state, `${ago} s`)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
})

test('a close of yours with no answer didn’t go through only when the position is there, as big as it was', async () => {
  ensure()
  const w = 'Close111111111111111111111111111111111111111'
  const at = now() - 360
  const was = position((at - 5_000) * 1000, { amount: '0.50' })
  /** Six minutes on, with nothing in the history: what's open, and what of the amount was seen left right after it. */
  const ways: [string, Record<string, unknown>[], number | null, string][] = [
    ['as it was', [was], null, 'failed'],
    ['as it was right after it too', [was], 0.32, 'failed'],
    ['gone', [], null, 'unknown'],
    ['smaller', [{ ...was, amount: '0.18' }], null, 'unknown'],
    ['smaller right after it, and bought back', [was], 0, 'unknown'],
    ['one you opened since', [position((at + 60) * 1000, { amount: '0.50' })], null, 'unknown'],
    ['on the other side', [{ ...was, side: 'ask' }], null, 'unknown'],
    ['on another market', [{ ...was, symbol: 'HYPE' }], null, 'unknown'],
  ]
  for (const [name, positions, rest, state] of ways) {
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, client_id, held, rest, at) VALUES (?, 'you', 'SOL', 'long', '0.32', 22.4, 3, 1, 'unknown', 'yours', '0.50', ?, ?)").run(w, rest, at).lastInsertRowid)
    await exchange({ positions }, () => closes.reconcileOrders())
    assert.equal(orderNow(id).state, state, name)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  // Found in the history, you hear that it closed, and whether that was all of it. Its own says that with its trade.
  const told = () => db().prepare("SELECT text FROM events WHERE wallet = ? AND kind = 'live_close' ORDER BY id").all(w).map(x => (x as { text: string }).text)
  for (const [who, amount] of [['you', 0.32], ['you', 0.12], ['agent', 0.32]] as const) {
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, client_id, held, at) VALUES (?, ?, 'SOL', 'long', '0.32', 22.4, 3, 1, 'unknown', 'found', '0.50', ?)").run(w, who, at).lastInsertRowid)
    assert.equal(await exchange({ fills: [fill(9650, 'close_long', amount, 71, at * 1000 + 400, 'found')] }, () => closes.reconcileOrders()), 1)
    assert.equal(orderNow(id).state, 'sent')
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  assert.deepEqual(told(), ['You closed your SOL long. Order 9650.', 'You closed part of your SOL long. Order 9650.'])
  // One Nacvik made for you, past the stop of an order of yours, isn't told as yours. An ordinary one says on its row that it closed the whole position.
  for (const why of [CLOSED_IT, 'SOL was past the stop of your order at $70.00 before the exchange had one, so Nacvik closed what had filled.']) {
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, why, reduce_only, state, client_id, held, at) VALUES (?, 'you', 'SOL', 'long', '0.32', 22.4, 3, ?, 1, 'unknown', 'found', '0.50', ?)").run(w, why, at).lastInsertRowid)
    assert.equal(await exchange({ fills: [fill(9651, 'close_long', 0.32, 71, at * 1000 + 400, 'found')] }, () => closes.reconcileOrders()), 1)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  assert.deepEqual(told().slice(2), ['You closed your SOL long. Order 9651.', 'SOL was past the stop of your order at $70.00 before the exchange had one, so Nacvik closed what had filled. Order 9651.'])
})

test('put down as not gone through, an order is looked for twice more: a history can run later than that', async () => {
  ensure()
  // Only this test's own orders are looked for.
  db().exec('DELETE FROM live_orders')
  const w = 'After111111111111111111111111111111111111111'
  const clock = Date.now
  const at = now() - 330
  const [itDid, never] = [unconfirmed(w, 'agent', 'it-did', at), unconfirmed(w, 'you', 'never-was', at)]
  const world = { fills: [] as Fill[], reads: 0 }
  /** The engine's look `min` minutes after they went out: how many it found, and how often it asked. */
  const look = async (min: number) => {
    world.reads = 0
    Date.now = () => clock() - 330_000 + min * 60_000
    try {
      return [await exchange(world, () => closes.reconcileOrders()), world.reads]
    } finally {
      Date.now = clock
    }
  }
  assert.deepEqual(await look(5.5), [0, 2])
  assert.deepEqual([orderNow(itDid).error, orderNow(never).error], [NOT_FOUND, NOT_FOUND])
  // It filled within a second, and its stop two minutes later: the history shows both from the seventh minute on.
  world.fills = [fill(9701, 'open_long', 0.32, 70.9, at * 1000 + 400, 'it-did'), { ...fill(9702, 'close_long', 0.32, 69.4, (at + 120) * 1000), entry: 70.9, pnl: -0.49 }]
  assert.deepEqual(await look(10), [0, 0])
  assert.deepEqual(await look(15.5), [1, 2])
  assert.deepEqual(orderNow(itDid), { state: 'sent', order_id: 9701, fill: 70.9, error: null })
  await exchange(world, () => closes.watchReal())
  assert.deepEqual(db().prepare('SELECT close_reason, pnl FROM live_orders WHERE id = ?').get(itDid), { close_reason: 'stop', pnl: -0.49 })
  // The other one never did: once more after half an hour, and that's it.
  for (const [min, reads] of [[16.5, 0], [30.5, 1], [31.5, 0], [59, 0], [61, 0]]) assert.deepEqual(await look(min), [0, reads], `${min} minutes`)
  assert.deepEqual(orderNow(never), { state: 'failed', order_id: null, fill: null, error: NOT_FOUND })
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
  const after = { positions: [position((at + 60) * 1000, { amount: '1.5', entry_price: '69.5' })], open: [STOP], fills: [opened, { ...fill(9671, 'close_long', 0.32, 69.4, (at + 40) * 1000), pnl: -0.49 }, fill(9672, 'open_long', 1.5, 69.5, (at + 60) * 1000)] }
  assert.equal(await exchange(after, () => closes.watchReal()), 1)
  assert.deepEqual([row().close_reason, row().pnl], ['stop', -0.49])
  // The same when no look caught its own open: the fills say it had closed before yours opened.
  const w2 = 'Again211111111111111111111111111111111111111'
  const other = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9670, ?)").run(w2, at).lastInsertRowid)
  assert.equal(await exchange(after, () => closes.watchReal()), 1)
  assert.equal(row(other).close_reason, 'stop')
})

test('a close nobody confirmed is known by the id it went out with: yours is yours, and its rule’s is its rule’s', async () => {
  ensure()
  const at = now() - 400
  const ended = async (w: string, who: 'you' | 'agent', reason: string | null, clientId: string | null) => {
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9770, ?)").run(w, at).lastInsertRowid)
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, close_reason, reduce_only, state, client_id, at) VALUES (?, ?, 'SOL', 'long', '0.32', 22.4, 3, ?, 1, 'unknown', ?, ?)").run(w, who, reason, clientId, at + 200)
    await exchange({ fills: [fill(9770, 'open_long', 0.32, 70.9, at * 1000 + 300), fill(9771, 'close_long', 0.32, 70.8, (at + 201) * 1000, 'sent-close')] }, () => closes.watchReal())
    return (db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(id) as { close_reason: string | null }).close_reason
  }
  assert.equal(await ended('Mine1111111111111111111111111111111111111111', 'you', null, 'sent-close'), 'you')
  assert.equal(await ended('Rule1111111111111111111111111111111111111111', 'agent', 'rule', 'sent-close'), 'rule')
  assert.equal(await ended('None1111111111111111111111111111111111111111', 'you', null, 'another'), 'closed')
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

    // A history that shows nothing from after that minute may only run late: that takes half an hour since it was last seen.
    Date.now = clock
    const quiet = taken('Taken311111111111111111111111111111111111111')
    await exchange({ positions: [position(at * 1000 + 300)], open: [STOP], fills: [same] }, () => closes.watchReal())
    for (const [min, is] of [[29, null], [33, 'unfilled']] as const) {
      Date.now = () => clock() + min * 60_000
      await exchange({ fills: [same] }, () => closes.watchReal())
      assert.equal(row(quiet).close_reason, is, `${min} minutes`)
    }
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
  closes.watchDeps.positions = async () => (open ? [position((t - 600) * 1000 + 300)] : []) as never
  closes.watchDeps.fills = async () => [fill(9100, 'open_long', 0.32, 70.9, (t - 600) * 1000 + 300)] as never
  closes.watchDeps.orders = async () => [tp]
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
    assert.ok(!stepsOf(W, { account: 'real' }).some(x => /Close it on the Trade page now/.test(x.text)))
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

test('a list of orders that comes back empty by mistake never closes a trade that has its stop: it asks once more first', async () => {
  ensure()
  const t = now()
  const w = 'Empty111111111111111111111111111111111111111'
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9150, ?)").run(w, t - 600).lastInsertRowid)
  const row = () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0]
  const stop = { order_id: 1, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: '69.42', order_type: 'stop_loss_market', reduce_only: true, created_at: 0 }
  let shows: (typeof stop)[] | null = [stop]
  let asks = 0
  const sent: string[] = []
  const deps = { ...closes.watchDeps }
  closes.watchDeps.orders = async () => {
    asks++
    if (!shows) throw new Error('Pacifica is busy')
    return shows as never
  }
  closes.watchDeps.positions = async () => [position((t - 600) * 1000 + 300)] as never
  closes.watchDeps.fills = async () => [fill(9150, 'open_long', 0.32, 70.9, (t - 600) * 1000 + 300)] as never
  closes.watchDeps.close = async (_o, a) => (sent.push(a), { orderId: 1 })
  try {
    // Empty at two looks in a row, with its stop there all the while.
    assert.equal(await closes.keepStop(row(), [], t), 'seen')
    assert.equal(asks, 0)
    assert.equal(await closes.keepStop(row(), [], t + 60), 'ok')
    assert.deepEqual([asks, sent, row().nostop_seen], [1, [], null])
    // Missing again, and nobody answers when it asks: that proves nothing, so it looks on. Three minutes with no stop is as long as that can last.
    shows = null
    for (const s of [120, 180, 240]) assert.equal(await closes.keepStop(row(), [], t + s), 'seen')
    assert.deepEqual([asks, sent], [3, []])
    assert.equal(await closes.keepStop(row(), [], t + 300), 'closed')
    assert.deepEqual(sent, ['0.32'])
    // Really gone, and the exchange says so: closed at the second look.
    shows = []
    assert.equal(await closes.keepStop(row(), [], t + 360), 'seen')
    assert.equal(await closes.keepStop(row(), [], t + 420), 'closed')
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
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
  closes.watchDeps.orders = async () => []
  try {
    for (const on of [0, 60, 300, 900]) assert.equal(await closes.keepStop(row(), [], t + on), 'gone', `${on} seconds on`)
    // Its stop filled at once and yours opened five seconds after: by the clock that could be what you had added to its own, and
    // the history says nothing was left of it.
    closes.watchDeps.positions = async () => [{ symbol: 'SOL', side: 'bid', amount: '1.5', created_at: at * 1000 + 5_300 }] as never
    closes.watchDeps.fills = async () => [own, fill(9401, 'close_long', 0.32, 69.42, at * 1000 + 900), fill(9402, 'open_long', 1.5, 69.5, at * 1000 + 5_300)] as never
    assert.equal(await closes.keepStop(row(), [], t + 905), 'gone')
    closes.watchDeps.fills = async () => [own] as never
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
  const [added, sold] = [fill(9301, 'open_long', 0.22, 71, at + 60_000), fill(9302, 'close_long', 0.14, 71, at + 90_000)]
  let shown = [own]
  let there = leaves([own, added, sold])
  const sent: string[] = []
  const deps = { ...closes.watchDeps }
  closes.watchDeps.close = async (_o, a) => (sent.push(a), { orderId: 1 })
  closes.watchDeps.positions = async () => [position(at, there)] as never
  closes.watchDeps.fills = async () => shown as never
  closes.watchDeps.orders = async () => []
  try {
    // You added 0.22 and closed 0.14 of it, and the history shows neither yet.
    assert.equal(await closes.keepStop(row(), [], t + 60), 'seen')
    assert.equal(await closes.keepStop(row(), [], t + 240), 'seen')
    // Both there: 0.18 of its own is left, and only that is closed.
    shown = kept([own, added, sold])
    assert.equal(await closes.keepStop(row(), [], t + 250), 'closed')
    assert.deepEqual(sent, ['0.18'])
    // A history that never catches up doesn't leave it open with no stop: five minutes, then the most that can still be its
    // own. That can be less than all of it, so it says it sent its close, not that it closed it.
    const words = () => stepsOf(w, { account: 'real' }).map(x => x.text)
    const [did, does] = ['My SOL long had no stop on the exchange, so I closed it. Every trade I make has a stop.', 'My SOL long had no stop on the exchange, so I sent its close. I look again in a minute to see that it went through.']
    assert.deepEqual([words().includes(did), words().includes(does)], [true, false])
    const again = () => db().prepare('UPDATE live_orders SET nostop_seen = ? WHERE id = ?').run(t, id)
    again()
    shown = [own]
    there = leaves([own, added])
    assert.equal(await closes.keepStop(row(), [], t + 299), 'seen')
    assert.equal(await closes.keepStop(row(), [], t + 300), 'failed')
    assert.deepEqual(sent, ['0.18', '0.32'])
    assert.ok(words().includes(does))
    // You added 0.22, which it shows, and sold 0.20 since, which it doesn't: what went first is its own.
    again()
    shown = kept([own, added])
    there = leaves([own, added, fill(9303, 'close_long', 0.2, 71, at + 120_000)])
    assert.equal(await closes.keepStop(row(), [], t + 301), 'failed')
    assert.deepEqual(sent, ['0.18', '0.32', '0.12'])
    // All of its own sold that way: what's left is yours, and nothing goes.
    again()
    there = leaves([own, added, fill(9303, 'close_long', 0.4, 71, at + 120_000)])
    assert.equal(await closes.keepStop(row(), [], t + 302), 'seen')
    assert.equal(sent.length, 3)
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(id)
  }
  const o = { side: 'long' as const, orderId: 9300, stop: null, target: null, at: t - 600 }
  const its = leaves([own])
  assert.ok(addsUp(o, [own], its))
  assert.ok(!addsUp(o, [], its), 'nothing of its own there yet')
  assert.ok(addsUp(o, [fill(9299, 'close_long', 0.5, 70, at - 5_000), own], its), 'the position before it doesn’t count')
  // You added some and sold as much: the size is what it was, and its price says the history doesn't show that yet.
  const same = [added, fill(9304, 'close_long', 0.22, 71, at + 70_000)]
  assert.deepEqual([addsUp(o, [own], leaves([own, ...same])), addsUp(o, [own], leaves([own, ...same]), true)], [false, true])
  assert.ok(addsUp(o, kept([own, ...same]), leaves([own, ...same])))
  // Closed, and nothing is open there.
  assert.deepEqual([addsUp(o, [own, fill(9305, 'close_long', 0.32, 71, at + 80_000)], null), addsUp(o, [own], null)], [true, false])
  // As its order left it, whatever the history shows: its size at its price, and only when that price is known.
  assert.deepEqual([{ amount: '0.32', fill: 70.9 }, { amount: '0.32', fill: null }, { amount: '0.33', fill: 70.9 }, { amount: '0.32', fill: 70.91 }].map(x => asItWas(x, its)), [true, false, false, false])
})

test('a short keeps its stop like a long: the one that buys it back, never the one that belongs to a long', async () => {
  ensure()
  const t = now()
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES ('Short111111111111111111111111111111111111111', 'agent', 'SOL', 'short', '0.32', 22.4, 3, '72.3', '67', 'sent', 9110, ?)").run(t - 600).lastInsertRowid)
  const row = () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0]
  for (const s of [0, 60, 120]) assert.equal(await closes.keepStop(row(), [{ ...STOP, side: 'bid', stop_price: '72.3' }], t + s), 'ok')
  assert.equal(await closes.keepStop(row(), [STOP], t + 180), 'seen')
})

test('a market that trades in whole coins: a trade with no stop closes there too, all of it', async () => {
  ensure()
  const t = now()
  const at = t - 600
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, nostop_seen, at) VALUES ('Whole111111111111111111111111111111111111111', 'agent', 'PUMP', 'long', '5000', 20, 3, '0.0039', '0.0044', 'sent', 9120, ?, ?)").run(t - 60, at).lastInsertRowid)
  const deps = { ...closes.watchDeps }
  const sent: string[] = []
  closes.watchDeps.positions = async () => [position(at * 1000 + 300, { symbol: 'PUMP', amount: '5000', entry_price: '0.004' })] as never
  closes.watchDeps.fills = async () => [{ ...fill(9120, 'open_long', 5000, 0.004, at * 1000 + 300), symbol: 'PUMP' }] as never
  closes.watchDeps.orders = async () => []
  closes.watchDeps.close = async (_o, amount) => (sent.push(amount), { orderId: 1 })
  try {
    assert.equal(await closes.keepStop(db().prepare('SELECT * FROM live_orders WHERE id = ?').get(id) as Parameters<typeof closes.keepStop>[0], [], t), 'closed')
    assert.deepEqual(sent, ['5000'])
  } finally {
    Object.assign(closes.watchDeps, deps)
  }
})

test('the history doesn’t answer for one of its trades: the others on that account are looked after all the same', async () => {
  ensure()
  const t = now()
  const at = t - 600
  const add = (w: string, symbol: string, order: number, more: string, ...values: unknown[]) =>
    Number(db().prepare(`INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at${more ? `, ${more}` : ''}) VALUES (?, 'agent', ?, 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', ?, ?${', ?'.repeat(values.length)})`).run(w, symbol, order, at, ...values).lastInsertRowid)
  const deps = { ...closes.watchDeps }
  const quiet = console.error
  console.error = () => {}
  try {
    // On SOL its own close has gone through, or its order filled in part: both are read from the history, which is down for SOL.
    for (const [i, is] of (['its close went through', 'filled in part'] as const).entries()) {
      const w = `History${i}111111111111111111111111111111111111`
      add(w, 'SOL', 9130, '')
      if (is === 'its close went through') db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, order_id, held, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, 1, 'sent', 9131, '0.5', ?)").run(w, at + 60)
      add(w, 'HYPE', 9132, 'nostop_seen', t - 60)
      const there = [position(at * 1000 + 300, { amount: is === 'filled in part' ? '0.2' : '0.18' }), position(at * 1000 + 300, { symbol: 'HYPE' })]
      const sent: string[] = []
      closes.watchDeps.positions = async () => there as never
      closes.watchDeps.orders = async () => []
      closes.watchDeps.fills = async o => {
        if (o.symbol === 'SOL') throw new Error('busy')
        return [{ ...fill(9132, 'open_long', 0.32, 70.9, at * 1000 + 300), symbol: 'HYPE' }] as never
      }
      closes.watchDeps.close = async (o, amount) => (sent.push(`${amount} ${o.symbol}`), { orderId: 1 })
      await exchange({ positions: there, open: [STOP] }, () => closes.watchReal())
      assert.deepEqual(sent, ['0.32 HYPE'], is)
    }
  } finally {
    console.error = quiet
    Object.assign(closes.watchDeps, deps)
  }
})

test('a trade that ends is written down at the first look, also with one of yours open on another market; a yes from before it no longer stands', async () => {
  ensure()
  const { forgetVerdict } = await import('../lib/agent/verdict')
  const { subscribe } = await import('../lib/push/notify')
  const t = now()
  const at = t - 600
  const w = 'Other111111111111111111111111111111111111111'
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9140, ?)").run(w, at).lastInsertRowid)
  subscribe(w, { endpoint: 'https://fcm.googleapis.com/fcm/send/other', keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } })
  // A yes it remembers on this market, and one on another.
  forgetVerdict(w, 'real', 'pac-SOL')
  const yes = db().prepare("INSERT INTO agent_verdicts (wallet, account, market_id, side, take, why, sig, mark, at) VALUES (?, 'real', ?, 'long', 1, 'It held.', 's', 70, ?)")
  for (const m of ['pac-SOL', 'pac-HYPE']) yes.run(w, m, t)
  const ends = { ...fill(9141, 'close_long', 0.32, 66, (at + 300) * 1000), cause: 'market_liquidation', pnl: -1.57 }
  assert.equal(await exchange({ fills: [fill(9140, 'open_long', 0.32, 70.9, at * 1000 + 300), ends], positions: [position((at - 9_000) * 1000, { symbol: 'HYPE', amount: '3' })], open: [] }, () => closes.watchReal()), 1)
  assert.equal((db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(id) as { close_reason: string }).close_reason, 'liquidated')
  assert.deepEqual(db().prepare('SELECT market_id FROM agent_verdicts WHERE wallet = ?').all(w), [{ market_id: 'pac-HYPE' }])
  assert.match((db().prepare("SELECT title FROM push_outbox WHERE wallet = ? AND kind = 'close'").get(w) as { title: string }).title, /liquidat/i)
})

test('its order filled in two pieces, the history shows one of them, you closed as much, and a list leaves the rest out: its trade goes on', async () => {
  ensure()
  const w = 'Half1111111111111111111111111111111111111111'
  const at = now() - 90
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, fill, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9170, 70.9, ?)").run(w, at).lastInsertRowid)
  const yours = db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, order_id, held, error, at) VALUES (?, 'you', 'SOL', 'long', ?, 22.4, 3, 1, 'sent', ?, ?, NULL, ?)")
  yours.run(w, '0.32', 9171, '0.32', at + 40)
  const row = () => db().prepare('SELECT closed_at, close_reason, exit FROM live_orders WHERE id = ?').get(id) as { closed_at: number | null; close_reason: string | null; exit: number | null }
  const opened = at * 1000 + 300
  const first = [fill(9170, 'open_long', 0.16, 70.9, opened), fill(9171, 'close_long', 0.16, 71, opened + 40_000)]
  try {
    // By that history nothing is left, and the list agrees. The account's own count doesn't.
    await exchange({ fills: first, positions: [], count: 1 }, () => closes.watchReal())
    assert.equal(row().closed_at, null, 'one short of the account’s count ends nothing')
    const rest = [position(opened, { amount: '0.16' })]
    await exchange({ fills: first, positions: rest, open: [STOP] }, () => closes.watchReal())
    assert.equal(row().closed_at, null, 'and there it is, however little the history explains it')
    const both = [...first, fill(9170, 'open_long', 0.16, 70.9, opened)]
    await exchange({ fills: both, positions: rest, open: [STOP] }, () => closes.watchReal())
    assert.equal(row().closed_at, null, 'half of it is still open')
    // You close the rest: over, at the price of both.
    yours.run(w, '0.16', 9172, '0.16', at + 80)
    await exchange({ fills: [...both, fill(9172, 'close_long', 0.16, 72, opened + 80_000)], positions: [] }, () => closes.watchReal())
    assert.deepEqual([row().close_reason, row().exit], ['you', 71.5])
  } finally {
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
  }
})

test('a piece that opened it is missing from the history, and one as big that closed yours after it: what it made waits for the first, a quarter of an hour at most', async () => {
  ensure()
  const clock = Date.now
  const opened = (now() - 400) * 1000 + 300
  // Its stop closed all of it; then you opened 0.5 there, and closed that too: 0.12 of that isn't there yet either.
  const shown = [fill(9180, 'open_long', 0.2, 70.9, opened), { ...fill(9181, 'close_long', 0.32, 69.4, opened + 80_000), pnl: -0.48 }, fill(9182, 'open_long', 0.5, 70.8, opened + 120_000), fill(9183, 'close_long', 0.38, 70, opened + 140_000)]
  const all = [...shown, fill(9180, 'open_long', 0.12, 70.9, opened), fill(9183, 'close_long', 0.12, 70, opened + 140_000)]
  const run = async (w: string, looks: [number, Fill[]][]) => {
    const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, fill, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9180, 70.9, ?)").run(w, Math.floor(opened / 1000)).lastInsertRowid)
    const said: (number | null)[] = []
    try {
      for (const [min, fills] of looks) {
        Date.now = () => clock() + min * 60_000
        await exchange({ fills, positions: [] }, () => closes.watchReal())
        said.push((db().prepare('SELECT pnl FROM live_orders WHERE id = ?').get(id) as { pnl: number | null }).pnl)
      }
    } finally {
      Date.now = clock
      db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(w)
    }
    return said
  }
  assert.deepEqual(await run('Pieces11111111111111111111111111111111111111', [[0, shown], [1, shown], [3, all]]), [null, null, -0.48])
  // An order that did fill only in part: it's taken as that once nothing more comes.
  assert.deepEqual(await run('Pieces21111111111111111111111111111111111111', [[0, shown], [1, shown], [3, shown], [7, shown], [15, shown]]), [null, null, null, null, -0.3])
})

test('one you open by hand a minute after its order, of the same size: yours, while nothing shows that its order filled', async () => {
  ensure()
  const t = now()
  const at = t - 90
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, at) VALUES ('Same1111111111111111111111111111111111111111', 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9150, ?)").run(at).lastInsertRowid)
  const yours = fill(9151, 'open_long', 0.32, 70.9, (at + 60) * 1000)
  await exchange({ positions: [position((at + 60) * 1000)], open: [], fills: [yours] }, () => closes.watchReal())
  assert.deepEqual(db().prepare('SELECT pos_ms, open_seen, nostop_seen FROM live_orders WHERE id = ?').get(id), { pos_ms: null, open_seen: null, nostop_seen: null })
})

test('your own order whose fill nobody saw is never called unfilled while the position it opened is there', async () => {
  ensure()
  const clock = Date.now
  const at = now() - 700
  const w = 'Mine1111111111111111111111111111111111111111'
  const id = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, client_id, at) VALUES (?, 'you', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '73.6', 'sent', 9160, 'mine', ?)").run(w, at).lastInsertRowid)
  const reason = () => (db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(id) as { close_reason: string | null }).close_reason
  try {
    for (const min of [0, 5, 20]) {
      Date.now = () => clock() + min * 60_000
      await exchange({ positions: [position(at * 1000 + 300)] }, () => closes.reconcileOrders())
      assert.equal(reason(), null, `${min} minutes`)
    }
    // Neither a fill nor a position on two looks: there was no trade.
    for (const min of [90, 180]) {
      Date.now = () => clock() + min * 60_000
      await exchange({}, () => closes.reconcileOrders())
    }
    assert.equal(reason(), 'unfilled')
  } finally {
    Date.now = clock
  }
})

test('its time counts from when its order went out, until the exchange has said when its position opened', async () => {
  const t = now()
  const o = (sec: number, pos: number | null = null) => ({ symbol: 'SOL', side: 'long', at: t - sec, pos_ms: pos }) as Parameters<typeof closes.watchDeps.leaves>[0]
  assert.equal(await closes.watchDeps.leaves(o(3_600), { after: 240 }, t), null)
  assert.ok(await closes.watchDeps.leaves(o(4 * 3_600 + 60), { after: 240 }, t))
  assert.equal(await closes.watchDeps.leaves(o(4 * 3_600 + 60, (t - 4 * 3_600 + 60) * 1000), { after: 240 }, t), null)
})

test('it closes only what is still its own: part of an order, part closed already, or a close that went out and isn’t in the history yet', () => {
  const t = 1_800_000_000
  // Nothing went out before: its own part, or what's left of the position when you closed some.
  assert.equal(leftToClose('0.26', '0.26', null), '0.26')
  assert.equal(leftToClose('0.26', '0.54', null), '0.26')
  assert.equal(leftToClose('0.26', '0.10', null), '0.10')
  assert.equal(leftToClose('0.00', '0.54', null), null)
  const last = { amount: '0.26', held: '0.54', state: 'sent' as const }
  // One that went through was for all that was its own: what's there now is yours, whatever its size, and whatever the history says.
  for (const [open, explained] of [['0.28', false], ['0.54', false], ['0.28', true]] as const) assert.equal(leftToClose('0.26', open, last, explained), null)
  // One nobody confirmed went through too once the position was seen smaller by all of it, also when you have added since.
  assert.equal(leftToClose('0.26', '0.54', { ...last, state: 'unknown', rest: 0 }), null)
  // One that filled in part left 0.29 of its 0.57, and you have added 1.34 since: the history still says 0.57 is its own.
  const part = { amount: '0.57', held: '0.57', rest: 0.29, state: 'unknown' as const }
  assert.equal(leftToClose('0.57', '1.63', part), '0.29')
  assert.equal(leftToClose('0.29', '1.63', part), '0.29')
  assert.equal(leftToClose('0.57', '0.20', part), '0.20')
  // Nobody saw what it did: as it was, it goes again; changed, the history has to say first, and then it's what that says.
  const unseen = { ...part, rest: null }
  assert.equal(leftToClose('0.57', '0.57', unseen), '0.57')
  for (const open of ['1.63', '0.40']) assert.equal(leftToClose('0.57', open, unseen), null)
  assert.equal(leftToClose('0.40', '1.63', unseen, true), '0.40')
  assert.equal(leftToClose('0.40', '1.63', part, true), '0.40')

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
