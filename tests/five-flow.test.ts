import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The whole road to graduating, on a throwaway database: a full practice curve, the Five, 100.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-five-'))
process.env.DB_FILE = path.join(dir, 'test.db')

type M = typeof import('../lib/days/days')
let m: M
let dbm: typeof import('../lib/db')

const WARMUP = 240
/** A synthetic day: a calm warmup, then the day's path (a crash, a pump or barely anything). */
function day(kind: 'crash' | 'pump' | 'quiet', seed: number) {
  const out = []
  let p = 100
  const t0 = Date.UTC(2024, 0, 1 + seed * 10)
  for (let i = 0; i < WARMUP + 48; i++) {
    const k = i - WARMUP
    const drift = k < 0 ? Math.sin(i / 7) * 0.08 : kind === 'crash' ? -0.6 : kind === 'pump' ? 0.7 : Math.sin(k / 3) * 0.05
    const o = p
    p = Math.max(1, p + drift)
    out.push({ ts: t0 + i * 3_600_000, o, h: Math.max(o, p) + 0.15, l: Math.min(o, p) - 0.15, c: p, v: 0 })
  }
  return out
}

before(async () => {
  dbm = await import('../lib/db')
  m = await import('../lib/days/days')
  const d = dbm.db()
  const put = d.prepare("INSERT INTO days (id, coin, symbol, name, kind, start_ts, end_ts, hours_per_candle, max_leverage, warmup, candles, source, move, created_at) VALUES (?, 'solana', 'SOL', 'Solana', ?, 0, 0, 1, 25, ?, ?, 'test', 0, 0)")
  const kinds = ['crash', 'crash', 'crash', 'pump', 'pump', 'quiet', 'quiet'] as const
  kinds.forEach((k, i) => put.run(`t-${k}-${i}`, k, WARMUP, JSON.stringify(day(k, i))))
  // Ten clean practice trades over four days (only three a day count): the practice part, full.
  const pos = d.prepare(
    "INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context) VALUES ('w-five', 'you', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 100, 300, 3, 100, 70, 98, 104, 0.12, 0, ?, 'closed', ?, ?, 101, 0.12, 2.76, 'manual', 101, 99.5, ?)",
  )
  const ctx = JSON.stringify({ side: 'long', leverage: 3, riskPct: 0.1, stopPct: 0.02, targetPct: 0.04, chased: false, lastResult: 'win', sinceLastMin: 120, sizeVsLast: 1 })
  const base = 1_800_000_000
  for (let i = 0; i < 10; i++) {
    const at = base + Math.floor(i / 3) * 86_400 + (i % 3) * 3_600
    pos.run(at, at - 600, at, ctx)
  }
})

test('the curve is full at 80 after ten clean trades over four days, and the Five opens', () => {
  const c = m.curves('w-five').you
  assert.equal(c.value, 80)
  assert.equal(c.graduated, false)
  const e = m.startExam('w-five')
  assert.equal(e.days.length, 5)
  assert.equal(e.finished, false)
  // Two crashes, a pump and a quiet day are always in it.
  const ids = JSON.parse((dbm.db().prepare('SELECT day_ids FROM exams WHERE id = ?').get(e.id) as { day_ids: string }).day_ids) as string[]
  const kinds = ids.map(id => m.getDay(id)!.kind)
  assert.ok(kinds.filter(k => k === 'crash').length >= 2, kinds.join())
  assert.ok(kinds.includes('pump') && kinds.includes('quiet'), kinds.join())
})

test('sitting the Five: five blind days, clean trades with stops, and you graduate at 100', () => {
  for (let n = 1; n <= 5; n++) {
    const v = m.startPlay('w-five', 'exam')
    assert.equal(v.exam?.n, n)
    assert.equal(v.reveal, null)
    // A small trade with a stop: the side that matches the day is hidden, so it's a guess both ways.
    m.stepPlay('w-five', v.id, { kind: 'open', side: n % 2 ? 'short' : 'long', leverage: 2, margin: 50, stopPct: 0.03, targetPct: 0.08 }, 0)
    const done = m.stepPlay('w-five', v.id, null, 10_000)
    assert.ok(done.done && done.reveal, `day ${n} ended`)
  }
  const e = m.examOf('w-five')!
  assert.equal(e.finished, true)
  assert.ok(e.verdict, 'a verdict')
  assert.equal(e.verdict!.liquidated, false)
  assert.equal(e.verdict!.trades, 5)
  assert.equal(e.verdict!.pass, true, JSON.stringify(e.verdict))
  const c = m.curves('w-five').you
  assert.equal(c.passedFive, true)
  assert.equal(c.value, 100)
  assert.equal(c.graduated, true)
  // Passed means passed: no second sitting.
  assert.throws(() => m.startExam('w-five'), /passed the Five/)
})
