import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'

// A throwaway database, set before anything opens one.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-days-'))
process.env.DB_FILE = path.join(dir, 'test.db')

const fixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/sol-ftx-week-2022-11.json'), 'utf8')) as { dayStartTs: number; candles: Candle[] }
const WARMUP = 240
const start = fixture.candles.findIndex(c => c.ts === fixture.dayStartTs)
// The whole collapse, 7 Nov 00:00 to 9 Nov, in 15-minute candles.
const slice = fixture.candles.slice(start - WARMUP)

type M = typeof import('../lib/days/days')
let m: M
let dbm: typeof import('../lib/db')
let engine: typeof import('../lib/replay/engine')
let pos: typeof import('../lib/days/positions')

before(async () => {
  dbm = await import('../lib/db')
  m = await import('../lib/days/days')
  engine = await import('../lib/replay/engine')
  pos = await import('../lib/days/positions')
  dbm.db()
    .prepare("INSERT INTO days (id, coin, symbol, name, kind, start_ts, end_ts, hours_per_candle, max_leverage, warmup, candles, source, move, created_at) VALUES ('sol-test-crash', 'solana', 'SOL', 'Solana', 'crash', ?, ?, 0.25, 25, ?, ?, 'test', -0.3, 0)")
    .run(slice[WARMUP].ts, slice[slice.length - 1].ts, WARMUP, JSON.stringify(slice))
})

test('a Hard Day starts blind: the hours before the open, prices rebased to 100, no coin, no date', () => {
  const v = m.startPlay('w1', 'free')
  assert.equal(v.at, -1)
  assert.equal(v.candles.length, m.CONTEXT)
  assert.equal(v.candles[v.candles.length - 1].c, 100)
  assert.equal(v.reveal, null)
  assert.equal(JSON.stringify(v).includes('SOL'), false)
  assert.equal(JSON.stringify(v).includes('olana'), false)
})

test('starting again picks up the same day, never a fresh one to peek at', () => {
  const a = m.startPlay('w1', 'free')
  const b = m.startPlay('w1', 'free')
  assert.equal(a.id, b.id)
})

test('each step shows exactly one more candle, and a decision lands on the candle you were looking at', () => {
  const v0 = m.startPlay('w2', 'free')
  const v1 = m.stepPlay('w2', v0.id, { kind: 'open', side: 'long', leverage: 3, margin: 100, stopPct: 0.03, targetPct: null, draft: { because: 'dip' } }, 1)
  assert.equal(v1.at, 0)
  assert.equal(v1.candles.length, m.CONTEXT + 1)
  assert.equal(v1.decisions[0].at, -1)
  assert.ok(v1.state.open, 'the long is open')
  assert.equal(v1.state.open!.entry > 100, true, 'filled at the open, plus slippage')
})

test('a stop past the liquidation price and a second trade on top are refused in plain words', () => {
  const v0 = m.startPlay('w3', 'free')
  assert.throws(() => m.stepPlay('w3', v0.id, { kind: 'open', side: 'long', leverage: 10, margin: 100, stopPct: 0.2 }, 0), /liquidated .* away/)
  m.stepPlay('w3', v0.id, { kind: 'open', side: 'short', leverage: 2, margin: 50, stopPct: 0.05 }, 0)
  assert.throws(() => m.stepPlay('w3', v0.id, { kind: 'open', side: 'long', leverage: 2, margin: 50, stopPct: 0.05 }, 0), /already have a trade open/)
})

test('someone else can’t step your day', () => {
  const v0 = m.startPlay('w4', 'free')
  assert.throws(() => m.stepPlay('intruder', v0.id, null, 1), /isn’t yours/)
})

test('a 10× long with no stop on the FTX day is liquidated, and the server’s result is the engine’s', () => {
  const v0 = m.startPlay('w5', 'free')
  m.stepPlay('w5', v0.id, { kind: 'open', side: 'long', leverage: 10, margin: 200, stopPct: null }, 0)
  let v = m.stepPlay('w5', v0.id, null, 1)
  while (!v.done) v = m.stepPlay('w5', v.id, null, 6)
  assert.ok(v.result && v.reveal)
  const t = v.result!.trades[0]
  assert.equal(t.reason, 'liquidated')
  assert.equal(t.pnl, -200)
  assert.equal(v.result!.verdict.pass, false)
  const same = engine.runSession(slice, [{ at: WARMUP - 1, kind: 'open', order: { side: 'long', leverage: 10, margin: 200, stopPct: null, targetPct: null } }], { start: WARMUP - 1, balance: 1000, maxLeverage: 25, hoursPerCandle: 0.25 })
  assert.equal(v.result!.balance, same.balance)
  // The reveal names the coin and shows what each leverage went through from the open.
  assert.equal(v.reveal!.symbol, 'SOL')
  assert.ok(v.reveal!.long.liquidatedAt != null)
  // It's recorded with the read at the moment of the trade, which is what the agent learns from.
  assert.equal(typeof t.ctx.riskPct, 'number')
  assert.equal(t.ctx.riskPct, 0.2)
  assert.ok(t.line && t.line.side === 'long')
})

test('a clean short with a stop fills the curve on the day it was played, and the agent learns it as a SOL trade', () => {
  const v0 = m.startPlay('w6', 'free')
  m.stepPlay('w6', v0.id, { kind: 'open', side: 'short', leverage: 3, margin: 100, stopPct: 0.04, targetPct: 0.1 }, 0)
  let v = m.stepPlay('w6', v0.id, null, 10_000)
  assert.ok(v.done)
  assert.equal(v.result!.trades.length, 1)
  assert.equal(v.result!.clean, 1)
  const c = m.curves('w6')
  assert.equal(c.you.cleanCount, 1)
  assert.equal(c.you.value, 8)
  assert.deepEqual(v.result!.curve, { before: 0, after: 8 })
  const p = pos.dayPositions('w6')
  assert.equal(p.length, 1)
  assert.equal(p[0].market_id, 'pac-SOL')
  assert.ok(p[0].id < 0)
  // A finished day stays finished: stepping again changes nothing.
  v = m.stepPlay('w6', v0.id, { kind: 'wait' }, 1)
  assert.ok(v.done)
})

test('the Five stays shut until the practice curve is full', () => {
  assert.throws(() => m.startExam('w6'), /opens when your curve reaches 80/)
})

test('a guest who only played a Hard Day keeps it when they connect a wallet', async () => {
  const { adoptGuest } = await import('../lib/practice/guest')
  const v0 = m.startPlay('guest_t1', 'free')
  m.stepPlay('guest_t1', v0.id, { kind: 'open', side: 'short', leverage: 3, margin: 100, stopPct: 0.04, targetPct: 0.1 }, 0)
  const done = m.stepPlay('guest_t1', v0.id, null, 10_000)
  assert.ok(done.done)
  assert.equal(adoptGuest('guest_t1', 'WalletT1'), true)
  assert.equal(m.curves('WalletT1').you.cleanCount, 1)
  assert.ok(m.seenBy('WalletT1').size >= 1)
  assert.equal(m.runView('WalletT1', v0.id).done, true)
  // And never into a wallet that already has a record of its own.
  const g2 = m.startPlay('guest_t2', 'free')
  m.stepPlay('guest_t2', g2.id, null, 10_000)
  assert.equal(adoptGuest('guest_t2', 'WalletT1'), false)
})
