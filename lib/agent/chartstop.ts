import type { Side } from '@/lib/practice/math'
import type { Strategy } from './learn'
import { AGENT_LIMITS } from './limits'
import type { MarketRead } from './market-read'
import { leastTarget, notYet, type OwnPlace, type PlaceNow } from './own'

/**
 * Where a trade's stop and take profit go. The one place that says so, for past prices, practice and real money: so many
 * percent from the price it goes in at, or where the chart says ("under the last low", "1.5 ATR away", "at resistance").
 *
 * A line of the chart stands at that price itself, whatever the price did since the candle closed.
 *   - A stop nearer than half a percent is moved out to that, or the spread alone would end the trade. One further than the
 *     strategy allows, or one the price has passed already, is no trade: moving it closer would be a rule nobody gave.
 *   - A take profit nearer than what the fees leave worth having is no trade either, nor one the price is already past.
 * What a trade puts in goes by the way to its own stop, so a far one is a small trade. Pure.
 */

/** As prices, and as shares of the price it goes in at. `fixed`: one of them is a price of the chart, and stays there while the price goes on. */
export type Lines = { stop: number; target: number; stopPct: number; targetPct: number; fixed?: true }
type Read = Pick<MarketRead, 'own' | 'support' | 'resistance' | 'atr1h'>

const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`

function placeOf(by: OwnPlace, read: Read, side: Side, end: 'stop' | 'target'): PlaceNow | null {
  if (!by.level) return read.own?.[end]?.[side] ?? null
  const long = side === 'long'
  // Under a long stands its stop, and over it its take profit. For a short it's the other way round.
  const level = long === (end === 'stop') ? read.support : read.resistance
  const off = by.atr ? (read.atr1h == null ? null : read.atr1h * by.atr) : (by.pad ?? 0) / 100
  return level == null || off == null ? null : { price: level * (long ? 1 - off : 1 + off) }
}

/** The lines of a trade that goes in at `mark`, or why there's none, as the end of "I passed on SOL: …". */
export function linesFor(s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>, read: Read, side: Side, mark: number): Lines | { no: string } {
  const up = side === 'long' ? 1 : -1
  const [under, over] = side === 'long' ? ['under', 'over'] : ['over', 'under']
  /** So far from the price, the way it's meant to go. */
  const at = (away: number) => mark * (1 + up * away)
  const away = (p: PlaceNow) => ('away' in p ? p.away : (up * (p.price - mark)) / mark)

  const [by, to] = [s.own?.stop, s.own?.target]
  let [stopPct, stop, fixed] = [s.stopPct, at(-s.stopPct), false]
  if (by) {
    const place = placeOf(by, read, side, 'stop')
    if (!place) return { no: by.level ? `there’s no level ${under} the price for its stop.` : notYet(by[side], 'stop') }
    const far = 'away' in place ? place.away : -away(place)
    if (!(far > 0)) return { no: `price is ${under} where its stop would be.` }
    if (far > s.stopPct + 1e-9) return { no: `its stop would be ${pc(far)} away, and it goes up to ${pc(s.stopPct)}.` }
    stopPct = Math.max(far, AGENT_LIMITS.stopPct[0])
    fixed = stopPct <= far && 'price' in place
    stop = 'price' in place && fixed ? place.price : at(-stopPct)
  }
  if (!to) {
    const targetPct = by?.r ? Math.min(AGENT_LIMITS.targetPct[1], Math.max(leastTarget(by), by.r * stopPct)) : s.targetPct
    return { stop, target: at(targetPct), stopPct, targetPct, ...(fixed ? { fixed: true as const } : {}) }
  }
  const place = placeOf(to, read, side, 'target')
  if (!place) return { no: to.level ? `there’s no level ${over} the price for its take profit.` : notYet(to[side], 'take profit') }
  const far = away(place)
  if (!(far > 0)) return { no: `price is ${over} where its take profit would be.` }
  if (far < leastTarget(to) - 1e-9) return { no: `its take profit would be ${pc(far)} away, and it takes ${pc(leastTarget(to))} or more.` }
  // Whichever comes first: its place, or as far as a take profit of its goes.
  const targetPct = Math.min(far, s.targetPct)
  if (to.r && targetPct < to.r * stopPct - 1e-9) return { no: `its take profit would be ${Number((targetPct / stopPct).toFixed(1))} times as far as its stop, and it takes ${Number(to.r.toFixed(2))} or more.` }
  const its = 'price' in place && far <= s.targetPct
  return { stop, target: its ? place.price : at(targetPct), stopPct, targetPct, ...(fixed || its ? { fixed: true as const } : {}) }
}

/** The nearest its stop can be: what the smallest order has to fit before there's a trade to ask about. */
export const nearestStop = (s: Pick<Strategy, 'stopPct' | 'own'>): number => (s.own?.stop ? Math.min(s.stopPct, AGENT_LIMITS.stopPct[0]) : s.stopPct)

/**
 * A stop and a take profit laid over a strategy's. What the chart sets stays (`atChart` for its stop, `toChart` for its take
 * profit), and so does a take profit that goes by that stop (`times`); without those, a percent takes their place.
 */
export type Ends = { stopPct: number; targetPct: number; atChart?: true; times?: number; toChart?: true }
export const endsOf = (s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>): Ends => ({
  stopPct: s.stopPct,
  targetPct: s.targetPct,
  ...(s.own?.stop ? { atChart: true as const } : {}),
  ...(s.own?.target ? { toChart: true as const } : s.own?.stop?.r ? { times: s.own.stop.r } : {}),
})
export function withEnds(s: Pick<Strategy, 'stopPct' | 'targetPct' | 'own'>, c: Ends): Pick<Strategy, 'stopPct' | 'targetPct' | 'own'> {
  // One that kept to the chart keeps the strategy's own, whatever that is by now: how far the chart's could go is never a line itself.
  const goes = Boolean(c.toChart || (c.times && (c.atChart || !s.own?.stop)))
  const ends = { stopPct: c.atChart ? s.stopPct : c.stopPct, targetPct: goes ? s.targetPct : c.targetPct }
  if (!s.own) return ends
  const { stop, target, ...rest } = s.own
  const { r: _, least: __, ...place } = stop ?? {}
  const own = { ...rest, ...(stop && c.atChart ? { stop: goes ? stop : place } : {}), ...(target && goes ? { target } : {}) }
  return { ...ends, own: Object.keys(own).length ? own : undefined }
}
/** The same with a stop, or a take profit, of so many percent: one that went by the chart's stop keeps to that many times this one. */
export function percentStop<C extends Ends>(c: C, stopPct: number): C {
  const { atChart: _, times, ...rest } = c
  return { ...rest, stopPct, ...(times ? { targetPct: Math.min(AGENT_LIMITS.targetPct[1], Math.max(AGENT_LIMITS.targetPct[0], times * stopPct)) } : {}) } as C
}
export function percentTarget<C extends Ends>(c: C, targetPct: number): C {
  const { times: _, toChart: __, ...rest } = c
  return { ...rest, targetPct } as C
}
