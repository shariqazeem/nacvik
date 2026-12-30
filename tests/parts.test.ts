import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Its trade on a market you trade on too, from the exchange's own app: you add to its position, and what closes first there
 * is its own. Whole looks of the engine (reconcileOrders, then watchReal) and its real closes, against an exchange that keeps
 * the market the way Pacifica does, with a history as late as each case says. Whatever it shows and whenever: your agent
 * closes all of its own, never any of yours, and says only what it knows. A throwaway database; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-parts-'))
Object.assign(process.env, { DB_FILE: path.join(dir, 'test.db'), PAC_STREAM: 'off' })
after(() => fs.rmSync(dir, { recursive: true, force: true }))

type Fill = { history_id: number; order_id: number; client_order_id: string | null; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }
const six = (x: number) => Math.round(x * 1e6) / 1e6
const MARK = 100
const NOON = Date.UTC(2026, 11, 20, 12)
const realNow = Date.now
after(() => (Date.now = realNow))

/** The SOL market of one account. */
const x = {
  /** Now, and what is open there with it: its size, its average price and since when. */
  pos: null as { amount: number; entry: number; at: number } | null,
  /** Every fill, and the moment the history shows it. */
  fills: [] as (Fill & { shows: number })[],
  /** How far the history runs behind (minutes), and whether it answers at all. */
  late: 0,
  down: false,
  stop: null as string | null,
  /** What the position's average price is off by from what its fills say. */
  off: 0,
  /** What becomes of the next closes: through; through with no answer; lost with no answer; refused; filled in two pieces, the second one shown that many minutes later; or only that much of it filled. */
  next: [] as ('ok' | 'silent' | 'lost' | 'refused' | number | { only: number })[],
  /** What the next lists of positions say in place of the truth; null for the truth. */
  lists: [] as ('another' | null)[],
  /** What your agent sent. */
  sent: [] as string[],
}
let ids = 0
const fill = (order: number, client: string | null, side: string, amount: number, price: number, entry: number, pnl: number, shows = 0): void =>
  void x.fills.push({ history_id: ++ids, order_id: order, client_order_id: client, symbol: 'SOL', side, amount: amount.toFixed(2), price: String(price), entry_price: String(entry), fee: '0', pnl: String(six(pnl)), cause: 'normal', created_at: Date.now(), shows: Date.now() + shows * 60_000 })
