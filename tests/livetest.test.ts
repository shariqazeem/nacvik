import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { klineReply, uptrend } from './uptrend'

/**
 * A live test (lib/live/livetest.ts): your agent trades your USDC before it's ready, because you started it, and only
 * so much. Real server code against a throwaway database with fetch replaced: every write Pacifica would get is caught
 * here. Every pair is in an uptrend that just held, so every look finds a setup on each of them.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-livetest-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
// Claude is stood in for below; without a key set no agent would ask.
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const PAIRS = {
  SOL: { mark: 70.84, id: 'solana', tick: '0.01', lot: '0.01', max: 20 },
  BTC: { mark: 100_000, id: 'bitcoin', tick: '1', lot: '0.00001', max: 50 },
  HYPE: { mark: 30, id: 'hyperliquid', tick: '0.001', lot: '0.01', max: 10 },
  // Gold: as busy as the rest, and CoinGecko has no price for it, so no real order of its goes there.
  XAU: { mark: 4_300, id: null, tick: '0.1', lot: '0.0001', max: 20 },
} as const
type Sym = keyof typeof PAIRS
const SYMS = Object.keys(PAIRS) as Sym[]
const now = Date.now()
const candles = Object.fromEntries(SYMS.map(s => [s, uptrend(PAIRS[s].mark, now)])) as Record<Sym, ReturnType<typeof uptrend>>
const dayStart = Math.floor(now / 86_400_000) * 86_400_000

type Sent = { url: string; body: Record<string, unknown> }
const sent: Sent[] = []
const orders = () => sent.filter(x => x.url.endsWith('/orders/create_market') && !x.body.reduce_only)
let equity = 10
/** What was put in: today's result is the equity less this. */
let deposited = 10
let positions: Record<string, unknown>[] = []
let openOrders: Record<string, unknown>[] = []
/** Something that happens while its leverage is being set, the last call before the order itself. */
let whileSettingLeverage: (() => void) | null = null
/** Its stop fills the moment it opens: gone, with its stop, by the time the open orders are read. */
let stopFillsAtOnce = false
/** The credits left the exchange says with each answer, and the seconds to its next window; nothing unless a test sets it. */
let credits: (() => { left: number; next: number }) | null = null
/** It turns away the request that sets the leverage, or answers nothing at all. */
let turnsAway = false
let down = false
/** It never answers the next order. */
let silentOnce = false

const reply = (data: unknown, status = 200) => {
  const c = credits?.()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (c) headers.ratelimit = `"credits";r=${c.left * 10};t=${c.next}`
  return new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers })
}
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    sent.push({ url, body })
    if (url.endsWith('/account/leverage')) whileSettingLeverage?.()
    if (url.endsWith('/account/leverage') && turnsAway) return reply('Rate limit exceeded', 429)
    if (url.endsWith('/agent/bind') || url.endsWith('/account/leverage')) return reply({})
    if (url.endsWith('/orders/create_market')) {
      if (silentOnce) {
        silentOnce = false
        throw new TypeError('fetch failed')
      }
      const id = 5000 + sent.length
      const symbol = body.symbol as Sym
      if (body.reduce_only) positions = positions.filter(p => p.symbol !== symbol)
      else {
        positions = [...positions, { symbol, side: body.side, amount: body.amount, entry_price: String(PAIRS[symbol].mark), margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }]
        const sl = body.stop_loss as { stop_price: string }
        openOrders = [...openOrders, { order_id: id * 10, symbol, side: body.side === 'bid' ? 'ask' : 'bid', price: '0', initial_amount: '0', stop_price: sl.stop_price, order_type: 'stop_loss_market', reduce_only: true, created_at: Date.now() }]
      }
      return reply({ order_id: id })
    }
    if (url.endsWith('/orders/stop/cancel')) return reply({})
    throw new Error(`blocked POST ${url}`)
  }
  if (down) throw new Error('no answer')
  if (url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) return new Response(JSON.stringify(Object.fromEntries(SYMS.filter(s => PAIRS[s].id != null && url.includes(PAIRS[s].id)).map(s => [PAIRS[s].id, { usd: PAIRS[s].mark }]))), { headers: { 'content-type': 'application/json' } })
  if (url.includes('/info/prices')) return reply(SYMS.map(s => ({ symbol: s, mark: String(PAIRS[s].mark), mid: String(PAIRS[s].mark), oracle: String(PAIRS[s].mark), funding: '0', open_interest: '1', volume_24h: '5000000', yesterday_price: String(PAIRS[s].mark), timestamp: now })))
  if (/\/info(\?|$)/.test(url)) return reply(SYMS.map(s => ({ symbol: s, instrument_type: 'perpetual', max_leverage: PAIRS[s].max, min_order_size: '10', tick_size: PAIRS[s].tick, lot_size: PAIRS[s].lot, funding_rate: '0' })))
  if (url.includes('/account/settings')) return reply({ margin_settings: [] })
  if (url.includes('/account/balance/history')) return reply([])
  if (url.includes('/account?')) return equity > 0 ? reply({ balance: String(equity), account_equity: String(equity), available_to_spend: String(equity), available_to_withdraw: String(equity), taker_fee: '0.0004', positions_count: positions.length }) : reply('Account not found', 404)
  if (url.includes('/positions?')) return reply(positions)
  if (url.includes('/orders?')) {
    if (stopFillsAtOnce && positions.length) [positions, openOrders] = [[], []]
    return reply(openOrders)
  }
  if (url.includes('/portfolio?')) return reply([dayStart - 900_000, now - 60_000].map(timestamp => ({ account_equity: String(deposited), pnl: '0', timestamp })))
  if (/\/kline(\/mark)?\?/.test(url)) return reply(klineReply(candles[new URL(url).searchParams.get('symbol') as Sym], url))
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const real = await import('../lib/live/real')
const { runningTest, lastTest, endTest } = await import('../lib/live/livetestof')
const { TEST_DAYS, TEST_TRADES, testEndWords, testMayOpen, testOver, testPastLoss, testScore } = await import('../lib/live/livetest')
const { earnedFor, forgetEarned } = await import('../lib/live/earnedof')
const { verdictDeps } = await import('../lib/agent/verdict')
const { stepsOf } = await import('../lib/agent/steps')
const { savePast } = await import('../lib/agent/past')
const { resetBudget, withPriority } = await import('../lib/markets/pacbudget')
const push = await import('../lib/push/notify')

