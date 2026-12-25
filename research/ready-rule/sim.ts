/**
 * The ready-rule test: how often does an agent whose strategy has no edge get told "ready"?
 *
 * A strategy with no edge here is a coin flip: its rules fire at random 15-minute moments, on a random side, with
 * the agent's real stops, take profits, leverage, fees, slippage, trades-a-day limit and wait after a loss, on a year
 * of Pacifica's real mark prices. Its practice trades are played forward from the moment it has its strategy; its
 * past-prices test is the same rules over the 30 days before each check, re-run every 6 hours as the engine does.
 * After every practice close and every re-test it asks the app's own ready function (lib/agent/readiness.ts),
 * the way the engine asks it all day, and records the first time it says ready.
 *
 * The same harness measures the other side: strategies that do have an edge (a share of their trades take the side
 * that wins), so a fix that stops luck also has to let a real edge through in reasonable time.
 *
 * Pure: candles from data/ (fetch-candles.py), no database, no network. Deterministic for a given seed.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import path from 'node:path'
import { fillPrice, grossPnl, liquidationPrice, PERP_SLIPPAGE, stopProblem, TAKER_FEE, type Side } from '../../lib/practice/math'
import { readinessOf as readinessBefore } from './before/readiness'
import { readinessOf, riskAtEntry, type PastResult, type PracticeTrade } from '../../lib/agent/readiness'

/** The fee and slippage the test charges: Pacifica's, or none at all (the hardest case for a rule: luck with no costs). */
let FEE = TAKER_FEE
let SLIP = PERP_SLIPPAGE
export function setCosts(free: boolean) {
  FEE = free ? 0 : TAKER_FEE
  SLIP = free ? 0 : PERP_SLIPPAGE
}

export const M15 = 900_000
export const DAY = 86_400_000
const HERE = path.dirname(new URL(import.meta.url).pathname)

// ---- prices --------------------------------------------------------------------------------------------------------

export type Market = { symbol: string; maxLeverage: number; o: Float64Array; h: Float64Array; l: Float64Array }
export type Prices = { t0: number; n: number; markets: Market[] }

const MAX_LEV: Record<string, number> = { BTC: 50, ETH: 50 }

/** Every market on one 15-minute grid from the first candle to the last; a missing candle is NaN. Reads data/*.json.gz (as kept in the repo) or data/*.json (fresh from fetch-candles.py). */
export function loadPrices(dir = path.join(HERE, 'data')): Prices {
  const names = readdirSync(dir)
  const symbols = [...new Set(names.filter(f => /-15m\.json(\.gz)?$/.test(f)).map(f => f.replace(/-15m\.json(\.gz)?$/, '')))].sort()
  const read = (s: string) => (names.includes(`${s}-15m.json`) ? readFileSync(path.join(dir, `${s}-15m.json`), 'utf8') : gunzipSync(readFileSync(path.join(dir, `${s}-15m.json.gz`))).toString('utf8'))
  const raw = symbols.map(symbol => ({ symbol, rows: JSON.parse(read(symbol)) as number[][] }))
  const t0 = Math.min(...raw.map(r => r.rows[0][0]))
  const t1 = Math.max(...raw.map(r => r.rows[r.rows.length - 1][0]))
  const n = Math.round((t1 - t0) / M15) + 1
  const markets = raw.map(({ symbol, rows }) => {
    const o = new Float64Array(n).fill(NaN)
    const h = new Float64Array(n).fill(NaN)
    const l = new Float64Array(n).fill(NaN)
    for (const [ts, oo, hh, ll] of rows) {
      const g = Math.round((ts - t0) / M15)
      o[g] = oo
      h[g] = hh
      l[g] = ll
    }
    return { symbol, maxLeverage: MAX_LEV[symbol] ?? 20, o, h, l }
  })
  return { t0, n, markets }
}

// ---- deterministic randomness ---------------------------------------------------------------------------------------

/** A uniform number in [0, 1) from four integers: the same inputs, the same draw. */
export function u01(a: number, b: number, c: number, d: number): number {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b + 0x632be5ab) | 0, 0xc2b2ae35)
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) ^ Math.imul((c + 0x27d4eb2f) | 0, 0x165667b1)
  x = Math.imul(x ^ (x >>> 13), 0x297a2d39) ^ Math.imul((d + 0x5bd1e995) | 0, 0x7feb352d)
  x ^= x >>> 16
  x = Math.imul(x, 0x846ca68b)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

