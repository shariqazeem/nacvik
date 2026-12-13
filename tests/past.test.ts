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
    // What the trade makes: the move from its fill to its exit's fill on $75, less the taker fee both ways.
    const qty = 75 / t.entry
    const exitMark = t.how === 'stop' ? t.stop : t.target
    const exit = t.side === 'long' ? exitMark * (1 - PERP_SLIPPAGE) : exitMark * (1 + PERP_SLIPPAGE)
    const want = (t.side === 'long' ? 1 : -1) * qty * (exit - t.entry) - 75 * TAKER_FEE - qty * exit * TAKER_FEE
    assert.ok(Math.abs((t.pnl ?? 0) - want) < 1e-9)
    assert.ok(t.how === 'stop' ? (t.pnl ?? 0) < 0 : (t.pnl ?? 0) > 0)
  }
  assert.equal(r.pnl, Math.round(r.list.reduce((a, t) => a + (t.pnl ?? 0), 0) * 100) / 100)
  assert.equal(r.curve[r.curve.length - 1], r.pnl)
  assert.equal(r.wins, r.list.filter(t => (t.pnl ?? 0) > 0).length)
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
