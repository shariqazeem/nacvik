'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useSteps } from '@/lib/client/agent'
import { pct, px, usd } from '@/lib/client/format'
import { BASICS, BASIC_NAME, COURSE_N, numbered } from '@/lib/course/debrief'
import { nextStep } from '@/lib/agent/next'
import type { AgentRead } from '@/components/venue/lib'
import { useWide } from '@/components/venue/lib'
import { useNow } from '@/components/kit'
import { Chart, type AgentLine, type Level } from '../Chart'
import { lineAt, useMarks } from '@/lib/client/marks'
import { signed, tone } from '../bits'
import { ProposalCard, useCoaching } from '../Proposal'
import { useLastVisit } from '../Since'
import { useHx } from '../state'
import { pnlNow } from '../trade/Cards'
import { StateSec } from './AgentState'
import { PracticeRow } from './AgentDesk'
import { useJudge } from '../Judge'
import { awayFor, Cells, dayOf, Hd, hm, Lab, Open, PosRow, Rec, Spark, useFresh, WhoMark, type Who } from './kit'
import { shortOf } from '@/lib/agent/stepshort'
import { useRouter } from 'next/navigation'
import { useStart } from '@/lib/client/start'

/**
 * The Desk: home for your own account. Your money at the top, where your agent is under it (Learning, Ready,
 * Trading), then the one next thing, your open trades, and the record of what each of you did. On a desktop the same parts stand in
 * three columns: the account, the market, the record.
 */

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** Its two levels as the chart draws them: magenta, with where price touched. */
export function agentLines(read: AgentRead | null): AgentLine[] {
  if (!read) return []
  const out: AgentLine[] = []
  // The same words as its read line: held, turned or turned down, and how often.
  for (const l of [read.resistance, read.support]) if (l) out.push({ price: l.price, label: `${l.was} ${times(l.touches)}`, at: l.at })
  return out
}

type Line = { key: string; at: number; who: Who; text: ReactNode; v?: ReactNode; tone?: string; why?: ReactNode; acts?: ReactNode }

export function DeskView() {
  const h = useHx()
  const wide = useWide()
  const d = useDesk()
  const left = (
    <>
      <Account d={d} />
      <StateSec />
      {h.proposal && <AskSec />}
      {d.next && <NextStrip d={d} />}
      {d.open.length > 0 && <OpenSec d={d} />}
      {d.itsDay && <DayCells d={d} />}
      {d.r.state !== 'trading' && <PracticeSec />}
      {wide && <RulesSec />}
    </>
  )
  if (!wide)
    return (
      <div className="k-page" data-desk>
        {left}
        {d.open.length === 0 && <MiniChart />}
        <RecordSec d={d} />
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(320px, 27vw, 384px) minmax(0, 1fr) clamp(288px, 28vw, 400px)' }} data-desk>
      <div className="k-stick">{left}</div>
      <MarketCol />
      <div className="k-stick">
        <RecordSec d={d} />
      </div>
    </div>
  )
}