// ---- the agent and its trades ---------------------------------------------------------------------------------------

export type Agent = {
  seed: number
  markets: number[]
  sides: Side[]
  stopPct: number
  targetPct: number
  leverage: number
  cooldownMin: number
  maxPerDay: number
  /** At most this many trades a day on one pair, when it practises on many (22 Dec). */
  perPair?: number
  /** Chance its rules fire on one market at one 15-minute look. */
  fireP: number
  /** Chance Claude says yes to a setup in practice (the rules alone decide on past prices). */
  takeP: number
  /** Share of its trades that take the side that wins: 0 is a coin flip, more is an edge. */
  edge: number
  /** Margin per trade in dollars: practice is sized like its real trades. */
  margin: number
}

export type Trade = { m: number; side: Side; at: number; exitAt: number; pnl: number; risk: number; reason: 'stop' | 'target' | 'liquidated' }

type Rules = { stream: number; sides: Side[]; stopPct: number; targetPct: number }

/**
 * One continuous run of the rules from grid index `from` to `to`, the way lib/agent/backtest.ts trades past prices
 * and the practice book trades live ones: one trade per market at a time, entry at a candle's open with slippage, the
 * stop first in a candle that touches both, a gap through the stop fills at the open, the taker fee both ways, the
 * trades-a-day limit and the wait after a loss. `practice` thins the setups by Claude's yes.
 */
export function runRules(P: Prices, a: Agent, r: Rules, from: number, to: number, practice: boolean): Trade[] {
  const out: Trade[] = []
  const notional = a.margin * a.leverage
  type Open = { t: Trade; stop: number; target: number; liq: number; qty: number; fill: number; fee0: number; k: number }
  const open = new Map<number, Open>()
  const opened = new Map<number, number>()
  const onPair = new Map<string, number>()
  let lastLoss = -Infinity
  for (let g = Math.max(from, 1); g < to; g++) {
    const T = P.t0 + g * M15
    // What closed in the candle before this look.
    for (const [m, p] of open) {
      const mk = P.markets[m]
      const c = g - 1
      if (c < p.k) continue
      const o = mk.o[c], h = mk.h[c], l = mk.l[c]
      if (Number.isNaN(o)) continue
      const long = p.t.side === 'long'
      let price: number | null = null
      let reason: Trade['reason'] = 'stop'
      if (long ? o <= p.liq : o >= p.liq) {
        reason = 'liquidated'
        price = p.liq
      } else if (long ? l <= p.stop : h >= p.stop) price = long ? Math.min(p.stop, o) : Math.max(p.stop, o)
      else if (long ? h >= p.target : l <= p.target) {
        price = p.target
        reason = 'target'
      }
      if (price == null) continue
      let pnl: number
      if (reason === 'liquidated') pnl = -(a.margin + p.fee0)
      else {
        const exit = fillPrice(price, p.t.side, SLIP, false)
        pnl = grossPnl(p.t.side, p.qty, p.fill, exit) - p.fee0 - p.qty * exit * FEE
      }
      p.t.exitAt = P.t0 + c * M15 + M15 / 2
      p.t.pnl = pnl
      p.t.reason = reason
      out.push(p.t)
      open.delete(m)
      if (pnl < 0) lastLoss = p.t.exitAt
    }
    const day = Math.floor(T / DAY)
    if ((opened.get(day) ?? 0) >= a.maxPerDay || T - lastLoss < a.cooldownMin * 60_000) continue
    for (const m of a.markets) {
      if (open.has(m) || (opened.get(day) ?? 0) >= a.maxPerDay) continue
      if (a.perPair != null && (onPair.get(`${day}:${m}`) ?? 0) >= a.perPair) continue
      const mk = P.markets[m]
      const price = mk.o[g]
      if (Number.isNaN(price)) continue
      if (u01(a.seed, r.stream, m, g) >= a.fireP) continue
      if (practice && u01(a.seed, 101, m, g) >= a.takeP) continue
      let side: Side = u01(a.seed, r.stream + 50, m, g) < 0.5 ? 'long' : 'short'
      // An edge: this share of its trades takes the side that wins (it looks ahead; only the test can).
      if (a.edge > 0 && u01(a.seed, 202, m, g) < a.edge) side = winningSide(mk, g, price, r.stopPct, r.targetPct) ?? side
      if (!r.sides.includes(side)) continue
      const fill = fillPrice(price, side, SLIP, true)
      const stop = side === 'long' ? price * (1 - r.stopPct) : price * (1 + r.stopPct)
      const target = side === 'long' ? price * (1 + r.targetPct) : price * (1 - r.targetPct)
      const liq = liquidationPrice(fill, side, a.leverage, mk.maxLeverage)
      if (stopProblem(side, fill, liq, stop, target)) continue
      const qty = notional / fill
      const fee0 = notional * FEE
      // What it risks, as the app measures it at entry: the loss if the stop fills, the taker fee both ways.
      const risk = riskAtEntry(notional, Math.abs(fill - stop) / fill, fee0, FEE)
      const t: Trade = { m, side, at: T, exitAt: Infinity, pnl: 0, risk, reason: 'stop' }
      open.set(m, { t, stop, target, liq, qty, fill, fee0, k: g })
      opened.set(day, (opened.get(day) ?? 0) + 1)
      if (a.perPair != null) onPair.set(`${day}:${m}`, (onPair.get(`${day}:${m}`) ?? 0) + 1)
    }
  }
  return out
}

