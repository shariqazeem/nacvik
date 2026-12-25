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
  if (/\/kline/.test(url.pathname) && kline) {
    const span = { tf: url.searchParams.get('interval')!, from: Number(url.searchParams.get('start_time')), to: Number(url.searchParams.get('end_time')) }
    klinesAsked.push(span)
    return ok(kline(span))
  }
  throw new Error(`blocked ${url}`)
}) as typeof fetch
type Span = { tf: string; from: number; to: number }
let kline: ((s: Span) => Record<string, unknown>[]) | null = null
const klinesAsked: Span[] = []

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
  const { realTrades, lessonsOf, itsTrades } = await import('../lib/live/realtrades')
  const { view } = await import('../lib/views')
  ensure()
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, at) VALUES (?, 'agent', 'SOL', 'bid', '1', 100, 3, '97', '106', 'Its reason', 601, 0)")
    .run(WALLET)
  const t = realTrades(WALLET).find(x => x.openOrders.includes(601))!
  assert.deepEqual([t.who, t.source, t.leverage], ['agent', 'nacvik', 3])
  assert.equal(lessonsOf(WALLET).length, 1)
  // Its own list has it whole, in the shape its practice has, with what its rules saw and not a word of yours.
  const its = itsTrades(WALLET)
  assert.equal(its.length, 1)
  const v = view(its[0], new Map())
  assert.deepEqual([v.id, v.who, v.symbol, v.side, v.entry, v.exit, v.stop, v.target, v.leverage, v.reason, v.why], [3, 'agent', 'SOL', 'long', 99, 99.5, 97, 106, 3, 'manual', 'Its reason'])
  assert.deepEqual([v.status, +v.pnl!.toFixed(2), v.opened_at, v.closed_at], ['closed', 0.4, (T0 + 7_200_000) / 1000, (T0 + 9_000_000) / 1000])
})

test('one of its trades you added to: its size goes by its own part, once that is settled, and what yours made is no step', async () => {
  const { db } = await import('../lib/db')
  const { syncHistory } = await import('../lib/live/history')
  const { realTrades } = await import('../lib/live/realtrades')
  const { earnedFor, forgetEarned } = await import('../lib/live/earnedof')
  const W = 'Added111111111111111111111111111111111111111'
  const at = (i: number) => T0 + i * 3_600_000
  // Five trades of its own, each closed a little down. To the last you added ten times its size, and it made $20 in all.
  fillRows = [0, 1, 2, 3, 4].flatMap(i => {
    const last = i === 4
    return [
      row(9_000 + i * 10, 'open_long', 1, 100, 100, -0.05, at(i), 8_000 + i),
      ...(last ? [row(9_001 + i * 10, 'open_long', 10, 100, 100, -0.05, at(i) + 60_000, 8_900)] : []),
      row(9_002 + i * 10, 'close_long', last ? 11 : 1, last ? 102 : 99.8, 100, last ? 20.05 : -0.25, at(i) + 1_800_000, 8_100 + i),
    ]
  })
  orderRows = []
  for (const i of [0, 1, 2, 3, 4]) db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, order_id, state, at) VALUES (?, 'agent', 'SOL', 'long', '1', 100, 3, '97', ?, 'sent', ?)").run(W, 8_000 + i, at(i) / 1000)
  await syncHistory(W)
  const last = () => realTrades(W).at(-1)!
  assert.deepEqual([realTrades(W).length, last().who, last().openOrders.length, last().own], [5, 'agent', 2, null])
  assert.ok(realTrades(W).slice(0, 4).every(t => !('own' in t)))
  forgetEarned(W)
  assert.deepEqual([earnedFor(W).trades, earnedFor(W).run], [4, 4], 'the one that isn’t settled yet waits')
  // Its own part ended $0.40 down: five that lost together, so no step up, whatever yours made beside it.
  db().prepare('UPDATE live_orders SET closed_at = ?, exit = 102, pnl = -0.4 WHERE wallet = ? AND order_id = 8004').run((at(4) + 1_800_000) / 1000, W)
  assert.equal(last().own, -0.4)
  forgetEarned(W)
  assert.equal(earnedFor(W).perTradeUsd, 25)
  // And in its favour, the step is its own too.
  db().prepare('UPDATE live_orders SET pnl = 2 WHERE wallet = ? AND order_id = 8004').run(W)
  forgetEarned(W)
  assert.equal(earnedFor(W).perTradeUsd, 50)
})

