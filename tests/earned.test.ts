import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY_STEPS, earnedOf, lastWords, nextWords, SIZE_STEPS, sizeWords, TOP, TRADES_PER_SIZE } from '../lib/live/earned'
import { agentCap, agentSize, amountPresets, dayStops, MY_DEFAULTS } from '../lib/live/limits'

const run = (pnls: number[], from = 1_000) => pnls.map((pnl, i) => ({ closedAt: from + i * 60, pnl, reason: 'stop' as const }))

test('it starts at $25 a trade with a −$10 day stop, and says what earns $50', () => {
  const e = earnedOf([])
  assert.equal(e.level, 0)
  assert.equal(e.perTradeUsd, 25)
  assert.equal(e.dayStopUsd, 10)
  assert.equal(e.next, 50)
  assert.equal(sizeWords(e), '$25 a trade')
  assert.equal(nextWords(e), '5 more real trades that close even or better together, fees in, and it’s $50 a trade.')
  assert.equal(lastWords(e), null)
})

test('five real trades that close even or better, fees in, earn the next size; exactly even counts', () => {
  const up = earnedOf(run([-1, -0.5, 2, -0.4, -0.1]))
  assert.equal(up.level, 1)
  assert.equal(up.perTradeUsd, 50)
  assert.equal(up.dayStopUsd, 20)
  assert.equal(up.run, 0)
  assert.match(lastWords(up) ?? '', /^Earned \$50 a trade: its last 5 real trades closed \+\$0\.00, fees in\.$/)
})

test('the run in progress is counted in words, with its result so far', () => {
  const e = earnedOf(run([0.3, -0.1]))
  assert.equal(e.run, 2)
  assert.equal(e.runPnl, 0.2)
  assert.match(nextWords(e) ?? '', /^3 more real trades .* 2 of 5 so far, \+\$0\.20\.$/)
})

test('five that close down together step it back one size, and never below $25', () => {
  const back = earnedOf(run([1, 1, 1, 1, 1, -1, -1, -1, 0.5, -0.6]))
  assert.equal(back.level, 0)
  assert.match(lastWords(back) ?? '', /^Back to \$25 a trade: its last 5 real trades closed −\$3\.10\.$/)
  const floor = earnedOf(run([-1, -1, -1, -1, -1]))
  assert.equal(floor.level, 0)
  assert.equal(floor.last, null)
})

test('a liquidation steps it down at once and starts the count again', () => {
  const trades = [...run([1, 1, 1, 1, 1]), { closedAt: 99_000, pnl: -12, reason: 'liquidated' }, ...run([1, 1], 100_000)]
  const e = earnedOf(trades)
  assert.equal(e.level, 0)
  assert.equal(e.run, 2)
  assert.equal(e.last?.why, 'liquidated')
})

test('trades are replayed in the order they closed, whatever order they arrive in', () => {
  const a = run([1, 1, 1, 1, 1, -5, -5, -5, -5, -5])
  assert.equal(earnedOf(a).level, 0)
  assert.equal(earnedOf([...a].reverse()).level, 0)
  // Sorted, the losing five came first (and changed nothing at $25), then the winning five earned $50.
  const shuffled = [...run([-5, -5, -5, -5, -5]), ...run([1, 1, 1, 1, 1], 50_000)].reverse()
  assert.equal(earnedOf(shuffled).level, 1)
})

test('thirty non-losing trades earn your size: no size of its own, only your limits', () => {
  const e = earnedOf(run(Array.from({ length: TRADES_PER_SIZE * TOP }, () => 0.2)))
  assert.equal(e.level, TOP)
  assert.equal(e.perTradeUsd, null)
  assert.equal(e.dayStopUsd, null)
  assert.equal(e.next, null)
  assert.equal(sizeWords(e), 'your size')
  assert.equal(nextWords(e), null)
  assert.deepEqual([...SIZE_STEPS], [25, 50, 100, 250, 500, 1000])
  assert.deepEqual([...DAY_STEPS], [10, 20, 40, 100, 200, 400])
  // The step before the top says what comes next in words.
  const before = earnedOf(run(Array.from({ length: TRADES_PER_SIZE * (TOP - 1) }, () => 0.2)))
  assert.equal(before.next, 'yours')
  assert.match(nextWords(before) ?? '', /and it’s your size\.$/)
})

test('its words never promise a result', () => {
  for (const e of [earnedOf([]), earnedOf(run([1, 1])), earnedOf(run([1, 1, 1, 1, 1])), earnedOf(run([1, 1, 1, 1, 1, -1, -1, -1, -1, -1]))]) {
    for (const w of [nextWords(e), lastWords(e), sizeWords(e)]) if (w) assert.doesNotMatch(w, /profit|guarantee|win\b|will make|returns?\b/i)
  }
})

test('earned size reaches the orders: its cap, its sizing and its day stop, always inside yours', () => {
  const market = { symbol: 'SOL', maxLeverage: 20, minOrder: 10, tick: 0.01, lot: 0.01 }
  const big = { equity: 10_000, available: 10_000, marginPct: 0.5, leverage: 3, market, mark: 100, mine: MY_DEFAULTS, stopPct: 0.02, fee: 0.0004 }
  // At $25 (the default) its trade is $25; at $250 it can be $250; at your size only your risk limit holds it.
  assert.equal(agentSize(big)?.marginUsd, 25)
  assert.equal(agentSize({ ...big, perTradeUsd: 250 })?.marginUsd, 250)
  const yours = agentSize({ ...big, perTradeUsd: null })
  assert.ok(yours && yours.marginUsd > 1_000 && yours.marginUsd < 3_000, String(yours?.marginUsd))
  assert.equal(agentCap(10_000, MY_DEFAULTS, 100).perTradeUsd, 100)
  assert.equal(agentCap(10_000, MY_DEFAULTS, null).perTradeUsd, null)
  assert.equal(agentCap(10_000, MY_DEFAULTS).perTradeUsd, 25)
  // Its own day stop grows with its size, never past yours (5% of the day's money by default).
  assert.equal(dayStops(10_000, MY_DEFAULTS).agent, 10)
  assert.equal(dayStops(10_000, MY_DEFAULTS, 200).agent, 200)
  assert.equal(dayStops(1_000, MY_DEFAULTS, 200).agent, 50)
  assert.equal(dayStops(10_000, MY_DEFAULTS, null).agent, 500)
})

test('the amounts offered spread across your free USDC, and never stop you typing more', () => {
  assert.deepEqual(amountPresets(null), [10, 50, 250])
  assert.deepEqual(amountPresets(13), [10])
  assert.deepEqual(amountPresets(5), [])
  assert.deepEqual(amountPresets(40), [10, 25])
  assert.deepEqual(amountPresets(1_000), [100, 250, 500])
  assert.deepEqual(amountPresets(1_000, 2), [100, 500])
  assert.deepEqual(amountPresets(20_000), [2_500, 5_000, 10_000])
})