/** The side whose take profit comes before its stop from this open, or null when neither does in two weeks. */
function winningSide(mk: Market, g: number, price: number, stopPct: number, targetPct: number): Side | null {
  const lu = price * (1 + targetPct), ls = price * (1 - stopPct)
  const su = price * (1 + stopPct), st = price * (1 - targetPct)
  let longDone = false, shortDone = false, longWins = false, shortWins = false
  for (let c = g; c < Math.min(mk.o.length, g + 96 * 14) && !(longDone && shortDone); c++) {
    const h = mk.h[c], l = mk.l[c]
    if (Number.isNaN(h)) continue
    if (!longDone) {
      if (l <= ls) longDone = true
      else if (h >= lu) (longDone = true), (longWins = true)
    }
    if (!shortDone) {
      if (h >= su) shortDone = true
      else if (l <= st) (shortDone = true), (shortWins = true)
    }
  }
  return longWins ? 'long' : shortWins ? 'short' : null
}

/** The past-prices result as the app reads it: the rules' trades that went in and closed in the 30 days before T. */
export function pastAt(trades: Trade[], T: number, symbols: string[]): PastResult {
  const from = T - 30 * DAY
  let n = 0, wins = 0, pnl = 0
  const byDay = new Map<number, number>()
  for (const t of trades) {
    if (t.at < from || t.exitAt >= T) continue
    n++
    if (t.pnl > 0) wins++
    pnl += t.pnl
    const d = Math.floor(t.exitAt / DAY)
    byDay.set(d, (byDay.get(d) ?? 0) + t.pnl)
  }
  const r2 = (x: number) => Math.round(x * 100) / 100
  return { days: 30, trades: n, wins, pnl: r2(pnl), worstDay: byDay.size ? r2(Math.min(...byDay.values())) : null, markets: symbols, from: Math.floor(from / 1000), to: Math.floor(T / 1000) }
}

// ---- the rules being tested -----------------------------------------------------------------------------------------

/** What a rule sees at one check: practice closed so far (newest first), how many are open, the past-prices result. */
export type Seen = { practice: (PracticeTrade & { risk: number; at: number; closed: number })[]; open: number; opens: number[]; past: PastResult }
export type Rule = { name: string; ready: (s: Seen) => boolean }

/** The rule until 18 Dec, called as the app called it. */
export const TODAY: Rule = {
  name: 'today',
  ready: s => readinessBefore({ strategy: true, yours: 5, need: 0, marks: 0, practice: s.practice, open: s.open, past: s.past }).ready,
}

/** The rule the app runs: the bet against luck (lib/agent/readiness.ts), called as the app calls it. */
export const APP: Rule = {
  name: 'app',
  ready: s => readinessOf({ strategy: true, yours: 5, need: 0, marks: 0, practice: s.practice, open: s.open, opens: s.opens, past: s.past }).ready,
}

/** The same bet as it ran from 18 to 22 Dec: trades counted one after another, even when they were open together. */
export const SEQUENTIAL: Rule = {
  name: 'sequential',
  ready: s => readinessOf({ strategy: true, yours: 5, need: 0, marks: 0, practice: s.practice.map(({ pnl, reason, risk }) => ({ pnl, reason, risk })), open: s.open, past: s.past }).ready,
}

// ---- one agent, start to finish -------------------------------------------------------------------------------------

export type Passage = { day: number; trade: number } | null

/**
 * Plays one agent from the moment it has its strategy (grid index g0) for `days`, and for each rule returns when it
 * first said ready: days since g0 and how many practice trades had closed. Null if it never did.
 */
