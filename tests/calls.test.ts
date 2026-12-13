import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * A call is the size its real trade would be on your Pacifica account now: your equity and free USDC, your
 * risk and leverage limits, its own $25 and 3×, Pacifica's smallest order. So its line and yours compare in
 * dollars, and a setup it couldn't take for real is a step that says why, with nothing asked of Claude.
 * Claude is answered by the test, and fetch is replaced: nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-calls-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const now = Date.now()
const MARK = 70.84
// SOL in a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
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

/** Pacifica accounts by wallet: an amount of USDC, none ('none'), or Pacifica not answering ('down'). */
const accounts = new Map<string, number | 'none' | 'down'>()
let accountReads = 0
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0.0000125', open_interest: '1', volume_24h: '5000000', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (/\/kline(\/mark)?\?/.test(url)) return reply(kline(url.includes('interval=1h') ? h1 : m15))
  if (url.includes('/account?')) {
    accountReads++
    const a = accounts.get(new URL(url).searchParams.get('account') ?? '')
    if (a === 'down') return reply('Internal error', 500)
    if (a == null || a === 'none') return reply('Account not found', 404)
    return reply({ balance: String(a), account_equity: String(a), available_to_spend: String(a), available_to_withdraw: String(a), taker_fee: '0.0004', positions_count: 0 })
  }
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser, positionsOf } = await import('../lib/practice/book')
const { verdictDeps } = await import('../lib/agent/verdict')
const trader = await import('../lib/agent/trader')
const { stepsOf } = await import('../lib/agent/steps')
const { leastMargin } = await import('../lib/live/limits')
const { pacMarkets } = await import('../lib/markets/pacifica')