/** Claude says yes to everything; a test can do something while it's thinking. */
let whileThinking: (() => void) | null = null
let asked = 0
verdictDeps.callTrade = async setup => {
  asked++
  whileThinking?.()
  return { take: true, why: (setup as { setup: { found: string } }).setup.found }
}

type Over = Partial<{ markets: Sym[]; only: boolean; stopPct: number; maxPerDay: number; leverage: number; cooldownMin: number; own: object }>
const strategyOf = (o: Over = {}) => ({
  markets: (o.markets ?? ['SOL']).map(s => ({ id: `pac-${s}`, symbol: s, maxLeverage: PAIRS[s].max })),
  ...(o.only ? { only: true } : {}),
  sides: ['long'],
  withTrendOnly: true,
  entry: 'trend',
  maxMove1h: 0.03,
  leverage: o.leverage ?? 3,
  marginPct: 0.1,
  stopPct: o.stopPct ?? 0.015,
  targetPct: 0.03,
  cooldownMin: o.cooldownMin ?? 15,
  maxPerDay: o.maxPerDay ?? 6,
  ...(o.own ? { own: o.own } : {}),
  rules: [],
})

/** A new trader: signed in, trading approved with a throwaway key, a strategy (or none), and 5% of $10 a trade at most. */
async function trader(o: Over | null = {}) {
  const k = nacl.sign.keyPair()
  const wallet = bs58.encode(k.publicKey)
  ensureUser(wallet)
  const p = real.prepareBind(wallet, { declared: true })
  await real.completeBind(wallet, bs58.encode(nacl.sign.detached(new TextEncoder().encode(p.message), k.secretKey)), p.timestamp, p.expiryWindow, { declared: true })
  if (o) db().prepare("INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, 'trading', ?, 5, 1, ?) ON CONFLICT(wallet) DO UPDATE SET status = 'trading', learned = excluded.learned").run(wallet, JSON.stringify({ trades: 6, needed: 0, strategy: strategyOf(o) }), nowSec())
  real.setMyLimits(wallet, { riskPct: 0.05 })
  positions = []
  openOrders = []
  real.forgetReads(wallet)
  return wallet
}
/** Its open trade closes at `pnl`, as Pacifica's history would say it (lib/live/closes.ts records it), `ago` seconds back. */
function closes(wallet: string, pnl: number, ago = 3_600) {
  const r = db().prepare("SELECT id, symbol FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NULL AND state = 'sent' ORDER BY id DESC LIMIT 1").get(wallet) as { id: number; symbol: string }
  db().prepare("UPDATE live_orders SET closed_at = ?, exit = 1, pnl = ?, close_reason = ?, at = at - ? WHERE id = ?").run(nowSec() - ago, pnl, pnl < 0 ? 'stop' : 'target', ago + 600, r.id)
  positions = positions.filter(p => p.symbol !== r.symbol)
  openOrders = openOrders.filter(p => p.symbol !== r.symbol)
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
  real.forgetReads(wallet)
}
/** Trades it already made in this test, closed: `pnls` in order. */
function already(wallet: string, pnls: number[]) {
  const id = runningTest(wallet)!.id
  for (const pnl of pnls)
    db()
      .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, state, order_id, test_id, at, closed_at, exit, pnl, close_reason) VALUES (?, 'agent', 'SOL', 'long', '0.15', 10.6, 3, 'sent', ?, ?, ?, ?, 1, ?, ?)")
      .run(wallet, 1 + Math.floor(Math.random() * 1e9), id, nowSec() - 2 * 86_400, nowSec() - 2 * 86_400 + 600, pnl, pnl < 0 ? 'stop' : 'target')
}
const agentSteps = (wallet: string) => stepsOf(wallet, { account: 'real' }).map(s => s.text)

test('the rules on their own: ten trades, a week, −$2, one at a time', () => {
  const base = { id: 1, startedAt: 0, until: TEST_DAYS * 86_400, endedAt: null, end: null, trades: 3, open: 0, closed: 3, wins: 1, pnl: -0.31 }
  assert.equal(testOver(base, 100), null)
  assert.equal(testMayOpen(base, 100), true)
  assert.equal(testMayOpen({ ...base, trades: 4, open: 1 }, 100), false, 'one at a time')
  assert.equal(testOver({ ...base, trades: 10, open: 1, closed: 9 }, 100), null, 'its last trade is still open')
  assert.equal(testMayOpen({ ...base, trades: 10, closed: 10 }, 100), false)
  assert.equal(testOver({ ...base, trades: 10, closed: 10 }, 100), 'trades')
  assert.equal(testOver(base, base.until), 'days')
  assert.equal(testMayOpen(base, base.until), false)
  assert.equal(testOver({ ...base, pnl: -2 }, 100), 'loss')
  assert.equal(testMayOpen({ ...base, pnl: -2 }, 100), false)
  assert.equal(testPastLoss({ pnl: -1.8 }, 0.2), false, 'down to −$2 exactly still fits')
  assert.equal(testPastLoss({ pnl: -1.8 }, 0.21), true)
  assert.equal(testScore(base), '3 trades, 1 won, −$0.31')
  assert.equal(testScore({ trades: 0, open: 0, closed: 0, wins: 0, pnl: 0 }), 'no trades')
  assert.equal(testScore({ trades: 1, open: 1, closed: 0, wins: 0, pnl: 0 }), '1 trade, still open')
  assert.equal(testEndWords({ ...base, endedAt: 5, end: 'you', trades: 4, open: 1 }), 'You stopped my live test: 4 trades, 1 won, −$0.31, 1 still open. What’s open keeps its stop and take profit.')
})

test('starting one needs what its first order would, and says what is missing', async () => {
  const guest = 'guest_0123456789abcdef'
  await assert.rejects(real.startTest(guest), /Connect your Solana wallet/)
  const wallet = await trader(null)
  await assert.rejects(real.startTest(wallet), /has no strategy yet\. Give it one in your own words, or make five trades/)
  const none = bs58.encode(nacl.sign.keyPair().publicKey)
  ensureUser(none)
  await assert.rejects(real.startTest(none), /Approve trading first/)

  // Too little USDC for the smallest order at 1×, a stop that loses more than a trade may, and a day stop too close.
  equity = 9
  await assert.rejects(real.startTest(await trader({ leverage: 1 })), /isn’t enough free USDC/)
  equity = 10
  const two = await trader({ stopPct: 0.03 })
  real.setMyLimits(two, { riskPct: 0.02 })
  await assert.rejects(real.startTest(two), /smallest SOL order could lose \$0\.\d\d at my 3% stop, more than your \$0\.20 a trade/)
  const tight = await trader({ stopPct: 0.03 })
  real.setMyLimits(tight, { dailyPct: 0.02 })
  await assert.rejects(real.startTest(tight), /One trade could lose \$0\.\d\d at its stop, more than your day stop of −\$0\.20/)
  equity = 0
  await assert.rejects(real.startTest(await trader()), /Add USDC to your account first/)
  equity = 10
  assert.equal(orders().length, 0)
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM live_tests').get() as { n: number }).n, 0)
})