/** More of a long, in as many pieces as it's given: each one's size, and how much later than the first the history shows it. */
function opens(pieces: [amount: number, shows?: number][], price = MARK, order = ++ids, client: string | null = null) {
  for (const [amount, shows] of pieces) {
    const [had, entry] = [x.pos?.amount ?? 0, x.pos?.entry ?? 0]
    x.pos = { amount: six(had + amount), entry: six((had * entry + amount * price) / (had + amount)), at: x.pos?.at ?? Date.now() }
    fill(order, client, 'open_long', amount, price, x.pos.entry, 0, shows)
  }
  return order
}
/** Some of it closed: by you there, by its stop, or by an order of its own. */
function sells(amount: number, price = MARK, order = ++ids, client: string | null = null, later?: number) {
  if (!x.pos) return
  const { entry } = x.pos
  const half = Math.round(amount * 50) / 100
  const pieces = later == null ? [[amount, 0]] : [[half, 0], [six(amount - half), later]]
  for (const [n, shows] of pieces) fill(order, client, 'close_long', n, price, entry, (price - entry) * n, shows)
  x.pos = six(x.pos.amount - amount) > 0 ? { ...x.pos, amount: six(x.pos.amount - amount) } : null
  if (!x.pos) x.stop = null
}

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  const at = (end: string) => url.pathname.endsWith(end)
  if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
    const body = JSON.parse(String(init?.body ?? '{}')) as { amount: string; side: string; reduce_only: boolean; client_order_id: string }
    if (at('/agent/bind')) return reply({})
    if (!at('/orders/create_market')) throw new Error(`blocked ${url}`)
    assert.deepEqual([body.reduce_only, body.side], [true, 'ask'], 'only ever a close')
    const how = x.next.shift() ?? 'ok'
    x.sent.push(body.amount)
    const order = ++ids
    if (how === 'refused') return reply('Internal error.', 400)
    if (how !== 'lost') sells(Math.min(typeof how === 'object' ? how.only : Number(body.amount), x.pos?.amount ?? 0), MARK, order, body.client_order_id, typeof how === 'number' ? how : undefined)
    if (how === 'lost' || how === 'silent') throw new TypeError('fetch failed')
    return reply({ order_id: order })
  }
  if (at('/account')) return reply({ balance: '60', account_equity: '60', available_to_spend: '60', available_to_withdraw: '60', taker_fee: '0', positions_count: x.pos ? 1 : 0 })
  if (at('/positions') && x.lists.shift() === 'another') return reply([{ symbol: 'HYPE', side: 'bid', amount: '1', entry_price: '30', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }])
  if (at('/positions')) return reply(x.pos ? [{ symbol: 'SOL', side: 'bid', amount: x.pos.amount.toFixed(2), entry_price: String(six(x.pos.entry + x.off)), margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: x.pos.at }] : [])
  if (at('/orders')) return reply(x.stop ? [{ order_id: 1, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: x.stop, order_type: 'stop_loss_market', reduce_only: true, created_at: 0 }] : [])
  if (at('/trades/history')) {
    if (x.down) return reply('Internal error', 500)
    const [from, to] = [Number(url.searchParams.get('start_time') ?? 0), Number(url.searchParams.get('end_time') ?? Infinity)]
    const now = Date.now()
    return reply(x.fills.filter(f => f.created_at >= from && f.created_at < to && f.created_at <= now - x.late * 60_000 && f.shows <= now).map(({ shows: _, ...f }) => f).reverse())
  }
  if (at('/info/prices')) return reply([{ symbol: 'SOL', mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0', open_interest: '1', volume_24h: '1', yesterday_price: String(MARK), timestamp: Date.now() }])
  if (at('/info')) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db } = await import('../lib/db')
const real = await import('../lib/live/real')
const closes = await import('../lib/live/closes')
const { stepsOf } = await import('../lib/agent/steps')
const { resetBudget } = await import('../lib/markets/pacbudget')
const { unread } = await import('../lib/live/store')

let wallet = ''
/** The clock at that minute after noon. */
const at = (min: number) => (Date.now = () => NOON + Math.round(min * 60_000))
/** Its order as the app keeps one the exchange took: a long, with its stop, its take profit and maybe a way out. */
function its(order: number, amount: string, o: { fill?: number | null; stop?: string; target?: string; after?: number } = {}) {
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, fill, state, order_id, leave_by, at) VALUES (?, 'agent', 'SOL', 'long', ?, 10, 3, ?, ?, ?, 'sent', ?, ?, ?)")
    .run(wallet, amount, o.stop ?? '95', o.target ?? '130', o.fill === undefined ? MARK : o.fill, order, o.after ? JSON.stringify({ after: o.after }) : null, Math.floor(Date.now() / 1000))
  x.stop = o.stop ?? '95'
}
/** The engine's looks, one a minute, from one minute to another. What happens in between is done right after the look of that minute. */
async function looks(from: number, to: number, meanwhile: Record<number, () => void> = {}) {
  const quiet = console.error
  console.error = () => {}
  try {
    for (let min = from; min <= to; min++) {
      at(min)
      real.forgetReads(wallet)
      resetBudget()
      await closes.reconcileOrders()
      await closes.watchReal()
      at(min + 0.4)
      meanwhile[min]?.()
    }
  } finally {
    console.error = quiet
  }
}
const said = () => stepsOf(wallet, { account: 'real' }).map(s => s.text).reverse()
const ended = () => db().prepare("SELECT close_reason, exit, pnl FROM live_orders WHERE wallet = ? AND reduce_only = 0 AND who = 'agent'").get(wallet) as { close_reason: string | null; exit: number | null; pnl: number | null }
/** Whose the position is, as the app shows it. */
const shown = async () => ((real.forgetReads(wallet), await real.realView(wallet)).positions.map(p => [p.who, p.amount]))
const NO_STOP = { closed: 'My SOL long had no stop on the exchange, so I closed it. Every trade I make has a stop.', sent: 'My SOL long had no stop on the exchange, so I sent its close. I look again in a minute to see that it went through.' }

beforeEach(async () => {
  Object.assign(x, { pos: null, fills: [], late: 0, down: false, stop: null, off: 0, next: [], lists: [], sent: [] })
  at(-1)
  const k = nacl.sign.keyPair()
  wallet = bs58.encode(k.publicKey)
  const p = real.prepareBind(wallet, { declared: true })
  await real.completeBind(wallet, bs58.encode(nacl.sign.detached(new TextEncoder().encode(p.message), k.secretKey)), p.timestamp, p.expiryWindow, { declared: true })
  at(0)
})

test('its order filled in two pieces and its stop is gone: all of it closes, whatever the history shows of it', async () => {
  // Nobody touched it: its size and its price are its order's, so nothing has to be read to know that all of it is its own.
  for (const history of ['one piece', 'nothing'] as const) {
    at(0)
    its(opens([[0.06], [0.04, 12]]), '0.10')
    x.down = history === 'nothing'
    await looks(1, 5, { 2: () => (x.stop = null) })
    assert.deepEqual([x.sent, x.pos], [['0.10'], null], history)
    assert.ok(said().includes(NO_STOP.closed))
    // How it ended waits until all of it is there.
    assert.equal(ended().close_reason, null)
    x.down = false
    await looks(6, 30)
    assert.deepEqual(ended(), { close_reason: 'closed', exit: 100, pnl: 0 })
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    Object.assign(x, { fills: [], sent: [] })
  }
})

test('with some of yours in there and a history that shows one piece of its order: what it knows to be its own goes after five minutes, and the rest once it’s there', async () => {
  its(opens([[0.06], [0.04, 12]]), '0.10')
  await looks(1, 9, { 1: () => opens([[0.05]], 101), 2: () => (x.stop = null) })
  assert.deepEqual(x.sent, ['0.06'])
  // Some of its own can still be open there, so it doesn't say it closed it.
  assert.deepEqual([said().includes(NO_STOP.sent), said().includes(NO_STOP.closed)], [true, false])
  await looks(10, 20)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.06', '0.04'], 0.05])
  assert.ok(said().includes(NO_STOP.closed))
  await looks(21, 24)
  assert.equal(ended().close_reason, 'closed')
  assert.deepEqual(await shown(), [[null, 0.05]])
  assert.equal(x.sent.length, 2)
})

test('a close the exchange refused was for one piece of its order: the next one is for all of it, as soon as the history shows that', async () => {
  its(opens([[0.06], [0.04, 9]]), '0.10')
  x.next = ['refused']
  await looks(1, 8, { 1: () => opens([[0.05]], 101), 2: () => (x.stop = null) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.06'], 0.15])
  await looks(9, 9)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.06', '0.10'], 0.05])
})

test('its close went through and nobody said so, and the history runs late: nothing goes a second time, however long that takes, and yours stays yours', async () => {
  // Seen by the next look, or not: you added as much as closed before that, so the size says nothing.
  for (const [added, when] of [[0.15, 6], [0.15, 4], [0.1, 4]] as const) {
    at(-30)
    its(opens([[0.1]]), '0.10')
    at(-20)
    opens([[0.05]], 101)
    x.next = ['silent']
    const meanwhile = {
      [-10]: () => (x.late = 8),
      2: () => (x.stop = null),
      [when]: () => opens([[added]], 102),
      // The history catches up in the end.
      30: () => (x.late = 0),
    }
    await looks(-19, 8, meanwhile)
    // Seen smaller once, what's there now shows as yours, however much of it you've bought since.
    assert.deepEqual(await shown(), [[when === 6 ? null : 'agent', six(0.05 + added)]])
    await looks(9, 40, meanwhile)
    assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], six(0.05 + added)], `${added} at ${when}`)
    assert.equal(ended().close_reason, 'closed')
    assert.deepEqual(await shown(), [[null, six(0.05 + added)]])
    const close = db().prepare('SELECT state, error FROM live_orders WHERE wallet = ? AND reduce_only = 1').all(wallet)
    assert.deepEqual(close, [{ state: 'sent', error: null }])
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM agent_steps WHERE wallet = ?').run(wallet)
    Object.assign(x, { pos: null, fills: [], late: 0, sent: [] })
  }
})

