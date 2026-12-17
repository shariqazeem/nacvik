'use client'

import { useEffect, useState, type ReactNode } from 'react'
import type { Adapted, Change, Found } from '@/lib/agent/adapt'
import type { PastRun, PastTrade } from '@/lib/agent/backtest'
import type { Taken } from '@/lib/agent/change'
import { PAST_TO_JUDGE } from '@/lib/agent/readiness'
import { sameEdit, type Drift } from '@/lib/agent/edit'
import { useAnswerChange, useKeepEdit, usePast, useStayEdit, useTryEdit } from '@/lib/client/agent'
import { px } from '@/lib/client/format'
import { cx, signed, tone } from '../bits'
import { EX_PAST, useHx } from '../state'
import { awayFor, Cells, Curve, Hd, Its, Loud, Open, RuleRow, WhoMark } from './kit'

const date = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const HOW: Record<NonNullable<PastTrade['how']>, string> = { stop: 'its stop filled', target: 'its take profit filled' }

/**
 * Past prices on the Agent page (lib/agent/backtest.ts): its rules on the last 30 days of its markets, as one loud
 * result after fees and the line of it, trade by trade, then three figures. Its trades and how the test works are
 * one tap away. It's the fourth of its checks; in an example, a labelled example. `edit` opens Edit its rules
 * when it changes (the ready sheet's button).
 */
export function PastSec({ edit = 0 }: { edit?: number }) {
  const h = useHx()
  const q = usePast()
  const ex = h.example
  const p = ex ? { state: 'ok' as const, run: EX_PAST, at: 0, adapt: null, answer: null, taken: null, drift: null } : q.data
  if (!p) return null
  const lost = p.state === 'ok' && p.run.trades >= PAST_TO_JUDGE && p.run.pnl < 0
  return (
    <div data-agent-past data-state={p.state}>
      <Hd l="Its rules · last 30 days · after fees" r={p.state === 'ok' && p.run.from ? span(p.run.from, p.run.to) : undefined} />
      {p.taken && <TakenRow t={p.taken} drift={p.drift ?? null} />}
      {p.state === 'ok' ? (
        <>
          <Result run={p.run} at={p.at} ex={ex} />
          {lost && p.adapt && (p.adapt.found ? p.answer !== 'kept' && <Offer f={p.adapt.found} a={p.adapt} /> : <NoneHeld a={p.adapt} />)}
          {!ex && p.now && <EditRules now={p.now} run={p.run} edit={edit} />}
        </>
      ) : (
        <p className="px-4 pb-3 k-small" data-agent-past-none>
          {p.state === 'testing' ? 'Testing now, about a minute.' : p.state === 'failed' ? 'Couldn’t test just now. It tries again within 30 minutes.' : 'It tests your strategy here once it has one.'}
        </p>
      )}
    </div>
  )
}

