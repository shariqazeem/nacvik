'use client'

import type { PastRun, PastTrade } from '@/lib/agent/backtest'
import { usePast } from '@/lib/client/agent'
import { px } from '@/lib/client/format'
import { signed, tone } from '../bits'
import { EX_PAST, useHx } from '../state'
import { awayFor, Cells, Hd, RuleRow, Spark } from './kit'

const date = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const HOW: Record<NonNullable<PastTrade['how']>, string> = { stop: 'its stop filled', target: 'its take profit filled' }

/**
 * Past prices on the Agent page: its rules on the last 30 days of its markets (lib/agent/backtest.ts), with what
 * they made after fees, the running result, the worst day and its newest trades. Under it, what the test is and
 * what it leaves out. It's the fourth of its checks; in an example, a labelled example.
 */
export function PastSec() {
  const h = useHx()
  const q = usePast()
  const ex = h.example
  const p = ex ? { state: 'ok' as const, run: EX_PAST, at: 0 } : q.data
  if (!p) return null
  return (
    <div data-agent-past data-state={p.state}>
      <Hd l="Past prices" r="its rules · last 30 days" />
      {p.state === 'ok' ? (
        <Result run={p.run} at={p.at} ex={ex} />
      ) : (
        <p className="px-4 pb-3 k-small" data-agent-past-none>
          {p.state === 'testing'
            ? 'Testing its rules on the last 30 days of prices now. It takes about a minute.'
            : p.state === 'failed'
              ? 'It couldn’t test its rules on past prices just now. It tries again within 30 minutes.'
              : 'Once it has your strategy, it tests it on the last 30 days of prices, and again whenever the strategy changes.'}
        </p>
      )}
    </div>
  )
}

function Result({ run, at, ex }: { run: PastRun; at: number; ex: boolean }) {
  const recent = run.list.filter(t => t.pnl != null).slice(0, 3)
  return (
    <>
      <div className="px-4 pb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="k-num text-[28px] leading-[32px] font-[640]" style={{ color: tone(run.pnl) }} data-agent-past-pnl>
            {run.trades ? signed(run.pnl) : '$0.00'}
          </p>
          <p className="k-small mt-0.5">{run.trades ? `after fees · ${run.trades} trade${run.trades === 1 ? '' : 's'}, ${run.wins} won` : 'no trades: its rules found no setup'}</p>
        </div>
        <Spark pts={run.curve} w={132} h={38} color={run.pnl >= 0 ? 'var(--up)' : 'var(--down)'} />
      </div>
      <Cells
        items={[
          { l: 'Worst day', v: run.worstDay != null ? signed(run.worstDay) : 'none', tone: run.worstDay != null ? tone(run.worstDay) : undefined },
          { l: 'Each trade', v: `$${run.marginUsd} · ${run.leverage}×`, s: 'its starting size' },
          { l: 'Days', v: run.days, s: run.from ? `${date(run.from)}–${date(run.to)}` : list(run.markets) },
        ]}
      />
      {recent.length > 0 && (
        <div role="list" data-agent-past-trades>
          {recent.map(t => (
            <RuleRow
              key={`${t.symbol}-${t.at}`}
              r={`${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} at ${px(t.entry)}`}
              f={`${date(t.at)} · ${t.how ? HOW[t.how] : 'open at the end'}`}
              v={t.pnl != null ? signed(t.pnl) : undefined}
              tone={t.pnl != null ? tone(t.pnl) : undefined}
            />
          ))}
        </div>
      )}
      <p className="px-4 pt-2.5 pb-3 k-small" style={{ borderTop: recent.length ? '1px solid var(--line)' : undefined }}>
        Its rules on {list(run.markets)}: a look every 15 minutes, the stop first when a candle reaches both, fees in. Claude’s yes or no and funding aren’t in it.
        {ex ? ' Past prices, not a promise.' : ` Past prices, not a promise. Tested ${awayFor(Math.max(60, Date.now() / 1000 - at))} ago.`}
      </p>
    </>
  )
}