function useDesk() {
  const h = useHx()
  const start = useStart()
  const { v } = h
  const now = useNow()
  const r = h.ready
  const ex = h.example
  const live = useSteps({ limit: 40 })
  const steps = ex ? h.steps : (live.data?.steps ?? [])
  const seen = useLastVisit()
  // An example of an account whose agent traded overnight shows what coming back looks like.
  const since = ex ? (h.demo === 'auto' || h.demo === 'back' || h.demo === 'night' ? now - 9 * 3600 : null) : seen
  const closed = useMemo(() => (ex ? [] : (v.me?.you.closed ?? []).filter(p => p.closed_at != null && p.exit != null)), [ex, v.me])
  const all = ex ? [] : v.positions()
  const mine = all.find(p => p.by === 'you') ?? null
  const its = all.find(p => p.by === 'agent') ?? null
  type Row = { key: string; who: Who; m: string; s: string; pnl: number; marketId: string }
  const open: Row[] = all.map(p => ({
    key: p.key,
    who: p.by === 'agent' ? 'it' : 'you',
    m: `${p.symbol} ${p.side} ${p.lev}× · ${usd(p.margin * p.lev)}`,
    s: [`in ${px(p.entry)}`, p.stop != null ? `stop ${px(p.stop)}` : 'no stop: only liquidation closes it', p.target != null ? `target ${px(p.target)}` : null].filter(Boolean).join(' · '),
    pnl: pnlNow(v, p),
    marketId: p.marketId,
  }))
  if (ex && h.agentPos) {
    const a = h.agentPos
    const size = a.margin * a.lev
    const pnl = v.price != null ? (size / a.entry) * (v.price - a.entry) * (a.side === 'long' ? 1 : -1) - size * 0.0008 : 0
    open.push({ key: 'ex-its', who: 'it', m: `SOL ${a.side} ${a.lev}× · ${usd(size)}`, s: `in ${px(a.entry)} · stop ${px(a.stop)} · target ${px(a.target)}`, pnl, marketId: 'pac-SOL' })
  }
  const coming = !v.funded && Boolean((v.real.activity ?? []).find(a => a.kind === 'deposit' && a.status === 'pending'))
  const n = nextStep({
    wallet: ex || (v.signedIn && !v.guest),
    funded: ex || v.funded,
    coming,
    closed: ex ? Math.max(closed.length, 5) : closed.length,
    open: mine ? { symbol: mine.symbol, side: mine.side, pnl: pnlNow(v, mine) } : null,
    ask: h.proposal ? { symbol: h.proposal.symbol, side: h.proposal.side } : null,
    its: its ? { symbol: its.symbol, side: its.side, pnl: pnlNow(v, its) } : null,
    state: r.state,
    count: r.count,
    says: r.next,
    start: ex || start.skipped || start.done ? null : start.step,
  })
  // The strip carries a next step only when nothing else on the desk already says it: where your agent is has its own section.
  const next = ['start', 'lesson', 'fund', 'coming'].includes(n.key) ? n : null

  // ---- the record: its lines and yours, newest first ----
  const lines: Line[] = []
  for (const s of steps)
    lines.push({
      key: `s${s.at}${s.job}${s.text.slice(0, 12)}`,
      at: s.at,
      who: 'it',
      text: s.text,
      v: s.money != null ? signed(s.money) : s.skipped ? '—' : undefined,
      tone: s.money != null ? tone(s.money) : undefined,
    })
  for (const { t: p, n: k } of numbered(closed)) {
    const how = p.reason === 'stop' ? `Stop filled on ${p.side} ${p.symbol}.` : p.reason === 'target' ? `Closed ${p.side} ${p.symbol} at your target.` : p.reason === 'liquidated' ? `Liquidated: ${p.side} ${p.symbol}.` : `Closed ${p.side} ${p.symbol} at ${px(p.exit ?? p.entry)}.`
    const lesson = k <= COURSE_N ? `Lesson ${k} · ${BASIC_NAME[BASICS[k - 1]]}` : null
    const chose = p.reason === 'stop' ? 'The loss you chose.' : null
    lines.push({
      key: `c${p.id}`,
      at: p.closed_at ?? p.opened_at,
      who: 'you',
      text: how,
      v: signed(p.pnl ?? 0),
      tone: tone(p.pnl ?? 0),
      why: [lesson, chose].filter(Boolean).join('. ') || undefined,
    })
  }
  for (const p of all.filter(p => p.by === 'you'))
    lines.push({
      key: `o${p.key}`,
      at: p.openedAt ?? now,
      who: 'you',
      text: `Opened ${p.side} ${p.symbol} at ${px(p.entry)}.`,
      why: `${usd(p.margin)} at ${p.lev}×${p.stop != null ? `, stop ${px(p.stop)}` : ', no stop'}`,
      v: 'open',
    })
  lines.sort((a, b) => b.at - a.at)
  const after = since != null ? lines.filter(l => l.at >= since && l.who === 'it') : []
  const took = steps.filter(s => since != null && s.at >= since && s.job === 'place').length
  const skipped = steps.filter(s => since != null && s.at >= since && s.skipped).length

  // ---- its day: real money only, from 00:00 UTC, as the server holds it to its day stop ----
  const dayStart = Math.floor(now / 86_400) * 86_400
  const itsOrders = (v.real.orders ?? []).filter(o => o.who === 'agent' && (o.kind ?? 'open') === 'open' && o.orderId != null)
  const itsClosedToday = itsOrders.filter(o => o.closed && o.closed.at >= dayStart).reduce((a, o) => a + (o.closed?.pnl ?? 0), 0)
  const itsOpenNow = (v.real.positions ?? []).filter(p => p.who === 'agent').reduce((a, p) => a + (p.upnl ?? 0), 0)
  const placedToday = itsOrders.filter(o => o.at >= dayStart).length
  const strat = h.learned?.strategy ?? null
  const itsDay =
    r.state === 'trading'
      ? { pnl: itsClosedToday + itsOpenNow, stop: v.real.today.agentStopUsd, account: v.real.today.pnl, placed: placedToday, most: strat?.maxPerDay ?? 3, reading: (strat?.markets ?? []).map(m => m.symbol) }
      : null

  const sinceBegan = h.record?.you.pnl ?? closed.reduce((a, p) => a + (p.pnl ?? 0), 0)
  const inTrades = all.reduce((a, p) => a + p.margin, 0) + (ex && h.agentPos ? h.agentPos.margin : 0)
  const curve = h.record?.you.curve ?? []
  return { r, n, next, open, lines, since, after, took, skipped, itsDay, sinceBegan, inTrades, curve, closedN: closed.length, ex }
}
type D = ReturnType<typeof useDesk>

