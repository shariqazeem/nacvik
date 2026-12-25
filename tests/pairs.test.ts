import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Its practice beyond your pairs: the busiest in turn, a pair that lost rests for a week, and a pair where its
 * practice holds up is one it may trade for real once unlocked. Your own pairs never rest.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-pairs-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { inTurn, pairRecord, practicePairs, practiceDay, earnedPairs, pairRecords, pairNews, REST_DAYS } = await import('../lib/agent/pairs')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { stepsOf } = await import('../lib/agent/steps')

const P = (symbol: string) => ({ id: `pac-${symbol}`, symbol, maxLeverage: 20 })
const BUSY = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC'].map(P)
const DAY = 86_400

test('the busiest pairs in turn: every pair comes round, a few at a time, the same for every agent', () => {
  const seen = new Set<string>()
  for (let look = 0; look < 5; look++) for (const p of inTurn(BUSY, look, 3)) seen.add(p.symbol)
  assert.equal(seen.size, 5)
  assert.deepEqual(inTurn(BUSY, 7, 3), inTurn(BUSY, 7, 3))
  assert.equal(inTurn(BUSY, 1, 3).length, 3)
  assert.deepEqual(inTurn(BUSY.slice(0, 2), 4, 3).map(p => p.symbol), ['BTC', 'ETH'])
  assert.deepEqual(inTurn([], 3, 3), [])
})

test('a pair rests a week after a loss leaves its last trades there below $0, and comes back after', () => {
  const t = 1_800_000_000
  const lost = [{ pnl: -0.7, closedAt: t }, { pnl: 0.5, closedAt: t - 900 }, { pnl: -0.4, closedAt: t - 1800 }]
  const r = pairRecord('ETH', lost, t + 60)
  assert.equal(r.resting, true)
  assert.equal(r.until, t + REST_DAYS * DAY)
  assert.equal(r.recent, -0.6)
  assert.equal(pairRecord('ETH', lost, t + REST_DAYS * DAY + 1).resting, false, 'back after a week')
  // A win last doesn't rest it, and two trades aren't enough to judge.
  assert.equal(pairRecord('ETH', [{ pnl: 0.2, closedAt: t }, ...lost], t + 60).resting, false)
  assert.equal(pairRecord('ETH', lost.slice(0, 2), t + 60).resting, false)
})

test('earned: five practice trades or more on a pair, $0 or better after fees, and not resting', () => {
  const t = 1_800_000_000
  const five = [0.9, -0.5, 0.9, -0.5, 0.1].map((pnl, i) => ({ pnl, closedAt: t - i * 900 }))
  assert.equal(pairRecord('HYPE', five, t).earned, true)
  assert.equal(pairRecord('HYPE', five.slice(0, 4), t).earned, false)
  assert.equal(pairRecord('HYPE', five.map(x => ({ ...x, pnl: x.pnl - 0.2 })), t).earned, false)
})

test('its pairs this look: yours first and never resting, then the busiest in turn without the resting ones', () => {
  const own = [P('SOL')]
  const recs = [pairRecord('SOL', [{ pnl: -1, closedAt: 10 }, { pnl: -1, closedAt: 9 }, { pnl: -1, closedAt: 8 }], 11), pairRecord('BTC', [{ pnl: -1, closedAt: 10 }, { pnl: -1, closedAt: 9 }, { pnl: -1, closedAt: 8 }], 11)]
  for (let look = 0; look < 5; look++) {
    const ps = practicePairs(own, BUSY, recs, look)
    assert.deepEqual(ps[0], { pair: own[0], yours: true }, 'your pair, even after losses')
    assert.ok(!ps.slice(1).some(x => x.pair.symbol === 'SOL' || x.pair.symbol === 'BTC'))
    assert.ok(ps.slice(1).every(x => !x.yours))
  }
  const earned = [pairRecord('ETH', [0.5, 0.5, -0.3, 0.2, 0.1].map((pnl, i) => ({ pnl, closedAt: 100 - i })), 101), pairRecord('ZEC', [{ pnl: 2, closedAt: 5 }], 6)]
  assert.deepEqual(earnedPairs(own, BUSY, earned).map(p => p.symbol), ['ETH'])
  assert.deepEqual(earnedPairs([P('ETH')], BUSY, earned), [], 'your own pairs are yours already')
})

