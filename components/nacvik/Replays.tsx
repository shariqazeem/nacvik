'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { usd } from '@/lib/client/format'
import { feeRate } from '@/lib/client/real'
import { fromView, lessonOf, money, type ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import type { CoachRule } from '@/lib/client/agent'
import { asDebriefTrade, BASICS, BASIC_NAME, COURSE_N, lessonLine, numbered } from '@/lib/course/debrief'
import { insideOutside, sourceWords } from '@/lib/course/rules'
import { LESSON_TITLE } from '@/lib/agent/next'
import { useWide } from '@/components/venue/lib'
import { cx, Ex, signed, tone, Voice } from './bits'
import { Rules } from './Proposal'
import { RuleMark } from './Debrief'
import { ReplayChart, useLessons, useReplayData } from './Replay'
import { useHx } from './state'

/**
 * Learn: from the top, the headline worked out from your own trades, the course (your first five trades, one
 * basic each), your rules priced (how your trades did inside them and outside them), and your replays, each
 * on its real candles. With no trades yet (or signed out, or in an example), the course waits for your first
 * and lessons on real SOL charts play back the way yours will: real candles, labelled Example, no money.
 */

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
const count = (n: number) => (n < WORDS.length ? WORDS[n] : String(n))
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export function ReplaysView() {
  const h = useHx()
  const { v } = h
  const loadingMe = !h.example && v.signedIn && !v.guest && !v.me
  const real = useMemo(() => (h.example ? [] : (v.me?.you.closed ?? []).filter(p => p.closed_at != null && p.exit != null)), [h.example, v.me])
  const L = useLessons(true)
  // Day one shows one lesson of each kind; an example shows them all.
  const lessons = h.example ? L.lessons : L.lessons.filter(l => !/-\d+$/.test(l.key))
  const [all, setAll] = useState(false)
  const shown = all ? real : real.slice(0, 12)
  const total = real.reduce((s, p) => s + (p.pnl ?? 0), 0)
  // Counted to the cent, the way each result is shown: one that rounds to $0.00 is even, not a loss or a win.
  const cents = (p: PositionView) => Math.round((p.pnl ?? 0) * 100)
  const losses = real.filter(p => cents(p) < 0)
  const wins = real.filter(p => cents(p) > 0).length
  const stopped = losses.length > 0 && losses.every(p => p.reason === 'stop')
  const n = real.length
  const even = n - wins - losses.length
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  return (
    <div className="mx-auto w-full max-w-[880px] px-4 lg:px-0" data-replays>
      <header className="pt-1 lg:pt-2" data-replays-head>
        {loadingMe ? (
          <div className="grid gap-3">
            <span className="skel block h-[38px] w-[78%]" />
            <span className="skel block h-[14px] w-[46%]" />
          </div>
        ) : n > 0 ? (
          <>
            <h1 className="wide text-[36px] lg:text-[56px] leading-[1.02] [text-wrap:balance]" data-replays-headline>
              {count(n)} {n === 1 ? 'lesson' : 'lessons'}. {n === 1 ? 'It' : 'They'} {total < -0.005 ? `cost you ${usd(-total)}` : total > 0.005 ? `paid you ${usd(total)}` : 'cost you nothing'}.
            </h1>
            <p className="text-[15px] lg:text-[16px] mt-2 num" style={{ color: 'var(--ink-2)' }}>
              {wins} won, {losses.length} lost{even > 0 ? `, ${even} even` : ''}{stopped ? ', every loss ended at its stop' : ''}.
            </p>
          </>
        ) : (
          <>
            <h1 className="wide text-[36px] lg:text-[56px] leading-[1.02] [text-wrap:balance]" data-replays-headline>
              Your playbook.
            </h1>
            <p className="text-[15px] lg:text-[16px] mt-2 max-w-[560px] flex items-center gap-2 flex-wrap" style={{ color: 'var(--ink-2)' }}>
              Every trade teaches you. Every lesson trains it.
              {h.example && <Ex />}
            </p>
          </>
        )}
      </header>

      {!loadingMe && <Course closed={real} example={h.example} />}
      {!loadingMe && h.rules.length > 0 && (
        <section className="mt-10" data-playbook-rules>
          {h.learned?.strategy?.headline && <Voice size={17}>{h.learned.strategy.headline}</Voice>}
          <div className={cx('flex items-baseline justify-between gap-3 mb-1', h.learned?.strategy?.headline ? 'mt-6' : '')}>
            <h2 className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }}>
              The rules you both trade by
            </h2>
            <span className="flex items-center gap-1.5 text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
              <RuleMark size={11} /> you both keep
            </span>
          </div>
          <Rules rules={h.rules} onSet={h.setRule} />
        </section>
      )}
      {!loadingMe && n > 0 && <RulesPriced closed={real} rules={h.rules} />}

      {n > 0 && (
        <section className="mt-10" data-replays-list>
          <h2 className="cap text-[11.5px] font-semibold mb-2" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }}>
            Your trades
          </h2>
          {shown.map((p, i) => (
            <TradeRow key={p.id} p={p} n={n - i} />
          ))}
          {!all && n > shown.length && (
            <button type="button" onClick={() => setAll(true)} className="press w-full h-12 text-[15px] font-semibold" style={{ borderTop: '1px solid var(--line)', color: 'var(--ink-2)' }}>
              {n - shown.length} more
            </button>
          )}
        </section>
      )}

      {(n === 0 || lessons.length > 0) && !loadingMe && (
        <section className="mt-10" data-replays-lessons>
          {!h.example && (
            <div className="flex items-center gap-2 mb-2">
              <h2 className="text-[15px] font-semibold">Lessons on real SOL charts</h2>
              <Ex />
            </div>
          )}
          {L.loading
            ? [0, 1, 2].map(i => (
                <div key={i} className="flex items-center gap-4 py-3.5" style={{ borderTop: '1px solid var(--line)' }}>
                  <span className="skel block w-[104px] h-[60px] rounded-[12px] shrink-0" />
                  <span className="flex-1 grid gap-2">
                    <span className="skel block h-[12px] w-[40%]" />
                    <span className="skel block h-[16px] w-[80%]" />
                  </span>
                </div>
              ))
            : lessons.map(l => <LessonRow key={l.key} t={l} />)}
          {!L.loading && !lessons.length && (
            <p className="py-4 text-[15px]" style={{ color: 'var(--ink-3)', borderTop: '1px solid var(--line)' }}>
              {L.failed ? 'The SOL candles didn’t load. Try again in a moment.' : 'No clean examples on SOL in the last few weeks. Your own trades will show here.'}
            </p>
          )}
        </section>
      )}

      {stranger && (
        <div className="mt-8 rounded-[20px] px-5 py-5 lg:px-6 flex flex-col lg:flex-row lg:items-center gap-4" style={{ background: 'var(--panel)' }} data-replays-start>
          <div className="flex-1 min-w-0">
            <p className="sent text-[19px] leading-snug">Every trade teaches you. Every lesson trains it.</p>
            <p className="text-[14px] mt-1" style={{ color: 'var(--ink-2)' }}>
              Real USDC from $10, a stop on every order. Your first five trades are the course, and each one shows here with its lesson.
            </p>
          </div>
          <button type="button" onClick={() => v.connect()} className="press h-[52px] px-6 rounded-[16px] text-[16px] font-semibold shrink-0" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Connect your wallet
          </button>
        </div>
      )}
      <div className="h-10" />
    </div>
  )
}