test('whose history is read next: where something happened, who’s here, and the rest ever more rarely; an empty account only while someone’s there', async () => {
  const { keepFills, syncState } = await import('../lib/live/history')
  const { dueNow, historyRound } = await import('../lib/live/learnreal')
  const { db } = await import('../lib/db')
  const [MIN, HOUR, DAY] = [60_000, 3_600_000, 86_400_000]
  const t = Date.now()
  const names = ['Trades', 'Empty', 'Never', 'Gone', 'Quiet', 'Fresh'].map(n => n.padEnd(43, '1'))
  const [TRADES, EMPTY, NEVER, GONE, QUIET, FRESH] = names
  /** An account whose owner was last here `gone` ago, read `read` ago (null: never), with trades or none. */
  const put = (wallet: string, gone: number, read: number | null, fills: number) => {
    db().prepare('INSERT INTO users (wallet, created_at, last_seen) VALUES (?, 0, ?) ON CONFLICT(wallet) DO UPDATE SET last_seen = excluded.last_seen').run(wallet, Math.floor((t - gone) / 1000))
    db().prepare('DELETE FROM pac_sync WHERE wallet = ?').run(wallet)
    if (read != null) db().prepare('INSERT INTO pac_sync (wallet, fills, newest_fill, synced_at) VALUES (?, ?, ?, ?)').run(wallet, fills, fills ? 1 : null, t - read)
  }
  const due = () => dueNow(t).filter(w => names.includes(w))
  try {
    // While you're here, every ten minutes; one with no trades too.
    put(TRADES, MIN, 9 * MIN, 5)
    put(EMPTY, MIN, 9 * MIN, 0)
    assert.deepEqual(due(), [])
    put(TRADES, MIN, 11 * MIN, 5)
    put(EMPTY, MIN, 11 * MIN, 0)
    put(NEVER, MIN, null, 0)
    // Away since this morning, or for a week: each hour, then once a day. An empty one not at all, whenever that was.
    put(GONE, 5 * HOUR, 61 * MIN, 5)
    put(QUIET, 5 * HOUR, 30 * DAY, 0)
    assert.deepEqual(due(), [TRADES, NEVER, EMPTY, GONE])
    put(GONE, 5 * HOUR, 50 * MIN, 5)
    assert.deepEqual(due(), [TRADES, NEVER, EMPTY])
    put(GONE, 7 * DAY, 20 * HOUR, 5)
    assert.deepEqual(due(), [TRADES, NEVER, EMPTY])
    put(GONE, 7 * DAY, 25 * HOUR, 5)
    assert.deepEqual(due(), [TRADES, NEVER, EMPTY, GONE])
    // Never read, and gone again: nobody asks any more.
    put(NEVER, HOUR, null, 0)
    // The live stream saw a trade the history hasn't: before all the others, however long ago its owner was here.
    put(FRESH, 3 * DAY, MIN, 0)
    keepFills(FRESH, [row(77_001, 'open_long', 1, 100, 100, -0.05, t - 5_000, 77_002)])
    assert.deepEqual(due(), [FRESH, TRADES, EMPTY, GONE])

    // The round reads just these, and none of them again a moment later.
    process.env.HISTORY_ROUND_MS = '0'
    fillRows = []
    orderRows = []
    const reads = () => names.map(w => (syncState(w).syncedAt ?? 0) >= t)
    await historyRound()
    assert.deepEqual(reads(), [true, true, false, true, false, true])
    assert.ok(!dueNow().some(w => [TRADES, EMPTY, GONE].includes(w)))
  } finally {
    for (const w of names) for (const x of ['users', 'pac_sync', 'pac_fills']) db().prepare(`DELETE FROM ${x} WHERE wallet = ?`).run(w)
  }
})

test('one whose read fails is left for ten minutes when nobody’s there, and tried in the next round when someone is', async () => {
  const { dueNow, historyRound } = await import('../lib/live/learnreal')
  const { db } = await import('../lib/db')
  process.env.HISTORY_ROUND_MS = '0'
  const W = 'Fails'.padEnd(43, '1')
  const seen = (ago: number) => db().prepare('INSERT INTO users (wallet, created_at, last_seen) VALUES (?, 0, ?) ON CONFLICT(wallet) DO UPDATE SET last_seen = excluded.last_seen').run(W, Math.floor((Date.now() - ago) / 1000))
  const fetched = globalThis.fetch
  try {
    seen(2 * 86_400_000)
    db().prepare('INSERT INTO pac_sync (wallet, fills, newest_fill, synced_at) VALUES (?, 3, 1, 5)').run(W)
    assert.ok(dueNow().includes(W))
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    await historyRound()
    assert.ok(!dueNow().includes(W))
    assert.ok(dueNow(Date.now() + 11 * 60_000).includes(W))
    seen(0)
    assert.ok(dueNow().includes(W), 'back again: it’s tried at once')
  } finally {
    globalThis.fetch = fetched
    for (const x of ['users', 'pac_sync']) db().prepare(`DELETE FROM ${x} WHERE wallet = ?`).run(W)
  }
})