function Account({ d }: { d: D }) {
  const h = useHx()
  const wait = h.v.loading && !h.example
  return (
    <button type="button" onClick={() => h.go('pass')} className="k-sec block w-full text-left press" aria-label="Your account: add, withdraw, your limits" data-desk-account>
      <Lab>Your account</Lab>
      <span className="mt-1.5 flex items-end justify-between gap-3">
        <span className="k-figxl block">{wait ? '…' : usd(h.balance)}</span>
        {d.curve.length >= 3 && <Spark pts={d.curve} w={96} h={30} />}
      </span>
      <span className="k-small block mt-1.5">
        Today <b style={{ color: tone(h.today) }}>{signed(h.today)}</b>
        {d.inTrades > 0 ? (
          <>
            {' '}
            · In trades <b className="k-num" style={{ color: 'var(--ink)' }}>{usd(d.inTrades)}</b>
          </>
        ) : d.closedN > 0 || h.example ? (
          <>
            {' '}
            · Since you began <b style={{ color: tone(d.sinceBegan) }}>{signed(d.sinceBegan)}</b>
          </>
        ) : null}
      </span>
    </button>
  )
}

function AskSec() {
  const h = useHx()
  const c = useCoaching()
  if (!h.proposal) return null
  return (
    <div className="k-sec" data-desk-ask>
      <ProposalCard p={h.proposal} c={c} />
    </div>
  )
}

function NextStrip({ d }: { d: D }) {
  const h = useHx()
  const { v } = h
  const n = d.next!
  const router = useRouter()
  const act = () => {
    if (n.to === 'start') return router.push('/trade?start')
    if (n.to === 'deposit') return v.open('deposit')
    if (n.to === 'connect') return v.connect()
    h.go(n.to === 'agent' ? 'agent' : 'desk')
  }
  const cta = n.key === 'lesson' ? `Open ${v.market?.symbol ?? 'SOL'}` : n.cta
  return (
    <div className="k-next" data-desk-next>
      <div className="min-w-0 flex-1">
        <Lab>{n.eyebrow}</Lab>
        <p className="mt-1 text-[14px] leading-[19px]">{n.title}</p>
      </div>
      <button type="button" className="k-btn sm shrink-0" onClick={act}>
        {cta}
      </button>
    </div>
  )
}

