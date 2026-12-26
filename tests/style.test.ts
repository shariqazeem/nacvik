import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * How you analyse, read from your marks: the tool you draw most, your zones' usual width, slips left out. When
 * zones are how you analyse, its read counts a dip into its zone the way you mark yours, and it says so once.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-style-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { styleOf, zoneHalfOf, zoneWidthWords } = await import('../lib/agent/style')
const { readCandles } = await import('../lib/agent/market-read')
const { addMark, styleFor, styleNews } = await import('../lib/agent/marks')
const { stepsOf } = await import('../lib/agent/steps')

const T = 1_800_000_000_000
const zone = (p: number, w: number, at = T, gone: number | null = null) => ({ symbol: 'SOL', kind: 'zone' as const, price: p, price2: p * (1 + w), at, gone })
const level = (p: number) => ({ symbol: 'ETH', kind: 'level' as const, price: p, price2: null, at: T, gone: null })

test('how you analyse: the tool you draw most, your zones’ usual width, and slips left out', () => {
  const s = styleOf([zone(100, 0.006), zone(110, 0.004), zone(120, 0.008), level(2000), zone(90, 0.1, T, T + 60_000)])
  assert.equal(s.tool, 'zone')
  assert.deepEqual(s.counts, { level: 1, zone: 3, trend: 0, fib: 0, note: 0 })
  assert.equal(s.marks, 4, 'a zone removed within the hour was a slip')
  assert.deepEqual(s.symbols, ['SOL', 'ETH'])
  assert.equal(s.zoneHalf, 0.003)
  assert.equal(zoneHalfOf(s), 0.003)
  assert.equal(zoneWidthWords(0.003), '0.6% wide')
  // One of each is no style yet; levels draw levels, and their read keeps its own touch.
  assert.equal(styleOf([zone(100, 0.006), level(2000)]).tool, null)
  const lv = styleOf([level(1), level(2), level(3), zone(100, 0.006)])
  assert.equal(lv.tool, 'level')
  assert.equal(zoneHalfOf(lv), null)
  // A zone 10% wide reads as 3% at most.
  assert.equal(styleOf([zone(100, 0.1), zone(100, 0.1)]).zoneHalf, 0.015)
  assert.equal(styleOf([]).tool, null)
})

test('drawn like yours: a dip into a zone your width counts as a touch; outside its own touch it doesn’t', () => {
  const bar = (i: number, c: number, o = c, l = c - 0.05, h = c + 0.05) => ({ ts: T + i * 900_000, o, h, l, c, v: 1 })
  // Quiet hours: its own touch is 0.25%.
  const h1 = Array.from({ length: 40 }, (_, i) => ({ ...bar(i, 101), ts: T - (40 - i) * 3_600_000 }))
  // From $101.50 down to a low of $100.40, 0.4% above your level at $100, then a close back above it.
  const m15 = [bar(0, 101.6), bar(1, 101.5), bar(2, 101.5), bar(3, 101.4), bar(4, 101.5), bar(5, 101.2), bar(6, 100.6, 100.9, 100.4, 100.95), bar(7, 100.6)]
  const yours = [{ price: 100, kind: 'zone' as const, to: 'into your zone $99.500–$100.500' }]
  assert.equal(readCandles(m15, h1, 100.6, 15, yours).bouncedSupport, false)
  assert.equal(readCandles(m15, h1, 100.6, 15, yours, 0.005).bouncedSupport, true, 'zones 1% wide: 0.4% above is inside')
  assert.equal(readCandles(m15, h1, 100.6, 15, yours, 0.002).bouncedSupport, false, 'zones 0.4% wide: still outside')
})

test('it reads your style from your marks and says so once when zones become how you analyse', () => {
  const w = 'StyleWallet111111111111111111111111111111111'
  addMark(w, 'SOL', { kind: 'zone', price: 100, price2: 100.8 }, T)
  styleNews(w)
  assert.equal(stepsOf(w).length, 0, 'one zone is no style yet')
  addMark(w, 'SOL', { kind: 'zone', price: 104, price2: 104.8 }, T + 1000)
  styleNews(w)
  styleNews(w)
  const said = stepsOf(w).filter(s => s.text.startsWith('You draw zones'))
  assert.equal(said.length, 1)
  assert.match(said[0].text, /^You draw zones, about 0\.8% wide\. I draw my levels the same way now, on every pair/)
  assert.equal(styleFor(w).tool, 'zone')
})