test('an account where a trade of your agent’s has just closed is read at once, and only that one', async () => {
  const { soon, syncState } = await import('../lib/live/history')
  const { historyRound } = await import('../lib/live/learnreal')
  const { db } = await import('../lib/db')
  const QUIET = 'Quiet111111111111111111111111111111111111111'
  db().prepare('INSERT OR IGNORE INTO pac_sync (wallet, fills) VALUES (?, 0)').run(QUIET)
  const long = Date.now() - 60_000
  const at = (w: string) => syncState(w).syncedAt
  process.env.HISTORY_ROUND_MS = '600000'
  try {
    db().prepare('UPDATE pac_sync SET synced_at = ?').run(long)
    assert.deepEqual(await historyRound(), { wallets: 0, added: 0 }, 'between two rounds nothing is read')
    soon.add(QUIET)
    assert.equal((await historyRound()).wallets, 1)
    assert.ok(at(QUIET)! > long, 'also one that had no trades until now')
    assert.equal(at(WALLET), long, 'the others wait for their round')
    assert.deepEqual(await historyRound(), { wallets: 0, added: 0 }, 'once')
  } finally {
    process.env.HISTORY_ROUND_MS = '0'
  }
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

test('how far a closed trade went while it was open is read once, from the candles wholly inside it', async () => {
  const { readEntries, realTrades, lessonsOf, ranBetween } = await import('../lib/live/realtrades')
  const { pathsOf } = await import('../lib/agent/paths')
  const M = 60_000
  const asked = pathsOf(WALLET)
  assert.deepEqual([asked.you[1].length, asked.real[3].length, asked.waits], [2, 2, 2], 'until their candles are read: straight lines, and the page knows it')
  // The first long: 100 to its stop at 98, an hour. It was up to 103.4 in between. A minute that began before it opened
  // touched 120, and one that ended after it closed fell to 80: neither price was ever its own.
  kline = ({ tf, from, to }) => {
    if (tf !== '1m') return [] // the chart before each entry isn't what this test is about
    const out: Record<string, unknown>[] = []
    for (let t = Math.floor(from / M) * M; t <= to; t += M) {
      const i = Math.round((t - from) / M)
      out.push({ t, o: '100', h: i === 20 ? '103.4' : '100.2', l: i === 40 ? '97.9' : '99.8', c: '100', v: '1' })
    }
    out.unshift({ t: from - M / 2, o: '100', h: '120', l: '100', c: '100', v: '1' })
    out.push({ t: to - M / 2, o: '98', h: '98', l: '80', c: '98', v: '1' })
    return out
  }
  assert.ok(realTrades(WALLET).every(t => t.ran === undefined), 'nobody asked yet')
  assert.ok(lessonsOf(WALLET).every(p => p.hi === Math.max(p.entry, p.exit!)), 'until then: its entry and its exit')
  const n = await readEntries(WALLET, 10)
  assert.ok(n >= 2)
  const [first] = realTrades(WALLET)
  assert.deepEqual([first.ran!.hi, first.ran!.lo], [103.4, 97.9])
  // Its path from the same candles: flat, then its stop, the whole of what it risked.
  assert.deepEqual([first.ran!.path!.length, first.ran!.path![0], first.ran!.path![12], first.ran!.path!.at(-1)], [25, 0, 0, -1])
  const lesson = lessonsOf(WALLET).find(p => p.reason === 'stop')!
  assert.deepEqual([lesson.hi, lesson.lo, JSON.parse(lesson.context!).ran], [103.4, 97.9, true])
  assert.equal(realTrades(WALLET).find(t => t.closedAt == null)!.ran, undefined, 'an open trade isn’t over yet')
  // Your agent's own real trade is read the same way, and stands apart from yours.
  const paths = pathsOf(WALLET)
  assert.deepEqual([Object.keys(paths.you), Object.keys(paths.real), Object.keys(paths.agent)], [['1'], ['3'], []])
  assert.deepEqual([paths.you[1].length, paths.real[3].length, paths.real[3].at(-1), paths.waits], [25, 25, 0.25, 0])
  klinesAsked.length = 0
  await readEntries(WALLET, 10)
  assert.equal(klinesAsked.filter(k => k.tf === '1m').length, 0, 'once a trade')
  kline = null
  // No candles for a trade long enough to have some: unknown, not "never up". A trade of seconds has only its two prices.
  const t = { openedAt: T0, closedAt: T0 + 60 * M, entry: 100, exit: 98 }
  assert.equal(ranBetween(t, [], M), null)
  assert.deepEqual(ranBetween({ ...t, closedAt: T0 + 40_000 }, [], M), { hi: 100, lo: 98 })
})