function OpenSec({ d }: { d: D }) {
  const h = useHx()
  const { v } = h
  return (
    <div data-desk-open>
      <Hd l={`Open · ${d.open.length}`} r={h.atRisk > 0 ? `worst case from here −${usd(h.atRisk)}` : undefined} />
      <div role="list">
        {d.open.map(o => (
          <PosRow
            key={o.key}
            who={o.who}
            m={o.m}
            s={o.s}
            v={signed(o.pnl)}
            tone={tone(o.pnl)}
            onClick={() => {
              if (o.marketId !== v.marketId) v.pick(o.marketId)
              h.go('desk')
            }}
          />
        ))}
      </div>
    </div>
  )
}

/**
 * While it learns: its open practice trades on the Desk, the newest one you haven't answered with its two buttons
 * (your answers are among what it learns from), and how long its practice trades take, from its own record.
 */
function PracticeSec() {
  const h = useHx()
  const j = useJudge()
  const open = j.items.filter(i => i.open)
  if (!open.length) return null
  const now = open.reduce((a, i) => a + (i.pnl ?? 0), 0)
  // The one waiting for your call first; otherwise the newest, so the section always shows a trade.
  const newest = [...open].sort((x, y) => y.openedAt - x.openedAt)
  const first = newest.find(i => i.verdict == null) ?? newest[0] ?? null
  const closed = (h.v.me?.agent.closed ?? []).filter(p => p.closed_at != null)
  const hours = closed.length >= 2 ? closed.reduce((a, p) => a + ((p.closed_at ?? p.opened_at) - p.opened_at), 0) / closed.length / 3600 : null
  const pace = hours != null ? `about ${hours < 1.5 ? 'an hour' : `${Math.round(hours)} hours`} each` : null
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} data-desk-practice>
      <Hd l="Its practice" r={`${open.length} open · ${signed(now)} now`} />
      {first && (
        <div role="list">
          <PracticeRow i={first} />
        </div>
      )}
      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
        <span className="k-small">practice money{pace ? ` · ${pace}` : ''}</span>
        <button type="button" className="k-small underline underline-offset-2 press" onClick={() => h.go('agent')} data-desk-practice-all>
          All on Agent
        </button>
      </div>
    </div>
  )
}

function DayCells({ d }: { d: D }) {
  const x = d.itsDay!
  const reading = x.reading.length ? x.reading[0] : 'SOL'
  return (
    <Cells
      items={[
        { l: 'Its day', v: signed(x.pnl), tone: tone(x.pnl), s: Math.abs(x.account - x.pnl) >= 0.01 ? `account ${signed(x.account)} · stops at −${usd(x.stop)}` : `real · stops at −${usd(x.stop)}` },
        { l: 'Its trades', v: `${x.placed} of ${x.most}`, s: 'real, today (UTC)' },
        { l: 'Reading', v: reading, s: x.reading.length > 1 ? `and ${x.reading.length - 1} more · every minute` : 'every minute' },
      ]}
    />
  )
}

/** The rules it trades by, written from your trades: the first three, each with what your record says. */
function RulesSec() {
  const h = useHx()
  const lines = h.learned?.strategy?.lines ?? []
  if (!lines.length) return null
  return (
    <div className="pt-1" data-desk-rules>
      <Hd l="The rules it trades by" r={`${lines.length} · from your trades`} />
      <div>
        {lines.slice(0, 3).map(l => (
          // A rule's money is what your record says: made by keeping it (green), or lost when it was broken (grey),
          // so a good rule never reads as a losing one. Why it holds opens on a tap.
          <Open
            key={l.key}
            data={`rule-${l.key}`}
            hClassName="gap-3"
            head={
              <>
                <span className="flex-1 min-w-0 truncate font-[560]">{l.text}</span>
                {l.impact != null && (
                  <span className="k-num font-[660]" style={{ color: l.impact > 0 ? 'var(--up)' : 'var(--ink-3)' }}>
                    {signed(l.impact)}
                  </span>
                )}
              </>
            }
            words={l.why}
          />
        ))}
      </div>
      {lines.length > 3 && (
        <button type="button" className="k-small px-4 py-3 underline underline-offset-2" onClick={() => h.go('agent')}>
          All {lines.length} rules on the Agent page
        </button>
      )}
    </div>
  )
}