test('a close nobody confirmed never went through: it goes again once that’s certain, and only then', async () => {
  // Nothing changed there since: the position says so by itself.
  its(opens([[0.1]]), '0.10')
  x.next = ['lost']
  await looks(1, 5, { 2: () => (x.stop = null) })
  assert.deepEqual([x.sent, x.pos], [['0.10', '0.10'], null])
  // You added to it since, and the history runs late: it waits for that, then closes its own.
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  Object.assign(x, { fills: [], sent: [], next: ['lost'], late: 7 })
  at(-30)
  its(opens([[0.1]]), '0.10')
  await looks(-20, 8, { 2: () => (x.stop = null), 4: () => opens([[0.15]], 102) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.25])
  await looks(9, 16)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10', '0.10'], 0.15])
})

test('its close was turned away, and then you sold your part while the history is down: what’s left is all its own, and it closes', async () => {
  its(opens([[0.1]]), '0.10')
  x.next = ['refused']
  await looks(1, 6, { 1: () => opens([[0.05]]), 2: () => (x.stop = null), 4: () => (sells(0.05), (x.down = true)) })
  assert.deepEqual([x.sent, x.pos], [['0.10', '0.10'], null])
})

test('nobody knows whether its close went through, and the position is back to what its order left: it waits for the history, and never says that its trade is gone', async () => {
  for (const how of ['lost', 'silent'] as const) {
    at(0)
    its(opens([[0.1]]), '0.10')
    x.next = [how]
    // Lost, and you sold what you had added; or through, and you bought as much again. It looks the same.
    await looks(1, 25, { 1: () => opens([[0.05]]), 2: () => (x.stop = null), 4: () => ((x.down = true), how === 'lost' ? sells(0.05) : opens([[0.05]])) })
    assert.deepEqual([x.sent, x.pos?.amount, said().filter(t => !/^I placed/.test(t))], [['0.10'], 0.1, [NO_STOP.sent]], how)
    x.down = false
    await looks(26, 60)
    assert.deepEqual([ended().close_reason, x.sent.length], ['closed', how === 'lost' ? 2 : 1], how)
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM agent_steps WHERE wallet = ?').run(wallet)
    Object.assign(x, { pos: null, fills: [], sent: [] })
  }
})

