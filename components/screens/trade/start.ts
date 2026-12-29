import { MIN_STOP_PCT, OPEN_SLIP } from '@/lib/live/limits'
import type { Side } from '@/lib/practice/math'
import { away, type Lines } from './order'

/**
 * Where the lines of a new trade go: the stop just past the nearest level behind it, the target at a level ahead that's
 * worth the risk, or none. `levels` are prices: the ones your agent sees, and the ones you drew. Pure.
 */

/** A stop goes this much past its level, so a touch of the level doesn't end the trade. */
export const PAST = 0.003
/** Without a level near enough. */
export const PLAIN = 0.02
/** Levels nearer or further than this don't hold a stop. */
const NEAR = 0.002
const FAR = 0.035
/** A target makes at least this many times what the stop risks, or there's no target. */
const WORTH = 1.2
/** The closest a hand can put a line: the server's least, and a little for the price to move while you press. */
const LEAST = MIN_STOP_PCT + 0.001

/** An order that waits starts this far from the price when there's no level near enough. */
const WAITS = 0.01
/** Nearer than this and the price would be there before you've pressed anything. */
const BESIDE = 0.001

const dirOf = (side: Side) => (side === 'long' ? 1 : -1)
/** Just past a level, on the side a stop belongs. */
export const past = (side: Side, level: number) => level * (1 - dirOf(side) * PAST)

/** The nearest level ahead that's worth what the stop risks. */
export function targetFor(side: Side, price: number, stop: number, levels: number[]): number | null {
  const d = dirOf(side)
  const least = away(price, stop) * WORTH
  const ahead = levels.filter(l => (d * (l - price)) / price >= Math.max(least, OPEN_SLIP)).sort((a, b) => d * (a - b))
  return ahead[0] ?? null
}

/** `fits`: whether the smallest order can carry a stop this far away. When none does, it says so by itself (order.ts). */
export function startAt(side: Side, price: number, levels: number[], fits: (dist: number) => boolean = () => true): Lines {
  const d = dirOf(side)
  const behind = levels
    .map(l => ({ l, far: (d * (price - l)) / price }))
    .filter(x => x.far >= NEAR && x.far <= FAR)
    .sort((a, b) => a.far - b.far)
    .map(x => past(side, x.l))
  const tries = [...behind.slice(0, 1), price * (1 - d * PLAIN), price * (1 - d * (PLAIN / 2))]
  const stop = tries.find(s => fits(away(price, s))) ?? tries[0]
  return { stop, target: targetFor(side, price, stop, levels) }
}

/** Where an order that waits starts out: at the nearest level behind the price, where you'd want it to turn. */
export function waitAt(side: Side, price: number, levels: number[]): number {
  const d = dirOf(side)
  const behind = levels.filter(l => (d * (price - l)) / price >= NEAR && (d * (price - l)) / price <= FAR).sort((a, b) => d * (b - a))
  return behind[0] ?? price * (1 - d * WAITS)
}

/** Prices this close are as good as one. */
export const SAME = 0.003
/** A zone narrower than this holds no stop of its own. */
const WIDE = 0.005
/**
 * An order at something you drew: you buy at what's under the price, and short at what's over it. A zone is gone into at its
 * near edge, with the stop just past its far one. null while the price is right there, or in it. `edges`: its prices now.
 */
export function atMark(edges: number[], price: number, levels: number[]): { side: Side; at: number; lines?: Lines } | null {
  const [lo, hi] = [Math.min(...edges), Math.max(...edges)]
  const side: Side | null = hi < price * (1 - BESIDE) ? 'long' : lo > price * (1 + BESIDE) ? 'short' : null
  if (!side || !(lo > 0)) return null
  const [near, far] = side === 'long' ? [hi, lo] : [lo, hi]
  const [from, to] = waitReach(side, price)
  if (near < from || near > to) return null
  const stop = past(side, far)
  return { side, at: near, ...(away(near, far) >= WIDE && { lines: { stop, target: targetFor(side, near, stop, levels) } }) }
}

/** How far from the price it can wait: from just beside it to half of it, or half as much again. */
export const waitReach = (side: Side, price: number): [number, number] => (side === 'long' ? [price * 0.5, price * (1 - BESIDE)] : [price * (1 + BESIDE), price * 1.5])

/** How far each line can be pulled: a stop from just beside the price to just before its leverage would close it out. */
export function reach(side: Side, price: number, liq: number): { stop: [number, number]; target: [number, number] } {
  const d = dirOf(side)
  const at = (share: number) => price * (1 + d * share)
  const pair = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
  return { stop: pair(at(-LEAST), at(-away(price, liq) * 0.94)), target: pair(at(LEAST), at(0.5)) }
}

/** What a stop pulled to a price makes: kept where a stop can be, with the target that goes with it. */
export function aimAt(side: Side, to: number, price: number, liq: number, levels: number[]): Lines {
  const [lo, hi] = reach(side, price, liq).stop
  const stop = Math.min(hi, Math.max(lo, to))
  return { stop, target: targetFor(side, price, stop, levels) }
}

/**
 * The level a line is close enough to stick to: a target on it, a stop just past it. `px`: how far apart two prices are on
 * screen. On a low chart two levels can be close together: half of the way between them stays free, so a line can stand there.
 */
export function caught(part: 'stop' | 'target' | 'entry', side: Side, to: number, levels: number[], px: (a: number, b: number) => number, within = 7): number {
  const spots = levels.map(l => (part === 'stop' ? past(side, l) : l))
  let best = to
  let least = within
  for (const at of spots) {
    const far = px(at, to)
    const next = Math.min(...spots.map(s => px(s, at)).filter(d => d > 1))
    if (far > Math.min(least, next / 4)) continue
    least = far
    best = at
  }
  return best
}

/** A level that price would touch before a stop just inside it: under half a percent short of it. */
export function shortOf(side: Side, price: number, stop: number, levels: number[]): number | null {
  const d = dirOf(side)
  return levels.find(l => d * (price - l) > 0 && d * (stop - l) > 0 && away(l, stop) < 0.006) ?? null
}