/**
 * The course: your first five trades, one basic each, in order. A row is done once its trade closes (its trade,
 * what it made or cost, and its line on that trade's numbers, one tap from its replay); the next says so.
 */
function Course({ closed, example }: { closed: PositionView[]; example: boolean }) {
  const h = useHx()
  const rate = feeRate(h.v.real)
  const book = useMemo(() => numbered(closed.map(asDebriefTrade)), [closed])
  // The example account is past the course (Today and the header say so): its lessons show done, with no trades.
  const exDone = example ? Math.min(COURSE_N, h.ready.you) : 0
  const done = example ? exDone : Math.min(COURSE_N, book.length)
  return (
    <section className="mt-7" data-course>
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <h2 className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }}>
          The course
        </h2>
        <span className="text-[13px] num font-medium" style={{ color: 'var(--ink-3)' }}>
          {done === COURSE_N ? 'done' : `${done} of ${COURSE_N}`}
        </span>
      </div>
      <ol>
        {BASICS.map((b, i) => {
          const n = i + 1
          const x = book[i]
          const filled = Boolean(x) || i < exDone
          const next = !filled && n === done + 1
          const line = x ? lessonLine(n, x.t, rate)?.you : i < exDone ? LESSON_TITLE[b] : null
          const body = (
            <>
              <span className={cx('w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 text-[12px] font-bold num', x ? '' : '')} style={filled ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: `inset 0 0 0 1.5px ${next ? 'var(--ink)' : 'var(--line)'}`, color: next ? 'var(--ink)' : 'var(--ink-3)' }}>
                {n}
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex items-baseline gap-2">
                  <span className="text-[16px] font-semibold" style={{ color: filled || next ? 'var(--ink)' : 'var(--ink-3)' }}>
                    {BASIC_NAME[b]}
                  </span>
                  <span className="text-[13px] num truncate" style={{ color: 'var(--ink-3)' }}>
                    {x ? `Trade ${n} · ${x.t.symbol}` : next ? (example ? 'the first trade' : 'your next trade') : ''}
                  </span>
                </span>
                {line && (
                  <span className="block text-[14px] leading-snug mt-0.5 num [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }}>
                    {line}
                  </span>
                )}
              </span>
              {x && (
                <span className="wide num text-[17px] shrink-0" style={{ color: tone(x.t.pnl) }}>
                  {signed(x.t.pnl ?? 0)}
                </span>
              )}
            </>
          )
          return (
            <li key={b} style={{ borderTop: '1px solid var(--line)' }} data-course-row={x ? 'done' : next ? 'next' : 'later'}>
              {x ? (
                <button type="button" onClick={() => h.setReplay({ kind: 'trade', id: x.t.id })} className="press w-full flex items-start gap-3 py-3 text-left">
                  {body}
                </button>
              ) : (
                <div className="flex items-start gap-3 py-3">{body}</div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** Your rules, priced: how your trades did inside them and outside them, and each rule you made with its count. */
function RulesPriced({ closed, rules }: { closed: PositionView[]; rules: CoachRule[] }) {
  const h = useHx()
  const trades = useMemo(() => closed.map(asDebriefTrade), [closed])
  const on = rules.filter(r => r.active && r.key !== 'size')
  const io = insideOutside(on, trades)
  const mine = on.filter(r => r.source !== 'trades').slice(0, 4)
  if (!io && !mine.length) return null
  return (
    <section className="mt-10" data-rules-priced>
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <h2 className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }}>
          Your rules
        </h2>
        <button type="button" onClick={() => h.go('agent')} className="press text-[13px] font-semibold" style={{ color: 'var(--ink-2)' }}>
          The playbook
        </button>
      </div>
      {io && (
        <div className="grid grid-cols-2 gap-2" data-inside-outside>
          {(
            [
              ['Inside your rules', io.inside],
              ['Outside them', io.outside],
            ] as const
          ).map(([k, x]) => (
            <div key={k} className="rounded-[16px] px-4 py-3" style={{ background: 'var(--panel)' }}>
              <div className="text-[13px] font-medium" style={{ color: 'var(--ink-2)' }}>
                {k}
              </div>
              <div className="wide num text-[24px] leading-tight mt-1" style={{ color: x.n ? tone(x.pnl) : 'var(--ink-3)' }}>
                {x.n ? signed(x.pnl) : 'none'}
              </div>
              <div className="text-[12.5px] num mt-0.5" style={{ color: 'var(--ink-3)' }}>
                {x.n === 1 ? '1 trade' : `${x.n} trades`}
              </div>
            </div>
          ))}
        </div>
      )}
      {mine.length > 0 && (
        <ul className="mt-2">
          {mine.map(r => (
            <li key={r.key} className="flex items-start gap-3 py-2.5" style={{ borderTop: '1px solid var(--line)' }}>
              <span className="mt-[3px]">
                <RuleMark size={14} />
              </span>
              <span className="flex-1 min-w-0 text-[14.5px] leading-snug">
                <span className="font-semibold">{r.text}</span>{' '}
                <span className="num" style={{ color: 'var(--ink-3)' }}>
                  {sourceWords(r)}
                  {r.kept ? ` · you kept ${r.kept.kept} of ${r.kept.of}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Row({ d, onOpen, meta, line, right }: { d: ReturnType<typeof useReplayData>; onOpen: () => void; meta: ReactNode; line: ReactNode; right: ReactNode }) {
  const wide = useWide()
  return (
    <button type="button" onClick={onOpen} className="press w-full flex items-center gap-4 py-3.5 text-left" style={{ borderTop: '1px solid var(--line)' }} data-replay-row>
      <span className="shrink-0 w-[104px] lg:w-[148px] h-[60px] lg:h-[72px] rounded-[12px] overflow-hidden" style={{ background: 'var(--panel)' }}>
        {d.ready ? <ReplayChart d={d} height={wide ? 72 : 60} variant="thumb" /> : <span className="skel block w-full h-full" />}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] num truncate" style={{ color: 'var(--ink-3)' }}>
          {meta}
        </span>
        <span className="block text-[16px] lg:text-[17px] font-semibold leading-snug mt-0.5 [text-wrap:pretty]">{line}</span>
      </span>
      <span className="shrink-0 text-right">{right}</span>
    </button>
  )
}

/** One of your closed trades: its picture, the lesson in a line, and what it made or cost. */
function TradeRow({ p, n }: { p: PositionView; n: number }) {
  const h = useHx()
  const t = useMemo(() => fromView(p), [p])
  const d = useReplayData(t)
  const line = d.ready ? lessonOf(d.t, d.moves, d.held, null, null).you : (p.note?.bad[0] ?? p.note?.good[0] ?? `${p.side === 'long' ? 'Long' : 'Short'} ${p.symbol}.`)
  return (
    <Row
      d={d}
      onOpen={() => h.setReplay({ kind: 'trade', id: p.id })}
      meta={
        <>
          {p.who === 'agent' ? 'Its trade' : `Trade ${n}`} · {p.symbol} {p.side}
        </>
      }
      line={line}
      right={
        <span className="block">
          <span className="block wide num text-[19px] lg:text-[22px]" style={{ color: tone(p.pnl) }}>
            {signed(p.pnl ?? 0)}
          </span>
          <span className="block text-[11.5px] font-medium mt-0.5 num" style={{ color: 'var(--ink-3)' }}>
            {day(p.closed_at ?? p.opened_at)}
          </span>
        </span>
      }
    />
  )
}

/** A lesson on a real chart: an example trade on real candles, with no money. */
function LessonRow({ t }: { t: ReplayTrade }) {
  const h = useHx()
  const d = useReplayData(t)
  const line = d.ready ? lessonOf(d.t, d.moves, d.held, null, null).you : t.example?.title
  return (
    <Row
      d={d}
      onOpen={() => h.setReplay({ kind: 'lesson', key: t.key })}
      meta={
        <>
          {t.symbol} {t.side} · {money(t.margin)} at {t.leverage}×<span className="hidden lg:inline"> · {day(t.closedAt)}</span>
        </>
      }
      line={line}
      right={
        <span className="block">
          <span className="block wide num text-[17px] lg:text-[19px]" style={{ color: tone(t.pnl) }}>
            {signed(t.pnl)}
          </span>
          <span className="block text-[11.5px] font-medium mt-0.5" style={{ color: 'var(--ink-3)' }}>
            no money
          </span>
        </span>
      }
    />
  )
}
