'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { usd } from '@/lib/client/format'
import { fromView, lessonOf, money, type ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import { useWide } from '@/components/venue/lib'
import { Ex, signed, tone } from './bits'
import { Tabs } from './Frame'
import { ReplayChart, useLessons, useReplayData } from './Replay'
import { useHx } from './state'

/**
 * Replays: every trade you closed, priced honestly, each one a replay on its real candles. The headline is
 * worked out from those trades, never written. With no trades yet (or signed out, or in an example), it
 * opens on lessons on real SOL charts: trades on real candles, labelled Example, no money.
 */

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
const count = (n: number) => (n < WORDS.length ? WORDS[n] : String(n))
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export function ReplaysView() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const loadingMe = !h.example && v.signedIn && !v.guest && !v.me
  const real = useMemo(() => (h.example ? [] : (v.me?.you.closed ?? []).filter(p => p.closed_at != null && p.exit != null)), [h.example, v.me])
  const L = useLessons(true)
  // Day one shows one lesson of each kind; an example shows them all.
  const lessons = h.example ? L.lessons : L.lessons.filter(l => !/-\d+$/.test(l.key))
  const [all, setAll] = useState(false)
  const shown = all ? real : real.slice(0, 12)
  const total = real.reduce((s, p) => s + (p.pnl ?? 0), 0)
  const losses = real.filter(p => (p.pnl ?? 0) < 0)
  const wins = real.filter(p => (p.pnl ?? 0) > 0).length
  const stopped = losses.length > 0 && losses.every(p => p.reason === 'stop')
  const n = real.length
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  return (
    <div className="mx-auto w-full max-w-[880px] px-4 lg:px-0" data-replays>
      {!wide && (
        <div className="-mx-4 px-4 -mt-3 mb-4 h-[48px] flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <span className="text-[15px] font-semibold truncate">Your trades, played back</span>
          <Tabs />
        </div>
      )}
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
              {wins} won, {losses.length} lost{stopped ? ', every loss ended at its stop' : ''}.
            </p>
          </>
        ) : (
          <>
            <h1 className="wide text-[36px] lg:text-[56px] leading-[1.02] [text-wrap:balance]" data-replays-headline>
              {h.example ? 'Lessons on real SOL charts.' : 'Every trade you close plays back here.'}
            </h1>
            <p className="text-[15px] lg:text-[16px] mt-2 max-w-[560px] flex items-center gap-2 flex-wrap" style={{ color: 'var(--ink-2)' }}>
              {h.example ? 'Trades on real candles from the last few weeks, played back the way yours will be.' : 'On its real candles, in five moves, with what it cost. Until your first, start here.'}
              {h.example && <Ex />}
            </p>
          </>
        )}
      </header>

      {n > 0 && (
        <section className="mt-6" data-replays-list>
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
        <section className={n > 0 ? 'mt-10' : 'mt-6'} data-replays-lessons>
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
              {L.failed ? 'The SOL candles didn’t load. Try again in a moment.' : 'No clean examples on SOL in the last few weeks. Your own trades will play back here.'}
            </p>
          )}
        </section>
      )}

      {stranger && (
        <div className="mt-8 rounded-[20px] px-5 py-5 lg:px-6 flex flex-col lg:flex-row lg:items-center gap-4" style={{ background: 'var(--panel)' }} data-replays-start>
          <div className="flex-1 min-w-0">
            <p className="sent text-[19px] leading-snug">Train the agent that trades for you.</p>
            <p className="text-[14px] mt-1" style={{ color: 'var(--ink-2)' }}>
              Real USDC from $10, a stop on every order. Every trade you close plays back here, and gets your agent closer to ready.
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
          {p.who === 'agent' ? 'Its trade' : `Trade ${n}`} · {p.symbol} {p.side} · {day(p.closed_at ?? p.opened_at)}
        </>
      }
      line={line}
      right={
        <span className="wide num text-[19px] lg:text-[22px]" style={{ color: tone(p.pnl) }}>
          {signed(p.pnl ?? 0)}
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
          {t.symbol} {t.side} · {money(t.margin)} at {t.leverage}× · {day(t.closedAt)}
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