test('open to a few wallets only: the others aren’t offered one and can’t start one, and one already running goes on', async () => {
  const [mine, other] = [await trader({ cooldownMin: 0 }), await trader({ cooldownMin: 0 })]
  const before = await real.startTest(other)
  process.env.LIVE_TEST_WALLETS = `${bs58.encode(nacl.sign.keyPair().publicKey)}, ${mine}`
  try {
    assert.equal((await real.realView(mine)).mayTest, true)
    assert.equal((await real.startTest(mine)).endedAt, null)
    assert.equal((await real.realView(other)).mayTest, false)
    assert.equal((await real.startTest(other)).id, before.id, 'the one it has goes on')
    real.stopTest(other)
    for (const go of [real.startTest, real.testPlan]) await assert.rejects(go(other), /Live tests aren’t open to everyone yet/)
  } finally {
    delete process.env.LIVE_TEST_WALLETS
    for (const w of [mine, other]) real.stopTest(w)
  }
  assert.equal((await real.realView(other)).mayTest, true)
  assert.equal(orders().length, 0)
})

test('it trades the smallest order there is, one at a time, on any pair, and unlocks nothing', async () => {
  const wallet = await trader({ cooldownMin: 0 })
  // Before you start one, nothing: it isn't unlocked.
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  const started = await real.startTest(wallet)
  assert.equal((await real.startTest(wallet)).id, started.id, 'a second tap is the same test')
  assert.equal(orders().length, 0, 'starting sends nothing')
  let v = await real.realView(wallet)
  assert.deepEqual([v.agentMode, v.test?.endedAt, v.test?.trades], ['off', null, 0])
  assert.equal((db().prepare('SELECT unlocked_at FROM live_accounts WHERE wallet = ?').get(wallet) as { unlocked_at: number | null }).unlocked_at, null)

  assert.deepEqual(await real.liveTick(), { placed: 1, proposed: 0 })
  assert.equal(orders().length, 1)
  const o = orders()[0].body
  const symbol = o.symbol as Sym
  // The $10 minimum with 0.3% to spare, up to the next lot.
  const smallest = (b: Record<string, unknown>) => {
    const p = PAIRS[b.symbol as Sym]
    const notional = Number(b.amount) * p.mark
    assert.ok(notional >= 10.03 && notional < 10.03 + Number(p.lot) * p.mark, `the smallest ${b.symbol} order, was $${notional.toFixed(2)}`)
  }
  smallest(o)
  assert.ok((o.stop_loss as { stop_price: string }).stop_price && (o.take_profit as { stop_price: string }).stop_price, 'with its stop and take profit')
  v = await real.realView(wallet)
  assert.deepEqual([v.test?.trades, v.test?.open, v.agentMode], [1, 1, 'off'])
  assert.ok(agentSteps(wallet).some(t => t.startsWith(`I placed my ${symbol} long`) && t.endsWith('Live test: trade 1 of 10.')))

  // The other pairs have a setup too: it waits for this one to close, whatever they show.
  const before = asked
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.equal(asked, before, 'and Claude is asked nothing')

  // Closed in profit: the next look opens one more, also the smallest, and over a few looks it isn't always one pair.
  const seen = new Set<string>([symbol])
  for (let i = 0; i < 3; i++) {
    closes(wallet, 0.2)
    // Each look a minute on, so it starts one pair further on.
    const real0 = Date.now
    Date.now = () => real0() + (i + 1) * 60_000
    try {
      assert.deepEqual(await real.liveTick(), { placed: 1, proposed: 0 })
    } finally {
      Date.now = real0
    }
    const last = orders().at(-1)!.body
    smallest(last)
    seen.add(last.symbol as string)
  }
  assert.ok(seen.size >= 2, `more than one pair, was ${[...seen]}`)
  assert.ok(!seen.has('XAU'))
  assert.equal(runningTest(wallet)?.trades, 4)
  real.stopTest(wallet)
})

test('with a stop by the chart its plan says the most one trade may lose, and its order has the chart’s', async () => {
  const swing = { stop: { long: { of: 'lowest', tf: '1h', n: 10 }, pad: 0.1, r: 2 } }
  // The furthest it goes would lose more than your limit lets a trade lose: then the limit is the most.
  const wallet = await trader({ stopPct: 0.08, own: swing, cooldownMin: 0 })
  const far = await real.testPlan(wallet)
  assert.deepEqual([far.upTo, far.worstUsd], [true, 0.5])
  const near = await real.testPlan(await trader({ stopPct: 0.02, own: swing }))
  assert.ok(near.worstUsd > 0.25 && near.worstUsd < 0.32, `${near.worstUsd}`)
  const plain = await real.testPlan(await trader({ stopPct: 0.02 }))
  assert.deepEqual([plain.upTo, plain.worstUsd], [undefined, near.worstUsd], 'in percent it is that one')
  await trader({ stopPct: 0.08, own: swing, cooldownMin: 0 })
  positions = []
  await real.startTest(wallet)
  const n = orders().length
  assert.equal((await real.liveTick()).placed, 1)
  const o = orders().slice(n)[0].body as { symbol: Sym; stop_loss: { stop_price: string } }
  const H1 = 3_600_000
  const rows = candles[o.symbol]
  const hour = Math.floor(rows.at(-1)!.t / H1) * H1
  const its = Math.min(...rows.filter(c => c.t >= hour - 10 * H1 && c.t < hour).map(c => c.l)) * 0.999
  assert.ok(Math.abs(Number(o.stop_loss.stop_price) - its) <= Number(PAIRS[o.symbol].tick) + 1e-9, `${o.stop_loss.stop_price} is not ${its}`)
  closes(wallet, 0.1)
  real.stopTest(wallet)
})

