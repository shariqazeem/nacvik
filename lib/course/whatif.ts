import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import type { ReplayTrade } from '@/lib/client/replay'
import { levelsAt, simulate, type Pt, type StoodLevel } from './beats'
import { price, signedCash } from './debrief'

/**
 * What if: your closed trade run again on its own candles with one move changed, fees in, no money. The moves
 * are the ones the course teaches: a lower leverage, a take profit at the level ahead, a stop just past the
 * level behind, a limit at that level instead of the market, or no trade. Each knows only what was on the chart
 * at your entry (the levels from the candles before it). When a move does worse than yours, it says so.
 */

export type WhatIfKey = 'lev' | 'target' | 'stop' | 'limit' | 'skip'
export type Exit = Pt & { how: 'stop' | 'target' | 'close' | 'end' }

export type WhatIf = {
  key: WhatIfKey
  /** The chip: "3× not 5×", "Take profit at the level". */
  chip: string
  /** Its result, fees in. */
  pnl: number
  /** Its own path from its fill to its exit: empty when it is your path (a lower leverage) or no trade. */
  path: Pt[]
  fill: Pt | null
  exit: Exit | null
  /** The price line it draws for the move: its take profit, stop or limit. */
  mark: { p: number; label: string } | null
  /** One sentence, what the move did. */
  line: string
  /** The playbook rule that keeps this move, when there is one. */
  rule: { key: string; value: number | null; text: string } | null
}

/** The candle that holds a moment (ms). */
const indexAt = (cs: Candle[], ms: number, f: Frame) => {
  const bar = FRAME_MS[f]
  for (let i = 0; i < cs.length; i++) if (cs[i].ts + bar > ms) return i
  return cs.length - 1
}

/** "40 minutes", "3 hours", "2 days". */
export function span(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000))
  if (m < 60) return m === 1 ? 'a minute' : `${m} minutes`
  const h = Math.round(m / 60)
  if (h < 48) return h === 1 ? 'an hour' : `${h} hours`
  const d = Math.round(h / 24)
  return `${d} days`
}

/** The run a "skip the chase" rule names: this trade's, rounded down to half a percent, so the rule would have caught it. */
const chaseAt = (run: number) => Math.max(0.005, Math.floor(Math.abs(run) / 0.005) * 0.005)
const pcWords = (f: number) => `${(Math.abs(f) * 100).toFixed(Math.abs(f) < 0.1 ? 1 : 0)}%`

