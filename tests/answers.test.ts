import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'

/**
 * Your agent learns from your answers, not only from your trades: two skips in a row of one market and side
 * and it leaves that trade alone for a day, without asking Claude, and says so once in what it learned;
 * Claude reads your recent answers before every yes or no; and two new answers (skips, corrections, "would
 * you have taken it?") make Claude rewrite your strategy without a new trade of yours, since once you hand
 * over you trade less. Claude here is a fake API on this machine that counts what reaches it.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-answers-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
delete process.env.CLAUDE_DAILY_CALLS

const reached: string[] = []
const STRATEGY = { headline: 'You make money on SOL with the trend.', rules: [{ text: 'Trade with the 1-hour trend.', why: 'Against it you lost $3.10.', trades: [1] }], markets: ['pac-SOL'], sides: ['long'], entry: 'trend', withTrendOnly: true, rsi: 30, rangeH: 12, leverage: 3, marginPct: 0.08, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3 }
const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw) as { messages: { content: string }[] }
  const asked = String(body.messages[body.messages.length - 1].content)
  reached.push(asked)
  const out = asked.includes('Write my strategy') ? STRATEGY : { take: false, why: 'Not one your record takes.' }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify(out) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }))
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
process.env.ANTHROPIC_BASE_URL = base
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith(base)) return realFetch(input, init)
  throw new Error(`blocked ${url}`)
}) as typeof fetch
after(() => {
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { newGuestToken } = await import('../lib/session')
const { ensureProposals, answersOf, leftAlone, skipsSince, SKIPS_TO_LEAVE } = await import('../lib/agent/proposals')
const { verdictFor, verdictDeps } = await import('../lib/agent/verdict')
const { refreshMind, mindOf, answersSince, ANSWERS_TO_REWRITE } = await import('../lib/agent/mind')
const { correct } = await import('../lib/agent/coach')
const { stepsOf } = await import('../lib/agent/steps')
type Strategy = import('../lib/agent/learn').Strategy
type MarketRead = import('../lib/agent/read').MarketRead

const HOUR = 3_600
const DAY = 86_400

function guest(): string {
  const { id } = newGuestToken()
  ensureUser(id)
  return id
}

/** One practice proposal, answered (or not) at `at`. */
function proposal(wallet: string, o: { symbol?: string; side?: 'long' | 'short'; status: 'placed' | 'skipped' | 'expired'; at: number; why?: string }) {
  ensureProposals()
  const symbol = o.symbol ?? 'SOL'
  db()
    .prepare(
      `INSERT INTO agent_proposals (wallet, market_id, symbol, side, margin_usd, leverage, max_leverage, mark, stop, target, worst_usd, best_usd, why, by, status, at, expires_at, answered_at)
       VALUES (?, ?, ?, ?, 50, 3, 20, 70, 68.6, 72.8, -3.1, 6, ?, 'claude', ?, ?, ?, ?)`,
    )
    .run(wallet, `pac-${symbol}`, symbol, o.side ?? 'short', o.why ?? 'It rejected resistance at 72.4.', o.status, o.at - 600, o.status === 'expired' ? o.at : o.at + 600, o.status === 'expired' ? null : o.at)
}

const strategy: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: ['Trades SOL.'] }
const read = { price: 70.8, trend: 'down', move1h: -0.004, move24h: -0.01, rsi15m: 58, rsi1h: 55, support: 69.9, resistance: 71, atr1h: 0.008, rejectedResistance: true } satisfies MarketRead
const setup = (wallet: string, side: 'long' | 'short' = 'short') => ({ wallet, account: 'practice' as const, marketId: 'pac-SOL', symbol: 'SOL', side, found: 'It rejected resistance at 71.', strategy, rules: [], read, mark: 70.8, recentTrades: [], money: { balance: 1000 } })

test('two skips in a row of one market and side, inside a day: it leaves that trade alone until the second-newest skip is a day old', () => {
  const w = guest()
  const t = now()
  assert.equal(SKIPS_TO_LEAVE, 2)
  proposal(w, { status: 'skipped', at: t - 5 * HOUR })
  assert.equal(leftAlone(w, 'SOL', 'short', t), null)
  // A proposal that ran out is no answer: it neither counts nor breaks the run.
  proposal(w, { status: 'expired', at: t - 3 * HOUR })
  proposal(w, { status: 'skipped', at: t - 2 * HOUR })
  assert.deepEqual(leftAlone(w, 'SOL', 'short', t), { until: t - 5 * HOUR + DAY, skips: 2 })
  // Only that market and side.
  assert.equal(leftAlone(w, 'SOL', 'long', t), null)
  assert.equal(leftAlone(w, 'BTC', 'short', t), null)
  // A third skip keeps it away until the second-newest is a day old.
  proposal(w, { status: 'skipped', at: t - HOUR })
  assert.deepEqual(leftAlone(w, 'SOL', 'short', t), { until: t - 2 * HOUR + DAY, skips: 3 })
  // A day on, the older skips are out of the window.
  assert.equal(leftAlone(w, 'SOL', 'short', t + DAY), null)
  // Placing one of that kind ends the run.
  proposal(w, { status: 'placed', at: t - 60 })
  assert.equal(leftAlone(w, 'SOL', 'short', t), null)
  assert.equal(skipsSince(w, t - 6 * HOUR), 3)
  assert.equal(skipsSince(w, t - 90 * 60), 1)
})

