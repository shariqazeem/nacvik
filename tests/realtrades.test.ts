import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Your real trades, as your agent learns them. Pacifica's fills are made into whole trades (adds, partial
 * closes, flips, liquidations, a history that starts mid-position), each is told apart by how it ended
 * (Pacifica cancels a stop when it triggers and closes with a new market order, so the price decides), and
 * the history is kept so that reading it twice changes nothing. Pacifica is answered here: nothing leaves
 * this process, and the database is thrown away.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-history-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.PAC_HISTORY_GAP_MS = '0'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { tripsFrom } = await import('../lib/live/roundtrips')
type F = Parameters<typeof tripsFrom>[0][number]

let id = 0
const T0 = Date.UTC(2026, 11, 1, 10)
const fill = (o: Partial<F> & Pick<F, 'side' | 'amount' | 'price'>): F => ({ id: ++id, orderId: id * 10, symbol: 'SOL', entry: o.price, fee: 0.01, pnl: -0.01, cause: 'normal', at: T0 + id * 60_000, ...o })

test('one open and one close make one trade, after every fee', () => {
  const trips = tripsFrom([fill({ side: 'open_long', amount: 2, price: 100 }), fill({ side: 'close_long', amount: 2, price: 105, entry: 100, pnl: 9.98 })])
  assert.equal(trips.length, 1)
  const t = trips[0]
  assert.equal(t.side, 'long')
  assert.equal(t.entry, 100)
  assert.equal(t.exit, 105)
  assert.equal(t.notional, 200)
  assert.equal(+t.pnl.toFixed(2), 9.97)
  assert.equal(+t.fees.toFixed(2), 0.02)
  assert.ok(t.closedAt)
})

test('adds and partial closes stay inside one trade; the entry is the average', () => {
  const trips = tripsFrom([
    fill({ side: 'open_short', amount: 1, price: 50 }),
    fill({ side: 'open_short', amount: 1, price: 52 }),
    fill({ side: 'close_short', amount: 1, price: 49, entry: 51, pnl: 1.99 }),
    fill({ side: 'close_short', amount: 1, price: 48, entry: 51, pnl: 2.99 }),
  ])
  assert.equal(trips.length, 1)
  const t = trips[0]
  assert.equal(t.side, 'short')
  assert.equal(t.entry, 51)
  assert.equal(t.exit, 48.5)
  assert.equal(t.qty, 2)
  assert.equal(t.adds, 1)
  assert.equal(t.partials, 1)
})

test('a flip closes one trade and opens the next; markets never mix', () => {
  const trips = tripsFrom([
    fill({ side: 'open_long', amount: 1, price: 100 }),
    fill({ side: 'open_long', amount: 3, price: 10, symbol: 'JUP' }),
    fill({ side: 'close_long', amount: 1, price: 101, entry: 100, pnl: 0.99 }),
    fill({ side: 'open_short', amount: 1, price: 101 }),
    fill({ side: 'close_short', amount: 1, price: 99, entry: 101, pnl: 1.99 }),
  ])
  const sol = trips.filter(t => t.symbol === 'SOL')
  assert.deepEqual(
    sol.map(t => [t.side, t.closedAt != null]),
    [
      ['long', true],
      ['short', true],
    ],
  )
  const jup = trips.find(t => t.symbol === 'JUP')!
  assert.equal(jup.closedAt, null, 'still open')
  assert.equal(trips.at(-1), jup, 'open trades come last')
})

test('a liquidation is marked, and a close whose opening is older than the history is kept apart', () => {
  const trips = tripsFrom([
    fill({ side: 'close_long', amount: 1, price: 90, entry: 100, pnl: -10, symbol: 'BTC' }),
    fill({ side: 'open_short', amount: 1, price: 100 }),
    fill({ side: 'close_short', amount: 1, price: 140, entry: 100, pnl: -40, cause: 'market_liquidation' }),
  ])
  const old = trips.find(t => t.symbol === 'BTC')!
  assert.equal(old.truncated, true)
  assert.equal(old.entry, 100, 'the fill says where the old position came in')
  const liq = trips.find(t => t.symbol === 'SOL')!
  assert.equal(liq.liquidated, true)
  assert.equal(liq.truncated, false)
})

// ---- the kept history: Pacifica answered here ---------------------------------------------------

