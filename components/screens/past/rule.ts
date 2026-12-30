import type { Change } from '@/lib/agent/adapt'
import { percentStop, percentTarget } from '@/lib/agent/chartstop'
import { countAfter, EDIT, sameEdit, sameStop, sameTarget } from '@/lib/agent/edit'
import type { CountsFor } from '@/lib/agent/since'
import type { CoachRule } from '@/lib/client/agent'
import { ruleText, type RuleKey } from '@/lib/course/rules'
import type { Changed, Ran, Stood } from './play'

/**
 * The rule a change to one trade makes. A stop, a target or a level goes into the rules your agent practises by. What it
 * can't practise by, or not yet, goes on your own list instead: your leverage, a trade that shouldn't have been, and
 * anything while it has no rules of yours.
 */
export type Made = {
  edit: Change | null
  list: { key: RuleKey; value: number | null }[]
  words: string
  /** It only makes it more careful, so your money goes by it at once. */
  safer: boolean
  /** Its practice so far says nothing about it, so its count starts again. */
  over?: boolean
}
/**
 * Why there's nothing to keep: it's how it trades already, its entry isn't on a level, how much it uses itself is a limit,
 * more leverage is never a rule, or it has no rules of yours yet.
 */
export type Not = 'same' | 'off' | 'limit' | 'more' | 'none'

const r4 = (x: number) => Math.round(x * 10_000) / 10_000
const inside = (x: number, [lo, hi]: readonly [number, number]) => r4(Math.min(hi, Math.max(lo, x)))
/** "1.2%", "2%". */
export const share = (x: number) => `${Number((x * 100).toFixed(1))}%`

export function ruleOf(t: Ran, c: Changed, o: { yours: boolean; now: Change | null; counts?: CountsFor<Change> | null; levels: Stood[]; withTrend?: boolean | null; move1h?: number | null }): Made | Not {
  if (c.skip) {
    if (o.withTrend === false) return { edit: null, list: [{ key: 'trend', value: null }], words: 'Only with the 1-hour trend', safer: true }
    const run = Math.max(0.005, Math.floor(Math.abs(o.move1h ?? 0) / 0.005) * 0.005)
    return { edit: null, list: [{ key: 'chase', value: run }], words: `Not after ${share(run)} in an hour`, safer: true }
  }
  const from = c.entry ?? t.entry
  const away = (p: number) => Math.abs(p - from) / from
  let made = o.now ? { ...o.now } : null
  const list: Made['list'] = []
  const words: string[] = []
  const on = c.entry != null && o.levels.some(l => Math.abs(l.price / c.entry! - 1) < 0.0004)
  if (c.entry != null) {
    if (!on) return 'off'
    words.push('In at a level')
    if (made) made.entry = 'level'
    else list.push({ key: 'level', value: null })
  }
  const stop = c.stop == null ? null : inside(away(c.stop), EDIT.stop)
  const target = c.target == null ? null : inside(away(c.target), EDIT.target)
  if (stop != null) {
    words.push(target != null ? `Stop ${share(stop)}` : `Stop ${share(stop)} away`)
    if (made) made = percentStop(made, stop)
    else list.push({ key: 'stop-max', value: stop })
  }
  if (target != null) {
    words.push(`Target ${share(target)} away`)
    if (made) made = percentTarget(made, target)
    else list.push({ key: 'target', value: null })
  }
  const next = made
  const edited = next != null && words.length > 0
  // A rule only ever makes a trade more careful, and how much it uses itself is a limit you set.
  const lev = c.lev == null ? null : c.lev > t.lev ? 'more' : !o.yours ? 'limit' : null
  if (c.lev != null && !lev) {
    words.push(`${c.lev}× at most`)
    list.push({ key: 'leverage', value: c.lev })
  }
  if (!words.length) return lev ?? 'same'
  // Its own trades say nothing about how you trade: without rules of yours to change, there's nothing to keep.
  if (!edited && !o.yours) return 'none'
  if (edited && !list.length && sameEdit(o.now!, next)) return 'same'
  const safer = !edited || (next.entry === o.now!.entry && sameTarget(next, o.now!) && (sameStop(next, o.now!) || (!o.now!.atChart && next.stopPct < o.now!.stopPct)))
  return { edit: edited && !sameEdit(o.now!, next) ? next : null, list, words: words.map((w, i) => (i ? w[0].toLowerCase() + w.slice(1) : w)).join(', '), safer, over: edited && countAfter(o.counts, o.now!, next) === 'again' }
}

/** The rule as your own list shows it. */
export const asRule = (r: Made['list'][number]): CoachRule => ({ key: r.key, text: ruleText(r.key, r.value), why: '', source: 'lesson', at: Math.floor(Date.now() / 1000), active: true, value: r.value })
