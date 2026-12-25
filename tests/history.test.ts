import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'

/**
 * The kept price history every read of a pair comes from: each 15-minute candle asked for once, only what's new, shared
 * by the engine and the site; the same read as a fresh page gives; and no moment to act on when a candle is missing.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-history-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { closedCandles, historyDeps, hoursOf, liveCandles, behind, formingAt, forgetHistory, KEEP_DAYS } = await import('../lib/markets/history')
const { readCandles } = await import('../lib/agent/market-read')
const { db } = await import('../lib/db')

const M15 = 900_000
const H1 = 3_600_000
const T0 = Math.floor(Date.UTC(2026, 11, 20) / H1) * H1

/** A price path anyone can ask for: the exchange, for these tests. */
const px = (i: number) => 100 + 6 * Math.sin(i / 37) + 2.5 * Math.sin(i / 7.3) + 0.6 * Math.sin(i * 1.7)
const candleAt = (ts: number): Candle => {
  const i = ts / M15 - T0 / M15 + 5000
  const o = px(i)
  const c = px(i + 1)
  return { ts, o, h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, c, v: 10 }
}
const between = (start: number, end: number) => {
  const out: Candle[] = []
  for (let ts = Math.ceil(start / M15) * M15; ts <= end; ts += M15) out.push(candleAt(ts))
  return out
}
let asked: { symbol: string; start: number; end: number }[] = []
let missing = new Set<number>()
beforeEach(() => {
  asked = []
  missing = new Set()
  forgetHistory()
  historyDeps.candles = async (symbol, start, end) => {
    asked.push({ symbol, start, end })
    return between(start, end).filter(c => !missing.has(c.ts))
  }
})
const at = (min: number) => T0 + min * 60_000

test('asked once a candle, only for what is new, and what one process read the other has', async () => {
  const first = await closedCandles('AAA', { now: at(1) })
  assert.equal(asked.length, 1)
  assert.equal(first.length, KEEP_DAYS * 96)
  assert.equal(first[first.length - 1].ts, T0 - M15, 'the last closed one, not the one forming')
  for (const m of [2, 5, 14]) await closedCandles('AAA', { now: at(m) })
  assert.equal(asked.length, 1, 'nothing more until the next candle closes')
  await closedCandles('AAA', { now: at(15) + 3000 })
  assert.equal(asked.length, 1, 'a candle is read a few seconds after it closes')
  const next = await closedCandles('AAA', { now: at(15) + 9000 })
  assert.equal(asked.length, 2)
  assert.equal(next[next.length - 1].ts, T0)
  assert.ok(asked[1].start >= T0 - 3 * M15, 'only the end of it')
  assert.equal(next.length, KEEP_DAYS * 96)
  forgetHistory() // the other process, with the same database
  assert.deepEqual(await closedCandles('AAA', { now: at(16) }), next)
  assert.equal(asked.length, 2)
  assert.deepEqual(next, between(at(15) - KEEP_DAYS * 86_400_000, T0), 'and it is what the exchange has')
})

test('a candle the exchange shows late is asked for again, and until then there is no moment to act on', async () => {
  await closedCandles('BBB', { now: at(1) })
  missing.add(T0)
  const early = await closedCandles('BBB', { now: at(15) + 10_000 })
  assert.equal(behind(early, at(15) + 10_000), true)
  missing.delete(T0)
  const late = await closedCandles('BBB', { now: at(16) })
  assert.equal(asked.length, 3, 'asked again on the next look')
  assert.equal(behind(late, at(16)), false)
  // One the exchange never shows stops being asked for after three minutes: a quiet pair costs one read a candle.
  missing.add(T0 + M15)
  for (const m of [30.2, 31, 32, 33.2, 34, 36, 40]) await closedCandles('BBB', { now: at(m) })
  assert.ok(asked.length <= 7, `${asked.length} reads`)
  assert.equal(behind(await closedCandles('BBB', { now: at(41) }), at(41)), true)
})

