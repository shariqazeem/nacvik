import { priceWords } from '@/components/stage/chart/scale'
import { usd } from '@/lib/client/format'
import { START_BOUNDS, type StartAnswers } from '@/lib/course/start'
import { lossAtStop, marginForRisk } from '@/lib/live/limits'
import type { PositionView } from '@/lib/views'
import type { Counts, Plan, Side } from './hours'

/**
 * Six lessons on the live chart. Each decides one thing about a trade, and together they're a whole one. Five of the
 * answers are kept for your agent (lib/course/start.ts); where to take profit is only for the trade. Pure.
 */

export const LESSONS = [
  { key: 'sides', name: 'Long or short' },
  { key: 'stop', name: 'The stop' },
  { key: 'lev', name: 'Leverage' },
  { key: 'risk', name: 'Size' },
  { key: 'tool', name: 'The level' },
  { key: 'exit', name: 'The exit' },
] as const
export type Lesson = (typeof LESSONS)[number]['key']
export type Tool = 'level' | 'zone' | 'trend'
export const TOOLS: [Tool, string][] = [
  ['level', 'Level'],
  ['zone', 'Zone'],
  ['trend', 'Line'],
]

/** A trade, as far as it's been thought through. Distances and risk are shares. */
export type Course = { side: Side | null; stop: number; lev: number; risk: number; tool: Tool; target: number }

/** What the leverage slider shows. The agent is taught 5× at most, and what 20× does is the lesson. */
export const LEV_SHOWN = 20
export const LEV_KEPT = START_BOUNDS.lev[1]
export const STOP = START_BOUNDS.stopPct
export const TARGET = [0.005, 0.1] as const
export const RISK = START_BOUNDS.risk
/** Without money of your own here, it's counted on this. */
export const EXAMPLE_PURSE = 1000
/** What the first lessons put in, before you decide how much. */
const PLAIN = 100

export const share = (x: number) => `${+(x * 100).toFixed(2)}%`
export const times = (n: number) => `${n}×`
const often = (n: number) => ['', 'once', 'twice', 'three times', 'four times', 'five times'][n] ?? `${n} times`
export const settle = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(x * 1000) / 1000))

/** What a lesson has from you: your answer, or what you did in your newest trade that says it. */
export type Had = Partial<Record<Lesson, string>>

/** What your newest trades say, for whoever learned it by trading. */
export function fromTrades(closed: PositionView[]): { course: Partial<Course>; had: Had } {
  const find = <T,>(of: (p: PositionView) => T | null | undefined | false): T | null => {
    for (const p of closed) {
      const v = of(p)
      if (v) return v
    }
    return null
  }
  const away = (p: PositionView, line: number | null) => (line != null && p.entry > 0 ? Math.round((Math.abs(line - p.entry) / p.entry) * 1000) / 1000 : null)
  const side = find(p => p.side)
  const stop = find(p => away(p, p.stop))
  const lev = find(p => (p.leverage >= 1 ? p.leverage : null))
  const put = find(p => (p.stop != null && p.margin > 0 ? p.margin : null))
  const level = find(p => p.context?.atLevel)
  const target = find(p => away(p, p.target))
  return {
    course: {
      ...(side && { side }),
      ...(stop && { stop: settle(stop, STOP) }),
      ...(lev && { lev: Math.min(LEV_KEPT, Math.round(lev)) }),
      ...(target && { target: settle(target, TARGET) }),
    },
    had: {
      ...(side && { sides: side === 'long' ? 'Long' : 'Short' }),
      ...(stop && { stop: `${share(stop)} away` }),
      ...(lev && { lev: times(lev) }),
      ...(put && { risk: `${usd(put).replace(/\.00$/, '')} in` }),
      ...(level && { tool: 'At a level' }),
      ...(target && { exit: `${share(target)} away` }),
    },
  }
}

/** What you chose in the lessons. */
export function fromAnswers(a: StartAnswers): { course: Partial<Course>; had: Had } {
  const both = a.sides?.length === 2
  return {
    course: { ...(a.sides?.length && { side: a.sides[0] }), ...(a.stopPct != null && { stop: a.stopPct }), ...(a.lev != null && { lev: a.lev }), ...(a.risk != null && { risk: a.risk }), ...(a.tool && { tool: a.tool }) },
    had: {
      ...(a.sides?.length && { sides: both ? 'Both ways' : a.sides[0] === 'long' ? 'Long' : 'Short' }),
      ...(a.stopPct != null && { stop: `${share(a.stopPct)} away` }),
      ...(a.lev != null && { lev: times(a.lev) }),
      ...(a.risk != null && { risk: `${share(a.risk)} at risk` }),
      ...(a.tool && { tool: TOOLS.find(t => t[0] === a.tool)![1] }),
    },
  }
}