function Result({ run, at, ex }: { run: PastRun; at: number; ex: boolean }) {
  const all = run.list.filter(t => t.pnl != null)
  return (
    <>
      <div className="px-4 pb-1">
        <Loud tone={run.trades ? tone(run.pnl) : undefined}>
          <span data-agent-past-pnl>{run.trades ? signed(run.pnl) : '$0.00'}</span>
        </Loud>
      </div>
      {run.trades > 0 ? (
        <div className="px-4 pt-1 pb-2">
          <Curve pts={run.curve} h={92} />
        </div>
      ) : (
        <p className="px-4 pb-2 k-small">Its rules found no setup.</p>
      )}
      <Cells
        items={[
          { l: 'Trades', v: run.trades, s: `${run.wins} won` },
          { l: 'Worst day', v: run.worstDay != null ? signed(run.worstDay) : 'none', tone: run.worstDay != null ? tone(run.worstDay) : undefined },
          { l: 'Each trade', v: `$${run.marginUsd} · ${run.leverage}×`, s: 'its starting size' },
        ]}
      />
      {all.length > 0 && (
        <Open
          data="past-trades"
          head={<span className="flex-1">{all.length < run.trades ? `Newest ${all.length}` : all.length === 1 ? 'The trade' : `All ${all.length} trades`}</span>}
          words={
            <div role="list" data-agent-past-trades>
              {all.map(t => (
                <RuleRow
                  key={`${t.symbol}-${t.at}`}
                  flush
                  r={`${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol} at ${px(t.entry)}`}
                  f={`${date(t.at)} · ${t.how ? HOW[t.how] : 'open at the end'}`}
                  v={t.pnl != null ? signed(t.pnl) : undefined}
                  tone={t.pnl != null ? tone(t.pnl) : undefined}
                />
              ))}
            </div>
          }
        />
      )}
      <Open
        data="past-how"
        head={<span className="flex-1">How it’s tested</span>}
        words={`Its rules on ${list(run.markets)}, ${run.days} days: a look every 15 minutes, the stop first when a candle reaches both, fees in. Claude’s yes or no and funding aren’t in it.${ex ? '' : ` Tested ${awayFor(Math.max(60, Date.now() / 1000 - at))} ago.`}`}
      />
      <p className="px-4 pt-2.5 pb-1 k-small">Past prices, not a promise.</p>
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
        {m.error && (
          <p className="k-small mt-2" style={{ color: 'var(--down)' }}>
            {m.error.message}
          </p>
        )}
      </div>
      <Open
        data="change-how"
        head={<span className="flex-1">How it found it</span>}
        words={`It tried ${a.tried} changes on your rules, picked this one on the first 20 days, then checked it on the last ${Math.round((f.checked.to - f.checked.from) / 86_400)}, days the pick never saw. It practises the change first. Its real trades take it once 5 practice trades hold up at $0 or better.`}
      />
    </div>
  )
}

/** It looked, and nothing held up: one row, its words behind it. */
function NoneHeld({ a }: { a: Adapted }) {
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <Open
        data="change-none"
        head={
          <>
            <Its />
            <span className="flex-1">{a.tried} changes tested</span>
            <span className="k-small">none held</span>
          </>
        }
        words={
          a.best
            ? `Its pick on the first 20 days, ${a.best.words.charAt(0).toLowerCase()}${a.best.words.slice(1)}, made ${signed(a.best.picked.pnl)} there and ${signed(a.best.checked.pnl)} on the last 10, days it never saw. That isn’t holding up, so it keeps practising yours.`
            : 'None made money on the first 20 days, so it keeps practising yours.'
        }
      />
    </div>
  )
}

/** The change you took, laid over your strategy, with the way back. */
/**
 * The change you took, or your edit. Under your edit it keeps learning from your trades; when the ones since go
 * against your edit, with what it learned leaning the same way (lib/agent/edit.ts, driftOf), it says so here:
 * keep your edit, or trade what it learned.
 */
