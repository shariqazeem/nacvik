import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Since you left, Ask in plain sentences, and "Would you have taken it?": the numbers are counted from the
 * records (practice and real, fees included, only your agent's trades, only after you left); Claude's one
 * sentence is written at most once per person a day and stands only while the numbers it was written for
 * do; a plain sentence stands in otherwise; Ask's stream loses any markdown; your yes or no is kept with
 * the trade, logged, and read by Claude next time. Claude is answered by the test; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-summary-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { ensure: ensureLive } = await import('../lib/live/store')
const { summaryFor, summaryDeps, headlineOf, plainSentence, latestOf } = await import('../lib/agent/summary')
const { wouldYou, verdictsOf } = await import('../lib/agent/would')
const { plainStream } = await import('../lib/agent/plain')
const { recordOf } = await import('../lib/agent/mind')
const { step, stepsOf } = await import('../lib/agent/steps')

let calls = 0
let lastFacts: Record<string, unknown> | null = null
let writes: () => Promise<string> = async () => '**I took** two trades on the trend and my SOL long stopped out, so you are up $1.20!'
summaryDeps.write = async facts => {
  calls++
  lastFacts = facts as Record<string, unknown>
  return writes()
}

const t = nowSec()
function position(wallet: string, o: { who?: 'you' | 'agent'; symbol?: string; side?: 'long' | 'short'; opened: number; closed?: number; pnl?: number; reason?: string }) {
  return Number(
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
         VALUES (?, ?, ?, ?, 'perp', ?, 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, ?, ?, ?, ?, ?, 0.06, ?, ?, 71, 70, ?)`,
      )
      .run(wallet, o.who ?? 'agent', `pac-${o.symbol ?? 'SOL'}`, o.symbol ?? 'SOL', o.side ?? 'long', o.opened, o.closed == null ? 'open' : 'closed', o.opened, o.closed ?? null, o.closed == null ? null : 71, o.pnl ?? null, o.reason ?? null, JSON.stringify({ why: 'With the trend.' })).lastInsertRowid,
  )
}
function realOrder(wallet: string, o: { at: number; closed?: number; pnl?: number; how?: string; orderId?: number | null; symbol?: string }) {
  ensureLive()
  return Number(
    db()
      .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, reduce_only, state, at, closed_at, exit, pnl, close_reason) VALUES (?, 'agent', ?, 'long', '0.15', 10.63, 3, '69.42', '73.67', 'With the trend.', ?, 0, 'sent', ?, ?, ?, ?, ?)")
      .run(wallet, o.symbol ?? 'ETH', o.orderId === undefined ? 900 : o.orderId, o.at, o.closed ?? null, o.closed == null ? null : 69.38, o.pnl ?? null, o.how ?? null).lastInsertRowid,
  )
}

const w = 'SummaryWallet11111111111111111111111111111'
ensureUser(w)
const A = position(w, { symbol: 'BTC', opened: t - 3000, closed: t - 1800, pnl: 1.84, reason: 'target' })
const B = position(w, { symbol: 'SOL', opened: t - 2400, closed: t - 1200, pnl: -0.41, reason: 'stop' })
const C = position(w, { symbol: 'SOL', opened: t - 600 })
position(w, { symbol: 'BTC', opened: t - 9000, closed: t - 7200, pnl: 5, reason: 'target' })
const yours = position(w, { who: 'you', symbol: 'SOL', opened: t - 3000, closed: t - 100, pnl: -3, reason: 'manual' })
const R1 = realOrder(w, { at: t - 3300, closed: t - 900, pnl: -0.23, how: 'stop' })
const R2 = realOrder(w, { at: t - 3200, closed: t - 2500, how: 'unfilled', orderId: null })
step(w, 'practice', 'propose', 'I passed on ETH: the 1-hour trend is against you.', { skipped: true, by: 'claude', at: t - 500, ref: { symbol: 'ETH' } })

test('since you left: only your agent’s trades after you left, practice and real, fees included; the worst against the −$10 a day', async () => {
  const s = await summaryFor(w, t - 3600)
  assert.equal(s.since, t - 3600)
  assert.deepEqual({ trades: s.trades, pnl: s.pnl, headline: s.headline, worst: s.worst }, { trades: 4, pnl: 1.2, headline: 'Your agent made 4 trades while you were away. +$1.20 so far, 1 still open.', worst: { usd: -0.41, limitUsd: 10 } })
  assert.ok(s.steps.length >= 6, 'every step after you left, with its time')
  assert.ok(s.steps.every(x => x.at >= t - 3600))
  assert.ok(s.steps.some(x => x.text === 'I passed on ETH: the 1-hour trend is against you.'))
  assert.ok(s.steps.some(x => x.job === 'close' && x.account === 'real' && x.text === 'The stop on my ETH long filled at $69.38: −$0.23 after fees.'))
  assert.deepEqual(s.latest, { account: 'practice', positionId: C, symbol: 'SOL', side: 'long', pnl: null, open: true, would: null })
})

test('Claude’s one sentence: once a day, tidied, kept while its numbers hold; then the plain sentence until tomorrow', async () => {
  // The first test's look already spent today's call: start the day again.
  db().prepare('DELETE FROM agent_summaries WHERE wallet = ?').run(w)
  calls = 0
  const first = await summaryFor(w, t - 3600)
  assert.equal(calls, 1)
  assert.equal(first.sentence, 'I took two trades on the trend and my SOL long stopped out, so you are up $1.20.')
  const facts = lastFacts as { trades: unknown; closed: { money: string; market: string; how: string; resultUsd: number }[]; passedOn: number }
  assert.deepEqual(facts.trades, { made: 4, closed: 3, stillOpen: 1, resultUsd: 1.2 })
  assert.deepEqual(
    facts.closed.map(c => [c.money, c.market, c.how, c.resultUsd]),
    [
      ['a call, no money', 'BTC', 'target', 1.84],
      ['a call, no money', 'SOL', 'stop', -0.41],
      ['real USDC', 'ETH', 'stop', -0.23],
    ],
  )
  assert.equal(facts.passedOn, 1)

  assert.equal((await summaryFor(w, t - 3600)).sentence, first.sentence)
  assert.equal(calls, 1, 'kept')
  // A trade closes after it was written: its numbers no longer hold, and today's call is spent.
  db().prepare("UPDATE positions SET status = 'closed', closed_at = ?, pnl = 0.5, reason = 'target' WHERE id = ?").run(t - 60, C)
  const later = await summaryFor(w, t - 3600)
  assert.equal(calls, 1)
  assert.equal(later.headline, 'Your agent made 4 trades while you were away. +$1.70')
  assert.equal(later.sentence, '4 of my trades closed, 2 up and 2 down, +$1.70 in all, and I passed on 1 setup your strategy found.')
  // Tomorrow: a new one.
  db().prepare('UPDATE agent_summaries SET day = day - 1 WHERE wallet = ?').run(w)
  writes = async () => 'Two of my four trades paid, +$1.70 in all.'
  assert.equal((await summaryFor(w, t - 3600)).sentence, 'Two of my four trades paid, +$1.70 in all.')
  assert.equal(calls, 2)
})

test('no Claude, a failed call, or nothing to say: the plain sentence, and never a second call that day', async () => {
  const v = 'FailWallet11111111111111111111111111111111'
  ensureUser(v)
  position(v, { opened: t - 300, closed: t - 100, pnl: -0.62, reason: 'stop' })
  writes = async () => {
    throw new Error('overloaded')
  }
  calls = 0
  assert.equal((await summaryFor(v, t - 3600)).sentence, 'My SOL long hit its stop for −$0.62.')
  assert.equal((await summaryFor(v, t - 3600)).sentence, 'My SOL long hit its stop for −$0.62.')
  assert.equal(calls, 1, 'one call a day, even when it fails')

  const quiet = 'QuietWallet1111111111111111111111111111111'
  ensureUser(quiet)
  const q = await summaryFor(quiet, t - 3600)
  assert.deepEqual([q.trades, q.pnl, q.headline, q.sentence, q.worst, q.latest], [0, 0, 'Your agent made no trades while you were away.', 'I was off while you were away.', null, null])
  assert.equal(calls, 1, 'nothing to say: no call')

  const key = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  const busy = 'OffWallet111111111111111111111111111111111'
  ensureUser(busy)
  position(busy, { symbol: 'ETH', side: 'short', opened: t - 300, closed: t - 100, pnl: 2.4, reason: 'target' })
  position(busy, { symbol: 'SOL', opened: t - 200 })
  assert.equal((await summaryFor(busy, t - 3600)).sentence, 'My ETH short hit its take profit for +$2.40, and my SOL long is still open.')
  assert.equal(calls, 1)
  process.env.ANTHROPIC_API_KEY = key
  // A week back at most; a time in the future is now.
  assert.ok(Math.abs((await summaryFor(busy, 0)).since - (nowSec() - 7 * 86_400)) <= 1)
  assert.ok((await summaryFor(busy, t + 999)).since <= nowSec())
})

test('the headline and the plain sentence, every shape', () => {
  assert.equal(headlineOf(1, 0, 1, 0), 'Your agent made 1 trade while you were away. It’s still open.')
  assert.equal(headlineOf(2, 0, 2, 0), 'Your agent made 2 trades while you were away. They’re still open.')
  assert.equal(headlineOf(3, 3, 0, 1.84), 'Your agent made 3 trades while you were away. +$1.84')
  assert.equal(headlineOf(3, 3, 0, -0.4), 'Your agent made 3 trades while you were away. −$0.40')
  const base = { closed: [], open: [], pnl: 0, waiting: [], unanswered: 0, passes: 0, stopped: false, looked: true }
  assert.equal(plainSentence(base), 'I kept looking and found nothing worth taking.')
  assert.equal(plainSentence({ ...base, waiting: [{ symbol: 'SOL', side: 'long' }] }), 'I’m waiting for your answer on my SOL long.')
  assert.equal(plainSentence({ ...base, unanswered: 2, passes: 3 }), '2 of my asks went unanswered, and I passed on 3 setups your strategy found.')
  assert.equal(
    plainSentence({ ...base, stopped: true, closed: [{ account: 'real', symbol: 'SOL', side: 'long', how: 'liquidated', pnl: -10.4, at: 1 }], pnl: -10.4 }),
    'Real trading stopped for the day at the −$10 stop, and my SOL long with real money was liquidated for −$10.40.',
  )
})

test('Ask streams plain sentences: markdown is taken out whatever the chunks', () => {
  const run = (chunks: string[]) => {
    const p = plainStream()
    return chunks.map(c => p.push(c)).join('') + p.end()
  }
  assert.equal(run(['Your **best** move ', 'was `SOL`.']), 'Your best move was SOL.')
  assert.equal(run(['## What costs you\n', '- Jumping back in after a loss\n', '• Moving your stop\n']), 'What costs you\nJumping back in after a loss\nMoving your stop\n')
  assert.equal(run(['#', '# Split\n-', ' item\n*', '*bold*', '*']), 'Split\nitem\nbold')
  assert.equal(run(['-5% in an hour is a chase.']), '-5% in an hour is a chase.', 'a minus sign is not a bullet')
  assert.equal(run(['Down to\n', '-']), 'Down to\n-')
  assert.equal(run(['A range of 2-3 trades.']), 'A range of 2-3 trades.')
})

test('would you have taken it: kept with the trade, logged once (an answer can change), read by Claude next time', () => {
  assert.throws(() => wouldYou(w, { positionId: A, would: 'yes' }), /Say yes or no/)
  assert.throws(() => wouldYou(w, { positionId: A, orderId: R1, would: true }), /Say which trade/)
  assert.throws(() => wouldYou(w, { would: true }), /Say which trade/)
  assert.throws(() => wouldYou(w, { positionId: yours, would: true }), /isn’t here/, 'your own trade is yours')
  assert.throws(() => wouldYou('SomeoneElse111111111111111111111111111111', { positionId: A, would: true }), /isn’t here/)
  assert.throws(() => wouldYou(w, { orderId: R2, would: true }), /isn’t here/, 'an order that never filled')

  wouldYou(w, { positionId: A, would: false })
  const ctx = JSON.parse((db().prepare('SELECT context FROM positions WHERE id = ?').get(A) as { context: string }).context) as { why: string; review: { verdict: string } }
  assert.deepEqual([ctx.why, ctx.review.verdict], ['With the trend.', 'no'])
  assert.ok(stepsOf(w).some(s => s.job === 'learn' && s.text === 'You said you wouldn’t have taken my BTC long. I’ll read that the next time I write your strategy.'))
  wouldYou(w, { positionId: A, would: true })
  const learnSteps = stepsOf(w).filter(s => s.ref?.positionId === A && s.job === 'learn')
  assert.deepEqual(
    learnSteps.map(s => s.text),
    ['You said you’d have taken my BTC long.'],
  )

  wouldYou(w, { orderId: R1, would: false })
  assert.equal((db().prepare('SELECT would FROM live_orders WHERE id = ?').get(R1) as { would: number }).would, 0)
  assert.ok(stepsOf(w).some(s => s.account === 'real' && s.text === 'You said you wouldn’t have taken my ETH long. I’ll read that the next time I write your strategy.'))

  const v = verdictsOf(w)
  assert.deepEqual(
    v.map(x => [x.account, x.symbol, x.wouldHaveTaken]).sort(),
    [
      ['practice', 'BTC', true],
      ['real', 'ETH', false],
    ],
  )
  assert.equal(recordOf(w).yourVerdictsOnMyTrades.length, 2)

  // Its latest trade carries your answer.
  wouldYou(w, { positionId: C, would: false })
  assert.deepEqual(latestOf(w), { account: 'practice', positionId: C, symbol: 'SOL', side: 'long', pnl: 0.5, open: false, would: false })
})
