import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import bs58 from 'bs58'

/**
 * Read my trades by address: anyone pastes a Solana address, and the agent reads its public Pacifica history
 * and says how it trades, with nothing written down. Pacifica here is a fake that answers from this file, and
 * Claude a fake API on this machine that keeps what reached it; every other request is blocked.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-readaddress-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.PAC_READ_GAP_MS = '0'
delete process.env.ANTHROPIC_API_KEY
delete process.env.PACIFICA_API_KEY
delete process.env.CLAUDE_DAILY_CALLS
delete process.env.CLAUDE_READ_HOURLY

// ---- the fake Claude --------------------------------------------------------------------------------
const reached: string[] = []
const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  reached.push(raw)
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify({ sentence: 'SOL pays you; trading without a stop costs you most.' }) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }))
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
process.env.ANTHROPIC_BASE_URL = base

// ---- the fake Pacifica ------------------------------------------------------------------------------
const ADDR = bs58.encode(new Uint8Array(32).fill(7))
const EMPTY = bs58.encode(new Uint8Array(32).fill(8))
const DEEP = bs58.encode(new Uint8Array(32).fill(9))
const UNKNOWN = bs58.encode(new Uint8Array(32).fill(10))
const BUSY_ORDERS = bs58.encode(new Uint8Array(32).fill(11))
const PRIVATE = bs58.encode(new Uint8Array(32).fill(12))
const LOW = bs58.encode(new Uint8Array(32).fill(13))
let lowServed = false

type FillRow = { history_id: number; order_id: number; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }
let hid = 0
const T0 = Date.UTC(2026, 10, 2, 9)
const MIN = 60_000
const FEE = 0.01
/** One whole trade: an open and a close, Pacifica's PnL on each net of its fee. */
const trip = (symbol: string, side: 'long' | 'short', qty: number, entry: number, exit: number, openAt: number, closeAt: number): FillRow[] => {
  const move = (side === 'long' ? exit - entry : entry - exit) * qty
  const row = (s: string, price: number, pnl: number, at: number): FillRow => ({ history_id: ++hid, order_id: hid * 10, symbol, side: s, amount: String(qty), price: String(price), entry_price: String(entry), fee: String(FEE), pnl: String(pnl), cause: 'normal', created_at: at })
  return [row(`open_${side}`, entry, -FEE, openAt), row(`close_${side}`, exit, move - FEE, closeAt)]
}
const FILLS: FillRow[] = [
  ...trip('SOL', 'long', 1, 100, 104, T0, T0 + 40 * MIN),
  ...trip('SOL', 'long', 1, 100, 97, T0 + 180 * MIN, T0 + 220 * MIN),
  ...trip('SOL', 'long', 1, 97, 95, T0 + 225 * MIN, T0 + 260 * MIN),
  ...trip('ETH', 'short', 0.1, 3000, 2980, T0 + 480 * MIN, T0 + 520 * MIN),
  ...trip('SOL', 'long', 1, 100, 96, T0 + 1440 * MIN, T0 + 1500 * MIN),
  ...trip('SOL', 'long', 1, 100, 101, T0 + 1800 * MIN, T0 + 1830 * MIN),
].sort((a, b) => b.created_at - a.created_at)
const NET = +FILLS.reduce((s, f) => s + Number(f.pnl), 0).toFixed(2)