test('its close filled in part and the next one closed the rest: what’s left shows as yours from then on, however late the history runs', async () => {
  at(-30)
  its(opens([[0.1]]), '0.10')
  at(-20)
  opens([[0.05]], 101)
  x.next = [{ only: 0.06 }]
  await looks(-19, 5, { [-10]: () => (x.late = 12), 2: () => (x.stop = null) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10', '0.04'], 0.05])
  assert.deepEqual(await shown(), [[null, 0.05]])
  await looks(6, 30)
  assert.deepEqual([x.sent.length, ended().close_reason], [2, 'closed'])
})

test('its close took all there was and nobody said so: that isn’t put down as failed while the history runs late', async () => {
  at(-30)
  its(opens([[0.1]]), '0.10')
  x.next = ['silent']
  const close = () => db().prepare('SELECT state, error FROM live_orders WHERE wallet = ? AND reduce_only = 1').get(wallet) as { state: string; error: string | null }
  await looks(-19, 10, { [-10]: () => (x.late = 8), 2: () => (x.stop = null) })
  assert.deepEqual([close().state, x.pos], ['unknown', null])
  await looks(11, 30)
  assert.deepEqual([close(), ended().close_reason], [{ state: 'sent', error: null }, 'closed'])
})

test('its close filled in two pieces, and the history shows one of them first: that isn’t a close of half of it', async () => {
  // Seen smaller by the next look, or not: you bought as much as it sold before that.
  for (const more of [0, 0.1]) {
    at(0)
    its(opens([[0.1]]), '0.10')
    // Never confirmed, so it's looked up by its id, and found in part.
    const { fetch } = globalThis
    globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
      const r = await fetch(...a)
      if (a[1]?.method === 'POST') throw new TypeError('fetch failed')
      return r
    }) as typeof fetch
    x.next = [6]
    try {
      const meanwhile = { 1: () => opens([[0.15]], 101), 2: () => (x.stop = null), 4: () => more && opens([[more]], 102) }
      await looks(1, 8, meanwhile)
      assert.deepEqual(await shown(), [[null, six(0.15 + more)]], 'yours from the look that finds its close on')
      await looks(9, 20, meanwhile)
    } finally {
      globalThis.fetch = fetch
    }
    assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], six(0.15 + more)])
    assert.equal(ended().close_reason, 'closed')
    assert.deepEqual(await shown(), [[null, six(0.15 + more)]])
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    Object.assign(x, { pos: null, fills: [], sent: [] })
  }
})

test('its close filled in two pieces, and you buy as much as the history still leaves out, at the same price: none of yours goes', async () => {
  its(opens([[0.1]]), '0.10')
  x.next = [6]
  // From minute 5 to 10 the history adds up to what's open there, one piece of its close and what you bought last both missing.
  await looks(1, 20, { 1: () => opens([[0.15]]), 2: () => (x.stop = null), 4: () => opens([[0.05, 12]]) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.2])
  assert.equal(ended().close_reason, 'closed')
  assert.deepEqual(await shown(), [[null, 0.2]])
})

test('closed by its rule and nobody said so: with a late history and more from you, it says it sent its close, never that it hasn’t closed it', async () => {
  at(-30)
  its(opens([[0.1]]), '0.10', { after: 33 })
  at(-20)
  opens([[0.05]], 101)
  x.next = ['silent']
  await looks(-19, 40, { [-10]: () => (x.late = 8), 3: () => opens([[0.15]], 102), 30: () => (x.late = 0) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.2])
  assert.equal(ended().close_reason, 'rule')
  assert.ok(said().some(t => /^My SOL long should close by its rule now \(33 minutes have passed\), and I sent its close\./.test(t)), said().join(' | '))
  assert.ok(!said().some(t => /haven’t closed it/.test(t)), said().join(' | '))
})

test('closed by its rule and nobody said so, and then you take the stop off what’s left: that’s yours, and it says nothing of a stop', async () => {
  at(-30)
  its(opens([[0.1]]), '0.10', { after: 33 })
  at(-20)
  opens([[0.05]], 101)
  x.next = ['silent']
  await looks(-19, 20, { [-10]: () => (x.late = 8), 4: () => (x.stop = null) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.05])
  assert.ok(!said().some(t => /no stop/.test(t)), said().join(' | '))
})

