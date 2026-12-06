import type { PositionView } from '@/lib/views'
import { held, px, usd } from './format'

/**
 * What your agent took from one closed trade, skill by skill: facts read off the trade itself (its market,
 * its side against the trend, the chart when it opened, what it risked at the stop, how it ended). One
 * trade shows only what one trade can show, so habits wait for more. The same six skills as the agent's
 * page (lib/agent/skills.ts); this is the part a single trade adds.
 */

export type FactKey = 'markets' | 'direction' | 'entries' | 'size' | 'exits' | 'habits'
export type Fact = {
  key: FactKey
  name: string
  /** Two or three words: "SOL", "Long, with the trend", "$0.11 at the stop". */
  value: string
  /** One plain sentence on your numbers. */
  line: string
  /** False when this trade couldn't show it (no chart read at the entry yet, or too early for habits). */
  known: boolean
}

const NAMES: Record<FactKey, string> = { markets: 'Markets', direction: 'Direction', entries: 'Entries', size: 'Size', exits: 'Exits', habits: 'Habits' }
const pct = (f: number) => `${(f * 100).toFixed(f * 100 < 10 ? 1 : 0).replace(/\.0$/, '')}%`
/** Habits need this many of your trades. */
export const HABIT_TRADES = 5

type Ctx = {
  trend?: 'up' | 'down' | 'flat' | null
  support?: number | null
  resistance?: number | null
  withTrend?: boolean | null
  atLevel?: boolean | null
  chased?: boolean | null
  riskPct?: number
  stopPct?: number | null
  widened?: boolean | null
}

/**
 * The six facts from trade `t`. `yours`: all your closed trades (newest first, `t` among them), for counts:
 * which of your trades this is, and how many on this market.
 */
export function factsOf(t: PositionView, yours: PositionView[]): Fact[] {
  const c = (t.context ?? {}) as Ctx
  const long = t.side === 'long'
  const sym = t.symbol
  const read = c.trend !== undefined || c.support !== undefined || c.resistance !== undefined
  const fact = (key: FactKey, value: string, line: string, known = true): Fact => ({ key, name: NAMES[key], value, line, known })
  const out: Fact[] = []

  // Markets: which market, and how many of your trades are on it.
  const onSym = yours.filter(x => x.symbol === sym).length
  out.push(fact('markets', sym, onSym <= 1 ? `Your first ${sym} trade it has read.` : `${onSym} of your trades are on ${sym}.`))

  // Direction: the side, against the 1-hour trend at the entry.
  const side = long ? 'Long' : 'Short'
  if (!read || c.withTrend === undefined) out.push(fact('direction', side, 'It reads the trend once the chart at your entry is in.', false))
  else if (c.withTrend === null) out.push(fact('direction', `${side}, no trend`, 'The 1-hour trend was flat when you went in.'))
  else out.push(fact('direction', `${side}, ${c.withTrend ? 'with' : 'against'} the trend`, `The 1-hour trend was ${c.trend === 'up' ? 'up' : 'down'}, and you went ${long ? 'long' : 'short'}.`))

  // Entries: where you went in against the levels it had found.
  const near = long ? c.support : c.resistance
  if (!read) out.push(fact('entries', `In at ${px(t.entry)}`, 'It places your entry against its levels once the chart is in.', false))
  else if (c.atLevel && near) out.push(fact('entries', long ? 'At support' : 'At resistance', `In at ${px(t.entry)}, ${pct(Math.abs(t.entry - near) / t.entry)} from the level at ${px(near)}.`))
  else if (c.chased) out.push(fact('entries', long ? 'After a run up' : 'After a drop', `In at ${px(t.entry)}, after a big move in the hour before.`))
  else if (c.support && c.resistance) out.push(fact('entries', 'Between levels', `In at ${px(t.entry)}, between ${px(c.support)} and ${px(c.resistance)}.`))
  else out.push(fact('entries', 'No level near', `In at ${px(t.entry)}, with no level of its own close by.`))

  // Size: what it risked at the stop, against the account then.
  const atStop = c.stopPct != null ? t.size * c.stopPct : null
  const equity = c.riskPct && c.riskPct > 0 ? t.margin / c.riskPct : null
  if (atStop == null) out.push(fact('size', `${usd(t.margin)} at ${t.leverage}×`, `No stop: the whole ${usd(t.margin)} was at risk.`))
  else out.push(fact('size', `${usd(atStop)} at the stop`, `${usd(t.margin)} at ${t.leverage}×${equity ? `, ${pct(atStop / equity)} of your account` : ''} if the stop had filled.`))

  // Exits: how it ended, how long it ran, and what the stop did.
  const how = t.reason === 'stop' ? 'Stop filled' : t.reason === 'target' ? 'Take profit filled' : t.reason === 'liquidated' ? 'Liquidated' : 'By hand'
  const ran = held(Math.max(0, (t.closed_at ?? t.opened_at) - t.opened_at))
  const stopWords = t.stop == null ? 'with no stop' : c.widened ? 'and you moved the stop wider' : 'and the stop never moved'
  out.push(fact('exits', how, `After ${ran}, ${stopWords}.`))

  // Habits: never from one trade.
  const n = yours.length
  out.push(n >= HABIT_TRADES ? fact('habits', `${n} trades`, 'Habits come from all your trades together, on its page.') : fact('habits', 'Too early', n <= 1 ? 'One trade isn’t a habit.' : `${n} trades isn’t a habit yet. ${HABIT_TRADES - n} more.`, false))
  return out
}