/** Your marks on this market, as ink lines beside its levels. */
function useYourLines(): Level[] {
  const h = useHx()
  const mk = useMarks(h.v.market?.symbol ?? null, Boolean(h.demo || h.example))
  // A level is its price, a zone its two edges, a line where it runs now; a note is no line.
  return useMemo(() => {
    const now = Date.now() / 1000
    const prices = mk.marks.flatMap(m => (m.kind === 'zone' && m.price2 != null ? [m.price, m.price2] : m.kind === 'trend' ? [lineAt(m, now)] : m.kind === 'note' ? [] : [m.price]))
    return prices.filter((x): x is number => x != null).map(price => ({ price, tone: 'entry' as const, who: 'you' as const }))
  }, [mk.marks])
}

/** The market, small: its levels on the live chart, one tap from Trade. */
function MiniChart() {
  const h = useHx()
  const { v } = h
  const lines = useMemo(() => agentLines(h.read), [h.read])
  const yours = useYourLines()
  return (
    <button type="button" onClick={() => h.go('desk')} className="block w-full text-left press border-b" style={{ borderColor: 'var(--line)' }} data-desk-chart>
      <span className="flex items-baseline gap-2 px-4 pt-3">
        <span className="text-[14px] font-bold">{v.market?.symbol ?? 'SOL'}</span>
        <span className="k-num text-[14px] font-semibold">{v.price != null ? px(v.price) : '…'}</span>
        {v.change != null && (
          <span className="k-num text-[12.5px] font-medium" style={{ color: tone(v.change) }}>
            {pct(v.change, { sign: true })}
          </span>
        )}
      </span>
      {/* The legend on its own line, clear of the price tags on the chart's right edge. */}
      <span className="flex items-center gap-3 px-4 mt-1">
        {yours.length > 0 && (
          <span className="k-small flex items-center gap-1.5">
            <i className="k-you" /> your marks
          </span>
        )}
        <span className="k-small flex items-center gap-1.5">
          <i className="k-its" /> its levels
        </span>
      </span>
      <span className="block h-[150px] mt-1">
        <Chart market={v.marketId} tf="1h" live={v.price} levels={yours} agent={lines} agentKey={lines.map(l => l.price.toFixed(4)).join(',')} className="h-full" />
      </span>
    </button>
  )
}

/** A desktop's middle: the market you are on, its levels, its read, and the way to trade it. */
function MarketCol() {
  const h = useHx()
  const { v } = h
  const lines = useMemo(() => agentLines(h.read), [h.read])
  const yours = useYourLines()
  return (
    <div className="flex flex-col min-h-[calc(100dvh-56px)]" data-desk-market>
      <div className="flex items-baseline gap-3 px-5 pt-3.5 pb-2">
        <span className="text-[15px] font-bold">{v.market?.symbol ?? 'SOL'}</span>
        <span className="k-num text-[15px] font-semibold">{v.price != null ? px(v.price) : '…'}</span>
        {v.change != null && (
          <span className="k-num text-[13px] font-medium" style={{ color: tone(v.change) }}>
            {pct(v.change, { sign: true })}
          </span>
        )}
        <span className="flex-1" />
        {yours.length > 0 && (
          <span className="k-small flex items-center gap-1.5">
            <i className="k-you" /> yours
          </span>
        )}
        <span className="k-small flex items-center gap-1.5">
          <i className="k-its" /> its levels · 1h
        </span>
      </div>
      <div className="flex-1 min-h-[320px] px-2">
        <Chart market={v.marketId} tf="1h" live={v.price} levels={yours} agent={lines} agentKey={lines.map(l => l.price.toFixed(4)).join(',')} className="h-full" />
      </div>
      <div style={{ borderTop: '1px solid var(--line)' }}>
        <Rec t="now" who="it">
          {h.readText || 'Reading the market.'}
        </Rec>
      </div>
      <div className="px-5 py-3.5 flex items-center gap-2.5">
        <button type="button" className="k-btn up flex-1 max-w-[200px]" onClick={() => h.go('desk', '#long')} data-desk-side="long">
          Long
        </button>
        <button type="button" className="k-btn down flex-1 max-w-[200px]" onClick={() => h.go('desk', '#short')} data-desk-side="short">
          Short
        </button>
        <p className="k-small flex-1 min-w-[150px] max-w-[260px] ml-auto text-right" data-desk-limits>
          A stop on every order. Your limits: {pct(v.real.mine.now.riskPct, { dp: v.real.mine.now.riskPct < 0.01 ? 1 : 0 })} a trade, {v.real.mine.now.maxLeverage}× at most.
        </p>
      </div>
    </div>
  )
}

