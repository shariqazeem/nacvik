/**
 * Runs the ready-rule test and prints how often each rule says ready, by practice trade and by day.
 *
 *   npx tsx research/ready-rule/run.ts [--agents 2000] [--days 120] [--rate 4] [--edge 0] [--sides both|written]
 *                                      [--adapt] [--seed 1] [--rules today,...] [--out results/name.json]
 *                                      [--pairs 6 --perpair 2 --perday 6] [--sides one]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { maintenanceRate, type Side } from '../../lib/practice/math'
import { adaptFor, APP, DAY, loadPrices, M15, playAgent, SEQUENTIAL, setCosts, TODAY, u01, type Agent, type Passage, type Prices, type Rule } from './sim'
import { CANDIDATES } from './rules'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`)
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : process.argv.includes(`--${k}`) ? 'yes' : d
}

const AGENTS = Number(arg('agents', '2000'))
const DAYS = Number(arg('days', '120'))
const RATE = Number(arg('rate', '4'))
const EDGE = Number(arg('edge', '0'))
const SIDES = arg('sides', 'both')
const ADAPT = arg('adapt', 'no') === 'yes'
const SEED = Number(arg('seed', '1'))
// Practice on any pair (22 Dec): this many pairs for every agent (0: one to three, as strategies had), at most
// PER_PAIR practice trades a day on one pair and PER_DAY in all (0: the strategy's own limit). `--sides one` gives
// every agent one side, the case where trades open together move together most.
const PAIRS = Number(arg('pairs', '0'))
const PER_PAIR = Number(arg('perpair', '0'))
const PER_DAY = Number(arg('perday', '0'))
const RULES: Rule[] = arg('rules', 'today')
  .split(',')
  .map(n => (n === 'today' ? TODAY : n === 'app' ? APP : n === 'sequential' ? SEQUENTIAL : CANDIDATES.find(c => c.name === n)!))
  .filter(Boolean)
const OUT = arg('out', '')
const FREE = arg('free', 'no') === 'yes'
setCosts(FREE)

const P = loadPrices()

/** A market's typical hourly range over the 7 days before g, as a share of price: what an ATR-based stop starts from. */
function hourlyRange(P: Prices, m: number, g: number): number {
  const mk = P.markets[m]
  const xs: number[] = []
  for (let s = g - 7 * 96; s + 4 <= g; s += 4) {
    let h = -Infinity, l = Infinity
    for (let c = s; c < s + 4; c++) if (!Number.isNaN(mk.h[c])) (h = Math.max(h, mk.h[c])), (l = Math.min(l, mk.l[c]))
    if (Number.isFinite(h) && mk.o[s] > 0) xs.push((h - l) / mk.o[s])
  }
  xs.sort((a, b) => a - b)
  return xs.length ? xs[xs.length >> 1] : 0.01
}

/** An agent as lib/agent/learn.ts would write one, its numbers drawn from the ranges real strategies use. */
function agentAt(i: number, g0: number): Agent {
  const r = (k: number) => u01(SEED, 9000 + k, i, 77)
  const nm = PAIRS || 1 + Math.floor(r(1) * 3)
  const pool = P.markets.map((_, m) => m).filter(m => !Number.isNaN(P.markets[m].o[g0 - 31 * 96]))
  const markets: number[] = []
  for (let k = 0; markets.length < Math.min(nm, pool.length); k++) {
    const m = pool[Math.floor(r(10 + k) * pool.length)]
    if (!markets.includes(m)) markets.push(m)
  }
  const written: Side[][] = [['long'], ['short'], ['long', 'short']]
  const sides: Side[] = SIDES === 'written' ? written[Math.floor(r(2) * 3)] : SIDES === 'one' ? written[Math.floor(r(2) * 2)] : ['long', 'short']
  const stopPct = Math.min(0.08, Math.max(0.005, 1.5 * hourlyRange(P, markets[0], g0) * (0.7 + 0.7 * r(3))))
  const rr = r(4) < 0.7 ? 1.5 : 2
  let leverage = 2 + Math.floor(r(5) * 4)
  const maxLev = Math.min(...markets.map(m => P.markets[m].maxLeverage))
  while (leverage > 1 && stopPct >= 0.8 * (1 / leverage - maintenanceRate(maxLev))) leverage -= 1
  const takeP = 0.6
  // Its rules fire often enough for about RATE practice trades a day across its markets (measured, and printed).
  const fireP = Math.min(0.5, RATE / (96 * takeP * markets.length * 0.32))
  return { seed: SEED * 100_003 + i, markets, sides, stopPct, targetPct: rr * stopPct, leverage, cooldownMin: r(6) < 0.7 ? 15 : 60, maxPerDay: PER_DAY || (r(7) < 0.7 ? 6 : 3), ...(PER_PAIR ? { perPair: PER_PAIR } : {}), fireP, takeP, edge: EDGE, margin: 10 }
}

