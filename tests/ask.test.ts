import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { klineReply, uptrend } from './uptrend'

/**
 * Asking you first, in practice: the agent proposes instead of trading, you coach it (smaller, less leverage,
 * wait for the trend) and each correction becomes a rule laid over its strategy; Claude's yes or no is
 * remembered while a setup lasts; and two looks at once (the engine's and the web app's) never open or
 * propose twice. Claude is answered by the test, and fetch is replaced: nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-ask-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const now = Date.now()
let MARK = 70.84
// In a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const candles = uptrend(70.84, now)
const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (/\/kline(\/mark)?\?/.test(url)) return reply(klineReply(candles, url))
  // Each wallet's Pacifica account: $1,000, so a call is its full $25 at 3× (lib/live/callsize.ts).
  if (url.includes('/account?')) return reply({ balance: '1000', account_equity: '1000', available_to_spend: '1000', available_to_withdraw: '1000', taker_fee: '0.0004', positions_count: 0 })
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser, positionsOf } = await import('../lib/practice/book')
const { verdictDeps } = await import('../lib/agent/verdict')
const trader = await import('../lib/agent/trader')
const inbox = await import('../lib/agent/inbox')
const coach = await import('../lib/agent/coach')
const { stepsOf } = await import('../lib/agent/steps')

const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [], by: 'claude' }
function agent(wallet: string) {
  ensureUser(wallet)
  db().prepare("UPDATE agents SET status = 'ready', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), nowSec(), wallet)
}
let calls = 0
let answerWith = { take: true, why: 'Trend intact and RSI cool: a trade your plan takes.' }
verdictDeps.callTrade = async () => {
  calls++
  await new Promise(r => setTimeout(r, 20))
  return answerWith
}
const proposalRows = (wallet: string) => db().prepare('SELECT * FROM agent_proposals WHERE wallet = ? ORDER BY id').all(wallet) as { id: number; status: string; margin_usd: number; leverage: number }[]

test('ask first: your agent proposes a practice trade with Claude’s reason, meters, and what it risks', async () => {
  const w = 'AskWallet111111111111111111111111111111111'
  agent(w)
  trader.setAgentStatus(w, 'asking')
  assert.equal(await trader.agentTick(w), 1)
  assert.equal(positionsOf(w, 'agent', 'open').length, 0, 'asking never trades on its own')
  const [p] = inbox.proposalsFor(w)
  assert.deepEqual({ account: p.account, symbol: p.symbol, marketId: p.marketId, side: p.side, marginUsd: p.marginUsd, leverage: p.leverage, by: p.by, was: p.was }, { account: 'practice', symbol: 'SOL', marketId: 'pac-SOL', side: 'long', marginUsd: 25, leverage: 3, by: 'claude', was: null })
  assert.equal(p.why, answerWith.why)
  assert.equal(p.worstUsd, 1.56)
  assert.equal(p.bestUsd, 2.94)
  assert.equal(p.expiresAt - p.at, 600)
  assert.deepEqual(p.meters, [
    { label: 'Per trade', used: 25, max: 200, unit: 'usd' },
    { label: 'Leverage', used: 3, max: 5, unit: 'x' },
    { label: 'Stop vs liquidation', used: 2, max: 30.83, unit: 'pct' },
  ])
  assert.equal(await trader.agentTick(w), 0, 'one proposal waiting per market')
  const step = stepsOf(w).find(s => s.job === 'propose')!
  assert.deepEqual([step.text, step.by, step.ref?.proposalId], ['I asked you first about my SOL long: $25 at 3×, −$1.56 at its stop.', 'claude', p.id])
})

test('coaching: smaller and less leverage resize it, keep it waiting, and write rules; place opens the corrected trade', async () => {
  const w = 'AskWallet111111111111111111111111111111111'
  const [p] = inbox.proposalsFor(w)
  const a = await inbox.answer(w, 'practice', p.id, 'smaller')
  assert.equal(a.reply, 'Too big. I’ve cut it to $15 and I’ll size the next ones the same.')
  assert.deepEqual({ marginUsd: a.proposal?.marginUsd, leverage: a.proposal?.leverage, was: a.proposal?.was, worst: a.proposal?.worstUsd }, { marginUsd: 15, leverage: 3, was: { marginUsd: 25, leverage: 3 }, worst: 0.94 })
  assert.deepEqual({ key: a.rule?.key, text: a.rule?.text, why: a.rule?.why, source: a.rule?.source, active: a.rule?.active }, { key: 'size', text: '$15 a trade.', why: 'From your correction, today.', source: 'correction', active: true })
  assert.equal(a.proposal?.meters[0].max, 15, 'the size meter now reads against your rule')
  const b = await inbox.answer(w, 'practice', p.id, 'less-leverage')
  assert.equal(b.reply, 'Too much leverage. I’ve taken it to 2× and I’ll keep the next ones there.')
  assert.deepEqual({ leverage: b.proposal?.leverage, was: b.proposal?.was, worst: b.proposal?.worstUsd }, { leverage: 2, was: { marginUsd: 15, leverage: 3 }, worst: 0.63 })
  assert.equal(b.rule?.text, '2× at most.')
  assert.equal(inbox.proposalsFor(w).length, 1, 'still waiting')

  const c = await inbox.answer(w, 'practice', p.id, 'place')
  const open = positionsOf(w, 'agent', 'open')
  assert.equal(open.length, 1)
  assert.deepEqual({ margin: open[0].margin, leverage: open[0].leverage }, { margin: 15, leverage: 2 })
  assert.deepEqual(c.placed, { positionId: open[0].id })
  assert.match(c.reply, /^Placed my SOL long: \$15 at 2×, stop \$69\.\d+\.$/)
  assert.equal(inbox.proposalsFor(w).length, 0)
  await assert.rejects(inbox.answer(w, 'practice', p.id, 'place'), /already placed/)
  const steps = stepsOf(w)
  assert.ok(steps.find(s => s.job === 'place' && s.ref?.positionId === open[0].id && s.ref?.proposalId === p.id && s.by === 'claude'))
  assert.equal(steps.filter(s => s.job === 'learn').length, 2)

  // The rules lie over the strategy, for calls and real money alike; real money is also clamped to its own $25 and 3×.
  const practice = coach.coached(w, strategy as never, 'practice')
  assert.deepEqual([practice.strategy.leverage, practice.maxMarginUsd], [2, 15])
  const real = coach.coached(w, strategy as never, 'real')
  assert.deepEqual([real.strategy.leverage, real.maxMarginUsd], [2, 15])
  assert.deepEqual(practice.rules.sort(), ['$15 a trade.', '2× at most.'])
})

test('wait for the trend: it lets the proposal go and only trades with the trend from then on', async () => {
  const w = 'TrendWallet11111111111111111111111111111111'
  agent(w)
  trader.setAgentStatus(w, 'asking')
  assert.equal(await trader.agentTick(w), 1)
  const [p] = inbox.proposalsFor(w)
  const a = await inbox.answer(w, 'practice', p.id, 'wait-trend')
  assert.equal(a.proposal, null)
  assert.equal(a.rule?.text, 'Only with the 1-hour trend.')
  assert.equal(a.reply, 'I’ll wait for the trend. I let this one go, and from now on I only trade with the 1-hour trend.')
  assert.equal(proposalRows(w)[0].status, 'skipped')
  assert.equal(coach.coached(w, strategy as never, 'practice').strategy.withTrendOnly, true)
  // A skip keeps it quiet on SOL for an hour.
  assert.equal(await trader.agentTick(w), 0)
})

test('the Playbook: corrections first, the strategy’s own rules after; every rule switches but the stop', () => {
  const w = 'TrendWallet11111111111111111111111111111111'
  const rules = coach.rulesFor(w, strategy as never, 1)
  assert.deepEqual(rules.map(r => [r.key, r.source, r.active]), [
    ['trend', 'correction', true],
    ['leverage', 'trades', true],
    ['wait-after-loss', 'trades', true],
    ['stop', 'trades', true],
  ])
  assert.equal(rules.find(r => r.key === 'stop')?.locked, true)
  assert.equal(rules.find(r => r.key === 'leverage')?.text, '5× or less.')
  assert.throws(() => coach.setRule(w, 'stop', false), /keeps its stop/)
  assert.throws(() => coach.setRule(w, 'nonsense', false), /isn’t here/)
  coach.setRule(w, 'trend', false)
  assert.equal(coach.coached(w, strategy as never, 'practice').strategy.withTrendOnly, false)
  coach.setRule(w, 'wait-after-loss', false)
  assert.equal(coach.coached(w, strategy as never, 'practice').strategy.cooldownMin, 15)
  assert.equal(coach.rulesFor(w, strategy as never, 1).find(r => r.key === 'wait-after-loss')?.active, false)
  coach.setRule(w, 'wait-after-loss', true)
  assert.equal(coach.coached(w, strategy as never, 'practice').strategy.cooldownMin, 30)
})

test('Claude’s no is a step, and is remembered while the setup lasts; a move or time asks again', async () => {
  const w = 'NoWallet11111111111111111111111111111111111'
  agent(w)
  trader.setAgentStatus(w, 'trading')
  const yes = answerWith
  answerWith = { take: false, why: 'Funding is rich and the bounce is thin; not one your record takes.' }
  after(() => (answerWith = yes))
  calls = 0
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(calls, 1)
  const pass = stepsOf(w).find(s => s.job === 'propose')!
  assert.deepEqual([pass.text, pass.skipped, pass.by], [`I passed on SOL: ${answerWith.why}`, true, 'claude'])
  assert.equal(await trader.agentTick(w), 0)
  assert.equal(calls, 1, 'the same setup a minute later: no new call')
  assert.equal(stepsOf(w).filter(s => s.job === 'propose').length, 1, 'and no second pass step')
  db().prepare('UPDATE agent_verdicts SET mark = mark * 1.02 WHERE wallet = ?').run(w)
  await trader.agentTick(w)
  assert.equal(calls, 2, 'price moved 2%: asks again')
  db().prepare('UPDATE agent_verdicts SET at = at - 1801 WHERE wallet = ?').run(w)
  await trader.agentTick(w)
  assert.equal(calls, 3, 'half an hour on: asks again')
  answerWith = yes
})

test('two looks at once (the engine and the web app) open one trade, and propose once', async () => {
  const auto = 'RaceWallet1111111111111111111111111111111111'
  agent(auto)
  trader.setAgentStatus(auto, 'trading')
  const opened = await Promise.all([trader.agentTick(auto), trader.agentTick(auto)])
  assert.equal(opened[0] + opened[1], 1)
  assert.equal(positionsOf(auto, 'agent', 'open').length, 1)

  const ask = 'RaceAskWallet111111111111111111111111111111'
  agent(ask)
  trader.setAgentStatus(ask, 'asking')
  const proposed = await Promise.all([trader.agentTick(ask), trader.agentTick(ask)])
  assert.equal(proposed[0] + proposed[1], 1)
  assert.equal(proposalRows(ask).length, 1)
})

test('a setup found while candles have used up most of Pacifica’s minute is sized at once, not a look later', async () => {
  const { noteRate, resetBudget, withPriority } = await import('../lib/markets/pacbudget')
  const { callSize } = await import('../lib/live/callsize')
  const sized = (w: string) => withPriority('background', () => callSize(w, { symbol: 'SOL', marginPct: 0.1, leverage: 3, stopPct: 0.02 }))
  const left = (credits: number) => {
    resetBudget()
    noteRate(new Headers({ ratelimit: `"credits";r=${credits * 10};t=50` }), 200)
  }
  try {
    left(20)
    const began = Date.now()
    assert.deepEqual(await sized('AskWindow1111111111111111111111111111111111'), { marginUsd: 25, leverage: 3 })
    assert.ok(Date.now() - began < 5_000, 'it waited for the next minute')
    // The last of the minute stays for what you tap: then it does wait for its next look.
    left(5)
    assert.equal(await sized('AskWindow2222222222222222222222222222222222'), null)
  } finally {
    resetBudget()
  }
})

test('changing the mode ends what was waiting; the mode reads back as off, ask or auto', async () => {
  const w = 'RaceAskWallet111111111111111111111111111111'
  assert.equal(inbox.proposalsFor(w).length, 1)
  trader.setAgentStatus(w, 'paused')
  assert.equal(inbox.proposalsFor(w).length, 0)
  assert.equal(proposalRows(w)[0].status, 'expired')
  assert.equal(await trader.agentTick(w), 0, 'paused: no look')
  await assert.rejects(inbox.answer(w, 'practice', proposalRows(w)[0].id, 'place'), /ran out/)
  await assert.rejects(inbox.answer(w, 'practice', 99_999, 'place'), /isn’t here/)
  await assert.rejects(inbox.answer(w, 'practice', proposalRows(w)[0].id, 'maybe' as never), /Place it, skip it/)
})