export function playAgent(P: Prices, a: Agent, g0: number, days: number, rules: Rule[], adapt?: (T: number, rules: Rules) => Rules | null): Passage[] {
  const g1 = Math.min(P.n, g0 + days * 96)
  let base: Rules = { stream: 0, sides: a.sides, stopPct: a.stopPct, targetPct: a.targetPct }
  const symbols = a.markets.map(m => P.markets[m].symbol)
  let rulesTrades = runRules(P, a, base, g0 - 31 * 96, g1, false)
  const practice = runRules(P, a, base, g0, g1, true)
  const first: Passage[] = rules.map(() => null)
  // Checks: every practice close, and every 6 hours (the past-prices re-test).
  const checks = [...practice.map(t => t.exitAt), ...Array.from({ length: Math.floor((g1 - g0) / 24) }, (_, k) => P.t0 + (g0 + k * 24) * M15)].sort((x, y) => x - y)
  let k = 0
  let lastAdapt = -Infinity
  const closed: Seen['practice'] = []
  for (const T of checks) {
    while (k < practice.length && practice[k].exitAt <= T) {
      const t = practice[k++]
      closed.unshift({ pnl: t.pnl, reason: t.reason, risk: t.risk, at: t.at, closed: t.exitAt })
    }
    let past = pastAt(rulesTrades, T, symbols)
    // It looks for a change when its rules lose on past prices, at most once a day here, and you take every one it offers.
    if (adapt && past.trades >= 5 && past.pnl < 0 && T - lastAdapt >= DAY) {
      lastAdapt = T
      const found = adapt(T, base)
      if (found) {
        base = found
        rulesTrades = runRules(P, a, base, g0 - 31 * 96, g1, false)
        past = pastAt(rulesTrades, T, symbols)
      }
    }
    const opens = practice.filter(t => t.at <= T && t.exitAt > T).map(t => t.at)
    const seen: Seen = { practice: closed.slice(0, 5000), open: opens.length, opens, past }
    rules.forEach((r, i) => {
      if (first[i] == null && r.ready(seen)) first[i] = { day: (T - (P.t0 + g0 * M15)) / DAY, trade: closed.length }
    })
    if (first.every(f => f != null)) break
  }
  return first
}

// ---- adapt, as lib/agent/adapt.ts does it ---------------------------------------------------------------------------

const PAIRS: [number, number][] = [
  [0.01, 0.02],
  [0.015, 0.03],
  [0.02, 0.03],
  [0.02, 0.04],
  [0.03, 0.045],
]

/** Every nearby change (sides, way in, stop and take profit), the best on the first 20 days, checked on the last 10. */
export function adaptFor(P: Prices, a: Agent): (T: number, base: Rules) => Rules | null {
  return (T, base) => {
    const g = Math.round((T - P.t0) / M15)
    const from = g - 30 * 96
    const cut = T - 10 * DAY
    const pairs: [number, number][] = [[base.stopPct, base.targetPct], ...PAIRS]
    const sum = (ts: Trade[], f: (t: Trade) => boolean) => {
      const x = ts.filter(t => t.exitAt < T && f(t))
      return { n: x.length, pnl: x.reduce((s, t) => s + t.pnl, 0) }
    }
    const baseAll = sum(runRules(P, a, base, from, g, false), () => true)
    let best: { r: Rules; before: number; after: { n: number; pnl: number }; all: { n: number; pnl: number } } | null = null
    for (const sides of [['long'], ['short'], ['long', 'short']] as Side[][])
      for (const stream of [0, 1, 2])
        for (const [stopPct, targetPct] of pairs) {
          const r: Rules = { stream, sides, stopPct, targetPct }
          if (stream === base.stream && sides.length === base.sides.length && sides.every(s => base.sides.includes(s)) && stopPct === base.stopPct && targetPct === base.targetPct) continue
          const ts = runRules(P, a, r, from, g, false)
          const before = sum(ts, t => t.at < cut)
          if (before.n < 5 || before.pnl <= 0) continue
          if (!best || before.pnl > best.before) best = { r, before: before.pnl, after: sum(ts, t => t.at >= cut), all: sum(ts, () => true) }
        }
    if (!best) return null
    const holds = best.after.n >= 3 && best.after.pnl >= 0 && best.all.pnl >= 0 && best.all.n >= 5 && best.all.pnl > baseAll.pnl
    return holds ? best.r : null
  }
}
