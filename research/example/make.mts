/**
 * Writes the example agent from one draw of ./search.mts: a made-up trader's 14 trades, what the app learned from
 * them, its practice until the app's own rule called it ready, and the trades its rules made next. Every price is real
 * and every trade ends where the candles ended it.
 *
 * With a folder it writes three files there: example.js (the design prototype's), and data.json and ring.json, which
 * lib/example turns into what the app shows. Results are kept to the cent, so what a screen adds up is what it lists.
 *
 *   npx tsx research/example/make.mts <folder with SYMBOL-15m.json> <seed> [folder to write into]
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { pastRun } from '../../lib/agent/backtest'
import { learn } from '../../lib/agent/learn'
import { pathBetween, withPaths } from '../../lib/agent/path'
import { DAY, M15, climb, closedAt, openedAt, positions, practise, rng, trader, world, type Trade } from './world.mts'

const w = world(process.argv[2])
const seed = Number(process.argv[3])
const out = process.argv[4]
const r = rng(seed)
const c2 = (x: number) => Math.round(x * 100) / 100
const yours = trader(w, r, 160 * 4 + 40 + Math.floor(r() * (w.n - 160 * 4 - 40 - 20 * 96)))
const book = positions(w, yours).map(x => ({ ...x, pnl: c2(x.pnl!) }))
const l = learn(book)
const s = l.strategy
if (!s) throw new Error('nothing learned')
const its = practise(w, s, yours[yours.length - 1].end + 1, w.n)
const pots = climb(w, its)
const hit = pots.findIndex(x => x >= 20)
if (hit < 0) throw new Error('never ready')

/** The trades its rules made after it was ready: what the example shows as its own trades with real money. */
const AFTER = 8
const p = (x: number) => Number(x.toPrecision(7))
const row = (t: Trade) => [t.m.symbol, t.side, openedAt(w, t), closedAt(w, t), p(t.entry), p(t.exit), p(t.stop), p(t.target), c2(t.pnl)]
const stamp = (sec: number) => new Date(sec * 1000).toISOString().slice(5, 16).replace('T', ' ')
const say = (t: Trade, i: number) => `${String(i + 1).padStart(3)} ${stamp(openedAt(w, t))} > ${stamp(closedAt(w, t))} ${t.m.symbol.padEnd(5)}${t.side.padEnd(6)}${p(t.entry)} > ${p(t.exit)} ${t.how.padEnd(7)}${c2(t.pnl) >= 0 ? '+' : ''}${c2(t.pnl).toFixed(2)} ${t.margin}x${t.lev}`

console.log(`seed ${seed}: yours ${l.wins}/${l.trades} ${l.pnl.toFixed(2)}`)
yours.forEach((t, i) => console.log(say(t, i)))
console.log('rules:', JSON.stringify({ ...s, lines: undefined, rules: undefined }))
for (const x of s.lines ?? []) console.log(` - ${x.text} | ${x.why ?? ''}`)
for (const f of l.best) console.log(` + ${f.title}. ${f.detail}`)
for (const f of l.mistakes) console.log(` x ${f.title}. ${f.detail}`)
console.log(`its: ready on trade ${hit + 1}`)
its.slice(0, hit + AFTER + 1).forEach((t, i) => console.log(`${say(t, i)} pot ${pots[i].toFixed(2)}${i === hit ? '  READY' : ''} | ${t.why}`))
const until = w.at(its[hit].end) + DAY / 96
const past = pastRun({ s, markets: s.markets.map(m => w.mk(m.symbol)).map(m => ({ id: m.id, symbol: m.symbol, maxLeverage: m.max, m15: m.c.filter(c => c.ts < until), h1: m.h1.filter(c => c.ts < until - 3_600_000) })), to: until, marginUsd: 25, leverage: Math.min(3, s.leverage) })
console.log(`past: ${past.trades} trades, ${past.wins} won, ${past.pnl.toFixed(2)}, worst day ${past.worstDay.toFixed(2)}`)

