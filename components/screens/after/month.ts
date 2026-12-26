import type { OnChart } from '@/components/stage/chart'
import type { PastTrade } from '@/lib/agent/backtest'
import type { FirstPast } from '@/lib/client/first'

/** What trading one way did on the last 30 days: its trades as the chart draws them, and what they add up to. Pure. */

export type Sum = { n: number; won: number; pnl: number }

/** Its trades, oldest first. One that hadn't ended when the 30 days did isn't counted, so it isn't drawn either. */
export const monthOf = (r: { list: Pick<PastTrade, 'symbol' | 'side' | 'at' | 'entry' | 'stop' | 'target' | 'exitAt' | 'exit' | 'pnl'>[] }): OnChart[] =>
  r.list
    .filter(t => t.exitAt != null && t.exit != null && t.pnl != null)
    .map((t): OnChart => ({ kind: 'past', by: 'agent', id: `${t.symbol}:${t.side}:${t.at}`, side: t.side, entry: t.entry, stop: t.stop, target: t.target, exit: t.exit!, openedAt: t.at * 1000, closedAt: t.exitAt! * 1000, made: t.pnl! }))
    .reverse()

/** The oldest `n` of them, added up, to be said as they're drawn. All of them: what the test itself says. */
export function sumOf(r: Pick<FirstPast, 'trades' | 'wins' | 'pnl'>, row: OnChart[], n: number): Sum {
  if (n >= row.length) return { n: r.trades, won: r.wins, pnl: r.pnl }
  const some = row.slice(0, n)
  return { n, won: some.filter(t => t.made! > 0).length, pnl: some.reduce((s, t) => s + t.made!, 0) }
}

/** What they mean for your money: nothing yet, either way. */
export const meaning = (s: Sum) => (!s.n ? 'It found no trade like yours. It waits for one.' : s.pnl < -0.005 ? 'That’s why it can’t use your money yet.' : 'Past prices don’t unlock it. It has to do it on live ones.')
