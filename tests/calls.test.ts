import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { klineReply, uptrend } from './uptrend'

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
// In a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const candles = uptrend(MARK, now)
/** The price the exchange gives now. */
let price = MARK
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })

/** Pacifica accounts by wallet: an amount of USDC, none ('none'), or Pacifica not answering ('down'). */
const accounts = new Map<string, number | 'none' | 'down'>()
let accountReads = 0
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: String(price), mid: String(price), oracle: String(price), funding: '0.0000125', open_interest: '1', volume_24h: '5000000', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (/\/kline(\/mark)?\?/.test(url)) return reply(klineReply(candles, url))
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
const { pacMarkets, pacPrices } = await import('../lib/markets/pacifica')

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

test('it goes in at the price there is once Claude has said yes, with its stop and target from there, not at the one it asked about', async () => {
  const w = 'CallsLate11111111111111111111111111111111111'
  agent(w, 1000)
  const says = verdictDeps.callTrade
  verdictDeps.callTrade = async (...a) => {
    price = MARK * 1.004
    await new Promise(r => setTimeout(r, 1_050))
    return says(...a)
  }
  try {
    assert.equal(await trader.agentTick(w), 1)
  } finally {
    verdictDeps.callTrade = says
  }
  const [p] = positionsOf(w, 'agent', 'open')
  // Its fill slips by a few hundredths of a percent.
  const off = (a: number, b: number) => Math.abs(a / b - 1)
  assert.ok(off(p.entry, price) < 0.0005 && off(p.entry, MARK) > 0.003, `${p.entry} against ${price}`)
  assert.ok(off(p.stop!, price * 0.98) < 1e-9 && off(p.target!, price * 1.04) < 1e-9)
  price = MARK
  await new Promise(r => setTimeout(r, 1_050))
})

