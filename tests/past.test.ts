import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pastRun, type PastMarket } from '../lib/agent/backtest'
import type { Strategy } from '../lib/agent/learn'
import { PERP_SLIPPAGE, TAKER_FEE } from '../lib/practice/math'
import type { Candle } from '../lib/markets/types'

const M15 = 900_000
const H1 = 3_600_000
const END = Date.UTC(2026, 11, 13, 0, 0)

/** 40 days of 15-minute candles from a seeded walk that trends and pulls back, and the hours built from them. */
function market(seed = 7, drift = 0.0004): PastMarket {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const m15: Candle[] = []
  let p = 100
  for (let ts = END - 40 * 86_400_000; ts < END + M15; ts += M15) {
    const o = p
    const wave = Math.sin(ts / (6 * H1)) * 0.003
    const c = o * (1 + drift + wave + (rnd() - 0.5) * 0.008)
    const h = Math.max(o, c) * (1 + rnd() * 0.004)
    const l = Math.min(o, c) * (1 - rnd() * 0.004)
    m15.push({ ts, o, h, l, c, v: 1 })
    p = c
  }
  const h1: Candle[] = []
  for (const c of m15) {
    const ts = Math.floor(c.ts / H1) * H1
    const last = h1[h1.length - 1]
    if (last && last.ts === ts) {
      last.h = Math.max(last.h, c.h)
      last.l = Math.min(last.l, c.l)
      last.c = c.c
    } else h1.push({ ts, o: c.o, h: c.h, l: c.l, c: c.c, v: 1 })
  }
  return { id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }
}

const S: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.05, leverage: 3, marginPct: 0.1, stopPct: 0.01, targetPct: 0.02, cooldownMin: 60, maxPerDay: 4, rules: [] }
const run = (o: Partial<Parameters<typeof pastRun>[0]> = {}) => pastRun({ s: S, markets: [market()], to: END, marginUsd: 25, leverage: 3, ...o })

test('past prices: its rules take trades on the candles, each closed at its stop or take profit, fees and slippage in', () => {
  const r = run()
  assert.ok(r.trades >= 10, `trades: ${r.trades}`)
  assert.equal(r.days, 30)
  assert.equal(r.to - r.from, 30 * 86_400)
  const m = market()
  for (const t of r.list.filter(t => t.pnl != null)) {
    const open = m.m15.find(c => c.ts === t.at * 1000)
    assert.ok(open, 'it goes in at a candle’s open')
    const mark = open.o
    assert.ok(Math.abs(t.entry - (t.side === 'long' ? mark * (1 + PERP_SLIPPAGE) : mark * (1 - PERP_SLIPPAGE))) < 1e-9)
    // What the trade makes, to the cent: the move from its fill to its exit's fill on $75, less the taker fee both ways.
    const qty = 75 / t.entry
    const exitMark = t.how === 'stop' ? t.stop : t.target
    const exit = t.side === 'long' ? exitMark * (1 - PERP_SLIPPAGE) : exitMark * (1 + PERP_SLIPPAGE)
    const want = (t.side === 'long' ? 1 : -1) * qty * (exit - t.entry) - 75 * TAKER_FEE - qty * exit * TAKER_FEE
    assert.ok(Math.abs((t.pnl ?? 0) - want) <= 0.005 + 1e-9)
    assert.equal(t.pnl, Math.round((t.pnl ?? 0) * 100) / 100)
    assert.ok(t.how === 'stop' ? (t.pnl ?? 0) < 0 : (t.pnl ?? 0) > 0)
  }
  assert.equal(r.pnl, Math.round(r.list.reduce((a, t) => a + (t.pnl ?? 0), 0) * 100) / 100)
  assert.equal(r.curve[r.curve.length - 1], r.pnl)
  assert.equal(r.wins, r.list.filter(t => (t.pnl ?? 0) > 0).length)
})

test('a pair listed two weeks ago is tested on the days it has, and says how many', () => {
  const m = market()
  const from = END - 14 * 86_400_000
  const young: PastMarket = { ...m, m15: m.m15.filter(c => c.ts >= from), h1: m.h1.filter(c => c.ts >= from) }
  const r = run({ markets: [young] })
  // Its first look reads 50 hours, so 14 days of prices are 12 it could trade.
  assert.deepEqual([r.days, r.to - r.from], [12, 12 * 86_400])
  assert.ok(r.list.length > 0 && r.list.every(t => t.at >= r.from))
  assert.equal(run({ markets: [young, { ...market(9), id: 'pac-BTC', symbol: 'BTC' }] }).days, 30, 'with one that has them all, it’s all of them')
})