/** Requests that reached the fake Pacifica, by path, and whose account each was for, in order. */
const calls: Record<string, number> = {}
const order: string[] = []
const ok = (data: unknown, more = false, next: string | null = null) => new Response(JSON.stringify({ success: true, data, next_cursor: next, has_more: more }), { status: 200, headers: { 'content-type': 'application/json' } })
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.origin === base) return realFetch(input, init)
  if (url.origin !== 'https://api.pacifica.fi') throw new Error(`blocked ${url.origin}`)
  const route = url.pathname.replace('/api/v1', '')
  calls[route] = (calls[route] ?? 0) + 1
  const account = url.searchParams.get('account')
  order.push(account ?? '')
  // A moment's latency, so reads that ran at once would interleave.
  await new Promise(r => setTimeout(r, 2))
  if (account === UNKNOWN) return new Response(JSON.stringify({ success: false, error: 'Account not found' }), { status: 404 })
  if (route === '/trades/history') {
    if (account === LOW) {
      // Pacifica says its window is nearly spent: 15 credits left, a fresh one in a second.
      const first = !lowServed
      lowServed = true
      return new Response(JSON.stringify({ success: true, data: FILLS, next_cursor: null, has_more: false }), { status: 200, headers: { 'content-type': 'application/json', ...(first ? { ratelimit: '"credits";r=150;t=1' } : {}) } })
    }
    if (account === ADDR || account === BUSY_ORDERS) return ok(FILLS)
    if (account === DEEP) {
      // A long history: every page, as long as asked for, says there's more.
      const from = Number(url.searchParams.get('cursor') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? 100)
      const rows = Array.from({ length: limit }, (_, i) => ({ history_id: 10_000 + from + i, order_id: null, symbol: 'SOL', side: 'open_long', amount: '1', price: '100', entry_price: '100', fee: '0.01', pnl: '-0.01', cause: 'normal', created_at: T0 - (from + i) * MIN }))
      return ok(rows, true, String(from + limit))
    }
    return ok([])
  }
  if (route === '/orders/history') {
    if (account === BUSY_ORDERS) {
      // An account that places a lot of orders: three pages reach back only to T0 + 704 minutes.
      const n = Number(url.searchParams.get('cursor') ?? 0)
      const rows = Array.from({ length: 100 }, (_, i) => {
        const at = T0 + 1900 * MIN - (n * 100 + i) * 4 * MIN
        return { order_id: 50_000 + n * 100 + i, symbol: 'SOL', side: 'bid', initial_price: '90', average_filled_price: null, amount: '1', filled_amount: '0', order_status: 'cancelled', order_type: 'limit', stop_price: null, stop_parent_order_id: null, reduce_only: false, created_at: at, updated_at: at }
      })
      return ok(rows, true, String(n + 1))
    }
    return ok([])
  }
  if (route === '/leaderboard') return ok([{ address: PRIVATE, privacy_mode: true }, { address: ADDR, privacy_mode: false }])
  if (route === '/portfolio') return ok([{ account_equity: '50', pnl: '0', timestamp: T0 - 60 * MIN }])
  if (route === '/account/settings') return ok({ margin_settings: [{ symbol: 'SOL', leverage: 10, isolated: false }, { symbol: 'ETH', leverage: 5, isolated: false }] })
  throw new Error(`no fake for ${route}`)
}) as typeof fetch

after(() => {
  globalThis.fetch = realFetch
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const { NextRequest } = await import('next/server')
const { db } = await import('../lib/db')
const { budget } = await import('../lib/agent/budget')
const { equityFrom, orderFromPacifica } = await import('../lib/live/history')
const { forgetReads, isAddress, plainSentence, readAddress, readHeld, ReadError } = await import('../lib/live/readaddress')
const { POST } = await import('../app/api/read/route')
const { resetBudget } = await import('../lib/markets/pacbudget')

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
    return 'no error'
  } catch (e) {
    return e instanceof ReadError ? e.code : String(e)
  }
}

test('only a Solana address is read', () => {
  assert.equal(isAddress(ADDR), true)
  assert.equal(isAddress('So11111111111111111111111111111111111111112'), true)
  assert.equal(isAddress('not an address'), false)
  assert.equal(isAddress('0x52908400098527886E0F7030069857D2E4169EE7'), false)
  assert.equal(isAddress(ADDR.slice(0, 30)), false)
  // Base58, but 33 bytes.
  assert.equal(isAddress(bs58.encode(new Uint8Array(33).fill(7))), false)
  assert.equal(isAddress(42), false)
})

test('the account’s size at a moment: the last point at or before it, else the first after', () => {
  const at = equityFrom([
    { equity: 120, at: 3_000 },
    { equity: 100, at: 1_000 },
    { equity: 0, at: 2_000 },
  ])
  assert.deepEqual([at(500), at(1_000), at(2_500), at(9_000)], [100, 100, 100, 120])
  assert.equal(equityFrom([])(1_000), null)
})

test('an order as Pacifica lists it is shaped like a kept one', () => {
  const o = orderFromPacifica({ order_id: 7, symbol: 'SOL', side: 'ask', initial_price: '95', average_filled_price: null, amount: '1', filled_amount: '0', order_status: 'cancelled', order_type: 'stop_loss_market', stop_price: '95.5', stop_parent_order_id: 3, reduce_only: true, created_at: 10, updated_at: 20 })
  assert.deepEqual(o, { orderId: 7, symbol: 'SOL', side: 'ask', type: 'stop_loss_market', status: 'cancelled', price: 95, stop: 95.5, amount: 1, filled: 0, reduceOnly: true, parent: 3, at: 10, updatedAt: 20 })
})

