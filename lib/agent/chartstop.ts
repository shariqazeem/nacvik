import type { Side } from '@/lib/practice/math'
import type { Strategy } from './learn'
import { AGENT_LIMITS } from './limits'
import type { MarketRead } from './market-read'
import { leastTarget, type OwnStop, type StopNow } from './own'

/**
 * Where a trade's stop and take profit go. The one place that says so, for past prices, practice and real money: so many
 * percent from the price it goes in at, or where the chart says ("under the last low", "1.5 ATR away").
 *
 * A stop of the chart stands at that price itself, whatever the price did since the candle closed. One nearer than half a
 * percent is moved out to that, or the spread alone would end the trade. One further than the strategy allows, or one the
 * price has passed already, is no trade: moving it closer would be a rule nobody gave. What a trade puts in goes by the
 * way to its own stop, so a far one is a small trade. Pure.
 */

/** As prices, and as shares of the price it goes in at. `fixed`: the stop is a price of the chart, and stays there while the price goes on. */
export type Lines = { stop: number; target: number; stopPct: number; targetPct: number; fixed?: true }

const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`

function placeOf(by: OwnStop, read: Pick<MarketRead, 'own' | 'support' | 'resistance' | 'atr1h'>, side: Side): StopNow | null {
  if (!by.level) return read.own?.stop?.[side] ?? null
  const level = side === 'long' ? read.support : read.resistance
  const past = by.atr ? (read.atr1h == null ? null : read.atr1h * by.atr) : (by.pad ?? 0) / 100
  return level == null || past == null ? null : { price: level * (side === 'long' ? 1 - past : 1 + past) }
}

/** The lines of a trade that goes in at `mark`, or why there's none, as the end of "I passed on SOL: …". */
export function linesFor(s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>, read: Pick<MarketRead, 'own' | 'support' | 'resistance' | 'atr1h'>, side: Side, mark: number): Lines | { no: string } {
  const long = side === 'long'
  const against = (away: number) => mark * (long ? 1 - away : 1 + away)
  const lines = (stop: number, stopPct: number, targetPct: number): Lines => ({ stop, target: mark * (long ? 1 + targetPct : 1 - targetPct), stopPct, targetPct })
  const by = s.own?.stop
  if (!by) return lines(against(s.stopPct), s.stopPct, s.targetPct)
  const at = placeOf(by, read, side)
  if (!at) return { no: by.level ? `there’s no level ${long ? 'under' : 'over'} the price for its stop.` : 'there are too few candles yet for its stop.' }
  const away = 'away' in at ? at.away : ((long ? 1 : -1) * (mark - at.price)) / mark
  if (!(away > 0)) return { no: `price is ${long ? 'under' : 'over'} where its stop would be.` }
  if (away > s.stopPct + 1e-9) return { no: `its stop would be ${pc(away)} away, and it goes up to ${pc(s.stopPct)}.` }
  const stopPct = Math.max(away, AGENT_LIMITS.stopPct[0])
  const targetPct = by.r ? Math.min(AGENT_LIMITS.targetPct[1], Math.max(leastTarget(by), by.r * stopPct)) : s.targetPct
  return stopPct > away || 'away' in at ? lines(against(stopPct), stopPct, targetPct) : { ...lines(at.price, stopPct, targetPct), fixed: true }
}

/** The nearest its stop can be: what the smallest order has to fit before there's a trade to ask about. */
export const nearestStop = (s: Pick<Strategy, 'stopPct' | 'own'>): number => (s.own?.stop ? Math.min(s.stopPct, AGENT_LIMITS.stopPct[0]) : s.stopPct)

/** A stop and a take profit laid over a strategy's: what the chart sets stays (`atChart`), and a take profit that goes by it (`times`), or a percent takes their place. */
export type Ends = { stopPct: number; targetPct: number; atChart?: true; times?: number }
export const endsOf = (s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>): Ends => ({ stopPct: s.stopPct, targetPct: s.targetPct, ...(s.own?.stop ? { atChart: true as const } : {}), ...(s.own?.stop?.r ? { times: s.own.stop.r } : {}) })
export function withEnds(s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>, c: Ends): Pick<Strategy, 'stopPct' | 'targetPct' | 'own'> {
  const { stop, ...rest } = s.own ?? {}
  // One that kept to the chart keeps the strategy's own, whatever that is by now: how far the chart's could go is never a stop itself.
  if (!stop) return { stopPct: c.atChart ? s.stopPct : c.stopPct, targetPct: c.times ? s.targetPct : c.targetPct, ...(s.own ? { own: s.own } : {}) }
  if (!c.atChart) return { stopPct: c.stopPct, targetPct: c.targetPct, own: Object.keys(rest).length ? rest : undefined }
  if (c.times || !stop.r) return { stopPct: s.stopPct, targetPct: c.times ? s.targetPct : c.targetPct, own: s.own }
  const { r: _, least: __, ...at } = stop
  return { stopPct: s.stopPct, targetPct: c.targetPct, own: { ...rest, stop: at } }
}
/** The same with a stop, or a take profit, of so many percent: one that went by the chart's stop keeps to that many times this one. */
export function percentStop<C extends Ends>(c: C, stopPct: number): C {
  const { atChart: _, times, ...rest } = c
  return { ...rest, stopPct, ...(times ? { targetPct: Math.min(AGENT_LIMITS.targetPct[1], Math.max(AGENT_LIMITS.targetPct[0], times * stopPct)) } : {}) } as C
}
export function percentTarget<C extends Ends>(c: C, targetPct: number): C {
  const { times: _, ...rest } = c
  return { ...rest, targetPct } as C
}
