'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { reach } from '@/lib/client/hooks'
import { feeRate } from '@/lib/client/real'
import { fromView, lessonOf, money, type ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import { asDebriefTrade, BASICS, BASIC_NAME, COURSE_N, debriefOf, lessonLine, numbered } from '@/lib/course/debrief'
import { insideOutside } from '@/lib/course/rules'
import { LESSON_TITLE } from '@/lib/agent/next'
import { useWide } from '@/components/venue/lib'
import { signed, tone } from '../bits'
import { DebriefBlock, useDebrief } from '../Debrief'
import { asDebrief, ReplayChart, useLessons, useReplayData } from '../Replay'
import { HowItMoves } from '../trade/HowItMoves'
import { useHx } from '../state'
import { Cells, dayOf, Hd, hm, Lab, WhoMark } from './kit'
import { useRouter } from 'next/navigation'
import { useStart } from '@/lib/client/start'
import { START_N } from '@/lib/course/start'

/**
 * Learn, as the desk draws it: your last trade turned into something you keep. Its result, its replay strip,
 * the lesson it carried with its real figures, what you learned and what your agent learned, and Next time,
 * with Make it a rule and What if. The five lessons sit under it as a strip that fills as trades land. With no
 * trades yet, an example on real SOL candles stands in, labelled, with no money.
 */

type View = 'trades' | 'five' | 'moves' | 'from'
const VIEWS: { k: View; l: string }[] = [
  { k: 'trades', l: 'Your trades' },
  { k: 'five', l: 'The five' },
  { k: 'moves', l: 'How it moves' },
]

/**
 * One of the teacher's closed real trades, passed on with their agent (lib/agent/inherit.ts PassTrade). Size,
 * leverage and why they went in came with passes made from 13 Dec; older ones carry prices and results only.
 */
type GivenTrade = {
  symbol: string
  side: 'long' | 'short'
  entry: number
  exit: number
  stop: number | null
  target: number | null
  opened_at: number
  closed_at: number
  pnl: number
  reason: string | null
  leverage?: number
  margin?: number
  size?: number
  because?: string | null
  atLevel?: boolean | null
  withTrend?: boolean | null
  chased?: boolean | null
  /** Closed after the link was made, while the teacher shares their later trades. */
  later?: boolean
}
/** The teacher's trades, newest first: only for an agent that was passed on to you. */
function useGiven(on: boolean) {
  return useQuery({
    queryKey: ['inherited-lessons'],
    enabled: on,
    queryFn: async () => {
      const r = await reach('/api/agent/inherited', { cache: 'no-store' })
      if (!r.ok) return { trades: [] as GivenTrade[], follows: false, later: 0, laterPnl: 0 }
      const j = (await r.json()) as { lessons?: GivenTrade[]; later?: GivenTrade[]; follows?: boolean }
      // The ones closed since the link lead, marked; then the ones the link carried.
      const later = (j.later ?? []).map(t => ({ ...t, later: true }))
      const trades = [...later, ...(j.lessons ?? [])].sort((a, b) => b.closed_at - a.closed_at)
      return { trades, follows: Boolean(j.follows), later: later.length, laterPnl: later.reduce((a, t) => a + t.pnl, 0) }
    },
    staleTime: 5 * 60_000,
  })
}
const givenKey = (g: GivenTrade) => `g${g.opened_at}-${g.symbol}-${g.side}`
/** A teacher's trade as the replay strip draws it, on its own real candles. */
function givenTrade(g: GivenTrade): ReplayTrade {
  const move = Math.abs(g.exit - g.entry) / g.entry
  const size = g.size ?? (move > 0 ? Math.abs(g.pnl) / move : 0)
  const leverage = g.leverage ?? 1
  const reason = g.reason === 'manual' || g.reason === 'stop' || g.reason === 'target' || g.reason === 'liquidated' ? g.reason : null
  return {
    key: givenKey(g),
    who: 'you',
    symbol: g.symbol,
    marketId: `pac-${g.symbol}`,
    side: g.side,
    leverage,
    margin: g.margin ?? size / leverage,
    size,
    entry: g.entry,
    exit: g.exit,
    stop: g.stop,
    target: g.target,
    openedAt: g.opened_at,
    closedAt: g.closed_at,
    pnl: g.pnl,
    reason,
    hi: Math.max(g.entry, g.exit),
    lo: Math.min(g.entry, g.exit),
    fees: 0,
    atLevel: g.atLevel ?? null,
    chased: g.chased ?? null,
    withTrend: g.withTrend ?? null,
    move1h: null,
    note: null,
  }
}
const WENT: Record<string, string> = { trend: 'with the trend', level: 'at a level', dip: 'on a dip', pump: 'after a pump', 'after-loss': 'right after a loss', hunch: 'on a hunch' }
/** What a teacher's trade teaches, in their name: what closed it and what that did, from its own figures. */
function theirLine(g: GivenTrade, name: string): string {
  const lost = Math.round(g.pnl * 100) < 0
  const usd = (x: number) => `$${Math.abs(x).toFixed(2)}`
  if (g.reason === 'liquidated') return g.leverage ? `At ${g.leverage}×, liquidation came before anything else.` : 'Liquidation came before anything else.'
  if (g.chased && lost) return g.reason === 'stop' ? `${name} chased a run, and the stop held the loss to ${usd(g.pnl)}.` : `Chasing a run cost ${name} ${usd(g.pnl)} on this one.`
  if (g.withTrend === false && lost) return `Against the 1-hour trend, this one lost ${usd(g.pnl)}.`
  if (g.reason === 'stop') return lost ? `${name}’s stop ended it at a loss they chose: ${usd(g.pnl)}.` : `${name}’s stop closed it ahead, ${usd(g.pnl)} up.`
  if (g.reason === 'target') return g.atLevel ? `${name} waited for the level, and the take profit filled.` : `${name}’s take profit filled, as planned.`
  if (g.stop == null && lost) return `No stop: ${name} closed it by hand, ${usd(g.pnl)} down.`
  return lost ? `${name} closed it by hand, ${usd(g.pnl)} down.` : Math.round(g.pnl * 100) === 0 ? `${name} closed it by hand, at even.` : `${name} closed it by hand, ${usd(g.pnl)} up.`
}
const HOW: Record<string, string> = { stop: 'stop filled', target: 'take profit filled', manual: 'closed by hand', liquidated: 'liquidated' }
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
function lasted(open: number, close: number) {
  const m = Math.max(1, Math.round((close - open) / 60))
  if (m < 60) return `${plural(m, 'minute')} in`
  const h = Math.round(m / 60)
  return h < 48 ? `${plural(h, 'hour')} in` : `${Math.round(h / 24)} days in`
}
const when = (sec: number) => {
  const d = dayOf(sec)
  return `${d ? (d === 'Yesterday' ? 'yesterday' : d) : 'today'} ${hm(sec)}`
}

export function LearnDesk() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const ex = h.example
  const stranger = !ex && !v.preview && (!v.signedIn || v.guest)
  const loadingMe = !ex && v.signedIn && !v.guest && !v.me
  const router = useRouter()
  const start = useStart()
  const rate = feeRate(v.real)

  // Your closed trades, newest first, each with its number counted from your first.
  const real = useMemo(
    () =>
      (ex ? [] : (v.me?.you.closed ?? []))
        .filter(p => p.closed_at != null && p.exit != null && p.pnl != null)
        .slice()
        .sort((a, b) => (b.closed_at ?? 0) - (a.closed_at ?? 0)),
    [ex, v.me],
  )
  const book = useMemo(() => numbered(real.map(asDebriefTrade)), [real])
  const nOf = useMemo(() => new Map(book.map(x => [x.t.id, x.n])), [book])
  const L = useLessons(true)
  // Day one shows one lesson of each kind; an example shows them all.
  const lessons = ex ? L.lessons : L.lessons.filter(l => !/-\d+$/.test(l.key))

  const [view, setView] = useState<View>('trades')
  const [pick, setPick] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  const sel = real.find(p => p.id === pick) ?? real[0] ?? null
  const lesson = sel ? null : (lessons[0] ?? null)
  // An agent passed on to you: its teacher's real trades, as lessons in their name.
  const inh = !ex ? (h.learned?.inherited ?? null) : null
  const given = useGiven(Boolean(inh))
  const gTrades = given.data?.trades ?? []
  const [pickG, setPickG] = useState<string | null>(null)
  // With no trades of your own yet, the teacher's newest leads instead of an example.
  const selG = pickG != null ? (gTrades.find(g => givenKey(g) === pickG) ?? null) : !real.length && !loadingMe ? (gTrades[0] ?? null) : null
  // Four views share a phone's width: a long name is cut so its label fits.
  const views = inh ? [...VIEWS, { k: 'from' as View, l: `From ${inh.name.length > 7 ? `${inh.name.slice(0, 6)}…` : inh.name}` }] : VIEWS
  const choose = (id: number) => {
    setPick(id)
    setPickG(null)
    setView('trades')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const chooseG = (k: string) => {
    setPickG(k)
    if (!wide) setView('from')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ---- the five: each lands on a real trade ----------------------------------------------------------------
  // The example account is past the course: its lessons show done, with no trades behind them.
  const exDone = ex ? Math.min(COURSE_N, h.readiness?.yours ?? 0) : 0
  const done = ex ? exDone : Math.min(COURSE_N, book.length)
  const slot = (i: number) => book.find(x => x.n === i + 1) ?? null
  const strip = (
    <div data-learn-five>
      <Hd l="The five" r={done === COURSE_N ? 'done' : 'each lands on a real trade'} />
      <div className="grid grid-cols-5 gap-1.5 px-4 pb-3.5">
        {BASICS.map((b, i) => {
          const x = slot(i)
          const filled = Boolean(x) || i < exDone
          const next = !filled && i === done
          const body = (
            <>
              <span className="k-lab block" style={{ color: filled || next ? 'var(--ink)' : undefined }}>
                {i + 1}
              </span>
              <span className="block text-[12.5px] leading-[16px] font-[620] mt-0.5" style={{ color: filled || next ? 'var(--ink)' : 'var(--ink-3)' }}>
                {BASIC_NAME[b]}
              </span>
              <span className="block k-num text-[12px] mt-0.5" style={{ color: x ? tone(x.t.pnl ?? 0) : 'var(--ink-3)' }}>
                {x ? signed(x.t.pnl ?? 0) : next ? 'next' : filled ? 'done' : ' '}
              </span>
            </>
          )
          const style = { borderTop: `2px solid ${filled ? 'var(--ink)' : 'var(--line)'}`, paddingTop: 6 }
          return x ? (
            <button key={b} type="button" className="text-left press min-w-0" style={style} onClick={() => choose(x.t.id)} aria-label={`Lesson ${i + 1}, ${BASIC_NAME[b]}: trade ${i + 1}`} data-five={i + 1}>
              {body}
            </button>
          ) : (
            <div key={b} className="min-w-0" style={style} data-five={i + 1}>
              {body}
            </div>
          )
        })}
      </div>
    </div>
  )
  // The five as rows: each one's line on its trade's own numbers.
  const course = (
    <div data-learn-course>
      <Hd l="The five" r={done === COURSE_N ? 'done' : `${done} of ${COURSE_N}`} />
      {BASICS.map((b, i) => {
        const x = slot(i)
        const filled = Boolean(x) || i < exDone
        const next = !filled && i === done
        const line = x ? lessonLine(i + 1, x.t, rate)?.you : i < exDone ? LESSON_TITLE[b] : null
        const body = (
          <>
            <span className="k-num text-[13px] font-semibold pt-[1px]" style={{ color: filled || next ? 'var(--ink)' : 'var(--ink-3)' }}>
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] leading-[19px] font-semibold" style={{ color: filled || next ? 'var(--ink)' : 'var(--ink-3)' }}>
                {BASIC_NAME[b]}
                <span className="k-small font-normal">{x ? ` · trade ${i + 1}, ${x.t.symbol}` : next ? (ex ? ' · the first trade' : ' · your next trade') : ''}</span>
              </span>
              {line && <span className="block text-[13px] leading-[18px] mt-0.5" style={{ color: 'var(--ink-2)' }}>{line}</span>}
            </span>
            <span className="k-num text-[14px] font-semibold text-right whitespace-nowrap" style={{ color: x ? tone(x.t.pnl ?? 0) : 'var(--ink-3)' }}>
              {x ? signed(x.t.pnl ?? 0) : ''}
            </span>
          </>
        )
        const cls = 'grid grid-cols-[18px_minmax(0,1fr)_auto] gap-2.5 px-4 py-2.5 w-full text-left'
        return x ? (
          <button key={b} type="button" className={`${cls} press`} style={{ borderBottom: '1px solid var(--line)' }} onClick={() => choose(x.t.id)} data-course-row="done">
            {body}
          </button>
        ) : (
          <div key={b} className={cls} style={{ borderBottom: '1px solid var(--line)' }} data-course-row={next ? 'next' : filled ? 'done' : 'later'}>
            {body}
          </div>
        )
      })}
    </div>
  )

  // ---- what to do next, while the course isn't done -----------------------------------------------------------
  const sym = v.market?.symbol ?? 'SOL'
  const begin = () => router.push('/trade?start')
  const next: { eyebrow: string; title: string; cta: string; act: () => void } | null = loadingMe
    ? null
    : !ex && !start.done && !start.skipped && done === 0
      ? {
          eyebrow: start.begun ? `Start here · step ${Math.min(start.step + 1, START_N)} of ${START_N}` : `Start here · ${START_N} steps`,
          title: 'Long and short, leverage, the stop, size, costs and the chart, on the live chart with example money. Your agent learns from your choices.',
          cta: start.begun ? 'Continue' : 'Start',
          act: begin,
        }
      : stranger
      ? { eyebrow: 'The course', title: 'Your first five trades are the course. Each one lands here with its lesson.', cta: 'Connect a wallet', act: () => v.connect() }
      : !ex && done < COURSE_N
        ? { eyebrow: `Next · lesson ${done + 1} of ${COURSE_N} · ${BASIC_NAME[BASICS[done]]}`, title: done === 0 ? 'Your first trade carries it. A stop on every order.' : 'Your next trade carries it.', cta: `Open ${sym}`, act: () => h.go('desk') }
        : null
  const nextStrip = next ? (
    <div className="k-next" data-learn-next>
      <div className="min-w-0 flex-1">
        <Lab>{next.eyebrow}</Lab>
        <p className="mt-1 text-[14px] leading-[19px]">{next.title}</p>
      </div>
      <button type="button" className="k-btn sm shrink-0" onClick={next.act}>
        {next.cta}
      </button>
    </div>
  ) : null

  // ---- your trades, and your rules priced --------------------------------------------------------------------
  const listed = all ? real : real.slice(0, wide ? 10 : 6)
  const list =
    real.length > (wide ? 0 : 1) ? (
      <div data-learn-trades>
        <Hd l="Your trades" r="newest first" />
        <div role="list">
          {listed.map(p => {
            const n = nOf.get(p.id) ?? null
            const on = sel?.id === p.id
            const its = p.who === 'agent'
            const basic = !its && n != null && n <= COURSE_N ? `lesson ${n} · ${BASIC_NAME[BASICS[n - 1]]}` : null
            return (
              <button key={p.id} type="button" role="listitem" onClick={() => choose(p.id)} className="k-pos w-full text-left press" style={on ? { background: 'var(--panel)' } : undefined} aria-current={on || undefined} data-learn-trade={p.id}>
                <span className="w">
                  <WhoMark who={its ? 'it' : 'you'} />
                </span>
                <span className="min-w-0">
                  <span className="m">
                    {its ? 'Its trade' : `Trade ${n ?? ''}`} · {p.side} {p.symbol} {p.leverage}×
                  </span>
                  <span className="s">
                    {when(p.closed_at!)}
                    {basic ? ` · ${basic}` : ''}
                  </span>
                </span>
                <span className="v" style={{ color: tone(p.pnl ?? 0) }}>
                  {signed(p.pnl ?? 0)}
                </span>
              </button>
            )
          })}
        </div>
        {!all && real.length > listed.length && (
          <button type="button" className="k-small px-4 py-3 underline underline-offset-2" onClick={() => setAll(true)}>
            {real.length - listed.length} more
          </button>
        )}
      </div>
    ) : null
  const io = useMemo(() => insideOutside(h.rules.filter(r => r.active && r.key !== 'size'), real.map(asDebriefTrade)), [h.rules, real])
  const rulesLink = (
    <button type="button" className="underline underline-offset-2" onClick={() => h.go('agent')}>
      {h.rules.length ? `${plural(h.rules.length, 'rule')} on the Agent page` : 'The Agent page'}
    </button>
  )
  const priced = io ? (
    <div data-learn-priced>
      <Hd l="Your rules, priced" r={rulesLink} />
      <Cells
        items={[
          { key: 'in', l: 'Inside your rules', v: io.inside.n ? signed(io.inside.pnl) : 'none', tone: io.inside.n ? tone(io.inside.pnl) : 'var(--ink-3)', s: plural(io.inside.n, 'trade') },
          { key: 'out', l: 'Outside them', v: io.outside.n ? signed(io.outside.pnl) : 'none', tone: io.outside.n ? tone(io.outside.pnl) : 'var(--ink-3)', s: plural(io.outside.n, 'trade') },
        ]}
      />
    </div>
  ) : h.rules.length ? (
    <div data-learn-priced>
      <Hd l="Your rules" r={rulesLink} />
      <p className="px-4 pb-3 k-small">Make one from any trade. They live on the Agent page, each with what it made or cost.</p>
    </div>
  ) : null

  // ---- examples on real SOL charts ---------------------------------------------------------------------------------
  const examples =
    L.loading || lessons.length ? (
      <div data-learn-examples>
        <Hd l="Lessons on real SOL charts" r="examples · no money" />
        {L.loading
          ? [0, 1, 2].map(i => (
              <div key={i} className="flex items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
                <span className="skel block w-[88px] h-[50px] shrink-0" />
                <span className="flex-1 grid gap-1.5">
                  <span className="skel block h-[11px] w-[40%]" />
                  <span className="skel block h-[14px] w-[80%]" />
                </span>
              </div>
            ))
          : lessons.slice(0, 6).map(l => <LessonRow key={l.key} t={l} />)}
      </div>
    ) : L.failed ? (
      <p className="px-4 py-3 k-small">The SOL candles didn’t load. Try again in a moment.</p>
    ) : null

  // ---- how it moves: the trade's market, at its size ---------------------------------------------------------------
  const hs = sel ? { sym: sel.symbol, lev: sel.leverage, margin: sel.margin, side: sel.side } : lesson ? { sym: lesson.symbol, lev: lesson.leverage, margin: lesson.margin, side: lesson.side } : { sym: 'SOL', lev: 2, margin: 10, side: 'long' as const }
  const moves = (
    <div className="px-4 py-3" data-learn-moves>
      <HowItMoves sym={hs.sym} lev={hs.lev} margin={hs.margin} side={hs.side} liqDist={null} focus />
    </div>
  )

  // ---- from the teacher: their real trades, newest first ------------------------------------------------------------
  const givenHead = inh ? (
    <div data-learn-from-head>
      <Hd l={`From ${inh.name}`} r={`as of ${dayOf(inh.at) || 'today'}`} />
      <Cells
        items={[
          { key: 't', l: 'Trades', v: String(inh.trades), s: 'real, closed' },
          { key: 'w', l: 'Won', v: `${inh.wins} of ${inh.trades}` },
          { key: 'r', l: 'Result', v: signed(inh.pnl), tone: tone(inh.pnl) },
        ]}
      />
      <p className="px-4 pb-3 k-small">
        Their real trades, losses included. Tap one to see it on its candles.
        {given.data?.follows ? ` ${inh.name} shares their later trades: ${given.data.later ? `${given.data.later} since ${dayOf(inh.at) || 'today'}, ${signed(given.data.laterPnl)}` : 'none closed yet since the link'}.` : ''}
      </p>
    </div>
  ) : null
  const givenList = inh ? (
    <div data-learn-from>
      <Hd l={`${inh.name}’s trades`} r="newest first" />
      {given.isLoading ? (
        <div className="px-4 py-3 grid gap-2">
          <span className="skel block h-[14px] w-[70%]" />
          <span className="skel block h-[14px] w-[55%]" />
        </div>
      ) : gTrades.length ? (
        <div role="list">
          {gTrades.slice(0, wide ? 12 : 30).map(g => {
            const k = givenKey(g)
            const on = (selG ? givenKey(selG) : null) === k
            return (
              <button key={k} type="button" role="listitem" onClick={() => chooseG(k)} className="k-pos w-full text-left press" style={on ? { background: 'var(--panel)' } : undefined} aria-current={on || undefined} data-learn-given-row={k}>
                <span className="w">
                  <WhoMark who="you" />
                </span>
                <span className="min-w-0">
                  <span className="m">
                    {g.side} {g.symbol}
                    {g.leverage ? ` ${g.leverage}×` : ''}
                  </span>
                  <span className="s">
                    {g.later ? 'after the link · ' : ''}
                    {when(g.closed_at)} · {HOW[g.reason ?? ''] ?? 'closed'}
                  </span>
                </span>
                <span className="v" style={{ color: tone(g.pnl) }}>
                  {signed(g.pnl)}
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <p className="px-4 pb-3 k-small">{given.isError ? 'Their trades didn’t load. Try again in a moment.' : 'No closed trades came with it.'}</p>
      )}
    </div>
  ) : null
  const givenFocus = inh && (selG ?? gTrades[0]) ? <GivenFocus key={givenKey(selG ?? gTrades[0])} g={selG ?? gTrades[0]} name={inh.name} wide={wide} /> : null

  // ---- the trade itself -----------------------------------------------------------------------------------------
  const focus = loadingMe ? (
    <div className="px-4 py-4 grid gap-3" data-learn-focus="loading">
      <span className="skel block h-[12px] w-[50%]" />
      <span className="skel block h-[30px] w-[30%]" />
      <span className="skel block" style={{ height: wide ? 360 : 170 }} />
    </div>
  ) : sel ? (
    <TradeFocus key={sel.id} p={sel} n={nOf.get(sel.id) ?? null} wide={wide} />
  ) : lesson ? (
    <LessonFocus key={lesson.key} t={lesson} wide={wide} />
  ) : L.loading ? (
    <div className="px-4 py-4">
      <span className="skel block" style={{ height: wide ? 360 : 170 }} />
    </div>
  ) : null

  if (!wide)
    return (
      <div className="k-page" data-learn>
        <div className="px-4 pt-3 pb-3">
          <div className={`k-seg slide${views.length > 3 ? ' four' : ''}`} role="group" aria-label="Learn" style={{ ['--n' as string]: views.length, ['--i' as string]: Math.max(0, views.findIndex(x => x.k === view)) }}>
            {views.map(x => (
              <button key={x.k} type="button" aria-pressed={view === x.k} onClick={() => setView(x.k)} data-learn-view={x.k}>
                {x.l}
              </button>
            ))}
          </div>
        </div>
        {view === 'trades' && (
          <>
            {nextStrip}
            <div style={{ borderTop: nextStrip ? undefined : '1px solid var(--line)' }}>{focus}</div>
            {strip}
            {list}
            {priced}
          </>
        )}
        {view === 'five' && (
          <div style={{ borderTop: '1px solid var(--line)' }}>
            {course}
            {examples}
          </div>
        )}
        {view === 'moves' && <div style={{ borderTop: '1px solid var(--line)' }}>{moves}</div>}
        {view === 'from' && inh && (
          <div style={{ borderTop: '1px solid var(--line)' }}>
            {givenFocus}
            {givenHead}
            {givenList}
          </div>
        )}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(300px, 24vw, 360px) minmax(0, 1fr) clamp(300px, 28vw, 400px)' }} data-learn>
      <div className="k-stick">
        {list}
        {givenHead}
        {givenList}
        {course}
        {priced}
      </div>
      <div>
        {nextStrip}
        {selG && inh ? givenFocus : focus}
      </div>
      <div className="k-stick">
        <Hd l={`How ${hs.sym} moves`} r={`at ${hs.lev}×`} />
        {moves}
        {examples}
      </div>
    </div>
  )
}

/** One of your closed trades, as the page: its result, its candles, its lesson, and what to do with it. */
function TradeFocus({ p, n, wide }: { p: PositionView; n: number | null; wide: boolean }) {
  const h = useHx()
  const rate = feeRate(h.v.real)
  const t = useMemo(() => fromView(p), [p])
  const d = useReplayData(t)
  const deb = useDebrief(p)
  const its = p.who === 'agent'
  const basic = !its && n != null && n <= COURSE_N ? lessonLine(n, asDebriefTrade(p), rate) : null
  return (
    <div data-learn-focus={p.id}>
      <Head label={`${its ? 'Its trade' : `Trade ${n ?? ''}`} · ${p.side} ${p.symbol} ${p.leverage}× · ${when(p.closed_at!)}`} pnl={p.pnl ?? 0} how={`${HOW[p.reason ?? ''] ?? 'closed'}, ${lasted(p.opened_at, p.closed_at!)}`} />
      <Strip d={d} wide={wide} />
      <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>
        {deb ? (
          <DebriefBlock d={deb.d} n={deb.n} t={deb.t} lead={basic ? <Lead>{basic.you}</Lead> : null} />
        ) : basic ? (
          <Lead>{basic.you}</Lead>
        ) : d.ready ? (
          <Lead>{lessonOf(d.t, d.moves, d.held, null, null).you}</Lead>
        ) : null}
      </div>
      <div className="px-4 pb-4 flex gap-2.5">
        <button type="button" className="k-btn sm line" onClick={() => h.setReplay({ kind: 'trade', id: p.id })} data-learn-whatif>
          {its ? 'Replay' : 'What if'}
        </button>
      </div>
    </div>
  )
}

/** An example on real candles, before you have trades of your own: labelled, no money. */
function LessonFocus({ t, wide }: { t: ReplayTrade; wide: boolean }) {
  const h = useHx()
  const rate = feeRate(h.v.real)
  const d = useReplayData(t)
  const g = useMemo(() => {
    const dt = asDebrief(t)
    return { d: debriefOf(dt, { n: 99, earlier: [], all: [dt], rules: [], feeRate: rate }), t: dt }
  }, [t, rate])
  const title = t.example?.title ?? `${t.side} ${t.symbol}`
  return (
    <div data-learn-focus={t.key}>
      <Head label={`Example · ${t.side} ${t.symbol} · ${money(t.margin)} at ${t.leverage}× · no money`} pnl={t.pnl} how={`${HOW[t.reason ?? ''] ?? 'closed'}, ${lasted(t.openedAt, t.closedAt)}`} />
      <Strip d={d} wide={wide} />
      <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>
        <DebriefBlock d={{ ...g.d, label: `Example · ${title}` }} n={99} t={g.t} example offer={false} />
      </div>
      <div className="px-4 pb-4 flex gap-2.5">
        <button type="button" className="k-btn sm line" onClick={() => h.setReplay({ kind: 'lesson', key: t.key })} data-learn-whatif>
          What if
        </button>
      </div>
    </div>
  )
}

/** One of the teacher's trades, as the page: its result, its candles, and what it teaches, in their name. */
function GivenFocus({ g, name, wide }: { g: GivenTrade; name: string; wide: boolean }) {
  const t = useMemo(() => givenTrade(g), [g])
  const d = useReplayData(t)
  return (
    <div data-learn-given={t.key}>
      <Head label={`${name}’s trade · ${g.side} ${g.symbol}${g.leverage ? ` ${g.leverage}×` : ''} · ${when(g.closed_at)}`} pnl={g.pnl} how={`${HOW[g.reason ?? ''] ?? 'closed'}, ${lasted(g.opened_at, g.closed_at)}`} />
      <Strip d={d} wide={wide} />
      <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>
        <Lead>{theirLine(g, name)}</Lead>
        {g.because && WENT[g.because] && (
          <p className="k-small">
            {name} went in {WENT[g.because]}.
          </p>
        )}
      </div>
    </div>
  )
}

function Head({ label, pnl, how }: { label: string; pnl: number; how: string }) {
  return (
    <div className="px-4 pt-3.5 pb-2">
      <Lab>{label}</Lab>
      <div className="flex items-baseline gap-2.5 mt-1 flex-wrap">
        <span className="k-figxl" style={{ color: tone(pnl) }}>
          {signed(pnl)}
        </span>
        <span className="k-small">{how}</span>
      </div>
    </div>
  )
}

function Strip({ d, wide }: { d: ReturnType<typeof useReplayData>; wide: boolean }) {
  const height = wide ? 360 : 170
  return (
    <div className="px-2 pb-2" data-learn-strip>
      {d.ready ? (
        <ReplayChart d={d} height={height} variant="card" />
      ) : d.failed ? (
        <p className="px-2 py-6 k-small">The candles for this trade didn’t load. Its lesson is below.</p>
      ) : (
        <span className="skel block" style={{ height }} />
      )}
    </div>
  )
}

function Lead({ children }: { children: ReactNode }) {
  // A minus never parts from its dollar sign at a line end.
  return (
    <p className="text-[15px] leading-[21px] mb-2 max-w-[600px]" data-learn-lesson>
      {typeof children === 'string' ? children.replace(/([−-])\$/g, '$1\u2060$') : children}
    </p>
  )
}

/** A lesson on a real chart: an example trade on real candles, with no money. */
function LessonRow({ t }: { t: ReplayTrade }) {
  const h = useHx()
  const d = useReplayData(t)
  const line = d.ready ? lessonOf(d.t, d.moves, d.held, null, null).you : t.example?.title
  return (
    <button type="button" onClick={() => h.setReplay({ kind: 'lesson', key: t.key })} className="press w-full grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-left" style={{ borderBottom: '1px solid var(--line)' }} data-learn-example={t.key}>
      <span className="block w-[88px] h-[50px] overflow-hidden rounded-[4px]" style={{ background: 'var(--panel)' }}>
        {d.ready ? <ReplayChart d={d} height={50} variant="thumb" /> : <span className="skel block w-full h-full" />}
      </span>
      <span className="min-w-0">
        <span className="block k-small">
          {t.symbol} {t.side} · {money(t.margin)} at {t.leverage}×
        </span>
        <span className="block text-[14px] leading-[19px] font-semibold mt-0.5">{line}</span>
      </span>
      <span className="text-right">
        <span className="block k-num text-[14px] font-semibold" style={{ color: tone(t.pnl) }}>
          {signed(t.pnl)}
        </span>
        <span className="block k-small">no money</span>
      </span>
    </button>
  )
}
