import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Its calls are your practice: a call's result stays hidden until you judge it, a call counts toward asking you
 * first once it has closed and you have judged it (calls that closed before judging began count as they did),
 * your judgement is evidence, and a Supervised proposal names the rule of yours it keeps.
 * Nothing here touches the network.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-judge-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { verdictOf, counts, awaiting, judgedLine, JUDGED_FROM } = await import('../lib/agent/judge')
const { callRule, ruleWords, lowerFirst } = await import('../lib/course/rules')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { gatesOf, gateReason, CALLS_TO_ASK } = await import('../lib/agent/gates')
const { wouldYou } = await import('../lib/agent/would')
const { evidenceOf } = await import('../lib/course/evidence')

type Call = { status: string; closed_at: number | null; pnl: number | null; context: unknown }
const before = JUDGED_FROM - 3600
const since = JUDGED_FROM + 3600
const call = (o: Partial<Call> = {}): Call => ({ status: 'closed', closed_at: since, pnl: 0, context: null, ...o })
const judged = (verdict: 'yes' | 'no', o: Partial<Call> = {}) => call({ context: JSON.stringify({ review: { verdict, reason: null, at: since } }), ...o })

test('a verdict is read from the call’s context, as JSON or as an object, and nothing else counts as one', () => {
  assert.equal(verdictOf(JSON.stringify({ review: { verdict: 'yes' } })), 'yes')
  assert.equal(verdictOf({ review: { verdict: 'no' } }), 'no')
  assert.equal(verdictOf(null), null)
  assert.equal(verdictOf('not json'), null)
  assert.equal(verdictOf({ review: { verdict: 'maybe' } }), null)
  assert.equal(verdictOf({ chased: true }), null)
})

test('a call counts once it has closed and been judged; calls that closed before judging began count as they did', () => {
  assert.equal(counts(call({ closed_at: before })), true, 'closed before judging began: already inked, stays inked')
  assert.equal(counts(call()), false, 'closed since, not judged: no ring yet')
  assert.equal(counts(judged('no')), true, 'closed and judged, either answer')
  assert.equal(counts(judged('yes', { status: 'open', closed_at: null })), false, 'judged but still open: counts once it closes')
})

test('waiting for your judgement: open or closed since judging began, and not judged', () => {
  assert.equal(awaiting(call({ status: 'open', closed_at: null })), true)
  assert.equal(awaiting(call()), true)
  assert.equal(awaiting(call({ closed_at: before })), false)
  assert.equal(awaiting(judged('yes')), false)
  assert.equal(awaiting(judged('no', { status: 'open', closed_at: null })), false)
})

test('your judgement as evidence: what the calls you would have taken and skipped did', () => {
  assert.equal(judgedLine([call(), call({ status: 'open', closed_at: null })]), null, 'nothing judged yet: no line')
  assert.equal(judgedLine([judged('yes', { pnl: 0.4 })]), 'You judged its call. The one you would have taken made $0.40.')
  const five = [judged('yes', { pnl: 1.5 }), judged('yes', { pnl: 0.75 }), judged('no', { pnl: -1.25 }), judged('no', { pnl: -1.25 }), judged('no', { pnl: -1.25 })]
  assert.equal(judgedLine(five), 'You judged all 5. The 2 you would have taken made $2.25. The 3 you would have skipped lost $3.75.')
  assert.equal(judgedLine([judged('no', { pnl: 0.2 }), judged('no', { pnl: -0.2 }), call()]), 'You judged 2 of 3. The 2 you would have skipped came out even.')
  assert.equal(judgedLine([judged('yes', { pnl: -0.5, status: 'open', closed_at: null })]), null, 'an open call has no result to judge by yet')
})

type R = Parameters<typeof callRule>[0][number]
const rule = (o: Partial<R> & Pick<R, 'key' | 'text'>): R => ({ value: null, source: 'trades', fromTrade: null, active: true, ...o })
const trade = (ctx: Record<string, unknown> = {}) => ({
  id: 0,
  side: 'long' as const,
  leverage: 3,
  margin: 20,
  size: 60,
  entry: 100,
  stop: 98,
  target: 104,
  pnl: null,
  fees: 0.048,
  opened_at: since,
  closed_at: null,
  context: ctx,
})

