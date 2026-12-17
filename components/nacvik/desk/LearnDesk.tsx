'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useReducedMotion } from 'framer-motion'
import { useQuery } from '@tanstack/react-query'
import { reach } from '@/lib/client/hooks'
import { feeRate } from '@/lib/client/real'
import { fromView, lessonOf, money, type ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import { asDebriefTrade, BASICS, BASIC_NAME, COURSE_N, debriefOf, lessonShort, lessonShortOf, numbered, type Debrief, type DebriefTrade, type LessonTag } from '@/lib/course/debrief'
import { insideOutside } from '@/lib/course/rules'
import { LESSON_TITLE } from '@/lib/agent/next'
import { useWide } from '@/components/venue/lib'
import { cx, signed, tone } from '../bits'
import { DebriefWords, RuleOffer, useDebrief } from '../Debrief'
import { asDebrief, ReplayChart, useLessons, useReplayData } from '../Replay'
import { HowItMoves } from '../trade/HowItMoves'
import { useHx } from '../state'
import { Cells, dayOf, Hd, hm, Lab, Loud, WhoMark } from './kit'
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
/** How long a trade was open, short: "40 min", "16 h", "3 days". */
function held(open: number, close: number) {
  const m = Math.max(1, Math.round((close - open) / 60))
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`
}
/** The day a trade closed, for its label: "Today", "Yesterday", "13 Dec". */
const day = (sec: number) => dayOf(sec) || 'Today'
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

  // ---- the five, as a strip at the top: each segment lands on a real trade ------------------------------------
  // The example account is past the course: its lessons show done, with no trades behind them.
  const exDone = ex ? Math.min(COURSE_N, h.readiness?.yours ?? 0) : 0
  const done = ex ? exDone : Math.min(COURSE_N, book.length)
  const slot = (i: number) => book.find(x => x.n === i + 1) ?? null
  const selN = sel ? (nOf.get(sel.id) ?? null) : null
  const inFive = selN != null && selN <= COURSE_N && !selG
  const strip = (
    <div className={cx('k-five', inFive && 'sel')} role="group" aria-label="The five" data-learn-five>
      {BASICS.map((b, i) => {
        const x = slot(i)
        const filled = Boolean(x) || i < exDone
        const next = !filled && i === done && !stranger
        const on = inFive && selN === i + 1
        const body = (
          <>
            <i>{filled && <b style={{ ['--k' as string]: i }} />}</i>
            <span className="n">{BASIC_NAME[b]}</span>
            <span className="v" style={{ color: x ? tone(x.t.pnl ?? 0) : 'var(--ink-3)' }}>
              {x ? signed(x.t.pnl ?? 0) : next ? 'next' : filled ? 'done' : ' '}
            </span>
          </>
        )
        const cls = cx(filled && 'done', next && 'next', on && 'on')
        return x ? (
          <button key={b} type="button" className={cx(cls, 'press')} onClick={() => choose(x.t.id)} aria-current={on || undefined} aria-label={`Lesson ${i + 1}, ${BASIC_NAME[b]}: trade ${i + 1}, ${signed(x.t.pnl ?? 0)}`} data-five={i + 1}>
            {body}
          </button>
        ) : (
          <div key={b} className={cls} data-five={i + 1}>
            {body}
          </div>
        )
      })}
    </div>
  )
  // The five as rows: on a phone (The five) each with its one line; on a desktop, the left column's index.
  const course = (lines: boolean) => (
    <div data-learn-course>
      <Hd l="The five" r={done === COURSE_N ? 'done' : `${done} of ${COURSE_N}`} />
      {BASICS.map((b, i) => {
        const x = slot(i)
        const filled = Boolean(x) || i < exDone
        const next = !filled && i === done && !stranger
        const on = wide && inFive && selN === i + 1
        const s = x ? lessonShort(i + 1, x.t, rate) : null
        const line = !lines ? null : s ? s.line : i < exDone ? LESSON_TITLE[b] : null
        const ink = filled || next ? 'var(--ink)' : 'var(--ink-3)'
        const body = (
          <>
            <span className="k-num text-[13px] font-semibold pt-[1px]" style={{ color: ink }}>
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] leading-[19px] font-semibold" style={{ color: ink }}>
                {BASIC_NAME[b]}
                <span className="k-small font-normal">{x ? ` · ${x.t.symbol}` : next ? ' · next' : ''}</span>
              </span>
              {line && (
                <span className="block text-[13px] leading-[18px] mt-0.5" style={{ color: 'var(--ink-2)' }}>
                  {line}
                </span>
              )}
            </span>
            <span className="k-num text-[14px] font-semibold text-right whitespace-nowrap" style={{ color: x ? tone(x.t.pnl ?? 0) : 'var(--ink-3)' }}>
              {x ? signed(x.t.pnl ?? 0) : ''}
            </span>
          </>
        )
        const cls = 'grid grid-cols-[18px_minmax(0,1fr)_auto] gap-2.5 px-4 py-2.5 w-full text-left'
        const style = { borderBottom: '1px solid var(--line)', ...(on ? { background: 'var(--panel)' } : {}) }
        return x ? (
          <button key={b} type="button" className={`${cls} press`} style={style} onClick={() => choose(x.t.id)} aria-current={on || undefined} data-course-row="done">
            {body}
          </button>
        ) : (
          <div key={b} className={cls} style={style} data-course-row={next ? 'next' : filled ? 'done' : 'later'}>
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
          title: 'On the live chart, with example money.',
          cta: start.begun ? 'Continue' : 'Start',
          act: begin,
        }
      : stranger
        ? { eyebrow: 'The course', title: 'Your first five trades are the course.', cta: 'Connect a wallet', act: () => v.connect() }
        : !ex && done < COURSE_N
          ? { eyebrow: `Next · lesson ${done + 1} · ${BASIC_NAME[BASICS[done]]}`, title: done === 0 ? 'On your first trade' : 'On your next trade', cta: `Open ${sym}`, act: () => h.go('desk') }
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

  // ---- your rules, priced ------------------------------------------------------------------------------------------
  const io = useMemo(() => insideOutside(h.rules.filter(r => r.active && r.key !== 'size'), real.map(asDebriefTrade)), [h.rules, real])
  const nRules = h.rules.length
  const rulesLink = (
    <button type="button" className="underline underline-offset-2" onClick={() => h.go('agent')} data-learn-rules>
      {nRules ? (
        <>
          <span key={nRules} className="k-roll k-num">
            {nRules}
          </span>{' '}
          {nRules === 1 ? 'rule' : 'rules'}
        </>
      ) : (
        'The Agent page'
      )}
    </button>
  )
  const priced = io ? (
    <div data-learn-priced>
      <Hd l="Your rules, priced" r={rulesLink} />
      <Cells
        items={[
          { key: 'in', l: 'Inside them', v: io.inside.n ? signed(io.inside.pnl) : 'none', tone: io.inside.n ? tone(io.inside.pnl) : 'var(--ink-3)', s: plural(io.inside.n, 'trade') },
          { key: 'out', l: 'Outside them', v: io.outside.n ? signed(io.outside.pnl) : 'none', tone: io.outside.n ? tone(io.outside.pnl) : 'var(--ink-3)', s: plural(io.outside.n, 'trade') },
        ]}
      />
    </div>
  ) : nRules ? (
    <div data-learn-priced>
      <Hd l="Your rules" r={rulesLink} />
    </div>
  ) : null

  // ---- your trades past the five, and its trades: the five already lists the first five -------------------------
  const beyond = real.length > COURSE_N || real.some(p => p.who === 'agent')
  const listed = all ? real : real.slice(0, wide ? 10 : 6)
  const list = beyond ? (
    <div data-learn-trades>
      <Hd l="Your trades" r="newest first" />
      <div role="list">
        {listed.map(p => {
          const n = nOf.get(p.id) ?? null
          const on = sel?.id === p.id && !selG
          const its = p.who === 'agent'
          const basic = !its && n != null && n <= COURSE_N ? `lesson ${n} · ${BASIC_NAME[BASICS[n - 1]]}` : null
          return (
            <button key={p.id} type="button" onClick={() => choose(p.id)} className="k-pos w-full text-left press" style={on ? { background: 'var(--panel)' } : undefined} aria-current={on || undefined} data-learn-trade={p.id}>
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
          : (wide && done ? lessons.filter(l => !/-\d+$/.test(l.key)).slice(0, 3) : lessons.slice(0, 6)).map(l => <LessonRow key={l.key} t={l} />)}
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
      {given.data?.follows && (
        <p className="px-4 pb-3 k-small">
          {given.data.later ? `${given.data.later} since ${dayOf(inh.at) || 'today'}, ${signed(given.data.laterPnl)}` : `None closed since ${dayOf(inh.at) || 'today'}`}
        </p>
      )}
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
              <button key={k} type="button" onClick={() => chooseG(k)} className="k-pos w-full text-left press" style={on ? { background: 'var(--panel)' } : undefined} aria-current={on || undefined} data-learn-given-row={k}>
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
  const tall = wide ? CHART_WIDE : CHART_PHONE
  const focus = loadingMe ? (
    <div className="px-4 py-4 grid gap-3" data-learn-focus="loading">
      <span className="skel block h-[12px] w-[50%]" />
      <span className="skel block h-[40px] w-[30%]" />
      <span className="skel block" style={{ height: tall }} />
    </div>
  ) : sel ? (
    <TradeFocus key={sel.id} p={sel} n={nOf.get(sel.id) ?? null} wide={wide} />
  ) : lesson ? (
    <LessonFocus key={lesson.key} t={lesson} wide={wide} />
  ) : L.loading ? (
    <div className="px-4 py-4">
      <span className="skel block" style={{ height: tall }} />
    </div>
  ) : null

  const tabs = (
    <div className={`k-seg slide${views.length > 3 ? ' four' : ''}`} role="group" aria-label="Learn" style={{ ['--n' as string]: views.length, ['--i' as string]: Math.max(0, views.findIndex(x => x.k === view)) }}>
      {views.map(x => (
        <button key={x.k} type="button" aria-pressed={view === x.k} onClick={() => setView(x.k)} data-learn-view={x.k}>
          {x.l}
        </button>
      ))}
    </div>
  )
  // With nothing closed yet, what to do next comes first; after that, it waits under the lesson.
  const first = done === 0

  if (!wide)
    return (
      <div className="k-page" data-learn>
        <div className="px-4 pt-3 pb-1">{tabs}</div>
        {view === 'trades' && (
          <div key="trades" className="k-viewin">
            {strip}
            {first && nextStrip}
            <div style={{ borderTop: first && nextStrip ? undefined : '1px solid var(--line)' }}>{focus}</div>
            {!first && nextStrip}
            {priced}
            {list}
          </div>
        )}
        {view === 'five' && (
          <div key="five" className="k-viewin" style={{ borderTop: '1px solid var(--line)' }}>
            {course(true)}
            {examples}
          </div>
        )}
        {view === 'moves' && (
          <div key="moves" className="k-viewin" style={{ borderTop: '1px solid var(--line)' }}>
            {moves}
          </div>
        )}
        {view === 'from' && inh && (
          <div key="from" className="k-viewin" style={{ borderTop: '1px solid var(--line)' }}>
            {givenFocus}
            {givenHead}
            {givenList}
          </div>
        )}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(280px, 22vw, 340px) minmax(0, 1fr) clamp(300px, 26vw, 380px)' }} data-learn>
      <div className="k-stick">
        {course(false)}
        {list}
        {givenHead}
        {givenList}
        {priced}
      </div>
      <div>
        {first && nextStrip}
        {selG && inh ? givenFocus : focus}
        {!first && nextStrip}
      </div>
      <div className="k-stick">
        <Hd l={`How ${hs.sym} moves`} r={`at ${hs.lev}×`} />
        {moves}
        {examples}
      </div>
    </div>
  )
}

const CHART_PHONE = 210
const CHART_WIDE = 380

/** The lesson a trade carries: its label, its one line, and the figure it puts on the chart. */
function lessonFor(deb: { d: Debrief; n: number; t: DebriefTrade } | null, n: number | null, t: DebriefTrade, rate: number): { label: string; line: string; tag: LessonTag | null } | null {
  if (n != null && n <= COURSE_N) {
    const s = lessonShort(n, t, rate)
    if (s) return { label: `Lesson ${n} of ${COURSE_N} · ${s.name}`, line: s.line, tag: s.tag }
  }
  if (!deb) return null
  const d = deb.d
  if (d.what.kind === 'habit') return { label: d.label, line: d.you, tag: null }
  const s = lessonShortOf(d.what.basic, t, rate)
  return { label: d.label, line: s.line, tag: s.tag }
}

/** One of your closed trades, as the page: its result, its chart playing once, its lesson in a line, the rule it offers. */
function TradeFocus({ p, n, wide }: { p: PositionView; n: number | null; wide: boolean }) {
  const h = useHx()
  const rate = feeRate(h.v.real)
  const t = useMemo(() => fromView(p), [p])
  const d = useReplayData(t)
  const deb = useDebrief(p)
  const its = p.who === 'agent'
  const dt = useMemo(() => asDebriefTrade(p), [p])
  const ls = lessonFor(deb, its ? null : n, dt, rate)
  const line = ls?.line ?? (d.ready ? lessonOf(d.t, d.moves, d.held, null, null).you : null)
  return (
    <div data-learn-focus={p.id}>
      <Head who={its ? 'it' : 'you'} label={`${its ? 'Its trade' : `Trade ${n ?? ''}`} · ${p.side} ${p.symbol} ${p.leverage}× · ${day(p.closed_at!)}`} pnl={p.pnl ?? 0} how={`${HOW[p.reason ?? ''] ?? 'closed'} · ${held(p.opened_at, p.closed_at!)}`} />
      <Strip d={d} wide={wide} tag={ls?.tag ?? null} play={`t${p.id}`} />
      <Body label={ls?.label ?? null} line={line}>
        {deb && <RuleOffer d={deb.d} n={deb.n} t={deb.t} />}
        <Acts act={() => h.setReplay({ kind: 'trade', id: p.id })} actLabel={its ? 'Replay' : 'What if'} words={deb ? <DebriefWords d={deb.d} /> : null} />
      </Body>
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
  const s = g.d.what.kind === 'habit' ? null : lessonShortOf(g.d.what.basic, g.t, rate)
  return (
    <div data-learn-focus={t.key}>
      <Head who={null} label={`Example · ${t.side} ${t.symbol} ${t.leverage}× · no money`} pnl={t.pnl} how={`${HOW[t.reason ?? ''] ?? 'closed'} · ${held(t.openedAt, t.closedAt)}`} />
      <Strip d={d} wide={wide} tag={s?.tag ?? null} play={t.key} />
      <Body label={s ? `Lesson · ${s.name}` : g.d.label} line={s?.line ?? g.d.you}>
        <RuleOffer d={g.d} n={99} t={g.t} example offer={false} />
        <Acts act={() => h.setReplay({ kind: 'lesson', key: t.key })} actLabel="What if" words={<DebriefWords d={g.d} />} />
      </Body>
    </div>
  )
}

/** One of the teacher's trades, as the page: its result, its candles, and what it teaches, in their name. */
function GivenFocus({ g, name, wide }: { g: GivenTrade; name: string; wide: boolean }) {
  const t = useMemo(() => givenTrade(g), [g])
  const d = useReplayData(t)
  return (
    <div data-learn-given={t.key}>
      <Head who="you" label={`${name}’s trade · ${g.side} ${g.symbol}${g.leverage ? ` ${g.leverage}×` : ''} · ${day(g.closed_at)}`} pnl={g.pnl} how={`${HOW[g.reason ?? ''] ?? 'closed'} · ${held(g.opened_at, g.closed_at)}`} />
      <Strip d={d} wide={wide} play={t.key} />
      <Body label={`From ${name}`} line={theirLine(g, name)}>
        {g.because && WENT[g.because] ? (
          <p className="k-small">
            {name} went in {WENT[g.because]}.
          </p>
        ) : null}
      </Body>
    </div>
  )
}

function Head({ who, label, pnl, how }: { who: 'you' | 'it' | null; label: string; pnl: number; how: string }) {
  return (
    <div className="px-4 pt-4 pb-1.5">
      <div className="flex items-center gap-2">
        {who && <WhoMark who={who} />}
        <Lab>{label}</Lab>
      </div>
      <div className="flex items-baseline gap-3 mt-1 flex-wrap">
        <Loud tone={tone(pnl)}>{signed(pnl)}</Loud>
        <span className="k-small">{how}</span>
      </div>
    </div>
  )
}

/** Charts that have played on this visit: each plays once, then stays drawn. */
const PLAYED = new Set<string>()
/** The candles up to which the chart is drawn while it plays: the entry, the stop, the exit, then what came after. */
function usePlay(n: number, key: string | null, ready: boolean): number | undefined {
  const reduced = useReducedMotion()
  const [u, setU] = useState<number | undefined>(() => (key && !PLAYED.has(key) ? -1 : undefined))
  useEffect(() => {
    if (!ready || !key || !n || reduced || PLAYED.has(key)) {
      setU(undefined)
      return
    }
    const dur = Math.min(1800, 900 + n * 8)
    const t0 = performance.now()
    let raf = 0
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      if (k < 1) {
        setU(-1 + e * n)
        raf = requestAnimationFrame(step)
      } else {
        PLAYED.add(key)
        setU(undefined)
      }
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [ready, key, n, reduced])
  return u
}

function Strip({ d, wide, tag = null, play = null }: { d: ReturnType<typeof useReplayData>; wide: boolean; tag?: LessonTag | null; play?: string | null }) {
  const height = wide ? CHART_WIDE : CHART_PHONE
  const u = usePlay(d.ready ? d.candles.length : 0, play, d.ready)
  return (
    <div className="px-2 pb-2" data-learn-strip>
      {d.ready ? (
        <ReplayChart d={d} height={height} variant="card" until={u} tag={tag} />
      ) : d.failed ? (
        <p className="px-2 py-6 k-small">The candles for this trade didn’t load. Its lesson is below.</p>
      ) : (
        <span className="skel block" style={{ height }} />
      )}
    </div>
  )
}

/** The lesson: its label and one line, then what goes with it. */
function Body({ label, line, children }: { label: string | null; line: string | null; children?: ReactNode }) {
  return (
    <div className="px-4 pt-3.5 pb-4" style={{ borderTop: '1px solid var(--line)' }}>
      {label && <Lab>{label}</Lab>}
      {line && (
        // A minus never parts from its dollar sign at a line end.
        <p className="k-lesson" data-learn-lesson>
          {line.replace(/([−-])\$/g, '$1⁠$')}
        </p>
      )}
      {children && <div className="grid gap-3 mt-3.5">{children}</div>}
    </div>
  )
}

/** What if (or Replay) on the left; Its words on the right, opening the three lines under them. */
function Acts({ act, actLabel, words }: { act: () => void; actLabel: string; words: ReactNode | null }) {
  const [on, setOn] = useState(false)
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <button type="button" className="k-btn md line press" onClick={act} data-learn-whatif>
          {actLabel}
        </button>
        {words && (
          <button type="button" className="k-btn md q press" aria-expanded={on} onClick={() => setOn(o => !o)} data-learn-words>
            Its words <i className="k-chev" aria-hidden />
          </button>
        )}
      </div>
      {words && (
        <div className={cx('k-fold', on && 'on')} inert={!on}>
          <div>
            <div className="pt-3.5">{words}</div>
          </div>
        </div>
      )}
    </div>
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
      <span className="k-num text-[14px] font-semibold text-right" style={{ color: tone(t.pnl) }}>
        {signed(t.pnl)}
      </span>
    </button>
  )
}
