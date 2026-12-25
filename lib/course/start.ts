import type { Strategy } from '@/lib/agent/learn'
import { BASICS } from '@/lib/agent/basics'

/**
 * Start here: seven steps for a newcomer on the live chart, with example money, in the order a first trade needs them.
 * Each answer is something your agent learns: together they write its starting strategy, "from your lessons", which it
 * practises until your own trades write one. It never counts toward ready. Pure: the client shows the strategy as it
 * forms, and the engine practises it.
 */
export const START_STEPS = [
  { key: 'side', title: 'Long or short' },
  { key: 'lev', title: 'Leverage' },
  { key: 'stop', title: 'The stop' },
  { key: 'size', title: 'Size' },
  { key: 'costs', title: 'Costs' },
  { key: 'chart', title: 'Read the chart' },
  { key: 'first', title: 'Your first real trade' },
] as const
export type StepKey = (typeof START_STEPS)[number]['key']
export const START_N = START_STEPS.length

export type StartAnswers = {
  /** Which way you'd trade. */
  sides?: ('long' | 'short')[]
  /** The leverage you keep. */
  lev?: number
  /** How far your stop sits from the entry, as a fraction of the price. */
  stopPct?: number
  /** The most of the account you'd lose at the stop, as a fraction. */
  risk?: number
  /** What you drew: a level, a zone or a line. */
  tool?: 'level' | 'zone' | 'trend'
}
/** Where you are: the step you're on (0–7, 7 when all are done), your answers, and whether you skipped it. */
export type StartState = { step: number; answers: StartAnswers; skipped: boolean }

/** The answers' bounds: your limits (5× at most, 2% of the account at the stop) and stops a market can hold. */
export const START_BOUNDS = { lev: [1, 5], stopPct: [0.005, 0.05], risk: [0.0025, 0.02] } as const

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Answers as they may be kept: anything else dropped, numbers inside the bounds. */
export function cleanAnswers(x: unknown): StartAnswers {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const out: StartAnswers = {}
  if (Array.isArray(o.sides)) {
    const sides = (['long', 'short'] as const).filter(s => (o.sides as unknown[]).includes(s))
    if (sides.length) out.sides = sides
  }
  const lev = num(o.lev)
  if (lev != null) out.lev = Math.round(clamp(lev, START_BOUNDS.lev))
  const stopPct = num(o.stopPct)
  if (stopPct != null) out.stopPct = Math.round(clamp(stopPct, START_BOUNDS.stopPct) * 1000) / 1000
  const risk = num(o.risk)
  if (risk != null) out.risk = Math.round(clamp(risk, START_BOUNDS.risk) * 10000) / 10000
  if (o.tool === 'level' || o.tool === 'zone' || o.tool === 'trend') out.tool = o.tool
  return out
}

/** A state as it may be kept. */
export function cleanState(x: unknown): StartState {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const step = num(o.step)
  return { step: step == null ? 0 : Math.round(Math.min(START_N, Math.max(0, step))), answers: cleanAnswers(o.answers), skipped: o.skipped === true }
}

/** True once you've answered enough for a strategy of your own: which way, the leverage and the stop. */
export const hasLessons = (a: StartAnswers) => Boolean(a.sides?.length && a.lev != null && a.stopPct != null)

const pct = (f: number) => `${(Math.round(f * 1000) / 10).toString()}%`

/** What each answer taught it, one short line each, in the order of the steps. */
export function learnedLines(a: StartAnswers): { key: StepKey; text: string }[] {
  const out: { key: StepKey; text: string }[] = []
  if (a.sides?.length) out.push({ key: 'side', text: a.sides.length === 2 ? 'Both ways, long and short.' : a.sides[0] === 'long' ? 'Longs only.' : 'Shorts only.' })
  if (a.lev != null) out.push({ key: 'lev', text: `${a.lev}× or less.` })
  if (a.stopPct != null) out.push({ key: 'stop', text: `A stop on every trade, about ${pct(a.stopPct)} away, like yours.` })
  if (a.risk != null) out.push({ key: 'size', text: `At most ${pct(a.risk)} of the account at the stop.` })
  if (a.tool) out.push({ key: 'chart', text: a.tool === 'zone' ? 'Your zones first, then its own.' : a.tool === 'trend' ? 'Your lines first, with the trend.' : 'Your levels first, then its own.' })
  return out
}

/** The strategy in a few words, for its work: "both ways, 3×, a stop about 1.8% away". */
export function lessonsWords(a: StartAnswers): string {
  const s = lessonsStrategy(a, [])
  const way = s.sides.length === 2 ? 'both ways' : `${s.sides[0]}s only`
  return `${way}, ${s.leverage}×, a stop about ${pct(s.stopPct)} away${a.risk != null ? `, at most ${pct(a.risk)} of the account at the stop` : ''}`
}

/** The keys our own lines have (lib/agent/lines.ts), so a page that says a setting doesn't say the same thing twice. */
const KEYS: Partial<Record<StepKey, string>> = { side: 'sides', lev: 'leverage', stop: 'stop', size: 'risk', chart: 'marks' }

/**
 * The strategy your lessons wrote, on the pairs it looks at: the basics with your answers laid over them. Its take
 * profit is twice the stop; its margin share is what puts your risk at the stop (its starting size caps it).
 */
export function lessonsStrategy(a: StartAnswers, markets: Strategy['markets']): Strategy {
  const leverage = a.lev ?? BASICS.leverage
  const stopPct = a.stopPct ?? BASICS.stopPct
  const marginPct = a.risk != null ? Math.round(clamp(a.risk / (leverage * stopPct), [0.02, 0.2]) * 1000) / 1000 : BASICS.marginPct
  const lines = learnedLines(a).map(l => ({ key: KEYS[l.key] ?? l.key, text: l.text, from: 'from your lessons' }))
  return {
    ...BASICS,
    markets,
    sides: a.sides?.length ? a.sides : BASICS.sides,
    entry: a.tool === 'trend' ? 'trend' : 'level',
    leverage,
    stopPct,
    targetPct: Math.round(stopPct * 2 * 1000) / 1000,
    marginPct,
    rules: lines.map(l => l.text),
    lines,
    by: 'rules',
  }
}
