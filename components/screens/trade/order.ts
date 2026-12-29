import { priceExact } from '@/components/stage/chart'
import { cash } from '@/components/ui/Numbers'
import { usd } from '@/lib/client/format'
import { leastMargin, lossAtStop, marginForRisk, MIN_NOTIONAL_USD, MIN_STOP_PCT, MY_BOUNDS, riskCapUsd, toStep, toStepUp, type MarketSpec, type MyLimits } from '@/lib/live/limits'
import { lineOnTick } from '@/lib/live/move'
import type { Market } from '@/lib/markets/types'
import { liquidationPrice, type Side } from '@/lib/practice/math'
import { away, makesAt } from './open'

export { away }

/**
 * What an order comes to, from the prices its lines stand at: the size it really gets, what it costs, what it loses at its
 * stop, and what still stands between it and the exchange. The rules are the server's own (buildOrder in lib/live/limits.ts)
 * and a test holds the two together: a button you can press is an order that can go. Pure, and the same for practice money.
 */

export type Lines = { stop: number; target: number | null }
/**
 * What you're setting up. Its lines are prices, so they stay where you put them while the market moves. `at`: the price it
 * waits for, under the market's for a long and over it for a short. Without one it opens at the price now.
 */
export type Draft = Lines & { side: Side; amount: number; lev: number; at?: number | null }

/** Whose money a practice day has. */
export const DAY = 'day'
/**
 * Whether what you're setting up stays when the page has other money than before. An order from before you connected is
 * yours once you have. Practice money never turns into any other, and nobody gets an order from someone else.
 */
export const keeps = (was: string, is: string) => was === is || (was === '' && is !== DAY)

/** Whose money it is, and what one trade may lose of it. */
export type Purse = {
  equity: number
  /** What no other trade is holding. */
  free: number
  /** What each side of a trade costs, as a share of its size. */
  fee: number
  /** Your limits. Practice money has none. */
  mine: MyLimits | null
  /** Practice money: a stop closes a trade right where it stands, and its size is what you put in times its leverage. */
  exact?: boolean
}

/** What stands in its way, in a sentence, and what puts it right. */
export type Problem = {
  at: 'stop' | 'target' | 'amount' | 'lev' | 'entry'
  words: string
  /** The button's words, and what changes when it's pressed. */
  fix?: { words: string; to: Partial<Draft> }
  /** A higher limit of yours would allow it, and yours can go higher. */
  raise?: boolean
  /** Only more USDC does. */
  add?: boolean
}

export type Order = Lines & {
  /** The price it opens at: the one now, or the one it waits for (`at`), on the market's tick. Everything here counts from it. */
  entry: number
  at: number | null
  /** Its size in dollars, on the market's lot. The lines above are on its tick. */
  size: number
  /** Both ways. */
  fees: number
  /** Where its leverage closes it out. */
  liq: number
  /** At its stop, both fees in, and for real money what the price can slip. Never more than you put in. */
  loses: number
  makes: number | null
  /** The smallest order here, and the largest that fits: inside your limit at this stop, and what's free. */
  least: number
  fit: number
  /** The most you could put in, whatever it risks. */
  room: number
  /** What one trade may lose, when there's a limit. */
  cap: number | null
  problem: Problem | null
}

export const START = { amount: 20, lev: 3 }
/** Practice money, for someone who has none of their own here yet. */
export const START_PRACTICE = { amount: 100, lev: 3 }

const floor2 = (x: number) => Math.floor(x * 100 + 1e-6) / 100
const cents = (x: number) => Math.round(x * 100) / 100

/** What an order needs to know about its market. Null for one with no perp, which can't be traded here. */
export const specOf = (m: Market | undefined): MarketSpec | null => (m?.kind === 'perp' && m.tick && m.lot ? { symbol: m.symbol, maxLeverage: m.maxLeverage, minOrder: m.minOrder ?? MIN_NOTIONAL_USD, tick: m.tick, lot: m.lot } : null)

/** The price an order waits at, on the market's own prices: a long never pays more than you said, a short never sells for less. */
const waitOnTick = (side: Side, at: number, tick: number) => Number(side === 'long' ? toStep(at, tick) : toStepUp(at, tick))
/** A trade's lines on the market's own prices, rounded as the server does it: what stands on the chart is what goes. */
export const onTick = <L extends Lines & Pick<Draft, 'at'>>(side: Side, l: L, tick: number): L => ({
  ...l,
  ...(l.at != null && { at: waitOnTick(side, l.at, tick) }),
  stop: Number(lineOnTick(side, 'stop', l.stop, tick)),
  target: l.target == null ? null : Number(lineOnTick(side, 'target', l.target, tick)),
})