test('while a candle is late, everyone who asks in the next seconds gets the same answer: one page, not one each', async () => {
  await closedCandles('LATE', { now: at(1) })
  missing.add(T0)
  const first = await closedCandles('LATE', { now: at(15) + 10_000 })
  assert.equal(asked.length, 2)
  for (const s of [12, 20, 29]) assert.deepEqual(await closedCandles('LATE', { now: at(15) + s * 1000 }), first)
  assert.equal(asked.length, 2, 'the next three paid nothing')
  missing.delete(T0)
  assert.equal(behind(await closedCandles('LATE', { now: at(15) + 31_000 }), at(15) + 31_000), false, 'then it asks again')
  assert.equal(asked.length, 3)
})

test('two looks at once share one read, and a tap of yours never waits on practice’s', async () => {
  let go!: () => void
  const gate = new Promise<void>(r => (go = r))
  const real = historyDeps.candles
  historyDeps.candles = async (s, a, b, kind) => {
    if (kind === 'background') await gate
    return real(s, a, b, kind)
  }
  const waiting = [closedCandles('CCC', { now: at(1), kind: 'background' }), closedCandles('CCC', { now: at(1), kind: 'background' })]
  const yours = await closedCandles('CCC', { now: at(1), kind: 'user' })
  assert.equal(yours.length, KEEP_DAYS * 96)
  go()
  const [a, b] = await Promise.all(waiting)
  assert.deepEqual(a, yours)
  assert.deepEqual(b, yours)
  assert.equal(asked.length, 2)
})

test('a look from what is kept is the look a fresh page gives: same trend, levels, RSI and moments', async () => {
  let moments = 0
  for (let k = 0; k < 60; k++) {
    const now = at(15 * 13 * k + 7)
    const price = candleAt(formingAt(now)).o + 0.17
    const kept = liveCandles(await closedCandles('DDD', { now }), price, now)
    // A fresh page: the exchange's own last 120 quarter hours and 160 hours, each with the one forming now, whose
    // open and extremes so far are drawn from the same price.
    const open = formingAt(now)
    const last = candleAt(open - M15).c
    const forming = { ts: open, o: last, h: Math.max(last, price), l: Math.min(last, price), c: price, v: 0 }
    const m15 = [...between(open - 119 * M15, open - M15), forming]
    const hour = Math.floor(open / H1) * H1
    const h1: Candle[] = []
    for (let ts = hour - 159 * H1; ts <= hour; ts += H1) {
      const q = [...between(ts, Math.min(ts + H1, open) - 1), ...(ts === hour ? [forming] : [])]
      h1.push({ ts, o: q[0].o, h: Math.max(...q.map(c => c.h)), l: Math.min(...q.map(c => c.l)), c: q[q.length - 1].c, v: 0 })
    }
    const a = readCandles(kept.m15, kept.h1, price)
    const b = readCandles(m15, h1, price)
    for (const key of Object.keys(b) as (keyof typeof b)[]) {
      const [x, y] = [a[key], b[key]]
      if (typeof x === 'number' && typeof y === 'number') assert.ok(Math.abs(x - y) < 1e-9, `${key} at look ${k}: ${x} and ${y}`)
      else assert.deepEqual(x, y, `${key} at look ${k}`)
    }
    if (a.bouncedSupport || a.rejectedResistance || a.heldPullbackUp || a.heldPullbackDown) moments++
  }
  assert.ok(moments > 5, `${moments} moments in the looks compared`)
})

test('hours: first open, highest high, lowest low, last close', () => {
  const q = between(T0, T0 + 2 * H1 - 1)
  const h = hoursOf(q)
  assert.equal(h.length, 2)
  assert.deepEqual([h[0].o, h[0].c], [q[0].o, q[3].c])
  assert.equal(h[1].h, Math.max(...q.slice(4).map(c => c.h)))
  assert.equal(h[1].v, 40)
  // What is too old to read is let go.
  assert.ok((db().prepare("SELECT MIN(ts) AS t FROM pac_m15 WHERE symbol = 'AAA'").get() as { t: number }).t >= T0 - (KEEP_DAYS + 1) * 86_400_000)
})