test('a history that’s down doesn’t hold up a close by its rule on a trade nobody touched; on one you did, it waits', async () => {
  its(opens([[0.1]]), '0.10', { after: 5 })
  x.down = true
  await looks(1, 6)
  assert.deepEqual([x.sent, x.pos], [['0.10'], null])
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  Object.assign(x, { fills: [], sent: [] })
  at(0)
  its(opens([[0.1]]), '0.10', { after: 5 })
  await looks(1, 40, { 1: () => opens([[0.05]], 101) })
  assert.deepEqual([x.sent, x.pos?.amount], [[], 0.15])
  x.down = false
  await looks(41, 50)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.05])
})

test('you add to it and sell as much, and its stop is gone: what you sold was its own first, once the history shows what you added', async () => {
  its(opens([[0.1]]), '0.10')
  // The sale shows much later than the rest.
  await looks(1, 9, { 1: () => opens([[0.08]], 101), 2: () => (sells(0.08, 101), (x.fills.at(-1)!.shows = Infinity), (x.stop = null)) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.02'], 0.08])
  assert.ok(said().includes(NO_STOP.sent))
})

test('you sell its part and then yours, one of them right at a line of its: neither its stop nor its take profit closed it', async () => {
  for (const [first, then, how] of [[95.15, 96, 'closed'], [129.8, 129, 'closed'], [95, null, 'stop'], [130, null, 'target']] as const) {
    at(0)
    its(opens([[0.1]]), '0.10')
    await looks(1, 3, { 1: () => opens([[0.15]], 100.5), 2: () => (then == null ? sells(0.25, first) : (sells(0.1, first), at(2.6), sells(0.15, then))) })
    assert.deepEqual([ended().close_reason, ended().exit, x.sent], [how, first, []])
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    x.fills = []
  }
})

test('you sell its part and buy as much again between two looks: the size is what it was, and its trade has closed all the same', async () => {
  its(opens([[0.1]]), '0.10')
  await looks(1, 6, { 1: () => opens([[0.08]], 101), 3: () => (sells(0.1, 102), opens([[0.1]], 102)) })
  assert.deepEqual([ended(), x.pos?.amount, x.sent], [{ close_reason: 'closed', exit: 102, pnl: 0.2 }, 0.18, []])
  assert.deepEqual(await shown(), [[null, 0.18]])
})

test('the price of the position never fits its fills: a quarter of an hour on, the sizes alone say that its own has closed', async () => {
  its(opens([[0.1]]), '0.10')
  await looks(1, 16, { 1: () => (opens([[0.08]], 101), (x.off = 0.5)), 2: () => sells(0.1, 102) })
  assert.equal(ended().close_reason, null)
  await looks(17, 24)
  assert.deepEqual([ended(), x.sent], [{ close_reason: 'closed', exit: 102, pnl: 0.2 }, []])
  assert.deepEqual(await shown(), [[null, 0.08]])
})

test('the same with a rule that closes it: its stop stands meanwhile, and a quarter of an hour on it closes its own by the sizes alone', async () => {
  its(opens([[0.1]]), '0.10', { after: 3 })
  await looks(1, 16, { 1: () => (opens([[0.05]], 101), (x.off = 0.5)) })
  assert.deepEqual([x.sent, x.pos?.amount], [[], 0.15])
  await looks(17, 25)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.05])
  assert.equal(ended().close_reason, 'rule')
  assert.deepEqual(await shown(), [[null, 0.05]])
})

test('you added to it and the history stays down: its next trade waits a quarter of an hour for what that was, and no longer', async () => {
  its(opens([[0.1]]), '0.10')
  const { id } = db().prepare('SELECT id FROM live_orders WHERE wallet = ?').get(wallet) as { id: number }
  await looks(1, 9, { 1: () => (opens([[0.05]], 101), (x.down = true)) })
  assert.equal(unread.has(id), true)
  await looks(10, 25)
  assert.equal(unread.has(id), false)
  assert.deepEqual([await shown(), x.sent], [[['agent', 0.15]], []])
})

test('you added to it and the history shows that: its next trade waits for nothing', async () => {
  its(opens([[0.1]]), '0.10')
  const { id } = db().prepare('SELECT id FROM live_orders WHERE wallet = ?').get(wallet) as { id: number }
  await looks(1, 4, { 1: () => opens([[0.05]], 101) })
  assert.deepEqual([unread.has(id), await shown()], [false, [['agent', 0.15]]])
})

test('its order filled in part, the history shows nothing of it and its stop is gone: it’s still its trade, so you hear, and it closes once that’s there', async () => {
  its(opens([[0.06, 9]]), '0.10', { fill: null })
  await looks(1, 6, { 1: () => (x.stop = null) })
  assert.deepEqual([x.sent, ended().close_reason], [[], null])
  assert.ok(said().some(t => t.startsWith('Your SOL long has no stop on the exchange. The exchange doesn’t show yet how much of that position is mine, so I haven’t closed it.')), said().join(' | '))
  await looks(7, 14)
  assert.deepEqual([x.sent, x.pos, ended().close_reason], [['0.06'], null, null])
  // Less than it ordered: what it made is written down once a quarter of an hour has shown that nothing more filled.
  await looks(15, 17)
  assert.equal(ended().close_reason, 'closed')
})

