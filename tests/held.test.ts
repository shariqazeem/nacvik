import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Whether a mark holds: each time price came to it, it turned (left on the side it came from) or went through.
 * The chart's answers count it on what the chart shows; How you analyse counts it from the hour you drew each mark.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-held-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { heldOf, heldWords, levelBand, lineBand, touchTol, zoneBand } = await import('../lib/agent/held')
const H = 3_600_000
const T0 = Date.UTC(2026, 11, 1)
/** Hourly candles from [low, high] pairs. */
const bars = (xs: [number, number][]) => xs.map(([l, h], i) => ({ ts: T0 + i * H, l, h, c: (l + h) / 2 }))

test('a level: a visit turns when price leaves the side it came from, goes through when it leaves the other', () => {
  const band = levelBand(100, 0.005) // 99.5 to 100.5
  // Above, down to it, back up: turned. Down to it again, then below: through. Below, up into it, still there.
  const cs = bars([[102, 103], [100.2, 101.5], [101, 102], [100, 100.8], [98, 99], [97, 98.5], [99, 100.1]])
  const h = heldOf(cs, band)
  assert.deepEqual(h, { came: 3, turned: 1, through: 1, now: true })
  assert.equal(heldWords(h), 'it turned once and went through once, and it’s there now')
})

test('only visits from the hour you drew it count, and a visit with no side before it is not counted', () => {
  const band = levelBand(100, 0.005)
  const cs = bars([[100, 100.4], [101, 102], [100.1, 101], [101, 102], [100.3, 101], [102, 103]])
  // The first candle touches with nothing before it: where it came from can't be told, so it isn't counted.
  assert.deepEqual(heldOf(cs, band), { came: 2, turned: 2, through: 0, now: false })
  assert.equal(heldWords(heldOf(cs, band)), 'it turned both times')
  // Drawn at the third hour: the two visits after it turned, both times.
  const after2 = heldOf(cs, band, { from: T0 + 2 * H })
  assert.deepEqual(after2, { came: 2, turned: 2, through: 0, now: false })
  assert.equal(heldWords(after2), 'it turned both times')
  assert.equal(heldWords({ came: 3, turned: 0, through: 3, now: false }), 'it went through every time')
  assert.equal(heldWords({ came: 1, turned: 1, through: 0, now: false }), 'it turned')
  assert.equal(heldWords({ came: 1, turned: 0, through: 0, now: true }), 'it’s there now')
})

test('an hour that steps just outside and back is the same visit, once it must clear the band by `away`', () => {
  const band = levelBand(100, 0.005) // 99.5 to 100.5
  // Above, into it, a step just above (100.6 to 100.9), back into it, then well above.
  const cs = bars([[102, 103], [100.2, 101], [100.6, 100.9], [100.1, 100.8], [102, 103]])
  assert.deepEqual(heldOf(cs, band), { came: 2, turned: 2, through: 0, now: false })
  assert.deepEqual(heldOf(cs, band, { away: 0.005 }), { came: 1, turned: 1, through: 0, now: false })
})

test('a zone is its own band; a line moves, and before its first point it is not drawn', () => {
  const z = heldOf(bars([[105, 106], [103, 104.2], [105, 107], [103.5, 104], [101, 102]]), zoneBand(104, 103))
  assert.deepEqual(z, { came: 2, turned: 1, through: 1, now: false })
  // A rising line: 100 at hour 2, up 1 an hour. Candles before hour 2 don't count, even if they'd touch.
  const t = (T0 + 2 * H) / 1000
  const line = lineBand(sec => 100 + (sec - t) / 3600, t, 0.002)
  const cs = bars([[99.9, 100.1], [99, 99.5], [101, 102], [100.9, 101.6], [102.5, 103.5], [102.8, 103.4], [102.5, 103.5]])
  // Hour 2: above the line at 100. Hour 3: touches it at 101. Hour 4: above it at 102, turned. Hour 5: touches it at
  // 103. Hour 6: below it at 104, through.
  assert.deepEqual(heldOf(cs, line), { came: 2, turned: 1, through: 1, now: false })
})

test('touching is a third of an hour’s usual range, between 0.3% and 1.2%', () => {
  assert.equal(touchTol([]), 0.006)
  assert.equal(touchTol(bars(Array.from({ length: 10 }, () => [100, 100.1] as [number, number]))), 0.003)
  assert.equal(touchTol(bars(Array.from({ length: 10 }, () => [90, 110] as [number, number]))), 0.012)
})

test('your marks, from the hour you drew each: levels, zones and lines on your charts now, notes left out', async () => {
  const { addMark, heldFor, removeMark } = await import('../lib/agent/marks')
  const w = 'HeLd1111111111111111111111111111111111111111'
  assert.equal(await heldFor(w, async () => []), null)
  // SOL drifts between 99 and 103 for 20 hours: down to 100 and back up, five times.
  const sol = bars(Array.from({ length: 20 }, (_, i) => (i % 4 === 1 ? [99.8, 100.6] : [101.5, 103]) as [number, number]))
  const level = addMark(w, 'SOL', { kind: 'level', price: 100 }, T0 + 4 * H) // after the first visit
  addMark(w, 'SOL', { kind: 'note', price: 100, t1: (T0 + 5 * H) / 1000, text: 'held again' }, T0 + 4 * H)
  const gone = addMark(w, 'SOL', { kind: 'level', price: 102 }, T0)
  removeMark(w, gone.id, T0 + 3 * H)
  const asked: string[] = []
  const h = await heldFor(w, async s => (asked.push(s), sol))
  assert.deepEqual(asked, ['SOL'])
  assert.ok(level.id > 0)
  // Visits at hours 5, 9, 13 and 17 (hour 1 was before it was drawn): each turned.
  assert.deepEqual(h, { came: 4, turned: 4, through: 0, now: false, marks: 1 })
  // A market that couldn't be read is left out, not counted as nothing happening.
  addMark(w, 'ETH', { kind: 'zone', price: 3000, price2: 3010 }, T0)
  const h2 = await heldFor(w, async s => {
    if (s === 'ETH') throw new Error('down')
    return sol
  })
  assert.equal(h2?.marks, 1)
})