const WALLET = 'Wa11et1111111111111111111111111111111111111'
let fillRows: Record<string, unknown>[] = []
let orderRows: Record<string, unknown>[] = []
const asked: string[] = []
const ok = (data: unknown, more = false, next: string | null = null) => new Response(JSON.stringify({ success: true, data, next_cursor: next, has_more: more }), { headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.host !== 'api.pacifica.fi') throw new Error(`blocked ${url}`)
  asked.push(url.pathname + (url.searchParams.get('cursor') ? `?cursor=${url.searchParams.get('cursor')}` : ''))
  const page = (rows: Record<string, unknown>[]) => {
    // Newest first, two to a page, so paging is exercised.
    const sorted = [...rows].sort((a, b) => Number(b.created_at) - Number(a.created_at))
    const start = Number(url.searchParams.get('cursor') ?? 0)
    const slice = sorted.slice(start, start + 2)
    return ok(slice, start + 2 < sorted.length, start + 2 < sorted.length ? String(start + 2) : null)
  }
  if (url.pathname.endsWith('/trades/history')) return page(fillRows)
  if (url.pathname.endsWith('/orders/history')) return page(orderRows)
  if (url.pathname.endsWith('/portfolio')) return ok([{ account_equity: '1000', pnl: '0', timestamp: T0 - 3_600_000 }])
  if (url.pathname.endsWith('/info')) return ok([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (url.pathname.endsWith('/account/settings')) return ok({ margin_settings: [{ symbol: 'SOL', leverage: 4, isolated: false }] })
  throw new Error(`blocked ${url}`)
}) as typeof fetch

const row = (h: number, side: string, amount: number, price: number, entry: number, pnl: number, at: number, order: number) => ({
  history_id: h,
  order_id: order,
  symbol: 'SOL',
  side,
  amount: String(amount),
  price: String(price),
  entry_price: String(entry),
  fee: '0.05',
  pnl: String(pnl),
  cause: 'normal',
  created_at: at,
})
const ord = (o: Record<string, unknown>) => ({ symbol: 'SOL', side: 'ask', initial_price: null, average_filled_price: null, amount: '1', filled_amount: '0', stop_parent_order_id: null, reduce_only: true, ...o })

test('an account with no fills costs one request a round: never its orders, equity or settings', async () => {
  const { syncHistory, syncState } = await import('../lib/live/history')
  fillRows = []
  orderRows = []
  const EMPTY = 'Empty111111111111111111111111111111111111111'
  for (let round = 0; round < 3; round++) {
    asked.length = 0
    const r = await syncHistory(EMPTY)
    assert.equal(r.added, 0)
    assert.deepEqual(asked, ['/api/v1/trades/history'])
  }
  assert.equal(syncState(EMPTY).fills, 0)
})

test('the history is read once, page by page, and reading it again changes nothing', async () => {
  const { syncHistory, syncState } = await import('../lib/live/history')
  const { realTrades, lessonsOf } = await import('../lib/live/realtrades')
  // Two trades. The first hit its stop: Pacifica cancelled the stop and closed with a market order at the
  // stop's price. The second was closed by hand, after its stop had been moved further away.
  fillRows = [row(1, 'open_long', 1, 100, 100, -0.05, T0, 501), row(2, 'close_long', 1, 98, 100, -2.05, T0 + 3_600_000, 509), row(3, 'open_long', 1, 99, 99, -0.05, T0 + 7_200_000, 601), row(4, 'close_long', 1, 99.5, 99, 0.45, T0 + 9_000_000, 609)]
  orderRows = [
    ord({ order_id: 501, order_type: 'market', order_status: 'filled', stop_price: null, reduce_only: false, created_at: T0, updated_at: T0 }),
    ord({ order_id: 502, order_type: 'stop_loss_market', order_status: 'cancelled', stop_price: '98', created_at: T0 + 20, updated_at: T0 + 3_600_000 }),
    ord({ order_id: 503, order_type: 'take_profit_market', order_status: 'cancelled', stop_price: '106', created_at: T0 + 20, updated_at: T0 + 3_600_000 }),
    ord({ order_id: 509, order_type: 'market', order_status: 'filled', stop_price: null, created_at: T0 + 3_600_000, updated_at: T0 + 3_600_000 }),
    ord({ order_id: 601, order_type: 'market', order_status: 'filled', stop_price: null, reduce_only: false, created_at: T0 + 7_200_000, updated_at: T0 + 7_200_000 }),
    ord({ order_id: 602, order_type: 'stop_loss_market', order_status: 'cancelled', stop_price: '97', created_at: T0 + 7_200_010, updated_at: T0 + 8_000_000 }),
    ord({ order_id: 603, order_type: 'stop_loss_market', order_status: 'cancelled', stop_price: '95', created_at: T0 + 8_000_000, updated_at: T0 + 9_000_000 }),
    ord({ order_id: 609, order_type: 'market', order_status: 'filled', stop_price: null, created_at: T0 + 9_000_000, updated_at: T0 + 9_000_000 }),
  ]
  const first = await syncHistory(WALLET)
  assert.deepEqual([first.added, first.fills, first.complete], [4, 4, true])
  assert.ok(asked.some(a => a.includes('cursor=2')), 'it read the second page')

  asked.length = 0
  const again = await syncHistory(WALLET)
  assert.equal(again.added, 0)
  assert.equal(asked.length, 1, 'nothing new: one read, and no orders, equity or settings')
  assert.equal(syncState(WALLET).fills, 4)

  const trades = realTrades(WALLET)
  assert.equal(trades.length, 2)
  const [a, b] = trades
  assert.deepEqual([a.reason, a.stop, a.target, a.widened, a.source, a.who], ['stop', 98, 106, false, 'pacifica', 'you'])
  assert.deepEqual([b.reason, b.stop, b.widened], ['manual', 97, true])
  assert.deepEqual([a.tightened, a.breakeven, b.tightened, b.breakeven], [false, false, false, false], 'a stop moved further away is neither closer nor at the entry')
  assert.equal(a.leverage, 4, "the market's leverage from Pacifica's settings")
  assert.equal(a.equity, 1000)

  const lessons = lessonsOf(WALLET, trades)
  assert.equal(lessons.length, 2)
  const ctx = JSON.parse(lessons.find(p => p.reason === 'manual')!.context!)
  assert.equal(ctx.widened, true)
  assert.equal(ctx.lastResult, 'loss', 'it knows the trade before was a loss')
  assert.equal(+ctx.riskPct.toFixed(4), +(99 / 4 / 1000).toFixed(4), 'margin against the account when it opened')

  // A new fill: the next sync reads the new page only, then refreshes orders, equity and settings.
  fillRows.push(row(5, 'open_short', 2, 101, 101, -0.1, T0 + 10_000_000, 701))
  asked.length = 0
  const third = await syncHistory(WALLET)
  assert.equal(third.added, 1)
  assert.equal(asked.filter(a => a.includes('/trades/history')).length, 1)
  assert.ok(asked.some(a => a.includes('/orders/history')))
  const open = realTrades(WALLET).find(t => t.closedAt == null)!
  assert.equal(open.side, 'short')
  assert.equal(lessonsOf(WALLET).length, 2, 'an open trade is not a lesson yet')
})

test('a trade your agent placed through Nacvik is its record, not your lesson', async () => {
  const { db } = await import('../lib/db')
  const { ensure } = await import('../lib/live/store')
  const { realTrades, lessonsOf } = await import('../lib/live/realtrades')
  ensure()
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, at) VALUES (?, 'agent', 'SOL', 'bid', '1', 100, 3, '97', '106', 'Its reason', 601, 0)")
    .run(WALLET)
  const t = realTrades(WALLET).find(x => x.openOrders.includes(601))!
  assert.deepEqual([t.who, t.source, t.leverage], ['agent', 'nacvik', 3])
  assert.equal(lessonsOf(WALLET).length, 1)
})