test('a strategy kept to a pair you named stays on it', async () => {
  const wallet = await trader({ markets: ['HYPE'], only: true, cooldownMin: 0 })
  await real.startTest(wallet)
  const n = orders().length
  for (let i = 0; i < 3; i++) {
    assert.equal((await real.liveTick()).placed, 1)
    closes(wallet, 0.1)
  }
  assert.deepEqual(orders().slice(n).map(o => o.body.symbol), ['HYPE', 'HYPE', 'HYPE'])
  real.stopTest(wallet)
})

test('a pair CoinGecko has no price for is practice only: said once, and Claude is asked nothing', async () => {
  await assert.rejects(real.startTest(await trader({ markets: ['XAU'], only: true })), /I check every real order against CoinGecko’s price, and it has none for XAU\. So I can practise there, and a live test needs another pair\./)
  // Gold is what you trade, and it isn't kept to it: the test goes to the busiest pairs instead.
  const wallet = await trader({ markets: ['XAU'], cooldownMin: 0 })
  assert.equal((await real.testPlan(wallet)).symbol, 'SOL')
  await real.startTest(wallet)
  const [n, before] = [orders().length, asked]
  const real0 = Date.now
  // Each minute it begins with another pair, so these are four minutes in a row: from the start of one, or a full minute passing in between would leave a pair out.
  const start = Math.ceil(real0() / 60_000) * 60_000 - real0()
  try {
    for (let i = 0; i < 4; i++) {
      Date.now = () => real0() + start + i * 60_000
      assert.equal((await real.liveTick()).placed, 1)
      closes(wallet, 0.1)
    }
  } finally {
    Date.now = real0
  }
  assert.ok(orders().slice(n).every(o => o.body.symbol !== 'XAU'), orders().slice(n).map(o => o.body.symbol).join())
  assert.equal(asked - before, 4, 'one question for each trade it made, none about gold')
  assert.equal(agentSteps(wallet).filter(t => t.startsWith('I passed on XAU: CoinGecko has no price for it')).length, 1)
  real.stopTest(wallet)
})

test('it ends at ten trades, after a week, and before another trade could take it past −$2; then nothing more is sent', async () => {
  const cases: { name: string; end: string; set: (w: string) => void; words: RegExp }[] = [
    { name: 'ten trades', end: 'trades', set: w => already(w, [0.2, -0.1, -0.1, 0.2, -0.1, -0.1, 0.2, -0.1, -0.1, -0.1]), words: /^My live test is over: 10 trades, 3 won, −\$0\.10\.$/ },
    { name: 'a week', end: 'days', set: w => db().prepare('UPDATE live_tests SET until = ? WHERE wallet = ?').run(nowSec() - 1, w), words: /^My live test is over after 7 days: no trades\.$/ },
    { name: 'down $2', end: 'loss', set: w => already(w, [-1, -1]), words: /another trade could take it past −\$2\. It made 2 trades, 0 won, −\$2\.00\.$/ },
    { name: 'one more could pass −$2', end: 'loss', set: w => already(w, [-0.95, -0.95]), words: /It made 2 trades, 0 won, −\$1\.90\.$/ },
  ]
  for (const c of cases) {
    const wallet = await trader({ cooldownMin: 0 })
    push.subscribe(wallet, { endpoint: `https://fcm.googleapis.com/fcm/send/${wallet.slice(0, 12)}`, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } })
    await real.startTest(wallet)
    c.set(wallet)
    const n = [orders().length, asked]
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 }, c.name)
    assert.deepEqual([orders().length, asked], n, `${c.name}: nothing sent, and Claude asked nothing`)
    assert.equal(lastTest(wallet)?.end, c.end, c.name)
    assert.match(agentSteps(wallet)[0], c.words, c.name)
    assert.equal((db().prepare("SELECT COUNT(*) AS n FROM push_outbox WHERE wallet = ? AND key LIKE 'test:%'").get(wallet) as { n: number }).n, 1, `${c.name}: you hear about it once`)
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    // Another one is a new test of its own, from nothing.
    const again = await real.startTest(wallet)
    assert.deepEqual([again.trades, again.pnl, again.endedAt], [0, 0, null])
    real.stopTest(wallet)
  }
})

