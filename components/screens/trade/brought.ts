import type { Carried } from '@/lib/client/carry'
import { leastMargin, marginForRisk, stopOnTick, type MarketSpec } from '@/lib/live/limits'
import { liquidationPrice } from '@/lib/practice/math'
import { away, type Kept, type Lines, type Purse } from './order'
import { reach, targetFor } from './start'

/**
 * A trade you set up in the lessons, or with a stop you tried on a market's days, at the price there is now: its stop as
 * far away as you had it, and as much in it as loses what you said. From here on it's an order like any other. Pure.
 */
export function broughtAt(c: Pick<Carried, 'side' | 'stopPct' | 'targetPct' | 'stop' | 'lev' | 'riskPct'>, o: { price: number; spec: MarketSpec; purse: Purse; start: { amount: number; lev: number }; maxLev: number; /** Where the lines of a new one go. */ usual: Lines; levels: number[] }): Kept {
  const { side } = c
  const { price, spec, purse } = o
  const d = side === 'long' ? 1 : -1
  const at = c.stop ?? (c.stopPct ? price * (1 - d * c.stopPct) : null)
  // Its stop was at a price, and the market has gone past it since: it starts where any other one does.
  const own = at != null && d * (price - at) > 0
  const want = own ? at : o.usual.stop

  // The stop stays where you had it. When its leverage would close it out before that, there's less leverage.
  const liq = (lev: number) => liquidationPrice(price, side, lev, spec.maxLeverage)
  let lev = Math.max(1, Math.min(Math.round(c.lev ?? o.start.lev), o.maxLev))
  while (lev > 1 && away(price, want) > away(price, liq(lev)) * 0.94) lev--
  const [lo, hi] = reach(side, price, liq(lev)).stop
  const stop = Math.min(hi, Math.max(lo, want))
  const target = !own ? o.usual.target : c.targetPct ? price * (1 + d * c.targetPct) : targetFor(side, price, stop, o.levels)

  // How much goes in follows from what it may lose: in whole dollars, and never under the smallest order.
  const risk = c.riskPct && purse.equity > 0 ? marginForRisk({ riskUsd: purse.equity * c.riskPct, stopPct: away(price, Number(stopOnTick(side, stop, spec.tick))), leverage: lev, fee: purse.fee }) : null
  return { side, stop, target, lev, amount: risk == null ? o.start.amount : Math.max(leastMargin(spec, price, lev), Math.floor(risk)), own: risk != null }
}
