import { test } from 'node:test'
import assert from 'node:assert/strict'
import { factsOf } from '../lib/client/facts'
import type { PositionView } from '../lib/views'

/**
 * What your agent takes from one trade: facts read off that trade, nothing one trade can't show. The
 * founder's first real trade (7 Dec): long SOL $3.44 at 3×, in $60.59, stop 1% away, closed by hand
 * after 70 s at $60.61, −$0.005 after fees.
 */

const first = (over: Partial<PositionView> = {}, ctx: Record<string, unknown> | null = { trend: 'up', support: 58.38, resistance: 62.34, withTrend: true, atLevel: false, chased: false, riskPct: 0.344, stopPct: 0.0102, widened: false }): PositionView =>
  ({
    id: 1, wallet: 'w', who: 'you', market_id: 'pac-SOL', symbol: 'SOL', kind: 'perp', side: 'long', leverage: 3, max_leverage: 3, margin: 3.44, size: 10.32, qty: 0.17,
    entry: 60.59, liq: 40.4, stop: 59.97, target: null, fee_open: 0, funding: 0, funded_at: 0, liquidity: null, status: 'closed', opened_at: 1_000, closed_at: 1_070,
    exit: 60.61, fee_close: 0.008, pnl: -0.005, reason: 'manual', hi: 60.61, lo: 60.59, mark: null, upnl: null, note: null, why: null,
    context: ctx as PositionView['context'], ...over,
  }) as PositionView

test('the first trade: six facts off the trade itself, habits honestly too early', () => {
  const t = first()
  const f = factsOf(t, [t])
  assert.deepEqual(f.map(x => x.key), ['markets', 'direction', 'entries', 'size', 'exits', 'habits'])
  assert.equal(f[0].value, 'SOL')
  assert.equal(f[0].line, 'Your first SOL trade it has read.')
  assert.equal(f[1].value, 'Long, with the trend')
  assert.equal(f[2].value, 'Between levels')
  assert.equal(f[2].line, 'In at $60.59, between $58.38 and $62.34.')
  assert.equal(f[3].value, '$0.11 at the stop')
  assert.match(f[3].line, /^\$3\.44 at 3×, 1\.1% of your account if the stop had filled\.$/)
  assert.equal(f[4].value, 'By hand')
  assert.equal(f[4].line, 'After 1m, and the stop never moved.')
  assert.equal(f[5].value, 'Too early')
  assert.equal(f[5].line, 'One trade isn’t a habit.')
  assert.equal(f[5].known, false)
})

test('before the chart at the entry is read, it says so instead of guessing', () => {
  const t = first({}, { riskPct: 0.344, stopPct: 0.0102 })
  const f = factsOf(t, [t])
  assert.equal(f[1].known, false)
  assert.equal(f[1].value, 'Long')
  assert.equal(f[2].known, false)
  assert.equal(f[3].value, '$0.11 at the stop')
})

test('a stop that filled, at a level, against the trend; a loss reads the same way as a win', () => {
  const t = first({ reason: 'stop', exit: 59.97, pnl: -0.12, closed_at: 1_000 + 1_800 }, { trend: 'down', support: 60.4, resistance: 62.3, withTrend: false, atLevel: true, chased: false, riskPct: 0.344, stopPct: 0.0102, widened: true })
  const f = factsOf(t, [t, first({ id: 2 }), first({ id: 3, symbol: 'ETH' })])
  assert.equal(f[0].line, '2 of your trades are on SOL.')
  assert.equal(f[1].value, 'Long, against the trend')
  assert.equal(f[1].line, 'The 1-hour trend was down, and you went long.')
  assert.equal(f[2].value, 'At support')
  assert.equal(f[2].line, 'In at $60.59, 0.3% from the level at $60.40.')
  assert.equal(f[4].value, 'Stop filled')
  assert.equal(f[4].line, 'After 30m, and you moved the stop wider.')
  assert.equal(f[5].line, '3 trades isn’t a habit yet. 2 more.')
})