test('an address with trades is read whole: its trades, its net after fees, what pays, what costs and its rules', async () => {
  const steps: string[] = []
  const r = await readAddress(ADDR, s => steps.push(s.step))
  assert.equal(r.fills, 12)
  assert.equal(r.complete, true)
  assert.equal(r.trades, 6)
  assert.equal(r.wins, 3)
  assert.equal(r.net, NET)
  assert.equal(r.markets, 2)
  assert.equal(r.first, T0)
  assert.equal(r.needed, 0)
  assert.ok(r.rules.length > 0 && r.rules.length <= 4)
  assert.ok(r.mistakes.length > 0 && r.mistakes.every(f => f.impact < 0))
  assert.ok(r.best.every(f => f.impact > 0))
  // Without Claude, the sentence is written from the findings.
  assert.equal(r.by, 'rules')
  assert.ok(r.sentence && r.sentence.includes(r.mistakes[0].title))
  assert.deepEqual(steps, ['fills', 'orders', 'trades'])
  // The reveal's line: one result a closed trade, oldest first, ending on the net; the findings' trades are on it.
  assert.equal(r.results.length, r.trades)
  assert.ok(r.results.every((x, i) => i === 0 || x.at >= r.results[i - 1].at))
  assert.ok(Math.abs(r.results.reduce((a, x) => a + x.pnl, 0) - r.net) < 0.01)
  const ids = new Set(r.results.map(x => x.id))
  assert.ok([...r.best, ...r.mistakes].every(f => f.trades.every(id => ids.has(id))))
})

test('nothing about the address is written down', () => {
  const tables = (db().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(t => t.name)
  for (const t of tables) {
    const rows = db().prepare(`SELECT * FROM "${t}"`).all()
    assert.equal(JSON.stringify(rows).includes(ADDR), false, `${t} mentions the address`)
  }
})

test('a read is held for a while, and two asks at once make one read', async () => {
  forgetReads()
  const before = calls['/trades/history'] ?? 0
  const [a, b] = await Promise.all([readHeld(ADDR), readHeld(ADDR)])
  assert.equal(a, b)
  assert.equal((calls['/trades/history'] ?? 0) - before, 1)
  const again = await readHeld(ADDR)
  assert.equal(again, a)
  assert.equal((calls['/trades/history'] ?? 0) - before, 1)
})

test('a long history stops at the newest 300 fills, one request, without Pacifica’s config key, and says so', async () => {
  const before = calls['/trades/history'] ?? 0
  const r = await readAddress(DEEP)
  assert.equal(r.fills, 300)
  assert.equal((calls['/trades/history'] ?? 0) - before, 1)
  assert.equal(r.complete, false)
  assert.equal(r.trades, 0)
  assert.equal(r.sentence, null)
  assert.deepEqual(r.rules, [])
})

test('trades older than the orders read are left out, so a stop it can’t see never reads as no stop', async () => {
  const r = await readAddress(BUSY_ORDERS)
  assert.equal(r.fills, 12)
  assert.equal(r.complete, false)
  // Trips 5 and 6 opened after T0 + 704 minutes; the first four didn't.
  assert.equal(r.trades, 2)
  assert.equal(r.first, T0 + 1440 * MIN)
  assert.equal(calls['/orders/history'] >= 3, true)
})

test('reads go one at a time, in a line, and each hears how many are ahead', async () => {
  forgetReads()
  const from = order.length
  const heard: Record<string, string[]> = { a: [], b: [], c: [] }
  const step = (k: string) => (x: { step: string; ahead?: number }) => heard[k].push(x.step === 'queued' ? `queued ${x.ahead}` : x.step)
  const [a, b, c] = await Promise.all([readHeld(ADDR, step('a')), readHeld(BUSY_ORDERS, step('b')), readHeld(DEEP, step('c'))])
  assert.deepEqual([a.trades, b.trades, c.fills], [6, 2, 300])
  // Every request for one account before any for the next: never two reads at once.
  const runs = order
    .slice(from)
    .filter(x => x)
    .filter((x, i, all) => i === 0 || x !== all[i - 1])
  assert.deepEqual(runs, [ADDR, BUSY_ORDERS, DEEP])
  assert.deepEqual([heard.a[0], heard.b[0], heard.c.slice(0, 2)], ['fills', 'queued 1', ['queued 2', 'queued 1']])
  // A second ask for a read that's running joins it.
  forgetReads()
  const before = calls['/trades/history']
  const [x, y] = await Promise.all([readHeld(ADDR), readHeld(ADDR)])
  assert.equal(x, y)
  assert.equal(calls['/trades/history'] - before, 1)
})

test('a trader who turned on Pacifica’s privacy mode isn’t read, and the list is asked for once an hour', async () => {
  forgetReads()
  const before = calls['/trades/history']
  assert.equal(await codeOf(readAddress(PRIVATE)), 'private')
  assert.equal(calls['/trades/history'], before)
  const lists = calls['/leaderboard']
  await readAddress(ADDR)
  assert.equal(calls['/leaderboard'], lists)
})

test('when Pacifica’s window is nearly spent, a read waits for room and says so instead of failing', async () => {
  forgetReads()
  const steps: string[] = []
  const r = await readAddress(LOW, x => steps.push(x.step))
  resetBudget()
  assert.equal(r.trades, 6)
  assert.deepEqual(steps.slice(0, 4), ['fills', 'orders', 'waiting', 'orders'])
})

test('no history, an unknown account and a wrong address each say what happened', async () => {
  assert.equal(await codeOf(readAddress(EMPTY)), 'none')
  assert.equal(await codeOf(readAddress(UNKNOWN)), 'none')
  assert.equal(await codeOf(readHeld('nope')), 'address')
})

test('with Claude, the sentence is its own, counted as a read, and Claude never sees the address', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
  try {
    forgetReads()
    const steps: string[] = []
    const r = await readAddress(ADDR, s => steps.push(s.step))
    assert.equal(r.by, 'claude')
    assert.equal(r.sentence, 'SOL pays you; trading without a stop costs you most.')
    assert.deepEqual(steps, ['fills', 'orders', 'trades', 'writing'])
    assert.equal(reached.length, 1)
    assert.equal(reached[0].includes(ADDR), false)
    assert.equal(budget().byKind.read, 1)
  } finally {
    delete process.env.ANTHROPIC_API_KEY
  }
})

