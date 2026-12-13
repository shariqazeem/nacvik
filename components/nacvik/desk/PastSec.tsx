'use client'

import type { Adapted, Found } from '@/lib/agent/adapt'
import type { PastRun, PastTrade } from '@/lib/agent/backtest'
import type { Taken } from '@/lib/agent/change'
import { PAST_TO_JUDGE } from '@/lib/agent/readiness'
import { useAnswerChange, usePast } from '@/lib/client/agent'
import { px } from '@/lib/client/format'
import { cx, signed, tone } from '../bits'
import { EX_PAST, useHx } from '../state'
import { awayFor, Cells, Hd, Its, RuleRow, Spark } from './kit'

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
  const p = ex ? { state: 'ok' as const, run: EX_PAST, at: 0, adapt: null, answer: null, taken: null } : q.data
  if (!p) return null
  const lost = p.state === 'ok' && p.run.trades >= PAST_TO_JUDGE && p.run.pnl < 0
  return (
    <div data-agent-past data-state={p.state}>
      <Hd l="Past prices" r="its rules · last 30 days" />
      {p.taken && <TakenRow t={p.taken} />}
      {p.state === 'ok' ? (
        <>
          <Result run={p.run} at={p.at} ex={ex} />
          {lost && p.adapt && (p.adapt.found ? p.answer !== 'kept' && <Offer f={p.adapt.found} a={p.adapt} /> : <NoneHeld a={p.adapt} />)}
        </>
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

const span = (a: number, b: number) => `${date(a)}–${date(b)}`

/** The one change it found that held up on days its pick never saw: yours to practise, or to leave. */
function Offer({ f, a }: { f: Found; a: Adapted }) {
  const m = useAnswerChange()
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} data-agent-change>
      <div className="px-4 pt-3">
        <p className="flex items-center gap-2 text-[16px] leading-[22px] font-bold">
          <Its /> One change held up
        </p>
        <p className="text-[15px] leading-[21px] mt-1.5 max-w-[560px]">{f.words}.</p>
        <p className="k-small mt-1">
          It tried {a.tried} changes on your rules, picked this one on the first 20 days, then checked it on the last {Math.round((f.checked.to - f.checked.from) / 86_400)}, days the pick never saw.
        </p>
      </div>
      <Cells
        className="mt-2.5"
        items={[
          { l: 'Picked on', v: signed(f.picked.pnl), tone: tone(f.picked.pnl), s: `${span(f.picked.from, f.picked.to)} · ${f.picked.trades} trades` },
          { l: 'Checked on', v: signed(f.checked.pnl), tone: tone(f.checked.pnl), s: `${span(f.checked.from, f.checked.to)} · ${f.checked.trades} trades` },
          { l: 'Yours there', v: signed(a.base.pnl), tone: tone(a.base.pnl), s: `${a.base.trades} trades, ${a.base.wins} won` },
        ]}
      />
      <div className="px-4 pt-3 pb-3">
        <div className="flex gap-2.5">
          <button type="button" className={cx('k-btn flex-1 press', m.isPending && 'opacity-60')} disabled={m.isPending} onClick={() => m.mutate({ answer: 'take' })} data-agent-change-take>
            Practise it
          </button>
          <button type="button" className="k-btn line flex-1 press" disabled={m.isPending} onClick={() => m.mutate({ answer: 'keep' })} data-agent-change-keep>
            Keep mine
          </button>
        </div>
        <p className="k-small mt-2" style={m.error ? { color: 'var(--down)' } : undefined}>
          {m.error ? m.error.message : 'It practises the change with practice money first. Its practice, not past prices, is what makes it ready.'}
        </p>
      </div>
    </div>
  )
}

/** It looked, and nothing held up: said once, plainly. */
function NoneHeld({ a }: { a: Adapted }) {
  return (
    <p className="px-4 py-3 k-small" style={{ borderTop: '1px solid var(--line)' }} data-agent-change-none>
      It tried {a.tried} changes on your rules.{' '}
      {a.best
        ? `Its pick on the first 20 days, ${a.best.words.charAt(0).toLowerCase()}${a.best.words.slice(1)}, made ${signed(a.best.picked.pnl)} there and ${signed(a.best.checked.pnl)} on the last 10, days it never saw. That isn’t holding up, so it keeps practising yours.`
        : 'None made money on the first 20 days, so it keeps practising yours.'}
    </p>
  )
}

/** The change you took, laid over your strategy, with the way back. */
function TakenRow({ t }: { t: Taken }) {
  const m = useAnswerChange()
  return (
    <div className="px-4 pb-3" data-agent-taken>
      <p className="text-[15px] leading-[21px] font-semibold flex items-start gap-2">
        <span className="mt-[5px]">
          <Its />
        </span>
        <span>
          {t.words}. <span className="k-small font-normal">Its change, which you took on {date(t.at)}.</span>
        </span>
      </p>
      <p className="k-small mt-1">
        Picked on {span(t.found.picked.from, t.found.picked.to)} ({signed(t.found.picked.pnl)}), checked on {span(t.found.checked.from, t.found.checked.to)} ({signed(t.found.checked.pnl)}).
      </p>
      <button type="button" className="k-btn line sm mt-2.5 press" disabled={m.isPending} onClick={() => m.mutate({ answer: 'back' })} data-agent-change-back>
        Back to yours
      </button>
      {m.error && (
        <p className="k-small mt-1.5" style={{ color: 'var(--down)' }}>
          {m.error.message}
        </p>
      )}
    </div>
  )
}