const lo = 31 * 96 + 8
const hi = P.n - DAYS * 96 - 1
if (hi <= lo) throw new Error('not enough candles for that many days')

const results: Passage[][] = []
let practiceTrades = 0
let practiceDays = 0
let rSum = 0, rN = 0
const started = Date.now()
for (let i = 0; i < AGENTS; i++) {
  const g0 = lo + Math.floor(u01(SEED, 4242, i, 1) * (hi - lo))
  const a = agentAt(i, g0)
  results.push(playAgent(P, a, g0, DAYS, RULES, ADAPT ? adaptFor(P, a) : undefined))
  if (i < 300) {
    // How many practice trades a day it really made, and what a trade made in units of what it risked.
    const { runRules } = await import('./sim')
    const ts = runRules(P, a, { stream: 0, sides: a.sides, stopPct: a.stopPct, targetPct: a.targetPct }, g0, g0 + DAYS * 96, true)
    practiceTrades += ts.length
    practiceDays += DAYS
    for (const t of ts) (rSum += t.pnl / t.risk), rN++
  }
  if ((i + 1) % 250 === 0) console.error(`${i + 1}/${AGENTS} agents, ${((Date.now() - started) / 1000).toFixed(0)} s`)
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`
const BY_TRADE = [10, 20, 30, 50, 100, 200]
const BY_DAY = [7, 14, 30, 60, 90, 120].filter(d => d <= DAYS)
const table = RULES.map((r, i) => {
  // Within the window only: a practice trade opened before the last day can close after it, and that check doesn't count.
  const fp = results.map(x => x[i]).map(f => (f && f.day <= DAYS ? f : null))
  return {
    rule: r.name,
    byTrade: Object.fromEntries(BY_TRADE.map(n => [n, fp.filter(f => f && f.trade <= n).length / AGENTS])),
    byDay: Object.fromEntries(BY_DAY.map(d => [d, fp.filter(f => f && f.day <= d).length / AGENTS])),
    ever: fp.filter(Boolean).length / AGENTS,
    /** Share told ready by each day, day 0 to the last. */
    curve: Array.from({ length: DAYS + 1 }, (_, d) => Math.round((fp.filter(f => f && f.day <= d).length / AGENTS) * 10000) / 10000),
    medianDay: median(fp.filter(Boolean).map(f => f!.day)),
    medianTrade: median(fp.filter(Boolean).map(f => f!.trade)),
  }
})
function median(xs: number[]) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return Math.round(s[s.length >> 1] * 10) / 10
}

const meta = {
  agents: AGENTS,
  days: DAYS,
  rate: RATE,
  measuredPerDay: Math.round((practiceTrades / practiceDays) * 100) / 100,
  meanR: Math.round((rSum / Math.max(1, rN)) * 1000) / 1000,
  edge: EDGE,
  sides: SIDES,
  ...(PAIRS ? { pairs: PAIRS, perPair: PER_PAIR, perDay: PER_DAY } : {}),
  adapt: ADAPT,
  free: FREE,
  seed: SEED,
  markets: P.markets.map(m => m.symbol),
  from: new Date(P.t0).toISOString().slice(0, 10),
  to: new Date(P.t0 + (P.n - 1) * M15).toISOString().slice(0, 10),
  seconds: Math.round((Date.now() - started) / 1000),
}
console.log(JSON.stringify(meta))
for (const t of table) {
  console.log(`\n${t.rule}: ever ready ${pct(t.ever)} (median day ${t.medianDay}, median trade ${t.medianTrade})`)
  console.log('  by practice trade  ' + BY_TRADE.map(n => `${n}: ${pct(t.byTrade[n])}`).join('  '))
  console.log('  by day             ' + BY_DAY.map(d => `${d}: ${pct(t.byDay[d])}`).join('  '))
}
if (OUT) {
  mkdirSync(path.join(HERE, 'results'), { recursive: true })
  writeFileSync(path.join(HERE, 'results', OUT), JSON.stringify({ meta, table }, null, 1))
}
void DAY