if (out) {
  const how = { stop: 'stop', target: 'target', manual: 'hand' } as const
  const lines = (rows: unknown[][]) => rows.map(x => `    ${JSON.stringify(x)},`).join('\n')
  const up = its.slice(0, hit + 1)
  writeFileSync(
    path.join(out, 'example.js'),
    `/* The example agent, for the prototype. Always labelled "Example" on screen. Every trade sits on real candles
   (${stamp(openedAt(w, yours[0])).slice(0, 5)} to ${stamp(closedAt(w, its[hit])).slice(0, 5)}, 2026), and research/example made it: the app learned its rules from the 14 trades, they practised on
   the prices that came next, and the app's own rule called it ready on the last one.
   yours: ${l.wins} of ${l.trades} won, ${l.pnl.toFixed(2)}. its practice: ${up.filter(t => t.pnl > 0).length} of ${up.length} won, ${up.reduce((a, t) => a + t.pnl, 0).toFixed(2)} after fees. */
(() => {
  const N = (window.N = window.N || {})
  const its = [ // symbol, side, opened, closed, entry, exit, stop, target, result
${lines(up.map(row))}
  ]
  const yours = [ // the same, then what you put in, leverage, how it ended
${lines(yours.map(t => [...row(t), t.margin, t.lev, how[t.how]]))}
  ]
  const next = [ // the trades its rules made after it was ready
${lines(its.slice(hit + 1, hit + 1 + AFTER).map(row))}
  ]
  /* Each trade as it went, 25 steps from its open to its close, in units of what it risked: 0 where it opened, -1 its stop. */
  const paths = ${JSON.stringify({ its: up.map(t => line(t)), yours: yours.map(t => line(t)), next: its.slice(hit + 1, hit + 1 + AFTER).map(t => line(t)) })}
  /* 1 in N against luck after each practice trade. */
  const climb = ${JSON.stringify(pots.slice(0, hit + 1).map(x => c2(x)))}
  const trade = ([symbol, side, at, closed, entry, exit, stop, target, pnl], path) => ({ symbol, side, at, closed, entry, exit, stop, target, pnl, path })
  N.EXAMPLE = {
    trades: its.map((r, i) => ({ ...trade(r, paths.its[i]), leverage: 3 })),
    yours: yours.map((r, i) => ({ ...trade(r, paths.yours[i]), margin: r[9], lev: r[10], how: r[11], firstStop: r[6], yours: true })),
    next: next.map((r, i) => ({ ...trade(r, paths.next[i]), leverage: 3 })),
    climb,
  }
})()
`,
  )
  // The app's: every trade as the app keeps one, the 30 days its rules were run on, and how each trade went.
  const kept = (t: Trade) => [t.m.symbol, t.side, openedAt(w, t), closedAt(w, t), p(t.entry), p(t.exit), p(t.stop), p(t.target), t.margin, t.lev, t.how, c2(t.pnl), p(t.hi), p(t.lo), p(t.liq), t.m.max]
  const after = its.slice(hit + 1, hit + 1 + AFTER)
  const cs = new Map(w.markets.map(m => [m.symbol, m.c]))
  const { list, ...sums } = past
  writeFileSync(
    path.join(out, 'data.json'),
    JSON.stringify({
      seed,
      why: its[0].why,
      // What the app read on the chart when each of yours went in: what it learns from.
      yours: yours.map((t, i) => [...kept(t), JSON.parse(book[i].context!)]),
      its: up.map(kept),
      after: after.map(kept),
      past: { ...sums, pnl: c2(sums.pnl), worstDay: c2(sums.worstDay!), curve: sums.curve.map(c2), list: withPaths(list, x => cs.get(x), M15).map(({ why: _why, ...x }) => ({ ...x, entry: p(x.entry), stop: p(x.stop), target: p(x.target), exit: x.exit == null ? null : p(x.exit), pnl: x.pnl == null ? null : c2(x.pnl) })) },
    }),
  )
  const strand = (t: Trade) => [t.m.symbol, t.side === 'long' ? 1 : -1, closedAt(w, t), c2(t.pnl), line(t)]
  writeFileSync(path.join(out, 'ring.json'), JSON.stringify({ yours: yours.map(strand), its: up.map(strand), after: after.map(strand) }))
  console.log('written')
}
function line(t: Trade) {
  return pathBetween({ side: t.side, entry: t.entry, exit: t.exit, stop: t.stop, openedAt: openedAt(w, t) * 1000, closedAt: closedAt(w, t) * 1000 }, t.m.c.slice(Math.max(0, t.g - 1), t.end + 1), M15)
}