test('the history round looks at an account with no trades every ten minutes, and at a trading one every round', async () => {
  process.env.HISTORY_ROUND_MS = '0'
  const { syncHistory, syncState } = await import('../lib/live/history')
  const { historyRound } = await import('../lib/live/learnreal')
  const { db } = await import('../lib/db')
  const QUIET = 'Quiet111111111111111111111111111111111111111'
  // This fake Pacifica gives every account the same fills: none, from here.
  fillRows = []
  orderRows = []
  await syncHistory(QUIET)
  assert.equal(syncState(QUIET).fills, 0)
  const was = syncState(QUIET).syncedAt
  const before = syncState(WALLET).syncedAt
  await historyRound()
  assert.equal(syncState(QUIET).syncedAt, was, 'looked at a minute ago: not again')
  assert.notEqual(syncState(WALLET).syncedAt, before, 'the trading account, every round')
  db().prepare('UPDATE pac_sync SET synced_at = ? WHERE wallet = ?').run(Date.now() - 11 * 60_000, QUIET)
  await historyRound()
  assert.ok(syncState(QUIET).syncedAt! > Date.now() - 60_000, 'ten minutes on, it looks again')
})

test('a lesson carries its market’s maximum leverage, not the leverage the trade ran at', async () => {
  const { lessonsOf } = await import('../lib/live/realtrades')
  const { pacMarkets } = await import('../lib/markets/pacifica')
  const before = lessonsOf(WALLET)
  assert.ok(before.length > 0)
  assert.ok(before.every(p => p.max_leverage === p.leverage), 'before the market list is read: the trade’s own')
  await pacMarkets()
  const after = lessonsOf(WALLET)
  assert.ok(after.every(p => p.max_leverage === 20), 'SOL goes to 20× on Pacifica')
})