export type Money = { margin: number; size: number; loses: number; fee: number }
/** What's in it, once so much has been decided. `sized`: you've decided how much a stop may cost, so that says how much goes in. */
export function moneyOf(c: Course, o: { sized: boolean; lev: boolean; purse: number; fee: number }): Money {
  const lev = o.lev ? c.lev : 1
  const most = o.purse / (1 + lev * o.fee)
  const fits = marginForRisk({ riskUsd: o.purse * c.risk, stopPct: c.stop, leverage: lev, fee: o.fee })
  const margin = o.sized ? Math.min(most, fits >= 10 ? Math.floor(fits) : fits) : PLAIN
  const size = margin * lev
  return { margin, size, loses: Math.min(margin, lossAtStop(size, c.stop, o.fee)), fee: o.fee }
}

/** Where a level is, and how often the price turned there. */
export type Turned = { price: number; at: number[]; n: number }

export type Said = { symbol: string; c: Course; money: Money; purse: number; own: boolean; counts: Counts | null; plan: Plan; turned: Turned | null; past: boolean }

/** What a lesson says, with the numbers of the last thirty days in it. Without them it says the same without counting. */
export const SAYS: Record<Lesson, (o: Said) => string> = {
  sides: ({ symbol, counts: n }) => `Long makes money when ${symbol} goes up. Short, when it goes down. ${n ? `${n.up} of these ${n.n} days ended higher.` : ''}`.trim(),
  stop: ({ c, counts: n }) => `It ends the trade if you’re wrong. ${n ? `At ${share(c.stop)}, ${n.stop} of ${n.n} days would have hit it. ` : ''}Drag it.`,
  lev: ({ c, plan }) => {
    if (c.lev === 1) return 'It makes every move bigger, both ways. Slide it.'
    const kept = c.lev > LEV_KEPT ? ` Your agent keeps ${LEV_KEPT}× at most.` : ''
    if (plan.out != null && plan.out < c.stop) return `At ${c.lev}× you’re closed out before your stop.${kept}`
    return `A 1% move is ${c.lev}% of what you put in. ${plan.out == null ? '' : `${Math.floor(plan.out * 100)}% against you closes you out.`}${kept}`
  },
  risk: ({ c, money, purse, own }) => `If your stop is hit you lose ${usd(money.loses)} of ${own ? 'your ' : ''}${usd(purse).replace(/\.00$/, '')}. So you put in ${usd(money.margin).replace(/\.00$/, '')} at ${times(c.lev)}.`,
  tool: ({ symbol, turned: l, past }) => (l ? `${symbol} turned at ${priceWords(l.price)} ${often(l.n)}${l.n > 1 ? ' in 5 days' : ''}. ${past ? 'Your stop is past it, so only a break of the level hits it.' : 'Your stop is before it. Drag it past.'} How do you mark it?` : `Your stop belongs past a price where ${symbol} turned. How do you mark one?`),
  exit: ({ c, counts: n }) => `Decide it before you’re in. ${n ? `${n.target} of ${n.n} days got to ${share(c.target)}, ${n.stop} hit your stop first. ` : ''}Drag it.`,
}
/** What keeps it. */
export const KEEPS: Record<Exclude<Lesson, 'sides'>, (c: Course) => string> = {
  stop: c => `Keep ${share(c.stop)}`,
  lev: c => `Keep ${times(Math.min(LEV_KEPT, c.lev))}`,
  risk: c => `Keep ${share(c.risk)}`,
  tool: c => `Keep the ${c.tool === 'trend' ? 'line' : c.tool}`,
  exit: c => `Keep ${share(c.target)}`,
}
/** What your agent noted, under its name. */
export const NOTED: Record<Lesson, (c: Course) => string> = {
  sides: c => `It noted that you go ${c.side}`,
  stop: c => `It noted a stop ${share(c.stop)} away`,
  lev: c => (c.lev === 1 ? 'It noted no leverage' : `It noted ${times(c.lev)}`),
  risk: c => `It noted ${share(c.risk)} a trade`,
  tool: c => `It noted that you mark a ${c.tool === 'trend' ? 'line' : c.tool}`,
  exit: () => 'It noted the whole trade',
}