test('past prices never look ahead: cutting the candles at any moment leaves every earlier decision the same', () => {
  const full = run()
  const m = market()
  for (const days of [3, 9, 17]) {
    const cut = END - days * 86_400_000
    const short: PastMarket = { ...m, m15: m.m15.filter(c => c.ts < cut + M15), h1: m.h1.filter(c => c.ts < cut + H1) }
    const r = pastRun({ s: { ...S }, markets: [short], to: END, marginUsd: 25, leverage: 3 })
    // The same moments, the same sides, the same prices, up to the cut: a decision only ever read the past.
    const before = (l: typeof full.list) => l.filter(t => t.at * 1000 < cut).map(t => `${t.at}:${t.side}:${t.entry.toFixed(6)}`).reverse()
    assert.deepEqual(before(r.list), before(full.list), `cut ${days} days before the end`)
  }
})

test('past prices keep its limits: one trade at a time, its trades a day, and its wait after a loss', () => {
  const r = run({ s: { ...S, maxPerDay: 2, cooldownMin: 120 } })
  const list = [...r.list].reverse()
  const perDay = new Map<number, number>()
  for (let i = 0; i < list.length; i++) {
    const t = list[i]
    const d = Math.floor(t.at / 86_400)
    perDay.set(d, (perDay.get(d) ?? 0) + 1)
    if (i > 0) {
      const prev = list[i - 1]
      assert.ok(prev.exitAt != null && prev.exitAt <= t.at, 'the one before had closed')
      if ((prev.pnl ?? 0) < 0) assert.ok(t.at - (prev.exitAt ?? 0) >= 120 * 60, 'it waited after a loss')
    }
  }
  assert.ok(Math.max(...perDay.values()) <= 2)
})

test('in a candle that reaches both its stop and its take profit, the stop counts', () => {
  const m = market()
  const base = run()
  const t = [...base.list].reverse().find(x => x.pnl != null)
  assert.ok(t)
  // Widen the candle after its entry to touch both.
  const i = m.m15.findIndex(c => c.ts === t.at * 1000)
  const c = m.m15[i]
  m.m15[i] = { ...c, h: Math.max(t.stop, t.target) * 1.01, l: Math.min(t.stop, t.target) * 0.99 }
  const r = pastRun({ s: S, markets: [m], to: END, marginUsd: 25, leverage: 3 })
  const same = r.list.find(x => x.at === t.at)
  assert.equal(same?.how, 'stop')
})

test('your marks count from when you drew them: the look asks for them at its own moment', () => {
  const seen: number[] = []
  run({ yours: (_s, _p, sec) => (seen.push(sec), []) })
  assert.ok(seen.length > 1000)
  assert.ok(seen.every(sec => sec * 1000 < END && sec % 900 === 0))
})

// ---- when its rules don't hold up: one change, picked on the first 20 days, checked on the last 10 ----------------

test('the changes it tries: nearby rules inside its limits, never the ones it has', async () => {
  const { changesOf } = await import('../lib/agent/adapt')
  const cs = changesOf(S)
  assert.ok(cs.length >= 30)
  assert.ok(!cs.some(c => c.entry === S.entry && c.withTrendOnly === S.withTrendOnly && c.stopPct === S.stopPct && c.targetPct === S.targetPct && c.sides.join() === S.sides.join()))
  assert.ok(!cs.some(c => c.entry === 'trend' && !c.withTrendOnly), 'going in with the trend already follows it')
  assert.ok(cs.every(c => c.stopPct >= 0.005 && c.stopPct <= 0.08 && c.targetPct >= 0.0075))
})

test('its pick never sees the last 10 days: change them and the pick stays; a change it offers held up there', async () => {
  const { adaptOf, CHECK_DAYS } = await import('../lib/agent/adapt')
  const m = market(11, -0.0003)
  const i = { s: { ...S, sides: ['long'] as ('long' | 'short')[], entry: 'level' as const, withTrendOnly: true, stopPct: 0.02, targetPct: 0.04 }, markets: [m], to: END, marginUsd: 25, leverage: 3 }
  const a = await adaptOf(i, pastRun(i), { yieldEvery: 0 })
  assert.ok(a.best, 'some change made money on the first 20 days')
  // The last 10 days, redrawn: a different walk from the cut on.
  const cut = END - CHECK_DAYS * 86_400_000
  const other = market(99, 0.0006)
  const at = m.m15.findIndex(c => c.ts >= cut)
  const k = m.m15[at - 1].c / other.m15[at - 1].c
  const m2: PastMarket = { ...m, m15: [...m.m15.slice(0, at), ...other.m15.slice(at).map(c => ({ ...c, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k }))] }
  const hours: Candle[] = []
  for (const c of m2.m15) {
    const ts = Math.floor(c.ts / H1) * H1
    const last = hours[hours.length - 1]
    if (last && last.ts === ts) Object.assign(last, { h: Math.max(last.h, c.h), l: Math.min(last.l, c.l), c: c.c })
    else hours.push({ ...c, ts })
  }
  m2.h1 = hours
  const i2 = { ...i, markets: [m2] }
  const b = await adaptOf(i2, pastRun(i2), { yieldEvery: 0 })
  assert.deepEqual(b.best?.change, a.best?.change, 'the same pick, whatever the last 10 days did')
  for (const x of [a, b])
    if (x.found) {
      assert.ok(x.found.picked.pnl > 0 && x.found.picked.trades >= 5)
      assert.ok(x.found.checked.pnl >= 0 && x.found.checked.trades >= 3)
      assert.ok(x.found.all.pnl >= 0 && x.found.all.pnl > x.base.pnl)
    }
})

