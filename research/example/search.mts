/**
 * Finds the example agent: a made-up trader's 14 trades on real prices, what the app learns from them, and those rules
 * practising on the prices that came after, until the app's own rule calls the agent ready (./world.mts).
 *
 * Most draws never get ready: that is what the rule is for, and this prints how many did. An example is one of the few
 * that did, picked because it shows every part of the app, so whoever shows one says "Example".
 *
 *   npx tsx research/example/search.mts <folder with SYMBOL-15m.json> [draws] [first seed]
 */
import { pastRun } from '../../lib/agent/backtest'
import { learn } from '../../lib/agent/learn'
import { DAY, climb, positions, practise, rng, trader, world } from './world.mts'

const w = world(process.argv[2])
const draws = Number(process.argv[3] ?? 4000)
const first = Number(process.argv[4] ?? 1)
const started = Date.now()
const day = (g: number) => new Date(w.at(g)).toISOString().slice(5, 10)

let traded = 0
let told = 0
let ready = 0
const found: { score: number; line: string }[] = []
const kinds = new Map<string, [number, number]>()
for (let seed = first; seed < first + draws; seed++) {
  const r = rng(seed)
  const from = 160 * 4 + 40 + Math.floor(r() * (w.n - 160 * 4 - 40 - 20 * 96))
  const yours = trader(w, r, from)
  if (yours.length < 14) continue
  traded++
  const l = learn(positions(w, yours))
  const s = l.strategy
  if (!s) continue
  // Its story has every part in it: a side that paid and is kept, one that lost and is dropped, and a wait after a loss.
  const good = l.best.map(f => f.key)
  const bad = l.mistakes.map(f => f.key)
  const made = (side: string) => yours.filter(t => t.side === side).reduce((a, t) => a + t.pnl, 0)
  const some = (side: string) => yours.filter(t => t.side === side).length
  if (s.sides.length !== 1 || !s.withTrendOnly || !bad.includes('revenge') || l.wins < 5 || l.wins > 8 || Math.abs(l.pnl) > 8 || s.markets[0].symbol !== 'SOL') continue
  if (some('long') < 4 || some('short') < 4 || Math.min(made('long'), made('short')) > -2 || Math.max(made('long'), made('short')) < 3) continue
  told++
  const kind = `${s.sides.join('+')} stop ${(s.stopPct * 100).toFixed(1)} target ${(s.targetPct * 100).toFixed(1)}`
  const k = kinds.get(kind) ?? kinds.set(kind, [0, 0]).get(kind)!
  k[0]++
  const its = practise(w, s, yours[13].end + 1, w.n)
  if (its.length < 20) continue
  const pots = climb(w, its)
  const hit = pots.findIndex(x => x >= 20)
  if (hit < 0) continue
  ready++
  k[1]++
  if (hit < 39 || hit > 69) continue
  const upTo = its.slice(0, hit + 1)
  const wins = upTo.filter(t => t.pnl > 0).length
  const pnl = upTo.reduce((a, t) => a + t.pnl, 0)
  // Its rules on its own pairs, over the 30 days before it got there: the other thing the app asks for.
  const until = w.at(its[hit].end) + DAY / 96
  const past = pastRun({ s, markets: s.markets.map(m => w.mk(m.symbol)).map(m => ({ id: m.id, symbol: m.symbol, maxLeverage: m.max, m15: m.c.filter(c => c.ts < until), h1: m.h1.filter(c => c.ts < until - 3_600_000) })), to: until, marginUsd: 25, leverage: Math.min(3, s.leverage) })
  if (past.trades >= 5 && past.pnl < 0) continue
  let top = 0
  let fall = 0
  for (const p of pots.slice(0, hit + 1)) (top = Math.max(top, p)), (fall = Math.max(fall, top > 2.5 ? 1 - p / top : 0))
  const early = Math.max(...pots.slice(0, 12))
  const syms = new Set(upTo.map(t => t.m.symbol)).size
  const next = its.slice(hit + 1, hit + 7)
  const after = next.reduce((a, t) => a + t.pnl, 0)
  const rate = wins / (hit + 1)
  const score =
    (early < 2.2 ? 2 : early < 3 ? 1 : 0) + (fall >= 0.3 && fall <= 0.75 ? 2 : fall < 0.82 ? 1 : 0) + (rate < 0.62 ? 2 : rate < 0.66 ? 1 : 0) + (l.wins >= 6 ? 1 : 0) + (l.pnl > -4 ? 0.5 : 0) +
    (good.includes('with-trend') ? 0.5 : 0) + (bad.includes('against-trend') ? 0.5 : 0) + syms / 10 + (next.length === 6 && after > 0 ? 2 : after > -1 ? 1 : 0) + Math.min(1, new Set(yours.map(t => t.m.symbol)).size / 3)
  found.push({
    score,
    line: `seed ${seed} score ${score.toFixed(1)} | yours ${l.wins}/14 ${l.pnl.toFixed(2)} [${good.join(',')} | ${bad.join(',')}] | ${s.sides.join('+')} ${s.markets.map(x => x.symbol).join(',')} stop ${(s.stopPct * 100).toFixed(2)} target ${(s.targetPct * 100).toFixed(2)} ${s.leverage}x wait ${s.cooldownMin} | its ${wins}/${hit + 1} ${pnl.toFixed(2)} on ${syms}, fall ${(fall * 100).toFixed(0)}%, early ${early.toFixed(1)} | L${some('long')} ${made('long').toFixed(1)} S${some('short')} ${made('short').toFixed(1)} | past ${past.trades} ${past.pnl.toFixed(2)} | then ${next.filter(t => t.pnl > 0).length}/${next.length} ${after.toFixed(2)} | ${day(yours[0].g)} to ${day(its[hit].end)}`,
  })
}
found.sort((a, b) => b.score - a.score)
console.log(`${w.markets.length} markets, ${w.n} candles each, ${new Date(w.at(0)).toISOString().slice(0, 10)} to ${new Date(w.at(w.n - 1)).toISOString().slice(0, 16)}`)
console.log(`${draws} draws in ${((Date.now() - started) / 1000).toFixed(0)} s: ${traded} traders made 14 trades, ${told} of them taught it one side and a wait, ${ready} of those agents got ready, ${found.length} after 40 to 70 trades and with their rules above $0 on past prices`)
console.log([...kinds].sort((a, b) => b[1][1] - a[1][1]).slice(0, 12).map(([k, [a, b]]) => `${k}: ${b} of ${a}`).join(' · '))
for (const f of found.slice(0, 40)) console.log(f.line)