test('you stop it, take the key back, unlock it, or give it another strategy: it ends, and what is open keeps its stop', async () => {
  const wallet = await trader({ cooldownMin: 0 })
  await real.startTest(wallet)
  assert.equal((await real.liveTick()).placed, 1)
  const n = sent.length
  const stopped = real.stopTest(wallet)!
  assert.deepEqual([stopped.end, stopped.trades, stopped.open], ['you', 1, 1])
  assert.equal(sent.length, n, 'stopping it closes nothing and sends nothing')
  assert.match(agentSteps(wallet)[0], /^You stopped my live test: 1 trade, still open\. What’s open keeps its stop and take profit\.$/)
  closes(wallet, 0.1)
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })

  // Off means off, from anywhere.
  await real.startTest(wallet)
  real.setAgentMode(wallet, 'off')
  assert.equal(runningTest(wallet), null)

  // The key taken back: nothing can be sent, and the test is over.
  await real.startTest(wallet)
  real.takeKeyBack(wallet)
  assert.equal(lastTest(wallet)?.end, 'key')
  await assert.rejects(real.startTest(wallet), /Approve trading first/)

  // Another strategy: the test was of the last one.
  const other = await trader()
  await real.startTest(other)
  const { saveDraft } = await import('../lib/agent/taught')
  const { giveStrategy } = await import('../lib/agent/teach')
  const draft = saveDraft(other, 'buy breakouts', { strategy: { ...strategyOf(), by: 'you' } as never, rules: [], leftOut: [] })
  giveStrategy(other, draft.id)
  assert.equal(lastTest(other)?.end, 'strategy')
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })

  // Ready, and you unlock it: past a live test. It can't start one then.
  const ready = await trader()
  await real.startTest(ready)
  assert.throws(() => real.setAgentMode(ready, 'auto'), /practising your strategy/)
  assert.ok(runningTest(ready), 'an unlock that is refused ends nothing')
  const t = nowSec() - 20_000
  for (let i = 0; i < 10; i++)
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
         VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 25, 75, 1, 70, 49, 68.6, 72.8, 0.03, 0, ?, 'closed', ?, ?, 72.8, 0.03, 2.94, 'target', 72.8, 70, '{}')`,
      )
      .run(ready, t + i * 100, t + i * 100, t + i * 100 + 50)
  savePast(ready, { days: 30, trades: 8, wins: 5, pnl: 2.4, worstDay: -1.59, markets: ['SOL'], from: 0, to: 0, list: [], open: 0, marginUsd: 25, leverage: 3, curve: [0, 2.4] })
  real.setAgentMode(ready, 'ask')
  assert.equal(lastTest(ready)?.end, 'unlocked')
  await assert.rejects(real.startTest(ready), /trades your balance already/)
  real.setAgentMode(ready, 'off')
})

test('stopped while Claude is still thinking: the order it was about to send isn’t sent', async () => {
  const wallet = await trader()
  await real.startTest(wallet)
  const n = sent.length
  whileThinking = () => real.stopTest(wallet)
  try {
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  } finally {
    whileThinking = null
  }
  assert.equal(sent.length, n, 'no order and no leverage set')
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM live_orders WHERE wallet = ?').get(wallet) as { n: number }).n, 0)
})

test('a trade of its own is written down as a loss while Claude is still thinking: the next one waits, as its rules say', async () => {
  const wallet = await trader()
  await real.startTest(wallet)
  const n = sent.length
  // On whatever pair it's asked about first.
  whileThinking = () =>
    runningTest(wallet)!.trades === 0 &&
    void db()
      .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, state, order_id, test_id, at, closed_at, exit, pnl, close_reason) VALUES (?, 'agent', 'ETH', 'long', '0.01', 10, 3, 'sent', 4242, ?, ?, ?, 1, -0.2, 'stop')")
      .run(wallet, runningTest(wallet)!.id, nowSec() - 900, nowSec() - 5)
  try {
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  } finally {
    whileThinking = null
  }
  assert.equal(sent.length, n, 'no order and no leverage set')
  assert.deepEqual(db().prepare('SELECT symbol FROM live_orders WHERE wallet = ?').all(wallet), [{ symbol: 'ETH' }])
  assert.ok(agentSteps(wallet).includes('I passed on SOL: my last trade has just closed at a loss, so I wait as my rules say. Nothing was sent.'), agentSteps(wallet).join(' | '))
  real.stopTest(wallet)
})

test('stopped, or its key taken back, in the last moment before the order goes: it doesn’t go', async () => {
  for (const [end, words] of [
    [(w: string) => void real.stopTest(w), 'My live test was stopped, so nothing was sent.'],
    [(w: string) => void real.takeKeyBack(w), 'Your trading key was taken back, so nothing was sent.'],
  ] as const) {
    const wallet = await trader()
    await real.startTest(wallet)
    const n = orders().length
    whileSettingLeverage = () => end(wallet)
    try {
      assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    } finally {
      whileSettingLeverage = null
    }
    assert.equal(orders().length, n, words)
    assert.deepEqual(db().prepare('SELECT state, error, order_id FROM live_orders WHERE wallet = ?').all(wallet), [{ state: 'failed', error: words, order_id: null }])
    assert.equal(lastTest(wallet)?.trades, 0, 'an order that never went isn’t one of its trades')
  }
})

test('a position you open on its market in the last moment before the order goes stays yours alone: it doesn’t go', async () => {
  const wallet = await trader({ only: true })
  await real.startTest(wallet)
  const n = orders().length
  whileSettingLeverage = () => {
    positions = [{ symbol: 'SOL', side: 'bid', amount: '1.5', entry_price: '70.84', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }]
  }
  try {
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  } finally {
    whileSettingLeverage = null
    positions = []
  }
  assert.equal(orders().length, n)
  assert.deepEqual(db().prepare('SELECT state, error FROM live_orders WHERE wallet = ?').all(wallet), [{ state: 'failed', error: 'A SOL position opened just before my order went, so nothing was sent.' }])
  real.stopTest(wallet)
})

test('one trade at a time holds across tests: stopped with a trade open, the next one waits for it to close', async () => {
  const wallet = await trader({ cooldownMin: 0 })
  await real.startTest(wallet)
  assert.equal((await real.liveTick()).placed, 1)
  const symbol = orders().at(-1)!.body.symbol
  real.stopTest(wallet)
  await assert.rejects(real.testPlan(wallet), new RegExp(`Your agent’s ${symbol} long is still open\\. Start a live test once it closes\\.`))
  await assert.rejects(real.startTest(wallet), /is still open/)
  // An order the exchange never confirmed counts as open until it's found, or known not to have gone through.
  db().prepare("UPDATE live_orders SET state = 'unknown', order_id = NULL WHERE wallet = ?").run(wallet)
  await assert.rejects(real.startTest(wallet), /order is still being confirmed\. Try again in a few minutes\./)
  db().prepare("UPDATE live_orders SET state = 'failed' WHERE wallet = ?").run(wallet)
  positions = []
  openOrders = []
  real.forgetReads(wallet)
  // A test whose trade is on its way or unconfirmed opens nothing beside it, and Claude is asked nothing.
  const { id } = await real.startTest(wallet)
  db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, state, test_id, at) VALUES (?, 'agent', 'HYPE', 'long', '0.34', 10.2, 3, 'unknown', ?, ?)").run(wallet, id, nowSec() - 30)
  const [n, before] = [orders().length, asked]
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.deepEqual([orders().length, asked], [n, before])
  assert.equal(runningTest(wallet)?.open, 1)
  real.stopTest(wallet)
})

test('it trades the rules it was started with: a change waits for its practice to hold up, a safer one joins at once', async () => {
  const wallet = await trader({ cooldownMin: 0 })
  await real.startTest(wallet)
  const rules = (o: Record<string, unknown>) => db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ trades: 6, needed: 0, strategy: { ...strategyOf({ cooldownMin: 0 }), ...o } }), wallet)
  // An edit, mid-test: short only now. In an uptrend that finds nothing, and the rules it started with still do.
  rules({ sides: ['short'] })
  assert.equal((await real.liveTick()).placed, 1)
  assert.equal(orders().at(-1)!.body.side, 'bid', 'still the long it was started with')
  assert.ok(agentSteps(wallet).some(t => t.startsWith('My rules changed (short only). My real trades keep long only until the new rules hold up in 5 practice trades')), agentSteps(wallet).join(' | '))
  assert.deepEqual((await real.realView(wallet)).waiting, { changes: ['short only'], kept: ['long only'], n: 0, need: 5, pnl: 0 })
  closes(wallet, 0.1)
  // A closer stop only makes it safer: its next trade has it.
  rules({ stopPct: 0.01 })
  assert.equal((await real.liveTick()).placed, 1)
  const o = orders().at(-1)!.body
  const stop = Number((o.stop_loss as { stop_price: string }).stop_price)
  assert.ok(Math.abs(1 - stop / PAIRS[o.symbol as Sym].mark - 0.01) < 0.001, `a 1% stop, was ${stop}`)
  assert.equal((await real.realView(wallet)).waiting, null)
  real.stopTest(wallet)
  // Over: nothing waits any more, and the next test starts from the rules as they are then.
  closes(wallet, 0.1)
  rules({ sides: ['short'] })
  assert.equal((await real.realView(wallet)).waiting, null)
  await real.startTest(wallet)
  assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
  assert.equal((await real.realView(wallet)).waiting, null)
  real.stopTest(wallet)
})

test('while it can’t trade, its panel says why, and Claude is asked nothing', async () => {
  const note = (w: string) => lastTest(w)?.note ?? null
  const quiet = async (w: string) => {
    const [n, before] = [orders().length, asked]
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.deepEqual([orders().length, asked], [n, before])
    return note(w)
  }
  // After a loss, its wait, and until when.
  const waits = await trader({ cooldownMin: 60 })
  await real.startTest(waits)
  assert.equal(note(waits), null)
  already(waits, [-0.18])
  db().prepare('UPDATE live_orders SET closed_at = ? WHERE wallet = ?').run(nowSec() - 600, waits)
  assert.match((await quiet(waits))!.text, /^Its last trade lost \$0\.18, so it waits 60 minutes: until \d\d:\d\d UTC\.$/)
  // The wait over: it trades, and says nothing any more.
  db().prepare('UPDATE live_orders SET closed_at = ? WHERE wallet = ?').run(nowSec() - 4_000, waits)
  assert.equal((await real.liveTick()).placed, 1)
  assert.equal((await quiet(waits)), null)
  real.stopTest(waits)

  // Its trades for the day made.
  const day = await trader({ cooldownMin: 0, maxPerDay: 1 })
  await real.startTest(day)
  assert.equal((await real.liveTick()).placed, 1)
  const at = db().prepare('SELECT at FROM live_orders WHERE wallet = ?').get(day) as { at: number }
  closes(day, 0.1)
  db().prepare('UPDATE live_orders SET at = ? WHERE wallet = ?').run(at.at, day)
  assert.deepEqual(await quiet(day), { text: 'Its one trade for today is done. It looks again at 00:00 UTC.' })
  real.stopTest(day)

  // A limit you lowered since: the smallest order there is loses more than it lets a trade lose.
  const limit = await trader()
  await real.startTest(limit)
  real.setMyLimits(limit, { riskPct: 0.01 })
  const why = (await quiet(limit))!
  assert.equal(why.limits, true)
  assert.match(why.text, /^The smallest (SOL|HYPE|BTC) order could lose \$0\.\d\d at its 1\.5% stop, more than your \$0\.10 a trade\. It waits until one fits\.$/)
  // A note is of the last few minutes, never of a look long ago; and a test that's over has none.
  db().prepare('UPDATE live_tests SET note_at = ? WHERE wallet = ?').run(nowSec() - 600, limit)
  assert.equal(note(limit), null)
  assert.ok(await quiet(limit))
  real.stopTest(limit)
  assert.equal(note(limit), null)
})

test('a look that breaks off, or Claude not answering, is on its panel too: a test never looks alive while it can’t trade', async () => {
  const note = (w: string) => lastTest(w)?.note?.text ?? null
  const wallet = await trader()
  await real.startTest(wallet)
  const [n, quiet, says] = [orders().length, console.error, verdictDeps.callTrade]
  console.error = () => {}
  try {
    down = true
    assert.equal((await real.liveTick()).placed, 0)
    assert.equal(note(wallet), 'Its last look didn’t finish. It looks again in a minute.')
    down = false
    let silent = 0
    verdictDeps.callTrade = async () => {
      silent++
      throw new Error('no answer')
    }
    assert.equal((await real.liveTick()).placed, 0)
    assert.equal(note(wallet), 'Claude didn’t answer, so it placed nothing. It asks again in a minute.')
    assert.equal(silent, 2, 'two questions unanswered, and the other pairs wait for the next look')
    process.env.CLAUDE_DAILY_CALLS = '0'
    assert.equal((await real.liveTick()).placed, 0)
    assert.equal(note(wallet), 'Today’s share of Claude for live tests is used up. It trades again at 00:00 UTC.')
  } finally {
    down = false
    delete process.env.CLAUDE_DAILY_CALLS
    verdictDeps.callTrade = says
    console.error = quiet
  }
  assert.equal(orders().length, n)
  assert.equal((await real.liveTick()).placed, 1, 'the next look trades')
  assert.equal(note(wallet), null)
  real.stopTest(wallet)
})

test('a busy exchange: its order waits for room and is never sent into a spent window; one turned away waits two minutes', async () => {
  const wallet = await trader({ markets: ['HYPE'], only: true })
  await real.startTest(wallet)
  const [n, placed, before] = [sent.length, orders().length, asked]
  const note = (w: string) => lastTest(w)?.note?.text ?? null
  const failed = (w: string) => db().prepare('SELECT id, symbol, error FROM live_orders WHERE wallet = ? AND error IS NOT NULL').all(w) as { id: number; symbol: string; error: string }[]
  const BUSY = 'The exchange was busy, so it placed nothing. It looks again in a minute.'
  try {
    // 14 credits, and no more in the next window: too few to read today's result by, so Claude isn't even asked.
    credits = () => ({ left: 14, next: 1 })
    assert.equal((await real.liveTick()).placed, 0)
    assert.deepEqual([sent.length, failed(wallet).length, asked - before], [n, 0, 0])
    assert.match(note(wallet) ?? '', /^It couldn’t read today’s result, so it can’t check its day stop\. It waits until it can\.$/)
    // Spent by others while Claude was thinking: its order would leave too little for yours.
    resetBudget()
    real.forgetReads(wallet)
    credits = () => ({ left: asked > before ? 14 : 90, next: 1 })
    assert.equal((await real.liveTick()).placed, 0)
    assert.deepEqual([sent.length, failed(wallet).length, asked - before], [n, 0, 1], 'nothing sent, nothing recorded')
    assert.equal(note(wallet), BUSY)
    assert.ok(agentSteps(wallet).some(t => t === 'I passed on HYPE: the exchange is busy right now. Nothing was sent; it looks again in a minute.'), agentSteps(wallet).join(' | '))

    // Room again, and Claude's yes still stands. This time the leverage is turned away: no order goes after it.
    resetBudget()
    credits = () => ({ left: 90, next: 50 })
    turnsAway = true
    assert.equal((await real.liveTick()).placed, 0)
    turnsAway = false
    assert.deepEqual([sent.length - n, orders().length - placed, asked - before], [1, 0, 1], 'only the leverage was asked for')
    assert.equal(note(wallet), BUSY)
    assert.deepEqual(failed(wallet).map(x => x.error), ['Couldn’t set 3× on HYPE: the exchange was busy for a moment.'])
    resetBudget()
    assert.equal((await real.liveTick()).placed, 0, 'it leaves that market alone for two minutes')
    db().prepare('UPDATE live_orders SET at = at - 130 WHERE id = ?').run(failed(wallet)[0].id)
    assert.equal((await real.liveTick()).placed, 1)
    assert.equal(note(wallet), null)
    real.stopTest(wallet)

    // On any pair, a look that's turned away once ends there: the rest wouldn't get through either. The next takes another.
    const any = await trader()
    await real.startTest(any)
    const [sent0, asked0] = [sent.length, asked]
    turnsAway = true
    assert.equal((await real.liveTick()).placed, 0)
    turnsAway = false
    assert.deepEqual([sent.length - sent0, asked - asked0, failed(any).length], [1, 1, 1])
    resetBudget()
    assert.equal((await real.liveTick()).placed, 1)
    assert.notEqual(orders().at(-1)!.body.symbol, failed(any)[0].symbol)
    real.stopTest(any)

    // Your own tap goes at once, as the app sends it, and hears how long the wait is; the record keeps only what happened.
    const you = await trader()
    credits = () => ({ left: 0, next: 23 })
    turnsAway = true
    await assert.rejects(withPriority('user', () => real.placeOrder(you, 'you', { symbol: 'SOL', side: 'long', marginUsd: 5, leverage: 3, stopPct: 0.015 })), /^Error: Couldn’t set 3× on SOL: the exchange was busy for a moment\. Try again in \d\d seconds\.$/)
    assert.deepEqual(failed(you).map(x => x.error), ['Couldn’t set 3× on SOL: the exchange was busy for a moment.'])
  } finally {
    turnsAway = false
    credits = null
    resetBudget()
  }
})

test('an order the exchange never answered is one of its trades for the day from that moment, not only from its next look', async () => {
  const wallet = await trader({ markets: ['SOL', 'HYPE'], only: true, maxPerDay: 1 })
  db().prepare("UPDATE live_accounts SET status = 'auto', unlocked_at = ? WHERE wallet = ?").run(nowSec() - 60, wallet)
  const n = orders().length
  const states = () => (db().prepare('SELECT symbol, state FROM live_orders WHERE wallet = ? ORDER BY id').all(wallet) as { symbol: string; state: string }[]).map(x => `${x.symbol} ${x.state}`)
  try {
    silentOnce = true
    assert.equal((await real.liveTick()).placed, 0)
    assert.deepEqual([orders().length - n, states()], [1, ['SOL unknown']], 'the second market is left alone')
    // Known not to have gone through: the day has room again, and the other market may have it.
    db().prepare("UPDATE live_orders SET state = 'failed' WHERE wallet = ?").run(wallet)
    real.forgetReads(wallet)
    assert.equal((await real.liveTick()).placed, 1)
    assert.deepEqual(states(), ['SOL failed', 'HYPE sent'])
  } finally {
    silentOnce = false
    db().prepare("UPDATE live_accounts SET status = 'off', unlocked_at = NULL WHERE wallet = ?").run(wallet)
  }
})

test('its stop fills the moment it opens: nothing is closed for it, and nothing says it had no stop', async () => {
  const wallet = await trader()
  await real.startTest(wallet)
  const n = sent.length
  stopFillsAtOnce = true
  try {
    assert.equal((await real.liveTick()).placed, 1)
  } finally {
    stopFillsAtOnce = false
  }
  assert.equal(sent.slice(n).filter(x => x.body.reduce_only).length, 0)
  assert.ok(!agentSteps(wallet).some(t => /no stop/.test(t)), agentSteps(wallet).join(' | '))
  assert.equal(runningTest(wallet)?.open, 1, 'its end is read on the next look')
  real.stopTest(wallet)
})

test('what your agent closes is only its own: never your position, and never more of one than it opened', async () => {
  const wallet = await trader()
  const its = { symbol: 'SOL', side: 'long' as const, amount: '0.15', at: nowSec() - 3_600 }
  const position = (o: Record<string, unknown>) => ({ symbol: 'SOL', side: 'bid', amount: '1.5', entry_price: '70.84', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now(), ...o })
  const n = sent.length
  for (const yours of [position({}), position({ side: 'ask', created_at: its.at * 1000 }), position({ symbol: 'HYPE', created_at: its.at * 1000 })]) {
    positions = [yours]
    await assert.rejects(real.closePosition(wallet, 'SOL', 'agent', its), /no open SOL position/)
  }
  await assert.rejects(real.closePosition(wallet, 'SOL', 'agent'), /closes only a trade it opened/)
  assert.equal(sent.length, n)
  // You added to it: its own part is what closes, and yours stays.
  positions = [position({ created_at: its.at * 1000 + 400 })]
  await real.closePosition(wallet, 'SOL', 'agent', its)
  const close = sent.at(-1)!.body
  assert.deepEqual([close.side, close.amount, close.reduce_only], ['ask', '0.15', true])
  positions = []
})

test('the one order path holds it to its rules, whoever calls it', async () => {
  const wallet = await trader()
  const order = { symbol: 'SOL', side: 'long' as const, marginUsd: 25, leverage: 3, stopPct: 0.015, targetPct: 0.03, why: 'x', by: 'claude' as const }
  const n = sent.length
  // No test, no unlock: nothing, with a test's id that isn't running or without one.
  await assert.rejects(real.placeOrder(wallet, 'agent', { ...order, marginUsd: 3.6 }), /isn’t set to trade on its own/)
  await assert.rejects(real.placeOrder(wallet, 'agent', { ...order, testId: 999 }), /no room for it any more/)
  const { id } = await real.startTest(wallet)
  // Someone else's test never lets this account trade.
  const other = await trader()
  await assert.rejects(real.placeOrder(other, 'agent', { ...order, testId: id }), /no room for it any more/)
  assert.equal(sent.slice(n).filter(x => /orders|leverage/.test(x.url)).length, 0)
  // Asked for $25 a trade: the smallest is what goes.
  await real.placeOrder(wallet, 'agent', { ...order, testId: id })
  assert.equal(orders().at(-1)!.body.amount, '0.15')
  // A second one while it's open, on another market: refused before anything is sent.
  const m = sent.length
  await assert.rejects(real.placeOrder(wallet, 'agent', { ...order, symbol: 'HYPE', testId: id }), /no room for it any more/)
  assert.equal(sent.length, m)
  // Your own order carries no test, whatever is passed: it is sized as you asked, inside your limits.
  await assert.rejects(real.placeOrder(wallet, 'you', { ...order, symbol: 'HYPE', testId: id }), /could lose \$1\.\d\d at its stop/)
  real.stopTest(wallet)
})

test('its trades don’t earn it a bigger size, and your day stop ends its day', async () => {
  const wallet = await trader({ cooldownMin: 0, stopPct: 0.02 })
  await real.startTest(wallet)
  already(wallet, [0.3, 0.3, 0.3, 0.3, 0.3])
  // The same five trades in the account's own fills, each opened by one of its orders and closed in profit.
  const { fillsOf } = await import('../lib/live/history')
  const { realTrades } = await import('../lib/live/realtrades')
  fillsOf(wallet)
  const ids = (db().prepare('SELECT order_id FROM live_orders WHERE wallet = ? AND test_id IS NOT NULL ORDER BY id').all(wallet) as { order_id: number }[]).map(r => r.order_id)
  const put = db().prepare("INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, 'SOL', ?, 0.15, ?, 70, 0.004, ?, 'normal', ?)")
  ids.forEach((id, i) => {
    const at = now - 2 * 86_400_000 + i * 3_600_000
    put.run(900_000 + i * 2, wallet, id, 'open_long', 70, 0, at)
    put.run(900_001 + i * 2, wallet, id + 1, 'close_long', 72, 0.3, at + 600_000)
  })
  assert.deepEqual(realTrades(wallet).map(t => [t.who, t.test]), ids.map(() => ['agent', true]))
  forgetEarned(wallet)
  assert.equal(earnedFor(wallet, 0).perTradeUsd, 25)
  // The same record outside a test is what earns the next size.
  db().prepare('UPDATE live_orders SET test_id = NULL WHERE wallet = ?').run(wallet)
  forgetEarned(wallet)
  assert.equal(earnedFor(wallet, 0).perTradeUsd, 50)
  db().prepare('DELETE FROM live_orders WHERE wallet = ?').run(wallet)
  db().prepare('DELETE FROM pac_fills WHERE wallet = ?').run(wallet)
  forgetEarned(wallet)
  // $10 at 5% a day is $0.50: two trades of up to $0.26 at their stops don't both fit once the first has lost.
  assert.equal((await real.liveTick()).placed, 1)
  closes(wallet, -0.3)
  equity = 9.7
  try {
    const [n, before] = [orders().length, asked]
    assert.deepEqual(await real.liveTick(), { placed: 0, proposed: 0 })
    assert.deepEqual([orders().length, asked], [n, before])
    assert.match(runningTest(wallet)?.note?.text ?? '', /^Done for today: another loss could pass its day stop of −\$0\.\d\d\. It looks again at 00:00 UTC\.$/)
  } finally {
    equity = 10
  }
  endTest(wallet, 'you')
})

test('what others see of it: the test and its orders on the public page, the rules but never the words; Ask it knows it too', async () => {
  const { publicAgent, setPublic } = await import('../lib/agent/public')
  const { saveDraft, giveDraft, strategyOf: fromWords } = await import('../lib/agent/taught')
  const { relearn } = await import('../lib/agent/trader')
  const { askRecord, recordAnswer } = await import('../lib/agent/answer')
  const wallet = await trader(null)
  const words = 'Buy breakouts of the day high on any coin, the way uncle Bob showed me, with a 1.5% stop.'
  const all = SYMS.map(x => ({ id: `pac-${x}`, symbol: x, maxLeverage: PAIRS[x].max }))
  const read = { ok: true, ask: '', headline: 'Uncle Bob’s breakouts', pairs: [], sides: ['long'], entry: 'breakout', entryIs: 'what I said', conditions: [], hours: [], days: [], trend: 'not said', numbers: [{ field: 'hours', value: 24 }, { field: 'stopPct', value: 1.5 }], leftOut: [{ what: 'Uncle Bob', why: 'It can’t ask Uncle Bob.' }] }
  giveDraft(wallet, saveDraft(wallet, words, fromWords(read as never, all, all, words)).id)
  relearn(wallet)
  setPublic(wallet, { on: true, name: 'live-test-page' })
  assert.equal(publicAgent('live-test-page')!.test, null, 'none yet, so the page says nothing about one')

  await real.startTest(wallet)
  already(wallet, [0.3, -0.2])
  const page = publicAgent('live-test-page')!
  assert.deepEqual({ ...page.test!, startedAt: 0 }, { running: true, startedAt: 0, trades: 2, open: 0, closed: 2, wins: 1, pnl: 0.1 })
  assert.deepEqual(page.orders.map(o => o.test), [true, true])
  assert.equal(page.agent.mode, 'off', 'a live test unlocks nothing')
  assert.deepEqual([page.agent.by, page.agent.headline], ['you', 'Buy when it closes above its 24-hour high.'])
  // Every rule it trades by, each once, and nothing its trader typed.
  const rules = page.playbook.map(r => r.text)
  assert.ok(rules.includes('Buy when it closes above its 24-hour high.') && rules.includes('Any pair, the busiest first.'), rules.join(' | '))
  assert.equal(rules.filter(x => /stop/i.test(x)).length, 1, rules.join(' | '))
  assert.equal(new Set(rules).size, rules.length)
  assert.ok(!/uncle|bob/i.test(JSON.stringify(page)), 'nothing typed shows')

  const now = askRecord(wallet).yourAgentNow
  assert.deepEqual([now.strategyFrom, now.inMyWords, now.ready], ['my own words', words, false])
  assert.deepEqual(now.liveTest, { running: true, realTrades: 2, of: TEST_TRADES, open: 0, won: 1, pnl: 0.1, endedBecause: null })
  assert.match(recordAnswer(wallet, 'how is the live test going?'), /My live test is on: 2 trades, 1 won, \+\$0\.10, of 10 at most/)

  // Over: the page keeps its result.
  real.stopTest(wallet)
  assert.deepEqual([publicAgent('live-test-page')!.test?.running, publicAgent('live-test-page')!.test?.trades], [false, 2])
  assert.match(recordAnswer(wallet, 'how did the live test go?'), /My last live test made 2 trades, 1 won, \+\$0\.10\./)
})