test('the plain sentence reads for every finding', () => {
  const f = (title: string, impact: number) => ({ key: title, kind: impact > 0 ? ('best' as const) : ('mistake' as const), title, detail: '', trades: [1, 2], impact })
  assert.equal(plainSentence([f('SOL is your market', 4.2)], [f('High leverage is costing you', -12.3)], 6, -2), 'SOL is your market. High leverage is costing you: −$12.30.')
  assert.equal(plainSentence([], [f('Liquidated 2 times', -1234.4)], 6, -2), 'Liquidated 2 times: −$1,234.')
  assert.equal(plainSentence([f('You win with the trend', 3)], [], 6, 2), 'You win with the trend: +$3.00.')
  assert.equal(plainSentence([], [], 1, -0.5), '1 closed trade, −$0.50 after fees.')
  assert.equal(plainSentence([], [], 0, 0), null)
})

const ask = (address: unknown, ip: string) => POST(new NextRequest('http://localhost/api/read', { method: 'POST', body: JSON.stringify({ address }), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip } }))

test('the route streams its steps, then the read', async () => {
  forgetReads()
  const res = await ask(ADDR, '203.0.113.1')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /ndjson/)
  const lines = (await res.text()).trim().split('\n').map(l => JSON.parse(l) as { step: string; read?: { trades: number } })
  assert.deepEqual(
    lines.map(l => l.step),
    ['fills', 'orders', 'trades', 'done'],
  )
  assert.equal(lines[3].read?.trades, 6)
})

test('the route turns away a wrong address, an empty history in words, and a ninth ask from one place in an hour', async () => {
  const bad = await ask('nope', '203.0.113.2')
  assert.equal(bad.status, 400)
  assert.equal(((await bad.json()) as { error: string }).error, 'That isn’t a Solana address.')

  const none = await ask(EMPTY, '203.0.113.2')
  const last = JSON.parse((await none.text()).trim().split('\n').pop()!) as { step: string; error: string }
  assert.deepEqual(last, { step: 'error', code: 'none', error: 'No trades on Pacifica for this address yet.' })

  // ADDR is held now: these cost Pacifica nothing, but they still count for the place they came from.
  for (let i = 0; i < 7; i++) assert.equal((await ask(ADDR, '203.0.113.2')).status, 200)
  assert.equal((await ask(ADDR, '203.0.113.2')).status, 429)
  assert.equal((await ask(ADDR, '203.0.113.3')).status, 200)
})