test('after a loss its practice waits as its rules say: after one its way out closed only if that was asked for', async () => {
  /** A practice trade of its own on another pair that lost two minutes ago, closed like this. */
  const lost = (w: string, reason: 'rule' | 'stop') =>
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funded_at, status, opened_at, hi, lo, closed_at, exit, pnl, reason)
         VALUES (?, 'agent', 'pac-ETH', 'ETH', 'major', 'long', 3, 20, 25, 75, 0.025, 3000, 2010, 2950, 3100, 0.03, ?, 'closed', ?, 3000, 2990, ?, 2990, -0.3, ?)`,
      )
      .run(w, nowSec() - 1_800, nowSec() - 1_800, nowSec() - 120, reason)
  const rules = (w: string, o: object) => db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy: { ...strategy, ...o }, needed: 0 }), w)
  const ways: [string, 'rule' | 'stop', object, number][] = [
    ['WaitsRule11111111111111111111111111111111111', 'rule', { own: { leave: { after: 60 } } }, 1],
    ['WaitsStop11111111111111111111111111111111111', 'stop', { own: { leave: { after: 60 } } }, 0],
    ['WaitsAny111111111111111111111111111111111111', 'rule', { own: { leave: { after: 60 } }, anyLoss: true }, 0],
    ['WaitsNone11111111111111111111111111111111111', 'rule', {}, 0],
  ]
  for (const [w, reason, o, takes] of ways) {
    agent(w, 1000)
    rules(w, o)
    lost(w, reason)
    assert.equal(await trader.agentTick(w), takes, `${reason} ${JSON.stringify(o)}`)
  }
})

test('its practice money is never what holds it back: once it’s spent, or its trades outgrow it, there’s enough for the next one', async () => {
  const { balanceOf, coverPractice, takesToOpen } = await import('../lib/practice/book')
  const w = 'CallsSpent1111111111111111111111111111111111'
  agent(w, 1000)
  const has = (n: number) => db().prepare("UPDATE accounts SET balance = ? WHERE wallet = ? AND who = 'agent'").run(n, w)
  has(12)
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  assert.deepEqual([p.margin, p.leverage], [25, 3], 'the size of its real trade')
  assert.ok(Math.abs(balanceOf(w, 'agent') - (1000 - takesToOpen(25, 3))) < 1e-6)
  coverPractice(w, takesToOpen(2400, 3))
  assert.ok(Math.abs(balanceOf(w, 'agent') - 2402.88) < 1e-6)
  coverPractice(w, 500)
  assert.ok(Math.abs(balanceOf(w, 'agent') - 2402.88) < 1e-6, 'what it has stays')
  has(-3)
  coverPractice(w, 20)
  assert.equal(balanceOf(w, 'agent'), 1000)
})

test('a practice trade on a pair the exchange has dropped ends at its last price after a day; one that’s listed waits for a price', async () => {
  const { endIfDelisted } = await import('../lib/practice/delisted')
  const { keptCandles } = await import('../lib/markets/history')
  const { positionById } = await import('../lib/practice/book')
  const w = 'CallsGone11111111111111111111111111111111111'
  agent(w, 1000)
  const t = nowSec()
  const open = (symbol: string, hours: number) =>
    positionById(
      Number(
        db()
          .prepare(
            `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, liquidity, status, opened_at, hi, lo, context)
             VALUES (?, 'agent', ?, ?, 'perp', 'long', 3, 20, 25, 75, 7.5, 10, 6.8, 9, 12, 0.03, 0, ?, NULL, 'open', ?, 10, 10, '{"why":"A level."}')`,
          )
          .run(w, `pac-${symbol}`, symbol, t - hours * 3600, t - 40 * 3600).lastInsertRowid,
      ),
    )!
  keptCandles('GONE')
  const at = Math.floor((Date.now() - 30 * 3_600_000) / 900_000) * 900_000
  for (const [i, c] of [10.1, 10.4].entries()) db().prepare('INSERT INTO pac_m15 (symbol, ts, o, h, l, c, v) VALUES (?, ?, 10, 11, 9.5, ?, 1)').run('GONE', at + i * 900_000, c)
  assert.equal(await endIfDelisted(open('SOL', 30)), null, 'listed: the prices may be out for a while')
  assert.equal(await endIfDelisted(open('GONE', 20)), null, 'not a day yet')
  const p = open('GONE', 26)
  const closed = (await endIfDelisted(p))!
  assert.equal(closed.status, 'closed')
  assert.ok(Math.abs(closed.exit! / 10.4 - 1) < 0.0005, String(closed.exit))
  assert.ok(closed.pnl! > 2.8 && closed.pnl! < 3)
  trader.afterClose(closed)
  assert.ok(stepsOf(w).some(s => /^Pacifica doesn’t list GONE any more, so my GONE long practice trade ended at its last price: \+\$2\.9\d\.$/.test(s.text)), stepsOf(w).map(s => s.text).join(' | '))
  assert.equal(await endIfDelisted(closed), null)
})

test('a stop the chart sets: a call has it there, is sized by the way to it, and passes when that’s too far or the price went through it', async () => {
  const given = (w: string, stop: object, stopPct = 0.08) => db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy: { ...strategy, stopPct, targetPct: 0.16, own: { stop } }, needed: 0 }), w)
  const H1 = 3_600_000
  const hour = Math.floor(candles.at(-1)!.t / H1) * H1
  /** Under the lowest of the last ten hours that have closed. */
  const its = Math.min(...candles.filter(c => c.t >= hour - 10 * H1 && c.t < hour).map(c => c.l)) * 0.999
  const swing = { long: { of: 'lowest', tf: '1h', n: 10 }, pad: 0.1, r: 2 }
  const w = 'CallsChart1111111111111111111111111111111111'
  // At the furthest it goes, $30 couldn't have the smallest order. At its own stop it can.
  agent(w, 30)
  given(w, swing)
  let told: { targetPct?: number; stopPct?: number } = {}
  const says = verdictDeps.callTrade
  verdictDeps.callTrade = async (...a) => ((told = (a[0] as { strategy: typeof told }).strategy), says(...a))
  try {
    assert.equal(await trader.agentTick(w), 1)
  } finally {
    verdictDeps.callTrade = says
  }
  const [p] = positionsOf(w, 'agent', 'open')
  const away = 1 - its / MARK
  assert.ok(away > 0.01 && away < 0.02, `${away}`)
  assert.ok(Math.abs(p.stop! / its - 1) < 1e-9, `${p.stop} is not ${its}`)
  assert.ok(Math.abs(p.target! / (MARK * (1 + 2 * away)) - 1) < 1e-9)
  assert.deepEqual([told.stopPct, told.targetPct], [Number(away.toFixed(4)), Number((2 * away).toFixed(4))], 'Claude hears this trade’s own')

  // A hundred hours back is further than it goes.
  const far = 'CallsFar111111111111111111111111111111111111'
  agent(far, 1000)
  given(far, { ...swing, long: { of: 'lowest', tf: '1h', n: 100 } }, 0.02)
  const before = asked
  assert.deepEqual([await trader.agentTick(far), await trader.agentTick(far)], [0, 0])
  assert.equal(asked, before, 'no Claude for a trade that has nowhere to put its stop')
  assert.equal(passes(far).length, 1, 'once per setup each half hour')
  assert.match(passes(far)[0].text, /^I passed on SOL: its stop would be \d+(\.\d+)?% away, and it goes up to 2%\.$/)

  // The price goes through it while Claude is thinking.
  const late = 'CallsThrough11111111111111111111111111111111'
  agent(late, 1000)
  given(late, swing)
  verdictDeps.callTrade = async (...a) => {
    price = its * 0.999
    await pacPrices(-Infinity)
    return says(...a)
  }
  try {
    assert.equal(await trader.agentTick(late), 0)
  } finally {
    verdictDeps.callTrade = says
    price = MARK
    await pacPrices(-Infinity)
  }
  assert.equal(positionsOf(late, 'agent', 'open').length, 0)
  assert.ok(passes(late).some(x => x.text === 'I passed on SOL: price is under where its stop would be.'), passes(late).map(x => x.text).join(' | '))
})

test('a take profit the chart sets: a call has it there, and passes when the price went past it', async () => {
  const given = (w: string, n: number) => db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy: { ...strategy, stopPct: 0.02, targetPct: 0.3, own: { target: { long: { of: 'number', tf: '15m', n } } } }, needed: 0 }), w)
  const w = 'CallsGoal11111111111111111111111111111111111'
  agent(w, 1000)
  given(w, MARK * 1.05)
  let told: { targetPct?: number; stopPct?: number } = {}
  const says = verdictDeps.callTrade
  verdictDeps.callTrade = async (...a) => ((told = (a[0] as { strategy: typeof told }).strategy), says(...a))
  try {
    assert.equal(await trader.agentTick(w), 1)
  } finally {
    verdictDeps.callTrade = says
  }
  const [p] = positionsOf(w, 'agent', 'open')
  assert.ok(Math.abs(p.target! / (MARK * 1.05) - 1) < 1e-9 && Math.abs(p.stop! / (MARK * 0.98) - 1) < 1e-9, `${p.stop} ${p.target}`)
  assert.deepEqual([told.stopPct, told.targetPct], [0.02, 0.05])

  // The price goes past it while Claude is thinking.
  const late = 'CallsPast11111111111111111111111111111111111'
  agent(late, 1000)
  given(late, MARK * 1.01)
  verdictDeps.callTrade = async (...a) => {
    price = MARK * 1.011
    await pacPrices(-Infinity)
    return says(...a)
  }
  try {
    assert.equal(await trader.agentTick(late), 0)
  } finally {
    verdictDeps.callTrade = says
    price = MARK
    await pacPrices(-Infinity)
  }
  assert.equal(positionsOf(late, 'agent', 'open').length, 0)
  assert.ok(passes(late).some(x => x.text === 'I passed on SOL: price is over where its take profit would be.'), passes(late).map(x => x.text).join(' | '))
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
