import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DB_FILE = join(tmpdir(), `nacvik-paths-${process.pid}.db`)

/**
 * A closed trade as it went, in units of what it risked: what an agent's ring is wound from. It never asks the exchange
 * for anything, says no more than is known, and doesn't change once a trade is over.
 */

const { lineTo, pathBetween, withPaths, PATH_N } = await import('../lib/agent/path')
const { pathsOf, practicePaths } = await import('../lib/agent/paths')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { keptCandles } = await import('../lib/markets/history')

const M15 = 900_000
const T0 = Math.floor((Date.now() - 6 * 3_600_000) / M15) * M15
const bar = (i: number, c: number) => ({ ts: T0 + i * M15, o: c, h: c + 1, l: c - 1, c, v: 1 })

test('0 where it opened, −1 at its stop, and a short reads the same way round', () => {
  const long = { side: 'long' as const, entry: 100, exit: 98, stop: 98 }
  assert.deepEqual(lineTo(long), [0, -1])
  assert.deepEqual(lineTo({ ...long, exit: 104 }), [0, 2])
  assert.deepEqual(lineTo({ side: 'short', entry: 100, exit: 96, stop: 102 }), [0, 2])
  // With no stop, a unit is 1% of the price. A stop on the entry says nothing about the risk either.
  assert.deepEqual(lineTo({ ...long, stop: null }), [0, -2])
  assert.deepEqual(lineTo({ ...long, stop: 100 }), [0, -2])
  assert.deepEqual(lineTo({ ...long, stop: 99.99 }), [0, -9.99])
})

test('it goes through the candles that closed while it was open, and no others', () => {
  const t = { side: 'long' as const, entry: 100, exit: 104, stop: 98, openedAt: T0 + 60_000, closedAt: T0 + 6 * M15 + 60_000 }
  const cs = [bar(-1, 50), bar(0, 100), bar(1, 99), bar(2, 99), bar(3, 101), bar(4, 103), bar(5, 103), bar(6, 500), bar(7, 500)]
  const p = pathBetween(t, cs, M15)
  assert.equal(p.length, PATH_N)
  assert.equal(p[0], 0)
  assert.equal(p.at(-1), 2)
  assert.equal(Math.min(...p), -0.5)
  assert.ok(Math.max(...p) <= 2, 'the 500 after it isn’t its own')
  // No candles for it: only what's known, not a flat line.
  assert.deepEqual(pathBetween(t, [], M15), [0, 2])
})

test('a month of trades on past prices, each from its own candles', () => {
  // A price that never says the same twice, so a candle from beside a trade would show.
  const cs = Array.from({ length: 2_880 }, (_, i) => ({ ts: T0 + i * M15, o: 0, h: 0, l: 0, c: 100 + Math.sin(i / 3) + i / 1_000, v: 1 }))
  // One gap: the exchange was away for two hours.
  cs.splice(700, 8)
  const list = Array.from({ length: 180 }, (_, i) => {
    const at = (T0 + i * 15 * M15) / 1000
    return { symbol: i % 9 === 0 ? 'NOCANDLES' : 'SOL', side: i % 2 ? ('short' as const) : ('long' as const), at, entry: 100 + i / 50, stop: i % 2 ? 102 + i / 50 : 98 + i / 50, exitAt: i === 179 ? null : at + 450 + (i % 14) * 900, exit: i === 179 ? null : 101 }
  })
  const drawn = withPaths(list, s => (s === 'SOL' ? cs : undefined), M15)
  assert.equal(drawn.length, 180)
  let bent = 0
  for (const [i, t] of drawn.entries()) {
    const { path, ...rest } = t
    assert.deepEqual(rest, list[i], 'nothing else about it changes')
    if (t.symbol !== 'SOL' || t.exitAt == null) {
      assert.equal(path, undefined)
      continue
    }
    assert.deepEqual(path, pathBetween({ side: t.side, entry: t.entry, exit: t.exit!, stop: t.stop, openedAt: t.at * 1000, closedAt: t.exitAt * 1000 }, cs, M15), `trade ${i}`)
    if (path!.length === PATH_N) bent++
  }
  assert.ok(bent > 100, `${bent} with candles of their own`)
})

test('its practice is read from the candles already kept, once', () => {
  const w = 'Paths1111111111111111111111111111111111111'
  ensureUser(w)
  keptCandles('SOL') // makes the table
  const put = db().prepare('INSERT OR REPLACE INTO pac_m15 (symbol, ts, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, 1)')
  for (let i = 0; i < 12; i++) put.run('SOL', T0 + i * M15, 100, 101, 99, 100 + (i % 3))
  const add = (symbol: string, opened: number, closed: number | null) =>
    Number(
      db()
        .prepare(
          `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, pnl, reason, hi, lo)
           VALUES (?, 'agent', ?, ?, 'perp', 'long', 3, 20, 25, 75, 0.75, 100, 70, 98, 104, 0, 0, ?, ?, ?, ?, ?, ?, ?, 104, 98)`,
        )
        .run(w, `pac-${symbol}`, symbol, opened, closed ? 'closed' : 'open', opened, closed, closed ? 104 : null, closed ? 3 : null, closed ? 'target' : null).lastInsertRowid,
    )
  const sec = (i: number) => (T0 + i * M15) / 1000
  const a = add('SOL', sec(1), sec(9))
  const b = add('BONK', sec(1), sec(9))
  add('SOL', sec(1), null)
  const got = practicePaths(w)
  assert.deepEqual(Object.keys(got).map(Number).sort(), [a, b].sort(), 'an open trade isn’t over yet')
  assert.equal(got[a].length, PATH_N)
  assert.deepEqual(got[b], [0, 2], 'no candles kept for it: where it opened and where it closed')
  // Its candles are cleared out one day; its path stays.
  db().prepare('DELETE FROM pac_m15').run()
  assert.deepEqual(practicePaths(w), got)
  // One that closed a moment ago may still be missing its last candles, so it's worked out again until it has them.
  const c = add('SOL', Math.floor(Date.now() / 1000) - 7_200, Math.floor(Date.now() / 1000) - 60)
  assert.deepEqual(practicePaths(w)[c], [0, 2])
  for (let i = 0; i < 40; i++) put.run('SOL', T0 + i * M15, 100, 101, 99, 101)
  assert.equal(practicePaths(w)[c].length, PATH_N)
  assert.deepEqual(pathsOf(w).you, {})
  assert.deepEqual(Object.keys(pathsOf(w).agent).length, 3)
})
