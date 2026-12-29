import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'
import type { Market } from '../lib/markets/types'
import type { Strategy } from '../lib/agent/learn'

/**
 * Every number counts both fees: the exchange's and Nacvik's. The 30 days a strategy is tested on, your agent's practice,
 * and what the trade screen says an order costs before you've connected anything.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-fees-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.PACIFICA_BUILDER_CODE = 'NACVIK'
process.env.PACIFICA_BUILDER_FEE = '0.0003'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { pastSize, pastStateOf } = await import('../lib/agent/past')
const { pastRun } = await import('../lib/agent/backtest')
const { openPosition, closePosition, ensureUser, takesToOpen } = await import('../lib/practice/book')
const { feeRate } = await import('../lib/client/real')
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`)

const s = {
  markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'own', maxMove1h: 1, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 0, maxPerDay: 6,
  own: { long: [[{ a: { of: 'close', tf: '15m' }, is: 'crosses-above', b: { of: 'number', n: 100 } }]] }, rules: [],
} as unknown as Strategy

test('the 30-day test pays 0.07% each way: the exchange\'s 0.04% and Nacvik\'s 0.03%', () => {
  near(pastSize(s).fee, 0.0007)
  // A price that crosses 100 once and then runs to the take profit.
  const M15 = 900_000, end = Math.floor(Date.UTC(2026, 11, 28) / M15) * M15
  const at = (i: number) => (i < 1500 ? 99 : Math.min(106, 99 + (i - 1499) * 0.6))
  const m15: Candle[] = Array.from({ length: 2000 }, (_, i) => ({ ts: end - (2000 - i) * M15, o: at(i - 1), h: Math.max(at(i - 1), at(i)) + 0.01, l: Math.min(at(i - 1), at(i)) - 0.01, c: at(i), v: 100 }))
  const h1: Candle[] = Array.from({ length: 500 }, (_, k) => { const q = m15.slice(k * 4, k * 4 + 4); return { ts: q[0].ts, o: q[0].o, h: Math.max(...q.map(c => c.h)), l: Math.min(...q.map(c => c.l)), c: q[3].c, v: 400 } })
  const markets = [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }]
  const [both, theirs] = [pastRun({ s, markets, to: end, days: 15, ...pastSize(s) }), pastRun({ s, markets, to: end, days: 15, ...pastSize(s), fee: 0.0004 })]
  assert.equal(both.trades, 1)
  assert.equal(theirs.trades, 1)
  // $75 in and a little more out, at 0.03% each: about 4.6 cents.
  near(theirs.pnl - both.pnl, 0.05, 0.011)
})

test('and so does its practice', async () => {
  ensureUser('fee-wallet')
  const sol = { id: 'pac-SOL', symbol: 'SOL', name: 'SOL', kind: 'perp', price: 60, maxLeverage: 20, liquidity: null, funding: 0 } as unknown as Market
  near(takesToOpen(25, 3), 25 + 75 * 0.0007)
  const p = await openPosition({ market: sol, wallet: 'fee-wallet', who: 'agent', side: 'long', margin: 25, leverage: 3, mark: 60, stop: 58.8, target: 62.4, equity: 1000, context: async () => null } as unknown as Parameters<typeof openPosition>[0])
  near(p.fee_open, 75 * 0.0007)
  const done = closePosition(p, 62.4, 'target')
  near(done.fee_close!, p.qty * done.exit! * 0.0007)
})

test('the trade screen counts Nacvik\'s fee before you connect, and until you approve it on an account that trades already', () => {
  const fee = { fee: 0.0003, words: '0.03%' }
  near(feeRate({ account: null, builder: { ...fee, approved: false }, key: { bound: false } }), 0.0007)
  near(feeRate({ account: null, builder: { ...fee, approved: true }, key: { bound: true } }), 0.0007)
  // An older account that hasn't approved it pays only the exchange's.
  near(feeRate({ account: null, builder: { ...fee, approved: false }, key: { bound: true } }), 0.0004)
  near(feeRate({ account: null, builder: null, key: { bound: false } }), 0.0004)
})

test('a server without a builder code charges nothing of its own', async () => {
  const { builderFrom, feeWith } = await import('../lib/live/builder')
  near(feeWith(0.0004, builderFrom({ code: '', fee: '' })), 0.0004)
  assert.equal(pastStateOf('nobody').state, 'none')
})