test('a proposal names the rule of yours it keeps: rules you made first, the setup before the size', () => {
  const rules = [
    rule({ key: 'stop', text: 'A stop loss on every trade, about 2% away.' }),
    rule({ key: 'leverage', text: '3× or less.', value: 3 }),
    rule({ key: 'size', text: '$20 a trade.', value: 20, source: 'correction' }),
    rule({ key: 'level', text: 'Go in at a level price has respected.', source: 'lesson', fromTrade: 3 }),
  ]
  assert.equal(callRule(rules, trade({ atLevel: true })), 'Your rule, from trade 3: go in at a level price has respected.')
  // Not at a level: your own size rule next, before the rules from your trades.
  assert.equal(callRule(rules, trade({ atLevel: null })), 'Your rule, from you: $20 a trade.')
  // A rule switched off, or one the call doesn't keep, is never named.
  assert.equal(callRule(rules.map(r => (r.key === 'size' ? { ...r, active: false } : r)), trade()), 'Your rule, from your trades: 3× or less.')
  assert.equal(callRule([rule({ key: 'leverage', text: '2× at most.', value: 2, source: 'correction' })], trade()), null)
  assert.equal(callRule([], trade()), null)
})

test('a rule in words keeps proper nouns and numbers as they are', () => {
  assert.equal(lowerFirst('Buy SOL at a level it has held.'), 'buy SOL at a level it has held.')
  assert.equal(lowerFirst('SOL only.'), 'SOL only.')
  assert.equal(lowerFirst('3× at most.'), '3× at most.')
  assert.equal(ruleWords({ text: 'Trade with the 1-hour trend.', source: 'trades', fromTrade: null }), 'Your rule, from your trades: trade with the 1-hour trend.')
})

test('the gate counts judged calls, keeps the ones already counted, and says how many wait for you', () => {
  const wallet = 'JudgeTestWallet1111111111111111111111111111'
  ensureUser(wallet)
  db()
    .prepare("INSERT INTO agents (wallet, status, learned, updated_at) VALUES (?, 'asking', ?, ?) ON CONFLICT(wallet) DO UPDATE SET status = excluded.status, learned = excluded.learned")
    .run(wallet, JSON.stringify({ strategy: { markets: [], sides: ['long'] } }), since)
  const insert = (status: 'open' | 'closed', closedAt: number | null, pnl: number | null) =>
    Number(
      db()
        .prepare(
          "INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funded_at, status, opened_at, closed_at, pnl, hi, lo) VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 20, 60, 0.6, 100, 67, 98, 104, 0.024, ?, ?, ?, ?, ?, 100, 100)",
        )
        .run(wallet, (closedAt ?? since) - 600, status, (closedAt ?? since) - 600, closedAt, pnl).lastInsertRowid,
    )
  for (let i = 0; i < 3; i++) insert('closed', before - i * 60, 0.25)
  const closedSince = insert('closed', since, -0.5)
  const open = insert('open', null, null)

  let g = gatesOf(wallet, [])
  assert.equal(g.calls, 3, 'the three closed before judging began still count')
  assert.equal(g.toJudge, 2, 'one closed since and one open wait for your judgement')
  assert.equal(g.judgedFrom, JUDGED_FROM)
  assert.equal(g.canAsk, false)
  assert.equal(gateReason(g, 'ask'), `Your agent asks first after ${CALLS_TO_ASK} calls you judged. 3 so far, and 2 waiting for your judgement.`)

  // Judging the closed one inks its ring and is kept as evidence; judging the open one counts once it closes.
  wouldYou(wallet, { positionId: closedSince, would: false })
  wouldYou(wallet, { positionId: open, would: true })
  g = gatesOf(wallet, [])
  assert.equal(g.calls, 4)
  assert.equal(g.toJudge, 0)
  const ev = evidenceOf(wallet, ['call_judged'])
  assert.deepEqual(
    ev.map(e => [e.skill, Number(e.ref), e.dollars]),
    [
      ['no', closedSince, -0.5],
      ['yes', open, null],
    ],
  )

  db().prepare("UPDATE positions SET status = 'closed', closed_at = ?, pnl = 0.3 WHERE id = ?").run(since + 600, open)
  g = gatesOf(wallet, [])
  assert.equal(g.calls, CALLS_TO_ASK, 'the fifth ring inks when the judged call closes')
  assert.equal(g.canAsk, true)
  assert.equal(gateReason(g, 'ask'), null)
})
