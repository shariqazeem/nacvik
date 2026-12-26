import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'
import type { Strategy } from '../lib/agent/learn'
import type { Own, OwnCond } from '../lib/agent/own'

/**
 * A busy minute on the exchange never costs your agent what it already knows: a good test of its rules stays when the
 * next one can't run, the candles it kept stand in for the newest hours, and a test never runs on half its pairs.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-pastkept-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const past = await import('../lib/agent/past')
const { closedCandles, forgetHistory, hoursOf, historyDeps } = await import('../lib/markets/history')
const kept = past.pastDeps.candlesOf

const M15 = 900_000
/** 40 days of a price that trends and pulls back, to now. */
function candles(seed: number, days = 40): Candle[] {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const end = Math.floor(Date.now() / M15) * M15
  const out: Candle[] = []
  let p = 100
  for (let ts = end - days * 86_400_000; ts <= end; ts += M15) {
    const o = p
    const c = o * (1.0004 + Math.sin(ts / (24 * M15)) * 0.003 + (rnd() - 0.5) * 0.008)
    out.push({ ts, o, h: Math.max(o, c) * (1 + rnd() * 0.004), l: Math.min(o, c) * (1 - rnd() * 0.004), c, v: 1 })
    p = c
  }
  return out
}
const ALL: Record<string, Candle[]> = { SOL: candles(7), BTC: candles(9), YOUNG: candles(5, 2) }
const S: Strategy = { markets: ['SOL', 'BTC'].map(symbol => ({ id: `pac-${symbol}`, symbol, maxLeverage: 20 })), sides: ['long', 'short'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.05, leverage: 3, marginPct: 0.1, stopPct: 0.01, targetPct: 0.02, cooldownMin: 60, maxPerDay: 4, rules: [] }
const give = (w: string, s: Strategy) => {
  ensureUser(w)
  db().prepare("UPDATE agents SET learned = ?, status = 'trading' WHERE wallet = ?").run(JSON.stringify({ strategy: s }), w)
}
const later = () => new Promise(r => setTimeout(r, 20))
const days = (start: number, end: number): Candle[] => Array.from({ length: Math.floor((end - start) / 86_400_000) }, (_, i) => ({ ts: Math.ceil(start / 86_400_000) * 86_400_000 + i * 86_400_000, o: 90, h: 92, l: 88, c: 90 + (i % 2), v: 10 }))

test('a good result stays when the next test of the same rules can’t run, and isn’t tried again every minute', async () => {
  const w = 'PastKept11111111111111111111111111111111111'
  give(w, S)
  let reads = 0
  let busy = false
  past.pastDeps.candlesOf = async symbol => {
    reads++
    if (busy) throw new Error('Pacifica is busy; read later')
    return { m15: ALL[symbol], h1: hoursOf(ALL[symbol]) }
  }
  const run = await past.testPast(w)
  assert.ok(run && run.trades > 0)
  // Six hours on it's due again, on a busy minute.
  db().prepare('UPDATE agent_past SET at = at - 30000 WHERE wallet = ?').run(w)
  busy = true
  past.testPastSoon(w)
  await later()
  const st = past.pastStateOf(w)
  assert.ok(st.state === 'ok' && st.run.pnl === run.pnl && st.run.trades === run.trades, 'the result it had')
  const n = reads
  past.testPastSoon(w)
  await later()
  assert.equal(reads, n, 'the next try waits its half hour')

  // Other rules have no result of their own yet, so there it says it couldn't.
  give(w, { ...S, stopPct: 0.02 })
  assert.equal(past.pastStateOf(w).state, 'testing')
  past.testPastSoon(w)
  await later()
  assert.equal(past.pastStateOf(w).state, 'failed')
  // Back on the first rules, once the exchange answers.
  busy = false
  give(w, S)
  past.testPastSoon(w)
  await later()
  assert.equal(past.pastStateOf(w).state, 'ok')
})

test('a test is of all its pairs: one it can’t read stops it, one too young to test is left out', async () => {
  past.pastDeps.candlesOf = async symbol => {
    if (symbol === 'BTC') throw new Error('Pacifica is busy; read later')
    return { m15: ALL[symbol], h1: hoursOf(ALL[symbol]) }
  }
  await assert.rejects(past.pastMarketsOf(S), /busy/)
  const young = await past.pastMarketsOf({ ...S, markets: ['SOL', 'YOUNG'].map(symbol => ({ id: `pac-${symbol}`, symbol, maxLeverage: 20 })) })
  assert.deepEqual(young.map(m => m.symbol), ['SOL'])
})

test('the candles it kept stand in for the newest hours when the exchange can’t be asked, for up to a day', async () => {
  let down = false
  historyDeps.candles = async (symbol, start, end) => {
    if (down) throw new Error('Pacifica is busy; read later')
    return ALL[symbol].filter(c => c.ts >= start && c.ts <= end)
  }
  const full = await closedCandles('SOL')
  down = true
  const behind = (hours: number) => {
    forgetHistory()
    db().prepare('DELETE FROM pac_m15 WHERE symbol = ? AND ts > ?').run('SOL', full[full.length - 1].ts - hours * 3_600_000)
    db().prepare('UPDATE pac_m15_upto SET upto = 1 WHERE symbol = ?').run('SOL')
  }
  behind(5)
  const c = await kept('SOL')
  assert.equal(c.m15.length, full.length - 20)
  assert.deepEqual(c.h1, hoursOf(c.m15))
  behind(25)
  await assert.rejects(kept('SOL'), /busy/, 'a day behind is too old')
  await assert.rejects(kept('BTC'), /busy/, 'and a pair it never kept has nothing to stand in')
})

test('conditions that look further back than its candles wait for older ones, and a screen can say so', async () => {
  const own: Own = { long: [[{ a: { of: 'close', tf: '1d' }, is: 'above', b: { of: 'ema', tf: '1d', n: 20 } }]] }
  const s: Strategy = { ...S, entry: 'own', own }
  assert.equal(past.stillReading(S), false)
  let go!: () => void
  const gate = new Promise<void>(r => (go = r))
  let reads = 0
  historyDeps.older = async (_symbol, _tf, start, end) => (reads++, await gate, days(start, end))
  past.pastDeps.candlesOf = async symbol => ({ m15: ALL[symbol], h1: hoursOf(ALL[symbol]) })
  assert.equal(past.stillReading(s), true)
  await later()
  assert.deepEqual([past.stillReading(s), reads], [true, 1], 'one page after another')
  go()
  await later()
  assert.deepEqual([past.stillReading(s), reads], [false, 2], 'both pairs were asked for by the first look')
  const [m] = await past.pastMarketsOf(s)
  assert.ok(m.older!['1d']!.length > 300)
  assert.ok((await past.tryStrategy('', s))!.days === 30)
  assert.equal(reads, 2)
})

test('a test that is a lot of work lets everything else in while it works', async () => {
  const cond = (of: 'ema' | 'sma', n: number, tf: '15m' | '1h' = '15m'): OwnCond => ({ a: { of: 'close', tf }, is: 'above', b: { of, tf, n } })
  const rsi = (n: number): OwnCond => ({ a: { of: 'stoch-rsi', tf: '15m', n }, is: 'above', b: { of: 'number', tf: '15m', n: 20 } })
  const own: Own = { long: [[cond('ema', 90), cond('ema', 80), rsi(50)], [cond('ema', 70), rsi(40)]], short: [[cond('ema', 60), rsi(30)]] }
  const s: Strategy = { ...S, entry: 'own', own }
  past.pastDeps.candlesOf = async symbol => ({ m15: [...ALL[symbol]], h1: hoursOf(ALL[symbol]) })
  let [longest, turns, last, on] = [0, 0, performance.now(), true]
  const look = () => {
    const t = performance.now()
    longest = Math.max(longest, t - last)
    last = t
    turns++
    if (on) setImmediate(look)
  }
  setImmediate(look)
  const from = performance.now()
  const markets = await past.pastMarketsOf(s)
  const took = performance.now() - from
  on = false
  assert.equal(markets.length, 2)
  // Pieces of about 8 ms: on a machine busy with other things one may take longer, never as long as all of it.
  if (took > 200) assert.ok(turns > 8 && longest < took / 2, `${turns} turns in ${took.toFixed(0)} ms, the longest ${longest.toFixed(0)} ms`)
  // The run itself then has it all: the same as one that worked it out on the way.
  const { pastRun } = await import('../lib/agent/backtest')
  const o = { s, to: Date.now(), marginUsd: 25, leverage: 3 }
  assert.deepEqual(pastRun({ ...o, markets }), pastRun({ ...o, markets: markets.map(m => ({ ...m, m15: [...m.m15] })) }))
})