test('its close filled in part, and then you sold some and bought more: what’s left of its own is the history’s to say, not the last look’s', async () => {
  its(opens([[0.1]]), '0.10')
  x.next = [{ only: 0.04 }]
  const meanwhile = { 1: () => (x.stop = null), 3: () => ((x.late = 6), sells(0.03), opens([[0.05]], 101)) }
  await looks(1, 6, meanwhile)
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.08])
  assert.ok(said().includes(NO_STOP.sent))
  // Three of the six hundredths left were its own and went first: three are left, and five are yours.
  await looks(7, 20)
  assert.deepEqual([x.sent, x.pos?.amount, ended().close_reason], [['0.10', '0.03'], 0.05, 'closed'])
})

test('taken by the exchange and not filled, a close of yours isn’t done because a list leaves that position out as another one opens', async () => {
  opens([[0.1]])
  x.next = [{ only: 0 }]
  // The position, then only the new one: the account counted one just before that opened, so the two agree.
  x.lists = [null, 'another']
  await assert.rejects(real.closePosition(wallet, 'SOL'), /still shows as open/)
  assert.deepEqual(db().prepare('SELECT state, rest FROM live_orders WHERE wallet = ? AND reduce_only = 1').all(wallet), [{ state: 'unknown', rest: 0.1 }])
  // One that did close, with another open since: said at the next look.
  Object.assign(x, { pos: null, fills: [] })
  at(3)
  real.forgetReads(wallet)
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  opens([[0.1]])
  x.lists = [null, 'another', null]
  await real.closePosition(wallet, 'SOL')
  assert.deepEqual([x.pos, db().prepare('SELECT state, rest FROM live_orders WHERE wallet = ? AND reduce_only = 1').all(wallet)], [null, [{ state: 'sent', rest: 0 }]])
})

test('two looks at once on a trade with no stop: one close goes, and nothing says that it didn’t go through', async () => {
  its(opens([[0.1]]), '0.10')
  await looks(1, 2, { 1: () => (x.stop = null) })
  at(3)
  real.forgetReads(wallet)
  resetBudget()
  await Promise.all([closes.watchReal(), closes.watchReal()])
  assert.deepEqual([x.sent, said().filter(t => /no stop/.test(t))], [['0.10'], [NO_STOP.closed]])
})

test('what became of a close nobody confirmed: it went when yours is all that’s left, and nothing hangs on it once its trade has ended', async () => {
  const close = () => db().prepare('SELECT state FROM live_orders WHERE wallet = ? AND reduce_only = 1').all(wallet)
  // It went through, with some of yours in there, and the history runs far behind: the size of the position says so.
  its(opens([[0.1]]), '0.10')
  x.next = ['silent']
  await looks(1, 11, { 1: () => opens([[0.05]], 101), 2: () => (x.stop = null), 4: () => (x.late = 40) })
  assert.deepEqual([x.sent, x.pos?.amount, close()], [['0.10'], 0.05, [{ state: 'sent' }]])

  // It never went through, and then its stop did: that's how it ended, and the close is put down as what it was.
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  Object.assign(x, { pos: null, fills: [], late: 0, next: ['lost', 'lost', 'lost', 'lost'], sent: [] })
  at(60)
  its(opens([[0.1]]), '0.10')
  await looks(61, 75, { 61: () => (x.stop = null), 63: () => sells(0.1, 95) })
  assert.deepEqual([ended().close_reason, close().every(c => (c as { state: string }).state === 'failed')], ['stop', true])
})

test('a close nobody confirmed never went out: put down as that once its trade stands as it was, or the history explains it without that close', async () => {
  const states = () => (db().prepare('SELECT state FROM live_orders WHERE wallet = ? AND reduce_only = 1 ORDER BY id').all(wallet) as { state: string }[]).map(c => c.state)
  for (const way of ['as its order left it', 'with some of yours in there'] as const) {
    at(0)
    its(opens([[0.1]]), '0.10')
    if (way !== 'as its order left it') opens([[0.05]], 101)
    x.next = Array(30).fill('lost')
    // Nothing of what it knows from the history is there to help the first one.
    await looks(1, 13, { 1: () => (x.late = way === 'as its order left it' ? 60 : 0), 2: () => (x.stop = null) })
    assert.deepEqual([states()[0], x.pos?.amount], ['failed', way === 'as its order left it' ? 0.1 : 0.15], way)
    // It tried again all the while, and the first one that goes through is the last.
    x.next = []
    x.late = 0
    const tried = x.sent.length
    assert.ok(tried > 5, `${tried}`)
    await looks(14, 40)
    assert.deepEqual([x.sent.length, x.pos?.amount ?? 0, ended().close_reason], [tried + 1, way === 'as its order left it' ? 0 : 0.05, 'closed'], way)
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    Object.assign(x, { pos: null, fills: [], stop: null, sent: [] })
  }
})

