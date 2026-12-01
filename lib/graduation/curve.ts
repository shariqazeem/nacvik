import { cleanCheck, RULE_TEXT, type RuleKey, type TradeFacts } from './rules'

/**
 * The graduation curve, like a launchpad token's bonding curve but filled by discipline: each clean
 * trade fills it, each trade that breaks a rule pulls it back and names the rule, and passing the Five
 * fills the last part. At 100 you graduate. Trading more never fills it faster: only a few clean trades
 * a day count. Profit never moves it; PnL is kept beside it, never in it.
 */

export const CURVE = {
  clean: 8,
  broken: 5,
  /** The practice part tops out here; the Five fills the rest. */
  practiceCap: 80,
  five: 20,
  cleanPerDay: 3,
}

export type CurveTrade = { id: number | string; at: number; facts: TradeFacts; pnl: number; label?: string }
export type CurveStep = { id: number | string; at: number; delta: number; value: number; clean: boolean; broken: RuleKey[]; why: string; pnl: number; label?: string }
export type Curve = { value: number; steps: CurveStep[]; cleanCount: number; brokenCount: number; pnl: number; passedFive: boolean; graduated: boolean }

const day = (sec: number) => Math.floor(sec / 86_400)

export function curveOf(trades: CurveTrade[], passedFive: boolean): Curve {
  const steps: CurveStep[] = []
  let value = 0
  let cleanCount = 0
  let brokenCount = 0
  let pnl = 0
  const cleanByDay = new Map<number, number>()
  for (const t of [...trades].sort((a, b) => a.at - b.at)) {
    const { clean, broken } = cleanCheck(t.facts)
    pnl += t.pnl
    let delta = 0
    let why: string
    if (clean) {
      cleanCount++
      const d = day(t.at)
      const n = cleanByDay.get(d) ?? 0
      cleanByDay.set(d, n + 1)
      if (n < CURVE.cleanPerDay) {
        delta = Math.min(CURVE.clean, CURVE.practiceCap - value)
        why = delta > 0 ? 'Clean trade' : 'Clean trade (the practice part is full: the Five fills the rest)'
      } else why = `Clean trade (only ${CURVE.cleanPerDay} a day count)`
    } else {
      brokenCount++
      delta = -Math.min(CURVE.broken, value)
      why = RULE_TEXT[broken[0]]
    }
    value += delta
    steps.push({ id: t.id, at: t.at, delta, value, clean, broken, why, pnl: t.pnl, label: t.label })
  }
  if (passedFive) value = Math.min(100, value + CURVE.five)
  return { value, steps, cleanCount, brokenCount, pnl, passedFive, graduated: passedFive && value >= 100 }
}