/** What its smallest size loses with a stop this far away. */
export const leastLoses = (m: MarketSpec, price: number, lev: number, dist: number, fee: number) => lossAtStop(leastMargin(m, price, lev) * lev, dist, fee)

/** `now`: the market's price. `again`: where its lines would start now, for when the price has gone past one of them. */
export function orderOf(d: Draft, now: number, m: MarketSpec, p: Purse, again?: Lines): Order {
  const { side, lev } = d
  const at = d.at == null ? null : waitOnTick(side, d.at, m.tick)
  const price = at ?? now
  const size = p.exact ? d.amount * lev : Number(toStep((d.amount * lev) / price, m.lot)) * price
  const makes = (to: number) => makesAt({ side, entry: price, amount: size / price }, to, p.fee)
  const { stop, target } = onTick(side, d, m.tick)
  const liq = liquidationPrice(price, side, lev, m.maxLeverage)
  const dist = away(price, stop)
  const fees = size * p.fee * 2
  const cap = p.mine ? riskCapUsd(p.equity, p.mine) : null
  const room = Math.max(0, floor2(p.free / (1 + lev * p.fee)))
  const least = leastMargin(m, price, lev)
  const inside = cap == null ? Infinity : marginForRisk({ riskUsd: cap, stopPct: dist, leverage: lev, fee: p.fee })
  const o: Order = {
    entry: price,
    at,
    size,
    stop,
    target,
    fees,
    liq,
    loses: Math.min(d.amount, p.exact ? Math.max(0, -cents(makes(stop))) : lossAtStop(size, dist, p.fee)),
    makes: target == null ? null : makes(target),
    least,
    fit: Math.min(room, inside),
    room,
    cap,
    problem: null,
  }
  return { ...o, problem: problemOf(d, o, now, m, p, again) }
}