test('its close got no answer and its position is gone, with the history far behind: after a quarter of an hour it’s let go, and the end is still read', async () => {
  its(opens([[0.1]]), '0.10')
  x.next = ['silent']
  const close = () => (db().prepare('SELECT state FROM live_orders WHERE wallet = ? AND reduce_only = 1').get(wallet) as { state: string }).state
  await looks(1, 16, { 2: () => (x.stop = null), 4: () => (x.late = 45) })
  assert.deepEqual([x.sent, x.pos, close()], [['0.10'], null, 'unknown'])
  await looks(17, 30)
  assert.deepEqual([close(), ended().close_reason], ['failed', null])
  await looks(31, 90)
  assert.deepEqual([x.sent, ended().close_reason], [['0.10'], 'closed'])
})

test('its close got no answer, and you bought back exactly what it closed: the size alone says nothing, however long the history takes', async () => {
  at(-60)
  its(opens([[0.1]]), '0.10')
  at(-50)
  opens([[0.05]], 101)
  x.next = ['silent']
  await looks(-49, 42, { [-10]: () => (x.late = 40), 2: () => (x.stop = null), 4: () => opens([[0.1]], 102) })
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.15])
  x.late = 0
  await looks(43, 80)
  assert.deepEqual([x.sent, x.pos?.amount, ended().close_reason], [['0.10'], 0.15, 'closed'])
})

test('nobody has said when a position opened: it’s its own only on its order’s side', async () => {
  its(424243, '0.10')
  opens([[0.1]])
  x.pos!.at = 0
  assert.deepEqual(await shown(), [['agent', 0.1]])
  db().prepare("UPDATE live_orders SET side = 'short' WHERE wallet = ?").run(wallet)
  assert.deepEqual(await shown(), [[null, 0.1]])
})

test('a close the exchange refuses, or that finds your key gone, says which it was', async () => {
  its(opens([[0.1]]), '0.10')
  x.next = ['refused']
  real.forgetReads(wallet)
  await assert.rejects(real.closePosition(wallet, 'SOL'), (e: Error) => e.constructor === Error && /^It didn’t close: /.test(e.message) && real.ourWords(e))
  real.forgetReads(wallet)
  // Taken back while the positions are being read: nothing is signed.
  const closing = real.closePosition(wallet, 'SOL')
  real.takeKeyBack(wallet)
  await assert.rejects(closing, (e: Error) => e instanceof real.NoKeyError && real.ourWords(e))
  assert.deepEqual([x.sent, x.pos?.amount], [['0.10'], 0.1])
  for (const e of [new real.NoPositionError('a'), new real.UnseenCloseError('b'), new Error('c')]) assert.equal(real.ourWords(e), true)
  assert.equal(real.ourWords(new TypeError('Cannot read properties of null')), false)
})

test('its order never filled and you open one there a minute later: on your screen it’s yours', async () => {
  its(424242, '0.10', { fill: null })
  // Written down only seconds ago, or a while.
  db().prepare("UPDATE live_orders SET closed_at = at + 58, close_reason = 'unfilled' WHERE wallet = ?").run(wallet)
  at(1)
  opens([[0.1]])
  assert.deepEqual(await shown(), [[null, 0.1]])
  at(3)
  assert.deepEqual(await shown(), [[null, 0.1]])
})

test('its order never filled, and a second later you open as much there: the history says whose that is, and none of yours goes', async () => {
  // Yours has no stop; or it has one, and what closes your agent's trades by their rule comes true.
  for (const after of [undefined, 10]) {
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    Object.assign(x, { pos: null, fills: [], sent: [], late: 0 })
    at(0)
    its(424242, '0.10', { after })
    if (!after) x.stop = null
    at(1 / 60)
    opens([[0.1]])
    // For as long as the history runs behind, the two can't be told apart.
    x.late = 3
    await looks(1, 1)
    x.late = 0
    await looks(2, 20)
    assert.deepEqual([x.sent, x.pos?.amount, ended().close_reason], [[], 0.1, 'unfilled'])
    assert.deepEqual(await shown(), [[null, 0.1]])
    assert.deepEqual(said(), ['The exchange took my SOL long and never filled it, so there was no trade.'])
    db().prepare('DELETE FROM agent_steps WHERE wallet = ?').run(wallet)
  }
  // Its own is there, and you added as much a second later: that's still its trade, and only its part closes.
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  Object.assign(x, { pos: null, fills: [], sent: [] })
  at(30)
  its(434343, '0.10', { after: 10 })
  opens([[0.1]], MARK, 434343)
  at(30 + 1 / 60)
  opens([[0.1]])
  await looks(31, 45)
  assert.deepEqual([x.sent, x.pos?.amount, ended().close_reason], [['0.10'], 0.1, 'rule'])
})

