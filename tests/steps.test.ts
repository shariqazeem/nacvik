import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * The step log against a throwaway database: the steps the agent writes as it acts, the steps the records
 * imply (filled in once, never twice), the order and filters the screens read, and the engine's heartbeat.
 * Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-steps-'))
process.env.DB_FILE = path.join(dir, 'test.db')
delete process.env.ANTHROPIC_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { db, now, event } = await import('../lib/db')
const { ensureUser, positionById, closePosition } = await import('../lib/practice/book')
const { ensure: ensureLive } = await import('../lib/live/store')
const steps = await import('../lib/agent/steps')
const { afterClose } = await import('../lib/agent/trader')

const wallet = 'StepsWallet1111111111111111111111111111111'
ensureUser(wallet)
ensureLive()
const t0 = now() - 7_200

function position(o: { who: 'you' | 'agent'; status: 'open' | 'closed'; opened: number; closed?: number; pnl?: number; reason?: string; context?: unknown; note?: unknown }) {
  const r = db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context, note)
       VALUES (?, ?, 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 12, 36, 0.5, 70, 49, 68.6, 72.8, 0.02, 0, ?, ?, ?, ?, 71, 0.02, ?, ?, 71, 70, ?, ?)`,
    )
    .run(wallet, o.who, o.opened, o.status, o.opened, o.closed ?? null, o.pnl ?? null, o.reason ?? null, o.context ? JSON.stringify(o.context) : null, o.note ? JSON.stringify(o.note) : null)
  return Number(r.lastInsertRowid)
}

const agentTrade = position({ who: 'agent', status: 'closed', opened: t0, closed: t0 + 600, pnl: 1.2, reason: 'target', context: { why: 'The 1-hour trend is up, and price dipped to its recent average and held.', by: 'claude' }, note: { good: ['Took profit at your target, as planned.'], bad: [], numbers: '+$1.20 after fees $0.04.' } })
const yourTrade = position({ who: 'you', status: 'closed', opened: t0 + 100, closed: t0 + 900, pnl: -0.85, reason: 'stop', note: { good: ['Your stop did its job: you lost 7% of the margin, not all of it.'], bad: [], numbers: '−$0.85.' } })
const passId = event(wallet, 'agent_pass', 'SOL: The 1-hour trend turned; this is a dip in a downtrend.')
const mindId = event(wallet, 'agent_mind', 'Your agent rewrote your strategy from your 9 trades.')
event(wallet, 'open', 'You opened a 3x long on SOL at $70.00.')
const order = Number(
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, state, at) VALUES (?, 'agent', 'SOL', 'long', '0.84', 59.5, 3, '69.42', '73.67', 'With the trend.', 5001, 'sent', ?)")
    .run(wallet, t0 + 1_000).lastInsertRowid,
)
const insertProposal = (status: string, at: number, answered: number | null) =>
  Number(
    db()
      .prepare("INSERT INTO live_proposals (wallet, symbol, market_id, side, margin_usd, leverage, stop, target, worst_usd, why, status, at, expires_at, answered_at) VALUES (?, 'SOL', 'pac-SOL', 'long', 20, 3, 69.42, 73.67, 1.25, 'With the trend.', ?, ?, ?, ?)")
      .run(wallet, status, at, at + 600, answered).lastInsertRowid,
  )
const skipped = insertProposal('skipped', t0 + 2_000, t0 + 2_100)
const expired = insertProposal('expired', t0 + 3_000, null)
const saidYes = insertProposal('expired', t0 + 4_000, t0 + 4_100)

const keyed = () => db().prepare('SELECT key, job, text, money, skipped, by FROM agent_steps WHERE wallet = ? ORDER BY id').all(wallet) as { key: string | null; job: string; text: string; money: number | null; skipped: number; by: string | null }[]

test('the records fill in the log once: its calls, debriefs, passes, strategies, real orders and proposals', () => {
  steps.fillSteps(wallet, true)
  const rows = keyed()
  const byKey = new Map(rows.map(r => [r.key, r]))
  assert.equal(byKey.get(`p-open:${agentTrade}`)?.job, 'place')
  assert.equal(byKey.get(`p-open:${agentTrade}`)?.by, 'claude')
  assert.equal(byKey.get(`p-open:${agentTrade}`)?.text, 'I opened a practice trade: long SOL, $12 at 3×, stop $68.60. Practice money. The 1-hour trend is up, and price dipped to its recent average and held.')
  assert.deepEqual([byKey.get(`p-close:${agentTrade}`)?.job, byKey.get(`p-close:${agentTrade}`)?.money, byKey.get(`p-close:${agentTrade}`)?.text], ['close', 1.2, 'Took profit on my SOL long practice trade: +$1.20.'])
  assert.equal(byKey.get(`p-note:${agentTrade}`)?.text, 'My SOL long took profit at your target, as planned.')
  assert.equal(byKey.get(`p-note:${yourTrade}`)?.text, 'Your SOL long hit its stop, which did its job: you lost 7% of the margin, not all of it.')
  assert.equal(byKey.has(`p-open:${yourTrade}`), false, 'your own trades are not agent steps')
  assert.equal(byKey.has(`p-close:${yourTrade}`), false)
  assert.deepEqual([byKey.get(`e:${passId}`)?.job, byKey.get(`e:${passId}`)?.skipped, byKey.get(`e:${passId}`)?.text], ['propose', 1, 'I passed on SOL: The 1-hour trend turned; this is a dip in a downtrend.'])
  assert.equal(byKey.get(`e:${mindId}`)?.text, 'I rewrote your strategy from your 9 trades.')
  assert.equal(byKey.get(`o:${order}`)?.text, 'I placed my SOL long: $19.83 at 3×, stop $69.42. With the trend.')
  assert.equal(byKey.get(`lp:${skipped}`)?.text, 'I asked you first about my SOL long with real money: $20 at 3×, −$1.25 at its stop.')
  assert.deepEqual([byKey.get(`lp-skip:${skipped}`)?.skipped, byKey.get(`lp-skip:${skipped}`)?.text], [1, 'You skipped my SOL long.'])
  assert.equal(byKey.get(`lp-exp:${expired}`)?.text, 'No answer on my SOL long, so I let it go.')
  assert.equal(byKey.get(`lp-exp:${saidYes}`)?.text, 'You said yes to my SOL long, but it didn’t go through, so I let it go.')
  const n = rows.length
  steps.fillSteps(wallet, true)
  assert.equal(keyed().length, n, 'filling again adds nothing')
})

test('the agent’s own words replace a filled-in step under the same key, and keyless steps just add', () => {
  const n = keyed().length
  steps.step(wallet, 'practice', 'place', 'I opened a $12 long on SOL at 3×, stop $68.60. Claude said take it.', { key: `p-open:${agentTrade}`, by: 'claude' })
  assert.equal(keyed().length, n)
  assert.equal(keyed().find(r => r.key === `p-open:${agentTrade}`)?.text, 'I opened a $12 long on SOL at 3×, stop $68.60. Claude said take it.')
  steps.step(wallet, 'practice', 'read', 'I read SOL: the 1-hour trend is up.', { ref: { symbol: 'SOL' } })
  assert.equal(keyed().length, n + 1)
})

test('the screens read it newest first, with since, limit and account', () => {
  const all = steps.stepsOf(wallet, { limit: 500 })
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].at >= all[i].at)
  assert.equal(all[0].job, 'read')
  assert.equal(typeof all[0].id, 'string')
  const close = all.find(s => s.job === 'close')!
  assert.deepEqual(close.ref, { positionId: agentTrade, symbol: 'SOL' })
  assert.equal(close.money, 1.2)
  assert.equal('skipped' in close, false)
  assert.equal(steps.stepsOf(wallet, { limit: 2 }).length, 2)
  assert.ok(steps.stepsOf(wallet, { since: t0 + 1_500, limit: 500 }).every(s => s.at >= t0 + 1_500))
  assert.ok(steps.stepsOf(wallet, { account: 'real', limit: 500 }).every(s => s.account === 'real'))
  // The order, three proposals, the skip and the two that came to nothing.
  assert.equal(steps.stepsOf(wallet, { account: 'real', limit: 500 }).length, 7)
})

test('a close in the engine writes the close and the debrief as it happens, and the fill adds nothing after', () => {
  const id = position({ who: 'agent', status: 'open', opened: now() - 60, context: { why: 'At a level.', by: 'rules' } })
  const closed = closePosition(positionById(id)!, 68.5, 'stop')
  afterClose(closed)
  const rows = keyed()
  const close = rows.find(r => r.key === `p-close:${id}`)!
  assert.equal(close.job, 'close')
  assert.ok(close.money! < 0)
  assert.match(close.text, /^The stop on my SOL long practice trade filled: −\$\d+\.\d\d\.$/)
  assert.ok(rows.find(r => r.key === `p-note:${id}`), 'debrief written')
  const n = rows.length
  steps.fillSteps(wallet, true)
  const after = keyed()
  // The open step comes from the fill (this position was inserted by hand); nothing else is added.
  assert.equal(after.length, n + 1)
  assert.ok(after.find(r => r.key === `p-open:${id}`))
})

test('a debrief is one sentence: the note joined as what the trade did, lower-cased', () => {
  const mine = { who: 'agent' as const, symbol: 'SOL', side: 'long' }
  const yours = { who: 'you' as const, symbol: 'ETH', side: 'short' }
  const say = (p: typeof mine | typeof yours, line: string, where: 'bad' | 'good' = 'bad') => steps.debriefText(p, { [where]: [line], numbers: '+$1.20 after fees $0.04.' })
  assert.equal(say(mine, 'It went against the 1-hour trend.'), 'My SOL long went against the 1-hour trend.')
  assert.equal(say(mine, 'It ran 3.1% your way at best; you closed at 1.2%.', 'good'), 'My SOL long ran 3.1% your way at best; you closed at 1.2%.')
  assert.equal(say(mine, 'Took profit at your target, as planned.', 'good'), 'My SOL long took profit at your target, as planned.')
  assert.equal(say(yours, 'Liquidated. At 10× your liquidation was 9.5% away, and price got there.'), 'Your ETH short was liquidated: at 10× your liquidation was 9.5% away, and price got there.')
  assert.equal(say(yours, 'No stop loss. At worst it was 3% against you, 30% of the margin at 10×.'), 'Your ETH short had no stop loss: at worst it was 3% against you, 30% of the margin at 10×.')
  assert.equal(say(yours, 'No stop loss: only liquidation would have closed it.'), 'Your ETH short had no stop loss: only liquidation would have closed it.')
  assert.equal(say(yours, 'You got in after a move of 4.2% in the hour before.'), 'Your ETH short came after a move of 4.2% in the hour before.')
  assert.equal(say(yours, 'Opened right after a loss, and bigger than that trade.'), 'Your ETH short was opened right after a loss, and bigger than that trade.')
  assert.equal(say(mine, 'Bought at a level that held before.', 'good'), 'My SOL long was bought at a level that held before.')
  assert.equal(say(yours, 'Shorted at a level that turned price down before.', 'good'), 'Your ETH short was opened at a level that turned price down before.')
  assert.equal(say(mine, 'With the 1-hour trend.', 'good'), 'My SOL long went with the 1-hour trend.')
  assert.equal(say(yours, 'At 10×, a move of 2% cost 20% of the margin.'), 'Your ETH short lost 20% of the margin on a move of 2% at 10×.')
  assert.equal(say(yours, 'Fees were 4.1% of your margin: at 10× you pay fees on the whole $1,000.00 position.'), 'Your ETH short paid fees of 4.1% of your margin: at 10× you pay fees on the whole $1,000.00 position.')
  assert.equal(say(mine, 'Something new the notes say.'), 'My SOL long: something new the notes say.')
  assert.equal(steps.debriefText(mine, { good: [], bad: [], numbers: '+$1.20 after fees $0.04.' }), 'My SOL long ended at +$1.20 after fees $0.04.')
  assert.equal(steps.debriefText(mine, null), null)
  // Closed by its rule: the close says so and by what, so this only adds what else there is to say.
  const byRule = 'Closed by its rule: RSI is over 70 on the 1-hour chart.'
  assert.equal(steps.debriefText(mine, { good: [byRule], bad: [], numbers: '+$1.20 after fees $0.04.' }), null)
  assert.equal(steps.debriefText(mine, { good: [byRule, 'With the 1-hour trend.'], bad: [], numbers: '+$1.20 after fees $0.04.' }), 'My SOL long went with the 1-hour trend.')
})

test('the heartbeat: next look while your agent is on, nothing while it is off or the engine is down', () => {
  assert.deepEqual(steps.lookFor(wallet), { lastLookAt: null, nextLookAt: null })
  const t = now()
  steps.beat(t - 5, t + 55)
  assert.deepEqual(steps.lookFor(wallet), { lastLookAt: null, nextLookAt: null }, 'agent off on both accounts')
  db().prepare("UPDATE agents SET status = 'trading' WHERE wallet = ?").run(wallet)
  assert.deepEqual(steps.lookFor(wallet), { lastLookAt: t - 5, nextLookAt: t + 55 })
  db().prepare("UPDATE agents SET status = 'asking' WHERE wallet = ?").run(wallet)
  assert.equal(steps.lookFor(wallet).nextLookAt, t + 55)
  steps.beat(t - 70, t - 10)
  assert.equal(steps.lookFor(wallet).nextLookAt, now(), 'a look running long: the next one is now')
  steps.beat(t - 400, t - 340)
  assert.deepEqual(steps.lookFor(wallet), { lastLookAt: t - 400, nextLookAt: null }, 'engine down')
})

test('an old practice session’s agent stays still: it isn’t moved to calls and the engine never looks for it', async () => {
  const { agentsTick } = await import('../lib/agent/trader')
  db().prepare("UPDATE agents SET status = 'learning' WHERE wallet = ?").run(wallet)
  const learned = JSON.stringify({ strategy: { markets: ['SOL'] } })
  const asking = 'guest_0123456789abcdef'
  const trading = 'guest_fedcba9876543210'
  for (const [g, status] of [[asking, 'asking'], [trading, 'trading']]) {
    ensureUser(g)
    db().prepare('UPDATE agents SET status = ?, learned = ?, trained_on = 5 WHERE wallet = ?').run(status, learned, g)
  }
  assert.equal(await agentsTick(), 0)
  const statusOf = (w: string) => (db().prepare('SELECT status FROM agents WHERE wallet = ?').get(w) as { status: string }).status
  assert.equal(statusOf(asking), 'asking', 'not moved to calls')
  const opened = db().prepare("SELECT COUNT(*) AS n FROM positions WHERE wallet IN (?, ?) AND who = 'agent'").get(asking, trading) as { n: number }
  const said = db().prepare('SELECT COUNT(*) AS n FROM agent_steps WHERE wallet IN (?, ?)').get(asking, trading) as { n: number }
  assert.deepEqual([opened.n, said.n], [0, 0])
})
