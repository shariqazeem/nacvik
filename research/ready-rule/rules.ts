/**
 * Candidate fixes for the ready rule, run through the same test as today's rule.
 *
 * The idea they share: ready should mean its practice beat luck, by a margin luck alone reaches at most 1 time in 20,
 * however long it practises and however often it's checked. A bet against luck does that: start with 1, and on every
 * practice trade bet a share of it that the trade makes money, sized by what the trade risked. With no edge, the
 * expected size of the pot never grows, so it reaches 20 at most 1 time in 20 (Ville's inequality), checked after
 * every trade, for ever. With a real edge it grows.
 */
import type { Rule, Seen } from './sim'

/** A trade's result in units of what it risked, a loss beyond twice the risk counted as twice (a liquidation fails the rule on its own). */
export const unit = (t: { pnl: number | null; risk: number }) => Math.max(-2, (t.pnl ?? 0) / Math.max(t.risk, 1e-9))

/** The pot after betting a fixed share on each trade, oldest first. */
const fixedPot = (xs: number[], lam: number) => xs.reduce((w, x) => w * (1 + lam * x), 1)

/** Five bets at once (shares 2.5% to 40%), averaged: a test that needs no tuning. */
export function mixturePot(xs: number[]): number {
  const lams = [0.025, 0.05, 0.1, 0.2, 0.4]
  return lams.reduce((s, l) => s + fixedPot(xs, l), 0) / lams.length
}

/** One bet whose share follows its results so far (more when it has been winning steadily), never more than 40%. */
export function adaptivePot(xs: number[]): number {
  let w = 1, n = 1, mean = 0, m2 = 1
  for (const x of xs) {
    const varr = m2 / n
    const lam = Math.min(0.4, Math.max(0, mean / (varr + mean * mean)))
    w *= 1 + lam * x
    n++
    const d = x - mean
    mean += d / n
    m2 += d * (x - mean)
  }
  return w
}

const oldestFirst = (s: Seen) => [...s.practice].reverse().map(unit)
const liquidated = (s: Seen) => s.practice.slice(0, 50).some(t => t.reason === 'liquidated')
const pastOk = (s: Seen) => s.past.trades < 5 || s.past.pnl >= 0

/** The same bet with other sets of shares, to see whether one lets a real edge through sooner. */
const gridPot = (lams: number[]) => (xs: number[]) => lams.reduce((t, l) => t + fixedPot(xs, l), 0) / lams.length
const gridRule = (name: string, lams: number[]): Rule => ({ name, ready: s => s.practice.length >= 10 && !s.practice.slice(0, 30).some(t => t.reason === 'liquidated') && pastOk(s) && gridPot(lams)(oldestFirst(s)) >= 20 })

export const CANDIDATES: Rule[] = [
  gridRule('grid-mid', [0.05, 0.1, 0.15, 0.2, 0.3]),
  gridRule('grid-low', [0.03, 0.06, 0.1, 0.15, 0.2]),
  gridRule('grid-three', [0.08, 0.15, 0.25]),
  { name: 'pot-mix', ready: s => s.practice.length >= 10 && !liquidated(s) && mixturePot(oldestFirst(s)) >= 20 },
  { name: 'pot-adaptive', ready: s => s.practice.length >= 10 && !liquidated(s) && adaptivePot(oldestFirst(s)) >= 20 },
  { name: 'pot-mix+past', ready: s => s.practice.length >= 10 && !liquidated(s) && pastOk(s) && mixturePot(oldestFirst(s)) >= 20 },
  { name: 'pot-adaptive+past', ready: s => s.practice.length >= 10 && !liquidated(s) && pastOk(s) && adaptivePot(oldestFirst(s)) >= 20 },
  // For comparison, the usual mistake: a one-time test (t > 1.645 on the last 30) checked again after every trade.
  {
    name: 'naive-t30',
    ready: s => {
      const xs = s.practice.slice(0, 30).map(unit)
      if (xs.length < 30) return false
      const m = xs.reduce((a, b) => a + b, 0) / xs.length
      const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)
      return m / Math.sqrt(v / xs.length) > 1.645
    },
  },
]
