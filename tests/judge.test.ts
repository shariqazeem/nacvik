import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Its practice trades and your answers: a practice trade's result stays hidden until you say whether you'd take
 * it, your answer is kept as evidence, readiness counts its practice whether you answered or not, and a proposal
 * names the rule of yours it keeps. Nothing here touches the network.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-judge-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { verdictOf, counts, awaiting, judgedLine, JUDGED_FROM } = await import('../lib/agent/judge')
const { callRule, ruleWords, lowerFirst } = await import('../lib/course/rules')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { readinessFor } = await import('../lib/agent/gates')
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
  assert.equal(lowerFirst('RSI went over 68.'), 'RSI went over 68.')
  assert.equal(lowerFirst('I wait for a level.'), 'I wait for a level.')
  assert.equal(lowerFirst('It was with the trend.'), 'it was with the trend.')
  assert.equal(lowerFirst('3× at most.'), '3× at most.')
  assert.equal(ruleWords({ text: 'Trade with the 1-hour trend.', source: 'trades', fromTrade: null }), 'Your rule, from your trades: trade with the 1-hour trend.')
})

/** A strategy as it's kept, with every setting it trades by. */
const LEARNED = { headline: 'Buy dips to a level.', markets: [], sides: ['long'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 15, maxPerDay: 6, rules: ['Buy at a level it has held.'] }

test('your answers on its practice trades are kept as evidence; readiness counts its practice, answered or not', () => {
  const wallet = 'JudgeTestWallet1111111111111111111111111111'
  ensureUser(wallet)
  db()
    .prepare("INSERT INTO agents (wallet, status, learned, started_at, updated_at) VALUES (?, 'trading', ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET status = excluded.status, learned = excluded.learned, started_at = excluded.started_at")
    .run(wallet, JSON.stringify({ trades: 6, needed: 0, strategy: LEARNED }), before - 3600, since)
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

  let r = readinessFor(wallet)
  assert.equal(r.practice.n, 4, 'every closed practice trade counts, answered or not')
  assert.equal(r.practice.open, 1)
  assert.equal(r.ready, false)
  assert.equal(r.next, 'I’m practising your strategy: 6 more practice trades, then I’ll tell you if I’m ready.')

  // Your answers are kept as evidence, on the closed one and the open one alike.
  wouldYou(wallet, { positionId: closedSince, would: false })
  wouldYou(wallet, { positionId: open, would: true })
  const ev = evidenceOf(wallet, ['call_judged'])
  assert.deepEqual(
    ev.map(e => [e.skill, Number(e.ref), e.dollars]),
    [
      ['no', closedSince, -0.5],
      ['yes', open, null],
    ],
  )

  db().prepare("UPDATE positions SET status = 'closed', closed_at = ?, pnl = 0.3 WHERE id = ?").run(since + 600, open)
  r = readinessFor(wallet)
  assert.equal(r.practice.n, 5)
  assert.equal(r.practice.open, 0)
  assert.equal(r.practice.recent.pnl, 0.55)
})

test('it tells you itself: once when its practice beats luck, quietly when it stops, and never once unlocked', async () => {
  const { announceReady } = await import('../lib/agent/gates')
  const wallet = 'JudgeTestWallet1111111111111111111111111111'
  const close = (pnl: number, at: number) =>
    db()
      .prepare(
        "INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funded_at, status, opened_at, closed_at, pnl, reason, hi, lo) VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 20, 60, 0.6, 100, 67, 98, 104, 0.024, ?, 'closed', ?, ?, ?, ?, 100, 100)",
      )
      .run(wallet, at - 600, at - 600, at, pnl, pnl > 0 ? 'target' : 'stop')
  // Each risked about $1.25 (its stop 2% away, fees in); a win at its take profit makes about +$2.30. One after
  // another: trades open at the same time share one bet (lib/agent/readiness.ts, luckOf).
  for (let i = 0; i < 10; i++) close(2.3, since + 2_000 + i * 700)
  // Its practice beats luck, but its rules haven't been tested on past prices yet: it says nothing until they have.
  assert.equal(readinessFor(wallet).ready, false)
  assert.equal(announceReady(wallet), null, 'it never said ready, so there is nothing to take back')
  const { savePast } = await import('../lib/agent/past')
  savePast(wallet, { days: 30, trades: 8, wins: 5, pnl: 2.4, worstDay: -1.59, markets: ['SOL'], from: 0, to: 0, list: [], open: 0, marginUsd: 25, leverage: 3, curve: [0, 2.4] })
  assert.equal(readinessFor(wallet).ready, true)
  assert.equal(announceReady(wallet), 'ready')
  assert.equal(announceReady(wallet), null, 'said once')
  const said = db().prepare("SELECT text FROM events WHERE wallet = ? AND kind = 'agent_says_ready'").all(wallet) as { text: string }[]
  assert.equal(said.length, 1)
  assert.match(said[0].text, /^I’m ready\. I practised your strategy 15 times, and luck alone takes practice this far at most 1 time in \d+\. On the last 30 days of prices my rules made \+\$2\.40\./)
  close(-3, since + 10_000)
  assert.equal(announceReady(wallet), 'not')
  assert.equal(announceReady(wallet), null)
  // Ready again, but you unlocked it: it trades, so there's nothing to tell.
  for (let i = 0; i < 3; i++) close(2.3, since + 11_000 + i * 700)
  const { ensure } = await import('../lib/live/store')
  ensure()
  db()
    .prepare("INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, bound_at, status, limits, unlocked_at, created_at, updated_at) VALUES (?, 'k', 's', 1, 'auto', '{}', 1, 1, 1)")
    .run(wallet)
  assert.equal(readinessFor(wallet).ready, true)
  assert.equal(announceReady(wallet), null)
})
