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