function RecordSec({ d }: { d: D }) {
  const h = useHx()
  const away = d.since != null && d.after.length > 0
  const now = Date.now() / 1000
  const shown = d.lines.slice(0, 14)
  const isFresh = useFresh(shown.map(l => l.key))
  let last: string | null = null
  return (
    <div data-desk-record>
      {away ? (
        <Hd l={`Since you left · ${awayFor(now - d.since!)}`} r={d.took || d.skipped ? `it took ${d.took}, skipped ${d.skipped}` : undefined} />
      ) : (
        <Hd
          l="The record"
          r={
            <span className="inline-flex items-center gap-1.5">
              you <i className="k-you" /> <span className="ml-1.5">your agent</span> <i className="k-its" />
            </span>
          }
        />
      )}
      {shown.length === 0 ? (
        <div className="px-4 pb-4">
          <p className="text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
            {h.v.signedIn && !h.v.guest ? 'Your agent started practising when you connected. Its first practice trade lands here, and your first trade starts your side of the record.' : 'Nothing yet. Your first trade starts the record, and your agent writes beside it.'}
          </p>
          <button type="button" className="k-btn sm mt-3" onClick={() => h.go('desk')}>
            Open {h.v.market?.symbol ?? 'SOL'}
          </button>
        </div>
      ) : (
        <div role="list">
          {shown.map((l, i) => {
            const day = dayOf(l.at, now)
            const head = i > 0 && day !== last ? day : i === 0 && day ? day : null
            last = day
            // Lines from before you left sit under their own head, so "since you left" means since you left.
            const before = away && i > 0 && l.at < d.since! && shown[i - 1].at >= d.since!
            return (
              <div key={l.key}>
                {before ? <div className="k-day k-lab">{head ? `Before you left · ${head}` : 'Before you left'}</div> : head && <div className="k-day k-lab">{head}</div>}
                {l.who === 'it' && typeof l.text === 'string' && !l.acts && !l.why ? (
                  <ItsRow at={l.at} text={l.text} v={l.v} tone={l.tone} fresh={isFresh(l.key)} />
                ) : (
                  <Rec t={hm(l.at)} who={l.who} v={l.v} tone={l.tone} why={l.why} acts={l.acts} fresh={isFresh(l.key)}>
                    {l.text}
                  </Rec>
                )}
              </div>
            )
          })}
        </div>
      )}
      {d.lines.length > shown.length && (
        <button type="button" className="k-small px-4 py-3 underline underline-offset-2" onClick={() => h.go('agent', '#work')}>
          {d.lines.length - shown.length} older lines on the Agent page
        </button>
      )}
    </div>
  )
}

/** One of its lines in the record, short: what it did in a few words, the sentence one tap away. */
function ItsRow({ at, text, v, tone: tn, fresh }: { at: number; text: string; v?: ReactNode; tone?: string; fresh: boolean }) {
  const s = shortOf(text)
  return (
    <Open
      className={fresh ? 'fresh' : undefined}
      hClassName="gap-2.5"
      head={
        <>
          <span className="k-num text-[12px] w-[38px] shrink-0" style={{ color: 'var(--ink-3)' }}>
            {hm(at)}
          </span>
          <WhoMark who="it" />
          <span className="flex-1 min-w-0 truncate">{s.short}</span>
          {v != null && v !== '—' ? (
            <span className="k-num font-[660]" style={{ color: tn }}>
              {v}
            </span>
          ) : s.note ? (
            <span className="k-small whitespace-nowrap">{s.note}</span>
          ) : null}
        </>
      }
      words={text}
    />
  )
}
