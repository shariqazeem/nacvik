/**
 * What the example's rules would have made on the same 30 days with one of them changed: the choices the Rules page
 * shows beside each rule. The same run as `past` in make.mts, one change at a time, over the fields an edit can set
 * (lib/agent/edit.ts).
 *
 *   npx tsx research/example/values.mts <folder with SYMBOL-15m.json> 11507 > example-values.json
 *   npx tsx research/example/values.mts <folder with SYMBOL-15m.json> 11507 tries > lib/example/tries.json
 *
 * `tries` are the app's own: each as the edit it is, with its 30 days as a curve.
 */
import type { Change } from '../../lib/agent/adapt'
import { pastRun } from '../../lib/agent/backtest'
import { editOf, sameEdit } from '../../lib/agent/edit'
import { learn, type Strategy } from '../../lib/agent/learn'
import { WAYS } from '../../lib/agent/ways'
import { DAY, climb, positions, practise, rng, trader, world } from './world.mts'

const w = world(process.argv[2])
const r = rng(Number(process.argv[3]))
const c2 = (x: number) => Math.round(x * 100) / 100
const yours = trader(w, r, 160 * 4 + 40 + Math.floor(r() * (w.n - 160 * 4 - 40 - 20 * 96)))
const s = learn(positions(w, yours).map(x => ({ ...x, pnl: c2(x.pnl!) }))).strategy!
const its = practise(w, s, yours[yours.length - 1].end + 1, w.n)
const until = w.at(its[climb(w, its).findIndex(x => x >= 20)].end) + DAY / 96

const test = (change: Partial<Strategy>) =>
  pastRun({ s: { ...s, ...change }, markets: s.markets.map(m => w.mk(m.symbol)).map(m => ({ id: m.id, symbol: m.symbol, maxLeverage: m.max, m15: m.c.filter(c => c.ts < until), h1: m.h1.filter(c => c.ts < until - 3_600_000) })), to: until, marginUsd: 25, leverage: Math.min(3, s.leverage) })
const run = (change: Partial<Strategy>) => {
  const p = test(change)
  return [p.trades, p.wins, p.pnl, p.worstDay]
}
const each = <T,>(xs: T[], change: (x: T) => Partial<Strategy>) => Object.fromEntries(xs.map(x => [String(x), run(change(x))]))

/** What the Rules page offers beside each rule, and what it has now. */
function tries() {
  const changes: Partial<Strategy>[] = [
    {},
    ...(['long', 'short'] as const).map(x => ({ sides: [x] })),
    { sides: ['long', 'short'] },
    ...WAYS.flatMap(entry => (entry === 'trend' ? [true] : [false, true]).map(withTrendOnly => ({ entry, withTrendOnly }))),
    ...[0.5, 1, 1.5, 2, 3].map(x => ({ stopPct: x / 100 })),
    ...[1, 2, 3, 4, 6].map(x => ({ targetPct: x / 100 })),
  ]
  const seen: Change[] = []
  return changes.flatMap(c => {
    const change = editOf({ ...s, ...c })
    if (seen.some(x => sameEdit(x, change))) return []
    seen.push(change)
    const { trades, wins, pnl, worstDay, days, curve, list } = test(c)
    // `at`: when each of them closed, in the curve's order.
    return { change, run: { trades, wins, pnl, worstDay, days, curve, at: list.flatMap(t => (t.pnl != null && t.exitAt ? [t.exitAt] : [])).sort((a, b) => a - b) } }
  })
}

if (process.argv[4] === 'tries') console.log(JSON.stringify(tries()))
else
  console.log(
    JSON.stringify({
      now: { sides: s.sides, entry: s.entry, withTrendOnly: s.withTrendOnly, stopPct: s.stopPct, targetPct: s.targetPct, run: run({}) },
      sides: { long: run({ sides: ['long'] }), short: run({ sides: ['short'] }), both: run({ sides: ['long', 'short'] }) },
      entry: { level: run({ entry: 'level', withTrendOnly: false }), 'level with trend': run({ entry: 'level', withTrendOnly: true }), trend: run({ entry: 'trend', withTrendOnly: true }), breakout: run({ entry: 'breakout', withTrendOnly: false }), 'breakout with trend': run({ entry: 'breakout', withTrendOnly: true }), reversal: run({ entry: 'reversal', withTrendOnly: false }), 'reversal with trend': run({ entry: 'reversal', withTrendOnly: true }) },
      stop: each([0.8, 1, 1.5, 2, 3], x => ({ stopPct: x / 100 })),
      target: each([1, 1.5, 2.3, 3, 4, 4.5], x => ({ targetPct: x === 2.3 ? s.targetPct : x / 100 })),
    }),
  )