test('you take its change: it trades by it, practice and real; back to yours, it doesn’t', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  process.env.DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-past-')), 'test.db')
  const { db } = await import('../lib/db')
  const { coached } = await import('../lib/agent/coach')
  const { answerChange, pastStateOf } = await import('../lib/agent/past')
  const { takenOf } = await import('../lib/agent/change')
  const wallet = 'PastTestWallet11111111111111111111111111111'
  const learned = { ...S, sides: ['long'], entry: 'level', withTrendOnly: true, stopPct: 0.02, targetPct: 0.04 }
  db().prepare('CREATE TABLE IF NOT EXISTS agents (wallet TEXT PRIMARY KEY, status TEXT, learned TEXT, trained_on INTEGER, version INTEGER, started_at INTEGER, updated_at INTEGER)').run()
  db().prepare('INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, ?, ?, 5, 1, 1)').run(wallet, 'trading', JSON.stringify({ strategy: learned }))
  assert.equal(pastStateOf(wallet).state, 'testing')
  assert.throws(() => answerChange(wallet, 'take', () => {}), /no change to answer/)
  // A test that lost, and the change it found.
  const found = { change: { sides: ['short'], entry: 'trend', withTrendOnly: true, stopPct: 0.01, targetPct: 0.02 }, words: 'Short SOL on a bounce in a downtrend, stop 1%, take profit 2%', picked: { trades: 21, wins: 11, pnl: 7.12, from: 1, to: 2 }, checked: { trades: 20, wins: 8, pnl: 1.2, from: 2, to: 3 }, all: { trades: 41, wins: 19, pnl: 8.32 } }
  const { savePast } = await import('../lib/agent/past')
  savePast(wallet, { days: 30, trades: 11, wins: 2, pnl: -8.48, worstDay: -3.18, markets: ['SOL'], from: 0, to: 0, list: [], open: 0, marginUsd: 25, leverage: 3, curve: [0] })
  db().prepare('UPDATE agent_past SET adapt = ? WHERE wallet = ?').run(JSON.stringify({ found, best: found, tried: 44, base: { trades: 11, wins: 2, pnl: -8.48 }, at: 1 }), wallet)
  const st = pastStateOf(wallet)
  assert.equal(st.state === 'ok' && st.adapt?.found?.words, found.words)
  let retested = 0
  assert.deepEqual(answerChange(wallet, 'take', () => retested++), { said: 'It practises the change now.', count: 'again' })
  assert.equal(retested, 1)
  assert.equal(takenOf(wallet)?.words, found.words)
  for (const account of ['practice', 'real'] as const) {
    const c = coached(wallet, learned as Strategy, account)
    assert.deepEqual(c.strategy.sides, ['short'])
    assert.equal(c.strategy.entry, 'trend')
    assert.equal(c.strategy.stopPct, 0.01)
    assert.ok(c.rules.some(r => r.startsWith('Short SOL on a bounce in a downtrend')))
  }
  // Its rules changed, so their test runs again.
  assert.equal(pastStateOf(wallet).state, 'testing')
  answerChange(wallet, 'back', () => retested++)
  assert.equal(takenOf(wallet), null)
  assert.deepEqual(coached(wallet, learned as Strategy, 'practice').strategy.sides, ['long'])
  assert.throws(() => answerChange(wallet, 'back', () => {}), /by your rules already/)
  const said = db().prepare("SELECT text FROM agent_steps WHERE wallet = ? ORDER BY id").all(wallet) as { text: string }[]
  assert.ok(said.some(s => s.text.startsWith('You took my change: Short SOL')))
  assert.ok(said.some(s => s.text.startsWith('Back to your rules.')))
})