function TakenRow({ t, drift }: { t: Taken; drift: Drift | null }) {
  const m = useAnswerChange()
  const stay = useStayEdit()
  const mine = t.found.by === 'you'
  const moved = mine ? drift : null
  const err = m.error ?? stay.error
  return (
    <div className="px-4 pb-3" data-agent-taken data-by={mine ? 'you' : 'it'}>
      <p className="text-[15px] leading-[21px] font-semibold flex items-start gap-2">
        <span className="mt-[5px]">{mine ? <WhoMark who="you" /> : <Its />}</span>
        <span>
          {t.words}. <span className="k-small font-normal">{mine ? `Your edit, on ${date(t.at)}.` : `Its change, which you took on ${date(t.at)}.`}</span>
        </span>
      </p>
      <p className="k-small mt-1">
        {mine
          ? `When you made it: ${signed(t.found.all.pnl)} after fees on ${span(t.found.picked.from, t.found.picked.to)}, ${t.found.all.trades} trade${t.found.all.trades === 1 ? '' : 's'}.`
          : `Picked on ${span(t.found.picked.from, t.found.picked.to)} (${signed(t.found.picked.pnl)}), checked on ${span(t.found.checked.from, t.found.checked.to)} (${signed(t.found.checked.pnl)}).`}
      </p>
      {moved ? (
        <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }} data-agent-drift={moved.fields.join(' ')}>
          <p className="text-[15px] leading-[21px] flex items-start gap-2">
            <span className="mt-[5px]">
              <Its />
            </span>
            <span>
              Since your edit, your {moved.n} trades {moved.used}.
            </span>
          </p>
          <p className="k-small mt-1">
            Your edit: {moved.yours}. What it learned from all your trades: {moved.its}. It still trades by your edit.
          </p>
          <div className="flex gap-2.5 mt-2.5">
            <button type="button" className={cx('k-btn line sm press', stay.isPending && 'opacity-60')} disabled={stay.isPending || m.isPending} onClick={() => stay.mutate()} data-agent-drift-stay>
              Keep my edit
            </button>
            <button type="button" className="k-btn line sm press" disabled={stay.isPending || m.isPending} onClick={() => m.mutate({ answer: 'back' })} data-agent-change-back>
              Trade what it learned
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="k-btn line sm mt-2.5 press" disabled={m.isPending} onClick={() => m.mutate({ answer: 'back' })} data-agent-change-back>
          {mine ? 'Undo my edit' : 'Back to yours'}
        </button>
      )}
      {err && (
        <p className="k-small mt-1.5" style={{ color: 'var(--down)' }}>
          {err.message}
        </p>
      )}
    </div>
  )
}

const pctOf = (x: number) => `${Number((x * 100).toFixed(2))}%`
/** The usual choices, with the one it has now among them. */
const choices = (usual: number[], now: number) => [...new Set([...usual, Math.round(now * 10_000) / 10_000])].sort((a, b) => a - b)

/**
 * Edit its rules: which way, how it goes in, the 1-hour trend, the stop and the take profit. Each change runs past
 * prices again on the server (lib/agent/edit.ts, `tryEdit`), and the last answer stays on screen while the next one
 * comes. Practise this lays your edit over its strategy, as yours.
 */