function problemOf(d: Draft, o: Order, now: number, m: MarketSpec, p: Purse, again?: Lines): Problem | null {
  const { lev } = d
  const { stop, target, least, cap, at, entry: price } = o
  const long = d.side === 'long'
  const dist = away(price, stop)

  // The market moves while you think: it can come to a line before you've pressed anything. An order whose price it has
  // come to would fill at once, and that one has a button of its own. The figure in it is yours, so it doesn't change with every tick.
  if (at != null && (long ? at >= now : at <= now)) return { at: 'entry', words: `${m.symbol} is ${at === now ? 'at' : long ? 'under' : 'over'} ${priceExact(at)} already. Open it now, or wait for a ${long ? 'lower' : 'higher'} price.`, fix: { words: 'Open it now', to: { at: null } } }
  const anew = again && { words: 'Set it again', to: { stop: again.stop } }
  if (long ? stop >= price : stop <= price) return { at: 'stop', words: at == null ? 'The price has gone past your stop.' : `Your stop has to be ${long ? 'under' : 'over'} ${priceExact(at)}.`, fix: anew }
  if (dist < MIN_STOP_PCT - 1e-12) return { at: 'stop', words: `Your stop is too close to ${at == null ? 'the price' : priceExact(at)}.`, fix: anew }
  if (target != null && (long ? target <= price : target >= price)) return { at: 'target', words: at == null ? 'The price has gone past your target.' : `Your target has to be ${long ? 'over' : 'under'} ${priceExact(at)}.`, fix: again && { words: again.target == null ? 'Leave it out' : 'Set it again', to: { target: again.target } } }

  // Closed out before its stop: less leverage leaves the stop where you put it.
  const holds = (x: number) => dist < away(price, liquidationPrice(price, d.side, x, m.maxLeverage)) * 0.95
  if (!holds(lev)) {
    let to = lev - 1
    while (to > 0 && !holds(to)) to--
    return { at: 'lev', words: `At ${lev}× you’d be closed out before your stop.`, fix: to > 0 ? { words: `Make it ${to}×`, to: { lev: to } } : undefined }
  }

  const raise = p.mine != null && p.mine.riskPct < MY_BOUNDS.riskPct[1] - 1e-9
  const smallest = leastLoses(m, price, lev, dist, p.fee)
  if (cap != null && smallest > cap + 0.005) {
    // Not even the smallest order fits your limit at this stop: a closer one might.
    for (const pct of [3, 2, 1]) {
      const at = onTick(d.side, { stop: price * (1 + ((long ? -1 : 1) * pct) / 100), target: null }, m.tick).stop
      const near = away(price, at)
      if (near > dist - 1e-9 || leastLoses(m, price, lev, near, p.fee) > cap + 0.005) continue
      const fits = marginForRisk({ riskUsd: cap, stopPct: near, leverage: lev, fee: p.fee })
      return { at: 'stop', words: `At this stop even the smallest order could lose ${usd(smallest)}. Your limit is ${usd(cap)} a trade.`, fix: { words: `Use a ${pct}% stop`, to: { stop: at, amount: startAmount({ least, fit: Math.min(o.room, fits) }, d.amount) } }, raise }
    }
    return { at: 'amount', words: `Even the smallest order here could lose more than your ${usd(cap)} a trade.`, raise, add: true }
  }
  if (o.room < least) return { at: 'amount', words: `The smallest order here takes ${cash(least)}. You have ${cash(floor2(p.free))} free.`, add: true }

  const smallestSize = Math.max(MIN_NOTIONAL_USD, m.minOrder)
  if (o.size < smallestSize - 1e-9) return { at: 'amount', words: `The smallest order here is ${cash(smallestSize)} of ${m.symbol}. At ${lev}× that’s ${cash(least)} of yours.`, fix: { words: `Make it ${cash(least)}`, to: { amount: least } } }
  // In whole dollars, once cents say nothing. A cent under the limit can be a hair under the smallest order, which still fits it.
  const fit = Math.max(least, o.fit >= 10 ? Math.floor(o.fit) : o.fit)
  const smaller = { words: `Make it ${cash(fit)}`, to: { amount: fit } }
  if (cap != null && lossAtStop(o.size, dist, p.fee) > cap + 0.005) return { at: 'amount', words: `This could lose ${usd(o.loses)} at its stop. Your limit is ${usd(cap)} a trade.`, fix: smaller, raise }
  if (d.amount + o.size * p.fee > p.free + 1e-9) return { at: 'amount', words: `You have ${cash(floor2(p.free))} free${d.amount <= p.free ? ', and the fee comes out of it too' : ''}.`, fix: smaller, add: true }
  return null
}

/** What it starts with: the usual amount, or what fits, in whole dollars. Never under the smallest order. */
export const startAmount = (o: Pick<Order, 'least' | 'fit'>, want: number) => (o.fit >= want ? Math.max(want, o.least) : Math.max(o.least, Math.floor(o.fit)))

/**
 * A draft, and whether its amount is your own choice. One that isn't makes itself fit. `was`: it waited on the exchange, and is
 * cancelled there; what's said when it's put away without having been sent again.
 */
export type Kept = Draft & { own: boolean; was?: string }

/** The order as it would go now. An amount you picked stays as it is, and the order says what's wrong with it. */
export function fitted(as: Kept, now: number, m: MarketSpec, p: Purse, want: number, again?: Lines): { draft: Kept; order: Order } {
  const d = onTick(as.side, as, m.tick)
  const order = orderOf(d, now, m, p, again)
  if (d.own || order.problem?.at !== 'amount' || order.problem.fix?.to.amount == null) return { draft: d, order }
  const draft = { ...d, amount: startAmount(order, want) }
  return { draft, order: orderOf(draft, now, m, p, again) }
}

/** It came down from the usual amount to fit your limit, and the usual one still doesn't fit. */
export const cameDown = (d: Kept, o: Order, want: number) => !d.own && d.amount < want && o.cap != null && o.fit < Math.min(want, o.room)

const ROUND = [10, 12, 15, 20, 25, 30, 40, 50, 60, 80]
/** The most the slider offers someone whose money isn't here yet. */
const FAR = 500
/** The amounts on the slider: the smallest order, round ones between, and everything that's free. */
export function amountSteps(least: number, room: number): number[] {
  const most = Number.isFinite(room) ? room : Math.max(FAR, least)
  const round: number[] = []
  for (let x = 1; x < 10; x++) round.push(x)
  for (let by = 1; by < most; by *= 10) round.push(...ROUND.map(x => x * by))
  return [least, ...round.filter(x => x > least * 1.05 && x < most * 0.97), ...(most > least ? [most] : [])]
}
