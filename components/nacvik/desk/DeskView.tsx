'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useSteps } from '@/lib/client/agent'
import { pct, px, usd } from '@/lib/client/format'
import { BASICS, BASIC_NAME, COURSE_N, numbered } from '@/lib/course/debrief'
import { nextStep } from '@/lib/agent/next'
import { MODE_LINES } from '@/lib/agent/ready'
import type { AgentRead } from '@/components/venue/lib'
import { useWide } from '@/components/venue/lib'
import { useNow } from '@/components/kit'
import { Chart, type AgentLine, type Level } from '../Chart'
import { lineAt, useMarks } from '@/lib/client/marks'
import { HoldButton, signed, tone } from '../bits'
import { useJudge } from '../Judge'
import { ProposalCard, useCoaching } from '../Proposal'
import { useLastVisit } from '../Since'
import { useHx } from '../state'
import { pnlNow } from '../trade/Cards'
import { awayFor, Cells, dayOf, Hd, hm, Lab, PosRow, Rec, RuleRow, Spark, Switch, useFresh, type StepN, type Who } from './kit'

/**
 * The Desk: home for your own account. Your money at the top, what your agent may do under it, then the one
 * next thing, your open trades, and the record of what each of you did. On a desktop the same parts stand in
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

const SECOND_HALF = [
  'Your strategy is written at 5.',
  'No money. Your verdicts count toward its next step.',
  'Nothing opens without your yes.',
  'Inside its limits and yours.',
] as const

export function DeskView() {
  const h = useHx()
  const wide = useWide()
  const d = useDesk()
  const left = (
    <>
      <Account d={d} />
      <SwitchSec />
      {h.proposal && <AskSec />}
      {d.next && <NextStrip d={d} />}
      {d.open.length > 0 && <OpenSec d={d} />}
      {d.itsDay && <DayCells d={d} />}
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
  const { v } = h
  const now = useNow()
  const r = h.ready
  const j = useJudge()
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
    s: [`in ${px(p.entry)}`, p.stop != null ? `stop ${px(p.stop)}` : 'no stop', p.target != null ? `target ${px(p.target)}` : null].filter(Boolean).join(' · '),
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
    closed: ex ? Math.max(closed.length, r.you) : closed.length,
    open: mine ? { symbol: mine.symbol, side: mine.side, pnl: pnlNow(v, mine) } : null,
    ask: h.proposal ? { symbol: h.proposal.symbol, side: h.proposal.side } : null,
    its: its ? { symbol: its.symbol, side: its.side, pnl: pnlNow(v, its) } : null,
    judge: j.waiting.length,
    step: r.step,
    calls: r.calls,
    yes: r.yes,
  })
  // The strip carries a next step only when nothing else on the desk already says it.
  const next = ['lesson', 'fund', 'coming', 'judge', 'calls'].includes(n.key) && !(n.key === 'calls' && r.step >= 1 && !h.example) ? n : null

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
  for (const c of r.step === 1 ? j.waiting.slice(0, 2) : [])
    lines.push({
      key: `j${c.key}`,
      at: c.openedAt,
      who: 'it',
      text: `My call: ${c.side} ${c.symbol} from ${px(c.entry)}${c.stop != null ? `, stop ${px(c.stop)}` : ''}. No money on it.`,
      why: 'Would you have taken it? Judge it before you see how it went.',
      acts: (
        <button type="button" className="k-btn sm" onClick={() => h.go('agent', '#call')}>
          Judge it
        </button>
      ),
    })
  lines.sort((a, b) => b.at - a.at)
  const after = since != null ? lines.filter(l => l.at >= since && l.who === 'it') : []
  const took = steps.filter(s => since != null && s.at >= since && s.job === 'place').length
  const skipped = steps.filter(s => since != null && s.at >= since && s.skipped).length

  // ---- its day ----
  const dayStart = new Date(new Date(now * 1000).setHours(0, 0, 0, 0)).getTime() / 1000
  const itsToday = steps.filter(s => s.at >= dayStart && s.money != null).reduce((a, s) => a + (s.money ?? 0), 0)
  const placedToday = steps.filter(s => s.at >= dayStart && s.job === 'place').length
  const strat = h.learned?.strategy ?? null
  const dayStop = h.balance * (v.real.mine.now.dailyPct ?? 0.05)
  const itsDay = r.step >= 2 ? { pnl: itsToday, stop: dayStop, placed: placedToday, most: strat?.maxPerDay ?? 3, reading: (strat?.markets ?? []).map(m => m.symbol) } : null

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

/** What it may do, and the one thing that moves it: earned stops ask, taking it back is one tap. */
export function SwitchSec({ full = false }: { full?: boolean }) {
  const h = useHx()
  const r = h.ready
  const [say, setSay] = useState<string | null>(null)
  const [arm, setArm] = useState(false)
  const pick = (s: StepN) => {
    setArm(false)
    if (s === r.step) return setSay(null)
    if (s < r.step) {
      if (r.step >= 2 && s <= 1) return (h.setSeat('you'), setSay(null))
      return setSay(r.step === 1 && s === 0 ? 'It moved to Shadow mode by itself when it wrote your strategy. Its calls carry no money.' : null)
    }
    if (s === 1) return setSay(h.lockedFor('together') && !h.learned?.strategy ? `It moves to Shadow mode by itself once it writes your strategy, after ${Math.max(1, 5 - r.you)} more of your trades.` : 'It is already making calls.')
    const why = h.lockedFor(s === 2 ? 'together' : 'agent')
    if (why) return setSay(why)
    if (s === 2) return (h.setSeat('together'), setSay(null))
    setSay(null)
    setArm(true)
  }
  const [a, b] = MODE_LINES[r.step]
  const count = r.step === 0 ? `${r.you} of 5 trades` : r.step === 1 ? `${r.calls} of 5 calls` : null
  return (
    <div className="k-sec" data-desk-switch>
      <Switch step={r.step} onPick={pick} full={full} />
      <div className="mt-2.5 flex items-start justify-between gap-3">
        <p className="text-[14px] leading-[19px] min-w-0">
          <b>
            {a} {b}
          </b>{' '}
          <span style={{ color: 'var(--ink-3)' }}>{SECOND_HALF[r.step]}</span>
        </p>
        {count ? (
          <span className="k-small k-num whitespace-nowrap shrink-0">{count}</span>
        ) : (
          <button type="button" className="k-btn sm line shrink-0" onClick={() => (h.setSeat('you'), setSay(null), setArm(false))} data-takeback>
            Take it back
          </button>
        )}
      </div>
      {say && (
        <p className="mt-2 text-[13px] leading-[18px]" style={{ color: 'var(--ink-2)' }} role="status">
          {say}
        </p>
      )}
      {arm && (
        <div className="mt-3" data-arm-auto>
          <p className="text-[13px] leading-[18px]" style={{ color: 'var(--ink-2)' }}>
            It trades inside your limits: {pct(h.v.real.mine.now.riskPct, { dp: 0 })} of the account a trade at its stop, {h.v.real.mine.now.maxLeverage}× at most, and the day stops at −{pct(h.v.real.mine.now.dailyPct, { dp: 0 })}. One tap takes it back.
          </p>
          <div className="mt-2.5 flex gap-2">
            <HoldButton label="Hold to let it trade on its own" onDone={() => (h.setSeat('agent'), setArm(false))} className="k-btn flex-1" />
            <button type="button" className="k-btn q" onClick={() => setArm(false)}>
              Not now
            </button>
          </div>
        </div>
      )}
    </div>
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
  const act = () => {
    if (n.to === 'deposit') return v.open('deposit')
    if (n.to === 'connect') return v.connect()
    if (n.key === 'judge') return h.go('agent', '#call')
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

function DayCells({ d }: { d: D }) {
  const x = d.itsDay!
  const reading = x.reading.length ? x.reading[0] : 'SOL'
  return (
    <Cells
      items={[
        { l: 'Its day', v: signed(x.pnl), tone: tone(x.pnl), s: `of a −${usd(x.stop)} stop` },
        { l: 'Its trades', v: `${x.placed} of ${x.most}`, s: 'a day, at most' },
        { l: 'Reading', v: reading, s: x.reading.length > 1 ? `and ${x.reading.length - 1} more` : 'on the hour' },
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
      {h.learned?.strategy?.headline && (
        <p className="px-4 pb-2.5 text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
          {h.learned.strategy.headline}
        </p>
      )}
      <div role="list">
        {lines.slice(0, 3).map(l => (
          // A rule's money is what your record says: made by keeping it (green), or lost when it was broken (grey,
          // with the reason under it), so a good rule never reads as a losing one.
          <RuleRow key={l.key} r={l.text} f={l.why} v={l.impact != null ? signed(l.impact) : undefined} tone={l.impact == null ? undefined : l.impact > 0 ? 'var(--up)' : 'var(--ink-3)'} />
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
        <span className="flex-1" />
        {yours.length > 0 && (
          <span className="k-small flex items-center gap-1.5">
            <i className="k-you" /> yours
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
            Nothing yet. Your first trade starts the record, and your agent writes beside it.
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
                <Rec t={hm(l.at)} who={l.who} v={l.v} tone={l.tone} why={l.why} acts={l.acts} fresh={isFresh(l.key)}>
                  {l.text}
                </Rec>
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