// Its strategy, from your trades: 10% of the account, 5×, a 2% stop.
const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [], by: 'claude' }
function agent(wallet: string, usdc: number | 'none' | 'down') {
  ensureUser(wallet)
  db().prepare("UPDATE agents SET status = 'trading', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), nowSec(), wallet)
  accounts.set(wallet, usdc)
}
let asked = 0
verdictDeps.callTrade = async () => {
  asked++
  return { take: true, why: 'Trend intact and RSI cool: a trade your plan takes.' }
}
const passes = (w: string) => stepsOf(w).filter(s => s.job === 'propose' && s.skipped)

test('on $1,000 a call is its own $25 at 3×: its limits are the tighter ones', async () => {
  const w = 'CallsBig11111111111111111111111111111111111'
  agent(w, 1000)
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  assert.deepEqual([p.margin, p.leverage], [25, 3])
})

test('on $150 a call is 10% of the account, the way its real trade would be: $15, not its full $25', async () => {
  const w = 'CallsMid11111111111111111111111111111111111'
  agent(w, 150)
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  assert.deepEqual([p.margin, p.leverage], [15, 3])
})

test('on $30 a call is Pacifica’s smallest SOL order, as its real trade would be', async () => {
  const w = 'CallsSmall111111111111111111111111111111111'
  agent(w, 30)
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  const sol = (await pacMarkets()).find(m => m.symbol === 'SOL')!
  // 10% of $30 is $3, under the least margin for a $10 order in whole 0.01 SOL lots: so the least.
  assert.deepEqual([p.margin, p.leverage], [leastMargin(sol, MARK, 3), 3])
  assert.ok(p.margin * 3 >= 10)
})

test('on $10 at a 2% stop, Pacifica’s smallest order could lose more than your limit: no call, one step that says why, and Claude is asked nothing', async () => {
  const w = 'CallsTen111111111111111111111111111111111111'
  agent(w, 10)
  const before = asked
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(positionsOf(w, 'agent', 'open').length, 0)
  assert.equal(asked, before, 'no Claude for a trade it could not size')
  const steps = passes(w)
  assert.equal(steps.length, 1, 'once per setup each half hour')
  assert.match(steps[0].text, /^I passed on SOL: The smallest SOL order could lose \$0\.2\d at my 2% stop, more than your \$0\.20 a trade\./)
})

test('with no USDC on Pacifica it still practises, at the size of its first real trade: $25 at 3×', async () => {
  const w = 'CallsNone11111111111111111111111111111111111'
  agent(w, 'none')
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  assert.equal(p.margin, 25)
  assert.equal(p.leverage, 3)
  assert.equal(passes(w).length, 0)
})

test('when Pacifica doesn’t answer, nothing happens this look: no call, no step, no Claude', async () => {
  const w = 'CallsDown11111111111111111111111111111111111'
  agent(w, 'down')
  const before = { asked, reads: accountReads }
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(asked, before.asked)
  assert.ok(accountReads > before.reads)
  assert.equal(passes(w).length, 0)
  assert.equal(positionsOf(w, 'agent', 'open').length, 0)
})

test('before it has your strategy it practises the basics: the rules alone, no Claude, $25 at 3×, never counted toward ready', async () => {
  const { basicsOn } = await import('../lib/agent/basics')
  const { readinessFor } = await import('../lib/agent/gates')
  const w = 'CallsBasics111111111111111111111111111111111'
  ensureUser(w)
  accounts.set(w, 'none')
  // The test's candles fire the trend entry; the basics trade at levels.
  trader.practiceDeps.basics = m => ({ ...basicsOn(m), entry: 'trend', sides: ['long'] })
  const before = asked
  try {
    assert.equal(await trader.agentTick(w, 0), 1)
  } finally {
    trader.practiceDeps.basics = basicsOn
  }
  assert.equal(asked, before, 'Claude isn’t asked about the basics')
  const [p] = positionsOf(w, 'agent', 'open')
  assert.equal(p.symbol, 'SOL', 'on the busiest pairs')
  assert.equal(p.margin, 25)
  assert.equal(p.leverage, 3)
  assert.equal(JSON.parse(p.context ?? '{}').basics, true)
  const said = stepsOf(w).map(s => s.text)
  assert.ok(said.some(t => t.startsWith('Until I have your strategy, I practise the basics')))
  assert.ok(said.some(t => /^I opened a practice trade: long SOL, \$25 at 3×.*The basics: /.test(t)))
  // Closed in profit, then your strategy arrives: still not counted, even read from before it began.
  db().prepare("UPDATE positions SET status = 'closed', closed_at = ?, pnl = 1.2, exit = entry WHERE id = ?").run(nowSec(), p.id)
  db().prepare("UPDATE agents SET status = 'trading', learned = ?, started_at = 0 WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), w)
  assert.equal(readinessFor(w).practice.n, 0)
})

test('after Start here, its practice before your strategy is the one your lessons wrote: still the rules alone, never counted toward ready', async () => {
  const { saveStart } = await import('../lib/agent/start')
  const { readinessFor } = await import('../lib/agent/gates')
  const w = 'CallsLessons1111111111111111111111111111111'
  ensureUser(w)
  accounts.set(w, 'none')
  saveStart(w, { step: 7, skipped: false, answers: { sides: ['long'], lev: 2, stopPct: 0.02, risk: 0.01, tool: 'trend' } })
  const before = asked
  assert.equal(await trader.agentTick(w, 0), 1)
  assert.equal(asked, before, 'the rules alone, no Claude')
  const [p] = positionsOf(w, 'agent', 'open')
  assert.equal(p.leverage, 2, 'your leverage')
  assert.ok(Math.abs((p.entry - p.stop!) / p.entry - 0.02) < 0.002, 'your stop')
  const ctx = JSON.parse(p.context ?? '{}')
  assert.deepEqual([ctx.lessons, ctx.basics], [true, true])
  const said = stepsOf(w).map(s => s.text)
  assert.ok(said.includes('Until your trades write your strategy, I practise the one your lessons wrote: longs only, 2×, a stop about 2% away, at most 1% of the account at the stop. It doesn’t count toward ready, and your trades replace it.'), said.join(' | '))
  assert.ok(said.some(t => / From your lessons: /.test(t)))
  assert.equal(readinessFor(w).practice.n, 0)
})