test('the exchange never answered its order, it filled, and the history runs far behind: it stays its own, and closes by its rule as soon as that shows', async () => {
  // Its order as the app keeps one that got no answer: no number, no fill.
  const unanswered = (after?: number) => {
    its(0, '0.10', { fill: null, after })
    db().prepare("UPDATE live_orders SET order_id = NULL, state = 'unknown', client_id = 'its-1' WHERE wallet = ? AND reduce_only = 0").run(wallet)
  }
  const now = () => (db().prepare('SELECT state FROM live_orders WHERE wallet = ? AND reduce_only = 0').get(wallet) as { state: string }).state
  unanswered(10)
  opens([[0.1]], MARK, ++ids, 'its-1')
  x.late = 50
  await looks(1, 49)
  assert.deepEqual([now(), x.sent, x.pos?.amount], ['unknown', [], 0.1])
  assert.deepEqual(await shown(), [['agent', 0.1]])
  // The next look for it can be half an hour after the last one.
  await looks(50, 85, { 70: () => (x.late = 0) })
  assert.deepEqual([now(), x.sent, x.pos, ended().close_reason], ['sent', ['0.10'], null, 'rule'])

  // It never filled, and you opened one there yourself a minute later: that one is yours, as soon as the history shows it.
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  Object.assign(x, { pos: null, fills: [], late: 0, stop: null, sent: [] })
  at(200)
  unanswered(10)
  await looks(201, 240, { 201: () => (opens([[0.1]]), (x.late = 20)) })
  assert.deepEqual([now(), x.sent, x.pos?.amount], ['failed', [], 0.1])
  assert.deepEqual(await shown(), [[null, 0.1]])
})

test('right after its part has closed, what’s left is yours on your screen, before anything of that is written down', async () => {
  its(opens([[0.1]]), '0.10')
  opens([[0.05]], 101)
  at(1)
  real.forgetReads(wallet)
  // By its rule, as the engine sends it: its own part, and none of yours.
  const o = db().prepare('SELECT * FROM live_orders WHERE wallet = ?').get(wallet) as Parameters<typeof closes.watchDeps.close>[0]
  await closes.watchDeps.close(o, '0.10', { words: 'Closed by its rule.', rule: true }, '0.15', true)
  assert.deepEqual([x.sent, x.pos?.amount, ended().close_reason], [['0.10'], 0.05, null])
  assert.deepEqual(await shown(), [[null, 0.05]])
  // Bought again to what it was: within seconds a list from before its close looks the same, and then it's yours too.
  opens([[0.1]], 101)
  assert.deepEqual(await shown(), [['agent', 0.15]])
  at(1.5)
  assert.deepEqual(await shown(), [[null, 0.15]])
})

test('its trade is gone and the history never says how: it says so once, a quarter of an hour on, and what it made is written down when it shows', async () => {
  const waits = () => said().filter(t => t === 'My SOL long isn’t open any more, and the exchange doesn’t show yet how it ended. I keep looking, and my next trade waits for that.').length
  for (const down of [false, true]) {
    at(0)
    its(opens([[0.1]]), '0.10')
    await looks(1, 14, { 2: () => (sells(0.1, 95), down ? (x.down = true) : (x.fills.at(-1)!.shows = Infinity)) })
    assert.deepEqual([ended().close_reason, waits()], [null, 0])
    await looks(15, 80)
    assert.deepEqual([ended().close_reason, waits()], [null, 1])
    x.down = false
    x.fills.at(-1)!.shows = 0
    await looks(81, 120)
    assert.deepEqual([ended(), x.sent], [{ close_reason: 'stop', exit: 95, pnl: -0.5 }, []])
    db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
    db().prepare('DELETE FROM agent_steps WHERE wallet = ?').run(wallet)
    x.fills = []
  }
  // Left out of the exchange's list once, long before: its end is read two minutes after its stop, so there's nothing to say.
  at(0)
  its(opens([[0.1]]), '0.10')
  const pos = x.pos
  await looks(1, 40, { 2: () => (x.pos = null), 3: () => (x.pos = pos), 30: () => (sells(0.1, 95), (x.fills.at(-1)!.shows += 120_000)) })
  assert.deepEqual([ended().close_reason, waits()], ['stop', 0])
})

test('its stop closes all of a position in two pieces: it was its stop', async () => {
  its(opens([[0.1]]), '0.10')
  await looks(1, 9, { 1: () => opens([[0.15]], 100.5), 2: () => sells(0.25, 95, ++ids, null, 3) })
  assert.deepEqual([ended().close_reason, ended().exit, x.sent], ['stop', 95, []])
})
