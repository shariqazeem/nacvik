import { test } from 'node:test'
import assert from 'node:assert/strict'
import { levelBefore, levelWas } from '../lib/levels'
import { agentRead, readLine } from '../components/venue/lib'
import { decide } from '../lib/agent/decide'
import { readCandles } from '../lib/agent/market-read'
import type { Strategy } from '../lib/agent/learn'
import type { MarketRead } from '../lib/agent/read'
import type { Candle } from '../lib/markets/types'

/**
 * A level is worded by what price did there, never by where price is now. With price sitting on a level,
 * its side (support below, resistance above) flips by the cent; "held twice" or "turned down twice" must
 * not flip with it, or the desk and the agent page say opposite things about the same line.
 */

test('a level of lows held, a level of highs turned price down, a level of both turned it', () => {
  assert.equal(levelWas({ touches: 3, highs: 0, lows: 3 }), 'held')
  assert.equal(levelWas({ touches: 2, highs: 2, lows: 0 }), 'turned down')
  assert.equal(levelWas({ touches: 2, highs: 1, lows: 1 }), 'turned')
  assert.equal(levelBefore('held'), 'a level it bounced off before')
  assert.equal(levelBefore('turned down'), 'a level it turned down from before')
  assert.equal(levelBefore('turned'), 'a level it turned at before')
  assert.equal(levelBefore(null), 'a level it turned at before')
})

/** Hourly candles that bounce off 98 and turn down at 103, a few times over. */
function zigzag(): Candle[] {
  const path = [100, 99, 98.2, 99.5, 101, 102.8, 101, 99, 98.1, 100, 102.9, 101.5, 99.2, 98.05, 99.8, 101, 100.5]
  const out: Candle[] = []
  let ts = Date.UTC(2026, 11, 1)
  for (let k = 0; k < 4; k++)
    for (const p of path) {
      out.push({ ts, o: p, h: p + 0.3, l: p - 0.3, c: p, v: 1 })
      ts += 3_600_000
    }
  return out
}

test('the same level gets the same words with price a cent above it or a cent below it', () => {
  const h1 = zigzag()
  const lows = agentRead(h1, 100)
  assert.ok(lows?.support && lows.resistance)
  const floor = lows.support.price
  const above = agentRead(h1, floor + 0.01)!
  const below = agentRead(h1, floor - 0.01)!
  // Its side flips with price...
  assert.equal(above.support?.price, floor)
  assert.equal(below.resistance?.price, floor)
  // ...and what it did there doesn't.
  assert.equal(above.support?.was, 'held')
  assert.equal(below.resistance?.was, 'held')
  const fmt = (n: number) => `$${n.toFixed(2)}`
  assert.match(readLine('SOL', above, fmt), new RegExp(`^SOL held \\$${floor.toFixed(2)} \\d+ times and turned down at \\$\\d+\\.\\d\\d \\d+ times in \\d+ days\\.`))
  assert.match(readLine('SOL', below, fmt), new RegExp(`held \\$${floor.toFixed(2)} \\d+ times`))
})

test('the agent’s reason says what price did at the level before', () => {
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] } as unknown as Strategy
  const read = (o: Partial<MarketRead>): MarketRead => ({ price: 70, trend: 'flat', move1h: 0, move24h: 0, rsi15m: 50, rsi1h: 50, support: 69, resistance: 71, atr1h: 0.01, ...o })
  // An old ceiling price is now above: dipping back to it and bouncing is a retest of a level it turned down from.
  assert.match(decide(strategy, read({ bouncedSupport: true, rsi15m: 40, supportWas: 'turned down' }))!.why, /^Price dipped to \$69\.000, a level it turned down from before, and closed back above it\.$/)
  assert.match(decide(strategy, read({ bouncedSupport: true, rsi15m: 40, supportWas: 'held' }))!.why, /a level it bounced off before/)
  assert.match(decide(strategy, read({ rejectedResistance: true, rsi15m: 60, resistanceWas: 'turned' }))!.why, /^Price rose to \$71\.000, a level it turned at before, and closed back below it\.$/)
})

test('it trades at your marks first, and its reason says which', () => {
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: false, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [] } as unknown as Strategy
  const read = (o: Partial<MarketRead>): MarketRead => ({ price: 70, trend: 'flat', move1h: 0, move24h: 0, rsi15m: 50, rsi1h: 50, support: 69, resistance: 71, atr1h: 0.01, ...o })
  assert.match(decide(strategy, read({ bouncedSupport: true, rsi15m: 40, supportYours: 'to your mark at $69.000' }))!.why, /^Price dipped to your mark at \$69\.000 and closed back above it\.$/)
  assert.match(decide(strategy, read({ rejectedResistance: true, rsi15m: 60, resistanceYours: 'to your falling line at $71.000' }))!.why, /^Price rose to your falling line at \$71\.000 and closed back below it\.$/)
  // A strategy that joins trends after a pause doesn't take its own levels, but it takes yours.
  const trend = { ...strategy, entry: 'trend' } as Strategy
  assert.equal(decide(trend, read({ bouncedSupport: true, rsi15m: 40 })), null)
  assert.match(decide(trend, read({ bouncedSupport: true, rsi15m: 40, supportYours: 'into your zone $68.500–$69.000' }))!.why, /^Price dipped into your zone/)
  // Its other rules still stand: against the trend it waits, mark or not.
  assert.equal(decide({ ...strategy, withTrendOnly: true } as Strategy, read({ bouncedSupport: true, rsi15m: 40, trend: 'down', supportYours: 'to your mark at $69.000' })), null)
  // The read puts your mark before its own level, and doesn't word it as its own.
  const h1 = zigzag()
  const own = readCandles(h1.slice(-40), h1, 100.2)
  const yours = readCandles(h1.slice(-40), h1, 100.2, 15, [{ price: 99.6, kind: 'level', to: 'to your mark at $99.600' }])
  assert.equal(own.supportYours, null)
  assert.equal(yours.support, 99.6)
  assert.equal(yours.supportYours, 'to your mark at $99.600')
  assert.equal(yours.supportWas, null)
  assert.equal(yours.resistance, own.resistance, 'a mark below leaves the level above as it was')
})