export function whatIfsOf(t: ReplayTrade, cs: Candle[], f: Frame, o: { feeRate?: number } = {}): { list: WhatIf[]; levels: StoodLevel[]; pick: WhatIfKey | null } {
  const long = t.side === 'long'
  const d = long ? 1 : -1
  const open = t.openedAt * 1000
  const exitP = t.exit ?? t.entry
  const iIn = indexAt(cs, open, f)
  const lv = levelsAt(cs, iIn, t.entry, t.example?.level ?? null)
  const behind = lv.find(l => (long ? l.price <= t.entry : l.price >= t.entry)) ?? null
  const ahead = lv.find(l => (long ? l.price > t.entry : l.price < t.entry)) ?? null
  // Your close by hand stands in its versions too, and so does its own by a rule: they leave when it was left, unless their own exit came first.
  const close: Pt | null = t.reason === 'manual' || t.reason === 'rule' || t.reason == null ? { ms: t.closedAt * 1000, p: exitP } : null
  const until = Math.max(t.closedAt * 1000, open + 3_600_000)
  const stopPct = t.stop != null ? Math.abs(t.entry - t.stop) / t.entry : null
  const side = long ? 'above' : 'below'
  const list: WhatIf[] = []

  // 1. A lower leverage: the same moves, a smaller position. Not for a liquidation, which a lower leverage changes.
  if (t.leverage > 3 && t.reason !== 'liquidated') {
    const L = t.leverage >= 8 ? Math.min(5, Math.floor(t.leverage / 2)) : 3
    const pnl = Math.round(((t.pnl * L) / t.leverage) * 100) / 100
    list.push({
      key: 'lev',
      chip: `${L}× not ${t.leverage}×`,
      pnl,
      path: [],
      fill: { ms: open, p: t.entry },
      exit: { ms: t.closedAt * 1000, p: exitP, how: 'close' },
      mark: null,
      line: `The same trade at ${L}×. Every move is the same, on a position ${Math.round((1 - L / t.leverage) * 100)}% smaller, so ${t.pnl < 0 ? 'the loss is' : 'the result is'} smaller too.`,
      rule: { key: 'leverage', value: L, text: `${L}× at most` },
    })
  }

  // 2. A take profit at the level ahead, when yours wasn't there.
  if (ahead && (t.target == null || Math.abs(t.target - ahead.price) / ahead.price > 0.002) && t.reason !== 'target') {
    const s = simulate({ t, cs, f, size: t.size, entry: { ms: open, p: t.entry }, stop: t.stop, target: ahead.price, close, feeRate: o.feeRate })
    const hit = s.exit?.how === 'target'
    list.push({
      key: 'target',
      chip: 'Take profit at the level',
      pnl: s.pnl,
      path: s.path,
      fill: s.fill,
      exit: s.exit,
      mark: { p: ahead.price, label: `Take profit ${price(ahead.price)}` },
      line: hit
        ? `A take profit at ${price(ahead.price)}, the level ${side}, filled ${span(s.exit!.ms - open)} in. You could have known that level at the entry.`
        : `A take profit at ${price(ahead.price)}, the level ${side}. Price never got there, so it ${s.exit?.how === 'stop' ? 'stopped out like yours' : 'closed where yours did'}.`,
      rule: { key: 'target', value: null, text: 'a take profit on every order' },
    })
  }

  // 3. A stop just past the level behind, where a test of the level doesn't reach.
  if (behind) {
    const sp = behind.price * (1 - d * 0.004)
    const same = t.stop != null && Math.abs(t.stop - sp) / sp < 0.002
    if (!same) {
      const s = simulate({ t, cs, f, size: t.size, entry: { ms: open, p: t.entry }, stop: sp, target: t.target, close, feeRate: o.feeRate })
      const hit = s.exit?.how === 'stop'
      list.push({
        key: 'stop',
        chip: 'Stop past the level',
        pnl: s.pnl,
        path: s.path,
        fill: s.fill,
        exit: s.exit,
        mark: { p: sp, label: `Stop ${price(sp)}` },
        line: hit
          ? `A stop at ${price(sp)}, just past the level. Price reached it ${span(s.exit!.ms - open)} in.`
          : `A stop at ${price(sp)}, just past the level. Price never reached it${s.exit?.how === 'target' ? ', and the take profit filled' : ''}.`,
        rule: null,
      })
    }
  }

  // 4. In at the level with a limit, instead of the market, with your own stop distance.
  if (behind && Math.abs(t.entry - behind.price) / t.entry > 0.004 && !t.atLevel) {
    const s = simulate({ t, cs, f, size: t.size, entry: { limit: behind.price, until }, stop: null, stopPct, target: t.target, close, feeRate: o.feeRate })
    list.push({
      key: 'limit',
      chip: 'In at the level',
      pnl: s.fill ? s.pnl : 0,
      path: s.fill ? s.path : [],
      fill: s.fill,
      exit: s.fill ? s.exit : null,
      mark: { p: behind.price, label: `Limit ${price(behind.price)}` },
      line: s.fill
        ? `A limit at ${price(behind.price)}, the level, filled ${span(s.fill.ms - open)} after yours${s.exit?.how === 'end' ? ', and is still open here' : ''}.`
        : `A limit at ${price(behind.price)}, the level. Price never came back, so no trade: $0.`,
      rule: { key: 'level', value: null, text: 'go in at a level price has respected' },
    })
  }

  // 5. No trade at all.
  const why = t.withTrend === false ? ' It was against the 1-hour trend.' : t.chased && t.move1h != null ? ` It came after a ${pcWords(t.move1h)} ${t.move1h * d > 0 ? 'run' : 'drop'} in an hour.` : ''
  list.push({
    key: 'skip',
    chip: 'No trade',
    pnl: 0,
    path: [],
    fill: null,
    exit: null,
    mark: null,
    line: `No trade: $0, nothing at risk, instead of ${signedCash(t.pnl)}.${why}`,
    rule:
      t.withTrend === false
        ? { key: 'trend', value: null, text: 'trade with the 1-hour trend' }
        : t.chased && t.move1h != null
          ? { key: 'chase', value: chaseAt(t.move1h), text: `skip a market that just moved ${pcWords(chaseAt(t.move1h))} in an hour` }
          : null,
  })

  // Its pick, from what stood at your entry only (never from how it turned out): first what the course says to fix.
  const has = (k: WhatIfKey) => list.some(w => w.key === k)
  const pick: WhatIfKey | null =
    (t.withTrend === false || t.chased) && has('skip') ? 'skip' : has('limit') ? 'limit' : has('lev') && t.leverage > 5 ? 'lev' : t.target == null && has('target') ? 'target' : has('stop') && t.stop != null && behind && (long ? t.stop > behind.price : t.stop < behind.price) ? 'stop' : has('lev') ? 'lev' : has('target') ? 'target' : null
  return { list, levels: lv, pick }
}
