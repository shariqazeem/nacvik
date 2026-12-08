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
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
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
const { NO_USDC_FOR_CALLS } = await import('../lib/live/callsize')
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

test('with no USDC on Pacifica there are no calls, and its step says when they start again', async () => {
  const w = 'CallsNone11111111111111111111111111111111111'
  agent(w, 'none')
  const before = asked
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(asked, before)
  assert.deepEqual(passes(w).map(s => s.text), [`I passed on SOL: ${NO_USDC_FOR_CALLS}`])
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