function EditRules({ now, run, edit }: { now: Change; run: PastRun; edit: number }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (edit) setOpen(true)
  }, [edit])
  const [c, setC] = useState<Change>(now)
  const key = JSON.stringify(now)
  useEffect(() => {
    if (!open) setC(now)
  }, [open, key]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = !sameEdit(c, now)
  // A run of taps asks once: the test runs on the server, so it waits for a quarter-second pause.
  const [asked, setAsked] = useState<Change>(now)
  const cKey = JSON.stringify(c)
  useEffect(() => {
    const id = setTimeout(() => setAsked(c), 250)
    return () => clearTimeout(id)
  }, [cKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const settled = sameEdit(asked, c)
  const q = useTryEdit(open && changed && settled ? asked : null)
  const keep = useKeepEdit()
  if (!open)
    return (
      <div className="px-4 pb-3" data-agent-edit-closed>
        <button type="button" className="k-btn line sm press" onClick={() => setOpen(true)} data-agent-edit-open>
          Edit its rules
        </button>
      </div>
    )
  const set = (x: Partial<Change>) => setC(p => ({ ...p, ...x }))
  const way = c.sides.length === 2 ? 'both' : c.sides[0]
  const res = changed ? (q.data?.run ?? null) : null
  const testing = changed && (!settled || q.isFetching)
  const err = keep.error?.message ?? (changed && q.error ? q.error.message : null)
  const seg = (label: string, items: { k: string; l: string; on: boolean; go: () => void }[], data: string) => (
    <Row l={label}>
      <div className="k-seg" role="group" aria-label={label}>
        {items.map(x => (
          <button key={x.k} type="button" aria-pressed={x.on} onClick={x.go} {...{ [`data-edit-${data}`]: x.k }}>
            {x.l}
          </button>
        ))}
      </div>
    </Row>
  )
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} data-agent-edit>
      <div className="px-4 pt-3 flex items-center justify-between gap-3">
        <span className="k-lab">Edit its rules</span>
        <button type="button" className="k-small underline underline-offset-2" onClick={() => (setOpen(false), keep.reset())} data-agent-edit-cancel>
          Cancel
        </button>
      </div>
      <div className="px-4 pt-2.5 grid gap-3 lg:grid-cols-2 lg:gap-x-5">
        {seg('Which way', (['long', 'short', 'both'] as const).map(k => ({ k, l: k === 'long' ? 'Long' : k === 'short' ? 'Short' : 'Both ways', on: way === k, go: () => set({ sides: k === 'both' ? ['long', 'short'] : [k] }) })), 'way')}
        {seg('How it goes in', [
          { k: 'level', l: 'At a level', on: c.entry === 'level', go: () => set({ entry: 'level' }) },
          { k: 'trend', l: 'With the trend', on: c.entry === 'trend', go: () => set({ entry: 'trend', withTrendOnly: true }) },
        ], 'entry')}
        {c.entry === 'level' &&
          seg('The 1-hour trend', [
            { k: 'with', l: 'Only with it', on: c.withTrendOnly, go: () => set({ withTrendOnly: true }) },
            { k: 'either', l: 'Either way', on: !c.withTrendOnly, go: () => set({ withTrendOnly: false }) },
          ], 'trend')}
        {seg('Stop', choices([0.005, 0.01, 0.015, 0.02, 0.03], now.stopPct).map(x => ({ k: String(x), l: pctOf(x), on: Math.abs(c.stopPct - x) < 1e-6, go: () => set({ stopPct: x }) })), 'stop')}
        {seg('Take profit', choices([0.01, 0.02, 0.03, 0.04, 0.06], now.targetPct).map(x => ({ k: String(x), l: pctOf(x), on: Math.abs(c.targetPct - x) < 1e-6, go: () => set({ targetPct: x }) })), 'target')}
      </div>
      {changed ? (
        <>
          <p className="px-4 pt-3 text-[15px] leading-[21px]" style={testing ? { opacity: 0.6 } : undefined} data-agent-edit-words>
            {q.data?.words ? `${q.data.words}.` : 'Testing your edit on the last 30 days.'}
          </p>
          <Cells
            className="mt-2.5"
            items={[
              res
                ? { l: testing ? 'Your edit · testing' : 'Your edit', v: res.trades ? signed(res.pnl) : '$0.00', tone: res.trades ? tone(res.pnl) : undefined, s: res.trades ? `${res.wins} of ${res.trades} won` : 'no setups' }
                : { l: 'Your edit', v: q.data && !q.data.run ? 'no prices' : 'testing', s: 'last 30 days' },
              { l: 'Its rules now', v: run.trades ? signed(run.pnl) : '$0.00', tone: run.trades ? tone(run.pnl) : undefined, s: run.trades ? `${run.wins} of ${run.trades} won` : 'no setups' },
              { l: 'Worst day', v: res?.worstDay != null ? signed(res.worstDay) : res ? 'none' : 'testing', tone: res?.worstDay != null ? tone(res.worstDay) : undefined, s: 'your edit' },
            ]}
          />
        </>
      ) : (
        <p className="px-4 pt-3 k-small" data-agent-edit-same>
          This is how it trades now. Change one, and past prices run again.
        </p>
      )}
      <div className="px-4 pt-3 pb-3">
        <button
          type="button"
          className={cx('k-btn w-full lg:w-auto lg:px-6 press', keep.isPending && 'opacity-60')}
          disabled={!changed || !res || testing || keep.isPending}
          onClick={() => keep.mutate(c, { onSuccess: () => setOpen(false) })}
          data-agent-edit-keep
        >
          Practise this
        </button>
        <p className="k-small mt-2" style={err ? { color: 'var(--down)' } : undefined}>
          {err ?? 'Past prices, not a promise. It practises your edit first; its real trades take it once 5 practice trades hold up at $0 or better.'}
        </p>
      </div>
    </div>
  )
}

const Row = ({ l, children }: { l: string; children: ReactNode }) => (
  <div className="min-w-0">
    <p className="k-small mb-1">{l}</p>
    {children}
  </div>
)