test('past two skips a setup of that kind is a no from you: Claude is not asked, and it says why once', async () => {
  const w = guest()
  const t = now()
  proposal(w, { status: 'skipped', at: t - 3 * HOUR })
  proposal(w, { status: 'skipped', at: t - HOUR })
  const callTrade = verdictDeps.callTrade
  let asked = 0
  verdictDeps.callTrade = async () => {
    asked++
    return { take: true, why: 'Rejected resistance: one your record takes.' }
  }
  after(() => {
    verdictDeps.callTrade = callTrade
  })
  const v = await verdictFor(setup(w))
  assert.equal(v?.take, false)
  assert.equal(v?.by, 'you')
  assert.equal(v?.fresh, false)
  assert.match(v?.why ?? '', /^You skipped my last 2 SOL shorts, so I’m leaving SOL shorts alone until \d\d:\d\d UTC( tomorrow)?\.$/)
  await verdictFor(setup(w))
  assert.equal(asked, 0)
  const learned = stepsOf(w).filter(s => s.job === 'learn')
  assert.deepEqual(learned.map(s => s.text), [v?.why])
  // The other side is still Claude's call.
  assert.equal((await verdictFor(setup(w, 'long')))?.take, true)
  assert.equal(asked, 1)
})

test('Claude reads your answers before every yes or no: placed, skipped and no answer, newest first', async () => {
  const w = guest()
  const t = now()
  proposal(w, { symbol: 'ETH', side: 'long', status: 'placed', at: t - 4 * HOUR, why: 'The pullback held.' })
  proposal(w, { status: 'skipped', at: t - 3 * HOUR })
  proposal(w, { symbol: 'BTC', side: 'long', status: 'expired', at: t - 2 * HOUR })
  assert.deepEqual(
    answersOf(w).map(a => [a.symbol, a.side, a.youSaid]),
    [
      ['BTC', 'long', 'no answer'],
      ['SOL', 'short', 'skipped'],
      ['ETH', 'long', 'placed'],
    ],
  )
  const callTrade = verdictDeps.callTrade
  let seen: { myAnswersToYourProposals?: { symbol: string; youSaid: string }[]; myVerdictsOnYourTrades?: unknown[] } = {}
  let purse: string | undefined
  verdictDeps.callTrade = async (s, o) => {
    seen = s as typeof seen
    purse = o?.purse
    return { take: false, why: 'You skipped the last SOL short.' }
  }
  after(() => {
    verdictDeps.callTrade = callTrade
  })
  const v = await verdictFor(setup(w))
  assert.deepEqual([v?.take, v?.by, v?.fresh, purse], [false, 'claude', true, 'practice'])
  assert.deepEqual(
    seen.myAnswersToYourProposals?.map(a => `${a.symbol} ${a.youSaid}`),
    ['BTC no answer', 'SOL skipped', 'ETH placed'],
  )
  assert.deepEqual(seen.myVerdictsOnYourTrades, [])
})

test('two new answers and Claude rewrites your strategy without a new trade of yours; one is not enough', async () => {
  const w = guest()
  const learned = { trades: 6, wins: 4, pnl: 3, best: [], mistakes: [], strategy, needed: 0 }
  const written = () =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the strategy was never written')), 5_000)
      refreshMind(w, learned, () => {
        clearTimeout(timer)
        resolve()
      })
    })
  await written()
  assert.equal(mindOf(w)?.strategy.headline, STRATEGY.headline)
  const back = () => db().prepare('UPDATE agent_minds SET written_at = ? WHERE wallet = ?').run(now() - 600, w)
  back()
  const before = reached.length

  // One answer: it waits for another.
  proposal(w, { status: 'skipped', at: now() - 60 })
  assert.equal(answersSince(w, now() - 300), 1)
  refreshMind(w, learned, () => assert.fail('one answer is not enough'))
  await new Promise(r => setTimeout(r, 50))
  assert.equal(reached.length, before)

  // A correction is the second: Claude rewrites it, and says it read your answers.
  correct(w, 'size', 25, 'practice')
  assert.equal(answersSince(w, now() - 300), ANSWERS_TO_REWRITE)
  await written()
  assert.equal(reached.length, before + 1)
  assert.match(reached[reached.length - 1], /Write my strategy/)
  assert.ok(stepsOf(w).some(s => s.job === 'learn' && s.text === 'I rewrote your strategy from your 6 trades and your 2 latest answers.'))

  // Right after a rewrite, nothing new to read: no call.
  refreshMind(w, learned, () => assert.fail('nothing new since the rewrite'))
  await new Promise(r => setTimeout(r, 50))
  assert.equal(reached.length, before + 1)

  // Written twelve times today, it's written again an hour after the last one, however much is new.
  for (let i = 0; i < 10; i++) db().prepare("INSERT INTO events (wallet, at, kind, text) VALUES (?, ?, 'agent_mind', 'Written.')").run(w, now())
  const more = { ...learned, trades: 7 }
  back()
  refreshMind(w, more, () => assert.fail('ten minutes after the twelfth'))
  await new Promise(r => setTimeout(r, 50))
  assert.equal(reached.length, before + 1)
  db().prepare('UPDATE agent_minds SET written_at = ? WHERE wallet = ?').run(now() - 3_700, w)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('an hour on, it was never written')), 5_000)
    refreshMind(w, more, () => {
      clearTimeout(timer)
      resolve()
    })
  })
  assert.equal(reached.length, before + 2)
})