test('read from its practice: the basics and your strategy apart, and a pair that starts resting is said once', () => {
  const w = 'PairsWallet1111111111111111111111111111111111'
  ensureUser(w)
  const t = Math.floor(Date.now() / 1000)
  const add = (symbol: string, pnl: number, at: number, basics: boolean) =>
    db()
      .prepare(
        "INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, fee_open, funded_at, status, opened_at, closed_at, pnl, hi, lo, context) VALUES (?, 'agent', ?, ?, 'perp', 'long', 3, 20, 25, 75, 1, 75, 50, 0.03, ?, 'closed', ?, ?, ?, 75, 75, ?)",
      )
      .run(w, `pac-${symbol}`, symbol, at - 600, at - 600, at, pnl, JSON.stringify(basics ? { basics: true } : { side: 'long' }))
  add('ETH', -0.4, t - 3000, true)
  add('ETH', 0.3, t - 2000, true)
  add('ETH', -0.6, t - 1000, true)
  add('ETH', 2, t - 500, false)
  const basics = pairRecords(w, { basics: true })
  assert.equal(basics[0].symbol, 'ETH')
  assert.equal(basics[0].trades, 3)
  assert.equal(basics[0].resting, true)
  assert.equal(pairRecords(w, { basics: false, from: 0 })[0].trades, 1)
  // A stock has no price on CoinGecko to check a real order against, and the record says so.
  add('TSLA', 1, t - 100, false)
  const [tsla, eth] = pairRecords(w, { basics: false, from: 0 })
  assert.deepEqual([tsla.symbol, tsla.unpriced, eth.symbol, eth.unpriced], ['TSLA', true, 'ETH', undefined])
  const last = db().prepare("SELECT symbol, context FROM positions WHERE wallet = ? AND pnl = -0.6").get(w) as { symbol: string; context: string }
  pairNews({ wallet: w, ...last })
  pairNews({ wallet: w, ...last })
  const rest = stepsOf(w).filter(s => s.text.startsWith('I’m leaving ETH until'))
  assert.equal(rest.length, 1)
  assert.match(rest[0].text, /my last 3 practice trades there made −\$0\.70 after fees\.$/)
})

test('its day is shared: six practice trades in all, two on one pair at most, so your pair can’t take the whole day', () => {
  assert.deepEqual(practiceDay(2, false), { inAll: 6, onOne: 2 })
  assert.deepEqual(practiceDay(6, false), { inAll: 6, onOne: 2 })
  assert.deepEqual(practiceDay(1, false), { inAll: 6, onOne: 1 }, 'a strategy of one trade a day takes one a pair')
  assert.deepEqual(practiceDay(3, true), { inAll: 3, onOne: 3 }, 'the basics keep their own day')
})

test('your own pair never says it is leaving, whatever its last trades lost there', () => {
  const w = 'PairsWallet2222222222222222222222222222222222'
  ensureUser(w)
  const t = Math.floor(Date.now() / 1000)
  db().prepare("INSERT OR IGNORE INTO agents (wallet, status, updated_at) VALUES (?, 'trading', ?)").run(w, t)
  db().prepare("UPDATE agents SET learned = ?, started_at = ? WHERE wallet = ?").run(JSON.stringify({ strategy: { markets: [P('SOL')] } }), t - 9000, w)
  for (const symbol of ['SOL', 'HYPE'])
    for (const [i, pnl] of [-0.4, 0.1, -0.6].entries())
      db()
        .prepare(
          "INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, fee_open, funded_at, status, opened_at, closed_at, pnl, hi, lo, context) VALUES (?, 'agent', ?, ?, 'perp', 'long', 3, 20, 25, 75, 1, 75, 50, 0.03, ?, 'closed', ?, ?, ?, 75, 75, '{}')",
        )
        .run(w, `pac-${symbol}`, symbol, t - 5000 + i * 900, t - 5000 + i * 900, t - 4500 + i * 900, pnl)
  pairNews({ wallet: w, symbol: 'SOL', context: '{}' })
  pairNews({ wallet: w, symbol: 'HYPE', context: '{}' })
  const said = stepsOf(w).map(s => s.text).filter(x => x.startsWith('I’m leaving'))
  assert.equal(said.length, 1)
  assert.match(said[0], /^I’m leaving HYPE until/)
})
