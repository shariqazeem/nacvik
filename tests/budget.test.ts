import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Claude's daily budget, which keeps the founder's credits safe: every call to Claude (Ask, a verdict, a
 * strategy) is counted in the DB before it's made, and none goes out once the day is spent.
 * Past it, verdicts are no trade, practice and real alike (and say so once a day); strategies stay as they
 * are; Ask answers from the record and says so. Ask has its own caps per
 * address and per hour, and a share of the day, so questions alone never stop the agents. Claude here is a
 * fake API on this machine that counts what reaches it; every other request is blocked.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-budget-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
delete process.env.CLAUDE_DAILY_CALLS
delete process.env.CLAUDE_ASK_HOURLY

/** What reached the fake Claude: one entry per request, with the last thing asked. */
const reached: { stream: boolean; asked: string }[] = []
const STRATEGY = { headline: 'You make money on SOL with the trend.', rules: [{ text: 'Trade with the 1-hour trend.', why: 'Against it you lost $3.10.', trades: [1] }], markets: ['pac-SOL'], sides: ['long'], entry: 'trend', withTrendOnly: true, rsi: 30, rangeH: 12, leverage: 3, marginPct: 0.08, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3 }
const sse = (events: Record<string, unknown>[]) => events.map(e => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')
const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw) as { stream?: boolean; messages: { content: string }[] }
  const asked = String(body.messages[body.messages.length - 1].content)
  reached.push({ stream: Boolean(body.stream), asked })
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(
      sse([
        { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '**From** your record: ' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'you win with the trend.' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } },
        { type: 'message_stop' },
      ]),
    )
    return
  }
  const out = asked.includes('Write my strategy') ? STRATEGY : asked.includes('My strategy found a setup') ? { take: false, why: 'Funding is rich; not one your record takes.' } : { sentence: 'I closed my SOL long for +$1.20.' }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify(out) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }))
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
process.env.ANTHROPIC_BASE_URL = base
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.startsWith(base)) return realFetch(input, init)
  throw new Error(`blocked ${url}`)
}) as typeof fetch
after(() => {
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const { NextRequest } = await import('next/server')
const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { newGuestToken, newChallenge, verifyChallenge, COOKIE } = await import('../lib/session')
const { clientIp } = await import('../lib/api')
const budgetLib = await import('../lib/agent/budget')
const { spend, budget, budgetLeft, claudeBackAt, budgetNotice, dailyCalls, capFor, DEFAULT_DAILY_CALLS, ASK_SHARE, PRACTICE_SHARE } = budgetLib
const claude = await import('../lib/agent/claude')
const { verdictFor, verdictDeps } = await import('../lib/agent/verdict')
const { refreshMind, mindOf } = await import('../lib/agent/mind')
const { stepsOf } = await import('../lib/agent/steps')
const { recordAnswer, NO_CLAUDE } = await import('../lib/agent/answer')
const { syncState } = await import('../lib/live/history')
const ask = await import('../app/api/agent/ask/route')
const me = await import('../app/api/me/route')
type Strategy = import('../lib/agent/learn').Strategy
type MarketRead = import('../lib/agent/read').MarketRead

const DAY = 86_400
const reset = () => {
  budget()
  db().exec('DELETE FROM claude_calls; DELETE FROM claude_budget_days; DELETE FROM claude_practice')
}
/** Today's budget, set so that exactly `n` more calls fit. */
const leave = (n: number) => {
  process.env.CLAUDE_DAILY_CALLS = String(budget().used + n)
}
const spendAll = () => leave(0)
/** Today's budget, set so that exactly `n` more practice calls fit (practice stops at its share of the day). */
const leavePractice = (n: number) => {
  process.env.CLAUDE_DAILY_CALLS = String(Math.ceil((budget().used + n) / PRACTICE_SHARE))
}

function guest(): { id: string; cookie: string } {
  const { id, token } = newGuestToken()
  ensureUser(id)
  return { id, cookie: `${COOKIE}=${token}` }
}
/** A wallet signed in the way the app does it. Ask answers wallets only: an old guest session has no record now. */
function someone(): { id: string; cookie: string } {
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const token = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  return { id: wallet, cookie: `${COOKIE}=${token}` }
}
const asking = (who: { cookie: string }, question: string, ip: string) =>
  ask.POST(new NextRequest('http://localhost/api/agent/ask', { method: 'POST', headers: { cookie: who.cookie, 'x-forwarded-for': ip, 'content-type': 'application/json' }, body: JSON.stringify({ question }) }))

/** A closed real trade of yours, as Pacifica's fills (and its stop, when it had one) would put it in the history. */
let fillId = 1_000
function realTrade(wallet: string, o: { pnl: number; stop: number | null; at: number }) {
  syncState(wallet)
  const open = ++fillId
  const close = ++fillId
  const atMs = o.at * 1000
  const put = db().prepare('INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  put.run(open, wallet, open, 'SOL', 'open_long', 2, 70, 70, 0.06, -0.06, 'normal', atMs - 600_000)
  put.run(close, wallet, close, 'SOL', 'close_long', 2, 69, 70, 0.06, o.pnl + 0.06, 'normal', atMs)
  if (o.stop != null)
    db()
      .prepare("INSERT INTO pac_orders (order_id, wallet, symbol, side, type, status, price, stop, amount, filled, reduce_only, parent, at, updated_at) VALUES (?, ?, 'SOL', 'ask', 'stop_loss_market', 'cancelled', NULL, ?, 2, 0, 1, NULL, ?, ?)")
      .run(open + 500_000, wallet, o.stop, atMs - 599_000, atMs)
}

const strategy: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: ['Trades SOL.'] }
const read = { price: 70.8, trend: 'up', move1h: 0.004, move24h: 0.01, rsi15m: 48, rsi1h: 55, support: 69.9, resistance: 72.4, atr1h: 0.008, heldPullbackUp: true } satisfies MarketRead
const setup = (wallet: string, account: 'practice' | 'real') => ({ wallet, account, marketId: 'pac-SOL', symbol: 'SOL', side: 'long' as const, found: 'The 1-hour trend is up and the pullback held.', strategy, rules: [], read, mark: 70.8, recentTrades: [], money: { balance: 1000 } })

test('the count: every kind in one daily total in the DB; Ask has an hourly cap and stops at its share of the day', () => {
  reset()
  assert.equal(dailyCalls(), DEFAULT_DAILY_CALLS)
  for (const bad of ['', 'lots', '-5']) {
    process.env.CLAUDE_DAILY_CALLS = bad
    assert.equal(dailyCalls(), DEFAULT_DAILY_CALLS)
  }
  delete process.env.CLAUDE_DAILY_CALLS
  assert.deepEqual([spend('verdict'), spend('strategy'), spend('words'), spend('ask')], ['ok', 'ok', 'ok', 'ok'])
  assert.deepEqual(budget().byKind, { ask: 1, verdict: 1, strategy: 1, words: 1, tried: 0 })
  assert.equal(budget().used, 4)

  // Ask's hour: full for Ask, the agents carry on.
  assert.equal(spend('ask', { hourCap: 2 }), 'ok')
  assert.equal(spend('ask', { hourCap: 2 }), 'hour')
  assert.equal(spend('verdict'), 'ok')
  assert.equal(budget().used, 6)

  // Ask stops at 80% of the day, practice at 85% and a live test at 92%; an unlocked agent's verdict may use the whole day.
  reset()
  process.env.CLAUDE_DAILY_CALLS = '20'
  assert.deepEqual([ASK_SHARE, PRACTICE_SHARE], [0.8, 0.85])
  assert.deepEqual([capFor('ask', 20), capFor('verdict', 20), capFor('strategy', 20), capFor('verdict', 20, 'test'), capFor('verdict', 20, 'real')], [16, 17, 17, 18, 20])
  // Words someone types stop first: anyone can send those.
  assert.deepEqual([capFor('words', 20), capFor('strategy', 20, 'real')], [14, 17])
  for (let i = 0; i < 16; i++) assert.equal(spend(i % 2 ? 'ask' : 'verdict'), 'ok')
  assert.equal(spend('ask'), 'day')
  assert.deepEqual([budgetLeft(), budgetLeft('real'), claudeBackAt(), claudeBackAt('real')], [true, true, null, null])
  assert.equal(spend('strategy'), 'ok')
  // Practice has had its share: its verdicts and strategies stop; real money carries on.
  assert.deepEqual([spend('verdict'), spend('strategy')], ['day', 'day'])
  assert.deepEqual([budgetLeft(), budgetLeft('real')], [false, true])
  assert.deepEqual([claudeBackAt(), claudeBackAt('real')], [(Math.floor(now() / DAY) + 1) * DAY, null])
  // A live test goes on a little longer, and leaves the last of the day to agents someone unlocked.
  assert.deepEqual([budgetLeft('test'), spend('verdict', { purse: 'test' }), spend('verdict', { purse: 'test' }), budgetLeft('test'), budgetLeft('real')], [true, 'ok', 'day', false, true])
  assert.deepEqual([spend('verdict', { purse: 'real' }), spend('verdict', { purse: 'real' })], ['ok', 'ok'])
  // The day is spent: nothing more, any kind, and the moment it ran out is kept.
  assert.deepEqual([spend('verdict', { purse: 'real' }), spend('verdict'), spend('strategy'), spend('ask')], ['day', 'day', 'day', 'day'])
  const b = budget()
  assert.deepEqual([b.used, b.left, b.limit], [20, 0, 20])
  assert.ok(b.spentAt != null && b.spentAt <= now())
  assert.deepEqual([budgetLeft(), budgetLeft('real')], [false, false])
  assert.equal(claudeBackAt('real'), (Math.floor(now() / DAY) + 1) * DAY)

  // 0 switches Claude off with the key still set.
  reset()
  process.env.CLAUDE_DAILY_CALLS = '0'
  assert.equal(spend('verdict'), 'day')
  assert.equal(budgetLeft(), false)
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('words read for visitors have an hour and a day of their own, and use up nobody else’s', () => {
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
  const { triedDaily, triedHourly } = budgetLib
  assert.deepEqual([triedHourly(), triedDaily()], [30, 80])
  const once = () => spend('tried', { hourCap: 2, dayCap: 3 })
  assert.deepEqual([once(), once(), once()], ['ok', 'ok', 'hour'])
  // An hour later there's room again, until their day is full.
  db().prepare("UPDATE claude_calls SET hour = CASE WHEN hour % 24 = 0 THEN hour + 1 ELSE hour - 1 END WHERE kind = 'tried'").run()
  assert.deepEqual([once(), once()], ['ok', 'day'])
  assert.equal(spend('words', { hourCap: 60 }), 'ok', 'someone with a wallet still can')
  assert.equal(budget().byKind.tried, 3)
  reset()
})

test('the engine says it once each: the day the calls reach their share, and the day the budget runs out', () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  assert.equal(budgetNotice(), null)
  process.env.CLAUDE_DAILY_CALLS = '20'
  spend('ask')
  spend('strategy')
  for (let i = 0; i < 15; i++) spend('verdict')
  assert.equal(
    budgetNotice(),
    "Agents' practice has used its share of Claude for today: 17 of 20 requests (Ask 1, verdicts 15, strategies 1). Until 00:00 UTC agents don't practise; the last 3 requests are kept for agents trading real money.",
  )
  assert.equal(budgetNotice(), null)
  for (let i = 0; i < 3; i++) assert.equal(spend('verdict', { purse: 'real' }), 'ok')
  assert.equal(
    budgetNotice(),
    "Claude's budget for today is spent: 20 of 20 requests (Ask 1, verdicts 18, strategies 1). Until 00:00 UTC no agent practises, trades or proposes; Ask and strategies use their plain versions.",
  )
  assert.equal(budgetNotice(), null)
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('every call to Claude is counted before it goes out, and none goes out once the day is spent', async () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  reached.length = 0
  const draft = await claude.writeStrategy({ trades: [] })
  assert.equal(draft.headline, STRATEGY.headline)
  assert.deepEqual(await claude.callTrade({ setup: 'SOL long' }), { take: false, why: 'Funding is rich; not one your record takes.' })
  let words = ''
  for await (const ev of claude.askStream({ trades: [] }, [], 'What works for me?')) if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') words += ev.delta.text
  assert.equal(words, '**From** your record: you win with the trend.')
  assert.equal(reached.length, 3)
  assert.deepEqual(budget().byKind, { ask: 1, verdict: 1, strategy: 1, words: 0, tried: 0 })

  spendAll()
  const spent = (e: unknown) => e instanceof claude.ClaudeBudgetError && e.why === 'day'
  await assert.rejects(claude.writeStrategy({}), spent)
  await assert.rejects(claude.callTrade({}), spent)
  assert.throws(() => claude.askStream({}, [], 'Anything?'), spent)
  assert.equal(reached.length, 3)
  assert.equal(budget().used, 3)

  // Ask's hourly cap, before anything is sent.
  delete process.env.CLAUDE_DAILY_CALLS
  process.env.CLAUDE_ASK_HOURLY = '1'
  assert.throws(
    () => claude.askStream({}, [], 'Anything?'),
    (e: unknown) => e instanceof claude.ClaudeBudgetError && e.why === 'hour',
  )
  assert.equal(reached.length, 3)
  delete process.env.CLAUDE_ASK_HOURLY
  reset()
})

test('a yes it remembers is for the rules it was given on: an edit, a rule of yours or another strategy asks again', async () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  const wallet = guest().id
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => (asked++, { take: true, why: 'The pullback held.' })
  try {
    const s = setup(wallet, 'practice')
    await verdictFor(s)
    assert.equal((await verdictFor(s))?.fresh, false, 'the same setup on the same rules')
    assert.equal(asked, 1)
    for (const other of [
      { strategy: { ...strategy, stopPct: strategy.stopPct + 0.004 } },
      { strategy: { ...strategy, withTrendOnly: !strategy.withTrendOnly } },
      { rules: ['2× at most.'] },
      {},
    ])
      assert.equal((await verdictFor({ ...s, ...other }))?.fresh, true, JSON.stringify(other))
    assert.equal(asked, 5)
  } finally {
    verdictDeps.callTrade = callTrade
  }
})

test('practice is shared out: one busy agent never uses up the others’ day, and real money never waits for it', async () => {
  const { practiceShare, countPractice, LEAST_PRACTICE } = budgetLib
  reset()
  process.env.CLAUDE_DAILY_CALLS = '200' // practice may use 170 of it
  const [busy, calm] = [guest().id, guest().id]
  assert.deepEqual(practiceShare(busy), { used: 0, cap: 170 }, 'alone, it has all of practice’s part')
  for (let i = 0; i < 85; i++) countPractice(busy)
  assert.equal(budgetLeft('practice', busy), true)
  countPractice(calm)
  assert.deepEqual(practiceShare(busy), { used: 85, cap: 85 })
  assert.deepEqual([budgetLeft('practice', busy), budgetLeft('practice', calm)], [false, true])
  assert.deepEqual([claudeBackAt('practice', calm), claudeBackAt('practice', busy)], [null, budget().resetsAt])
  assert.deepEqual([budgetLeft('test', busy), budgetLeft('real', busy)], [true, true], 'only its practice pauses')
  // It says so once, and asks nothing.
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => (asked++, { take: true, why: 'Yes.' })
  assert.equal(await verdictFor(setup(busy, 'practice')), null)
  assert.equal(asked, 0)
  assert.ok(stepsOf(busy).some(x => /share of Claude for my practice/.test(x.text)))
  assert.equal((await verdictFor(setup(calm, 'practice')))?.take, true)
  assert.deepEqual([asked, practiceShare(calm).used], [1, 2], 'and a call it makes counts')
  verdictDeps.callTrade = callTrade
  // Many agents: each keeps at least a couple of dozen. Yesterday's still count as practising; the day before's are gone.
  for (let i = 0; i < 30; i++) countPractice(guest().id)
  assert.equal(practiceShare(calm).cap, LEAST_PRACTICE)
  reset()
  db().prepare('INSERT INTO claude_practice (day, wallet, calls) VALUES (?, ?, 5), (?, ?, 5)').run(budget().day - 1, 'a', budget().day - 2, 'b')
  assert.deepEqual(practiceShare('c'), { used: 0, cap: 85 })
  delete process.env.CLAUDE_DAILY_CALLS
})

test('no Claude, no trade: past the budget a setup gets no yes, practice and real, even one Claude said yes to', async () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  const wallet = guest().id
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => {
    asked++
    return { take: true, why: 'The trend is up and the pullback held: one your record takes.' }
  }
  after(() => {
    verdictDeps.callTrade = callTrade
  })
  const yes = await verdictFor(setup(wallet, 'practice'))
  assert.equal(yes?.take, true)
  assert.equal(asked, 1)
  assert.equal((await verdictFor(setup(wallet, 'practice')))?.fresh, false)

  spendAll()
  assert.equal(await verdictFor(setup(wallet, 'practice')), null)
  assert.equal(await verdictFor(setup(wallet, 'real')), null)
  assert.equal(await verdictFor(setup(wallet, 'real')), null)
  assert.equal(asked, 1)
  // Said once a day per account, in the agent's log.
  const paused = stepsOf(wallet).filter(s => s.job === 'manage')
  assert.deepEqual(
    paused.map(s => [s.account, s.text, s.skipped]).sort(),
    [
      ['practice', 'I’ve reached today’s share of Claude for my practice. I don’t trade without Claude, so I’m paused until 00:00 UTC.', true],
      ['real', 'I’ve reached today’s limit for Claude calls. I don’t trade without Claude, so I’m paused until 00:00 UTC.', true],
    ],
  )

  // No Claude on the server at all: no trade either, and the rules never decide alone.
  delete process.env.CLAUDE_DAILY_CALLS
  const key = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
  assert.equal(await verdictFor(setup(wallet, 'practice')), null)
  assert.equal(asked, 1)
  process.env.ANTHROPIC_API_KEY = key
  reset()
})

test('practice never pauses real money: past practice’s share a practice setup gets no yes, a real one still does', async () => {
  reset()
  const wallet = guest().id
  const callTrade = verdictDeps.callTrade
  const asked: (string | undefined)[] = []
  verdictDeps.callTrade = async (_setup, o) => {
    asked.push(o?.purse)
    return { take: true, why: 'The trend is up and the pullback held: one your record takes.' }
  }
  after(() => {
    verdictDeps.callTrade = callTrade
  })
  process.env.CLAUDE_DAILY_CALLS = '20'
  for (let i = 0; i < 17; i++) spend('verdict')
  assert.equal(await verdictFor(setup(wallet, 'practice')), null)
  const real = await verdictFor(setup(wallet, 'real'))
  assert.deepEqual([real?.take, real?.fresh, asked], [true, true, ['real']])
  assert.deepEqual(
    stepsOf(wallet).filter(s => s.job === 'manage').map(s => [s.account, s.text]),
    [['practice', 'I’ve reached today’s share of Claude for my practice. I don’t trade without Claude, so I’m paused until 00:00 UTC.']],
  )
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('past the budget the strategy stays as it is, then Claude is back', async () => {
  reset()
  const wallet = guest().id
  reached.length = 0

  spendAll()
  const learned = { trades: 6, wins: 4, pnl: 3, best: [], mistakes: [], strategy, needed: 0 }
  refreshMind(wallet, learned, () => assert.fail('no strategy is written past the budget'))
  await new Promise(r => setTimeout(r, 50))
  assert.equal(mindOf(wallet), null)
  assert.equal(reached.length, 0)

  // Tomorrow, or a bigger budget: Claude writes it, and it counts.
  leavePractice(1)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the strategy was never written')), 5_000)
    refreshMind(wallet, learned, () => {
      clearTimeout(timer)
      resolve()
    })
  })
  assert.equal(mindOf(wallet)?.strategy.headline, STRATEGY.headline)
  assert.equal(reached.length, 1)
  assert.deepEqual([budget().byKind.strategy, budgetLeft()], [1, false])
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('Ask past its share answers from your record, and says so in one plain sentence', async () => {
  reset()
  // An old guest session has no record to answer from: it's sent to connect a wallet, and nothing is spent.
  const old = await asking(guest(), 'How am I doing?', '203.0.113.6')
  assert.equal(old.status, 401)
  assert.match(((await old.json()) as { error: string }).error, /Connect your Solana wallet/)
  assert.equal(budget().used, 0)

  const you = someone()
  const t = now()
  // Your record is your real trades now.
  realTrade(you.id, { pnl: -6, stop: null, at: t - 3_000 })
  realTrade(you.id, { pnl: -4, stop: null, at: t - 2_000 })
  realTrade(you.id, { pnl: 2.5, stop: 68.6, at: t - 1_000 })
  reached.length = 0
  process.env.CLAUDE_DAILY_CALLS = '10'
  for (let i = 0; i < 8; i++) spend('verdict')

  const r = await asking(you, 'What costs me the most?', '203.0.113.7')
  assert.equal(r.status, 200)
  const text = await r.text()
  assert.ok(text.startsWith(`${NO_CLAUDE}\n\n`), text)
  assert.match(text, /What costs you most: Trading without a stop loss\. 2 losing trades had no stop and lost \$10\.00/)
  assert.equal(reached.length, 0)
  assert.equal(budget().used, 8)

  // The same answers without the route, on what it can say from the record.
  assert.equal(recordAnswer(you.id, 'How am I doing?').split('\n\n')[1].split('. ')[0], 'You’ve closed 3 trades, 1 up, −$7.50 in all')
  assert.equal(recordAnswer(you.id, 'What is my strategy?').split('\n\n')[1], 'I don’t have a strategy yet: I need 2 more closed trades of yours.')
  assert.equal(recordAnswer(you.id, 'How did you do?').split('\n\n')[1], 'I haven’t closed a practice trade yet.')
  assert.match(recordAnswer(someone().id, 'Anything?'), /You haven’t closed a trade yet/)
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('Ask with budget left streams Claude in plain words; its hourly cap and the per-address cap answer 429', async () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  reached.length = 0
  const you = someone()
  const r = await asking(you, 'What works for me?', '198.51.100.4')
  assert.equal(r.status, 200)
  assert.equal(await r.text(), 'From your record: you win with the trend.')
  assert.deepEqual([reached.length, budget().byKind.ask], [1, 1])

  // Everyone's questions this hour: the cap holds before anything is sent.
  process.env.CLAUDE_ASK_HOURLY = '1'
  const full = await asking(you, 'And what doesn’t?', '198.51.100.4')
  assert.equal(full.status, 429)
  assert.match(((await full.json()) as { error: string }).error, /a lot of questions right now/)
  assert.equal(reached.length, 1)
  delete process.env.CLAUDE_ASK_HOURLY

  // One address, many wallets: 20 questions an hour, whatever it puts first in X-Forwarded-For.
  process.env.CLAUDE_DAILY_CALLS = String(budget().used)
  for (let i = 0; i < 20; i++) assert.equal((await asking(someone(), 'How am I doing?', `10.0.0.${i}, 192.0.2.9`)).status, 200)
  const capped = await asking(someone(), 'How am I doing?', '10.9.9.9, 192.0.2.9')
  assert.equal(capped.status, 429)
  assert.match(((await capped.json()) as { error: string }).error, /from here/)
  assert.equal((await asking(someone(), 'How am I doing?', '192.0.2.10')).status, 200)
  assert.equal(reached.length, 1)
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})

test('the address is the one nginx saw: the last X-Forwarded-For entry, then X-Real-IP', () => {
  const req = (h: Record<string, string>) => new Request('http://localhost/', { headers: h })
  assert.equal(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' })), '203.0.113.9')
  assert.equal(clientIp(req({ 'x-forwarded-for': '203.0.113.9' })), '203.0.113.9')
  assert.equal(clientIp(req({ 'x-real-ip': '203.0.113.5' })), '203.0.113.5')
  assert.equal(clientIp(req({})), 'local')
})

test('/api/me says when Claude is back while the day is spent', async () => {
  reset()
  delete process.env.CLAUDE_DAILY_CALLS
  const you = guest()
  const get = async () => (await (await me.GET(new NextRequest('http://localhost/api/me', { headers: { cookie: you.cookie } }))).json()) as { ai: boolean; aiPausedUntil: number | null }
  const first = await get()
  assert.deepEqual([first.ai, first.aiPausedUntil], [true, null])
  spendAll()
  assert.equal((await get()).aiPausedUntil, (Math.floor(now() / DAY) + 1) * DAY)
  delete process.env.CLAUDE_DAILY_CALLS
  reset()
})
