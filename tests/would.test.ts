import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * "Would you have taken it?": your yes or no is kept with the trade, logged once, and read by Claude the next time it
 * writes your strategy. Only about its trades, and only the ones that filled. Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-would-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { ensure: ensureLive } = await import('../lib/live/store')
const { wouldYou, verdictsOf } = await import('../lib/agent/would')
const { recordOf } = await import('../lib/agent/mind')
const { stepsOf } = await import('../lib/agent/steps')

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

const w = 'WouldWallet1111111111111111111111111111111'
ensureUser(w)
const A = position(w, { symbol: 'BTC', opened: t - 3000, closed: t - 1800, pnl: 1.84, reason: 'target' })
const yours = position(w, { who: 'you', symbol: 'SOL', opened: t - 3000, closed: t - 100, pnl: -3, reason: 'manual' })
const R1 = realOrder(w, { at: t - 3300, closed: t - 900, pnl: -0.23, how: 'stop' })
const R2 = realOrder(w, { at: t - 3200, closed: t - 2500, how: 'unfilled', orderId: null })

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
})

test('the same answer again is nothing new: it keeps its time, and no rewrite counts it; another one is', async () => {
  const { answersSince } = await import('../lib/agent/mind')
  const judged = () => (db().prepare("SELECT COUNT(*) AS n FROM evidence WHERE wallet = ? AND kind = 'call_judged'").get(w) as { n: number }).n
  const early = t - 1_000
  const age = () => {
    db().prepare("UPDATE positions SET context = json_set(context, '$.review.at', ?) WHERE id = ?").run(early, A)
    db().prepare('UPDATE live_orders SET would_at = ? WHERE id = ?').run(early, R1)
  }
  age()
  const before = judged()
  wouldYou(w, { positionId: A, would: true })
  wouldYou(w, { orderId: R1, would: false })
  assert.equal(answersSince(w, early), 0)
  assert.deepEqual(verdictsOf(w).map(x => x.at), [early, early])
  assert.equal(judged(), before)
  wouldYou(w, { positionId: A, would: false })
  wouldYou(w, { orderId: R1, would: true })
  assert.equal(answersSince(w, early), 2)
  assert.deepEqual(verdictsOf(w).map(x => [x.account, x.wouldHaveTaken]).sort(), [['practice', false], ['real', true]])
})
