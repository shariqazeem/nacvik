import { MIN_TRADES } from './least'
import { LUCK_ODDS } from './readiness'

/**
 * Could it be luck? Your longs lost: so would some other trades of yours, picked by chance. So a group of trades is held
 * against as many of yours picked by chance: how often do those come out this badly, or this well?
 *
 * Only what luck does 1 time in 20 or less counts as something about you, the same line your agent's own practice has to
 * pass (./readiness.ts). With five trades nothing gets there. It's asked because in 37,596 trades of 250 public accounts
 * a side, a pair or a kind of entry that had lost lost again no more often than for everybody else (research/habits).
 */
export const LUCK = 1 / LUCK_ODDS

/** Every way of picking them is looked at, one by one, while there are no more than this many. Beyond it, as many draws as this. */
const [WAYS, DRAWS] = [5_000, 2_000]
/** The same for coin flips (coinsOf), which are quicker to look at: every way up to this many trades, and this many flips of all of them beyond. */
const [EVERY, FLIPS] = [15, 10_000]
/** How many ways there are to pick `k` of `n`. */
function waysOf(n: number, k: number) {
  let w = 1
  for (let i = 1; i <= k; i++) w = (w * (n - k + i)) / i
  return Math.round(w)
}

/** The same dice for the same trades: a number that changed each time it's asked would say something new about nothing. */
function dice(seed: number) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/**
 * How often as many trades drawn by chance come to `mine` or worse together (or better, with `up`). `of`: how many groups
 * it was picked from as the worst or the best, because the worst of five pairs looks bad by luck five times as easily.
 */
export function chanceOf(mine: readonly number[], rest: readonly number[], { up = false, of = 1 }: { up?: boolean; of?: number } = {}): number {
  const all = [...mine, ...rest]
  // Drawing the smaller part says as much about the larger one, sooner.
  const few = Math.min(mine.length, rest.length)
  if (!few) return 1
  const add = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0)
  const [total, made] = [add(all), add(mine)]
  let hits = 0
  const count = (picked: number) => {
    const its = few === mine.length ? picked : total - picked
    if (up ? its >= made - 1e-9 : its <= made + 1e-9) hits++
  }
  const asked = (odds: number) => Math.min(1, Math.round(of * odds * 10_000) / 10_000)
  const ways = waysOf(all.length, few)
  if (ways <= WAYS) {
    const pick = (from: number, left: number, picked: number) => {
      if (!left) return count(picked)
      for (let i = from; i <= all.length - left; i++) pick(i + 1, left - 1, picked + all[i])
    }
    pick(0, few, 0)
    return asked(hits / ways)
  }
  const random = dice(all.length * 1_000 + mine.length)
  for (let d = 0; d < DRAWS; d++) {
    let picked = 0
    for (let i = 0; i < few; i++) {
      const j = i + Math.floor(random() * (all.length - i))
      const x = all[j]
      all[j] = all[i]
      all[i] = x
      picked += x
    }
    count(picked)
  }
  return asked((hits + 1) / (DRAWS + 1))
}

/** It says something about you: luck does it 1 time in 20 at most, or luck can't be asked (a liquidation, a stop moved away). */
export const sure = (f: { luck?: number }) => f.luck == null || f.luck <= LUCK

/** "That could be luck.", or how seldom it would be. Nothing where luck can't be asked. */
export function luckSays(luck: number | undefined): string {
  if (luck == null) return ''
  if (luck > LUCK) return 'That could be luck.'
  const n = Math.floor(1 / luck + 1e-9)
  return n >= 1_000 ? 'Luck would do that less than 1 time in 1,000.' : `Luck would do that 1 time in ${n < 100 ? n : Math.floor(n / 10) * 10}.`
}

/** What a finding says, and how far that is from luck. */
export const saidOf = (f: { detail: string; luck?: number }) => [f.detail, luckSays(f.luck)].filter(Boolean).join(' ')

/** What says something first, then what could be luck; the most money first in both. */
export const byWeight = (a: { luck?: number; impact: number }, b: { luck?: number; impact: number }) => Number(sure(b)) - Number(sure(a)) || Math.abs(b.impact) - Math.abs(a.impact)

/** What pays (sign 1) or what costs (sign −1), `most` of them at most, by weight. What made or lost nothing isn't worth a line. */
export const strongest = <F extends { luck?: number; impact: number }>(fs: readonly F[], sign: 1 | -1, most = Infinity): F[] =>
  fs
    .filter(f => f.impact * sign > 0.005)
    .sort(byWeight)
    .slice(0, most)

/** How often coin flips would come to more than some trades did, and how often to at least as much: 0 to 1. */
export type Coins = { better: number; asWell: number }

/**
 * Had a coin decided every trade, for the same money and the same fees: how often would it have come to this much?
 * Not asked of fewer than five: whatever they did, a coin does as well too often to say anything.
 */
export function coinsOf(trades: readonly { pnl: number | null; fee_open: number; fee_close: number | null }[]): Coins | null {
  const n = trades.length
  if (n < MIN_TRADES) return null
  // What each moved, before its fees: those are paid whichever way it falls.
  const moves = trades.map(t => (t.pnl ?? 0) + t.fee_open + (t.fee_close ?? 0))
  const made = moves.reduce((s, m) => s + m, 0)
  let [more, same] = [0, 0]
  const flip = (heads: (i: number) => boolean) => {
    const over = moves.reduce((s, m, i) => s + (heads(i) ? m : -m), 0) - made
    if (over > 1e-9) more++
    else if (over > -1e-9) same++
  }
  if (n <= EVERY) {
    for (let way = 0; way < 2 ** n; way++) flip(i => ((way >> i) & 1) === 1)
    return { better: more / 2 ** n, asWell: (more + same) / 2 ** n }
  }
  const random = dice(n)
  for (let d = 0; d < FLIPS; d++) flip(() => random() < 0.5)
  return { better: more / FLIPS, asWell: (more + same + 1) / (FLIPS + 1) }
}

/** "Coin flips would do better 63% of the time." */
export function coinSays(c: Coins | null): string {
  if (!c) return ''
  const often = (x: number) => (x < 0.01 ? 'less than 1% of the time' : x > 0.99 ? 'almost every time' : `${Math.round(x * 100)}% of the time`)
  if (c.better > 0.5) return `Coin flips would do better ${often(c.better)}.`
  return `Coin flips would do this well ${often(c.asWell)}.${c.asWell <= LUCK ? ' That’s more than luck.' : ''}`
}
