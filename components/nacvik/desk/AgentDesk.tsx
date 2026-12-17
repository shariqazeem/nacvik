'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { post } from '@/lib/client/hooks'
import { compact, pct, px } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { times } from '@/lib/agent/held'
import { shortOf } from '@/lib/agent/stepshort'
import { useWide } from '@/components/venue/lib'
import { Ask } from '../Ask'
import { Chart, type AgentLine, type Level } from '../Chart'
import { useAgentNow, type AnyStep } from '../Desk'
import { setExampleVerdict, useJudge, type JudgeItem } from '../Judge'
import { useWouldYou } from '@/lib/client/agent'
import { ProposalCard, useCoaching, whyAfterSource } from '../Proposal'
import { sourceWords } from '@/lib/course/rules'
import type { CoachRule } from '@/lib/client/agent'
import { PublicSwitch } from '../PublicAgent'
import { cx, signed, tone } from '../bits'
import { exPairOf, exPractice, useHx } from '../state'
import { StateSec } from './AgentState'
import { PastSec } from './PastSec'
import { Cells, Hd, hm, Lab, Open, Rec, States, Ticks, useFresh, WhoMark } from './kit'
import { PairsSec } from './PairsSec'
import { StyleSec } from './StyleSec'
import { BASICS_WORDS } from '@/lib/agent/basics'
import { useStart } from '@/lib/client/start'
import { hasLessons, lessonsWords } from '@/lib/course/start'

/**
 * The Agent page (17 Dec, the clean round): a figure and a label for each thing, a shape for every count, and its
 * sentences one tap away. Top to bottom: what it is watching now, live on the chart with its levels; where it is
 * (Learning, Ready, Trading) with its checks as its ring; three figures; then four views (its rules, its practice,
 * past prices, its log); its limits; Ask it; Pass it on. An ask it has for you sits under its state, at #call.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

const EX_REAL = [
  { symbol: 'ETH', side: 'long', pnl: 1.2, how: 'its take profit' },
  { symbol: 'SOL', side: 'short', pnl: -0.7, how: 'its stop' },
  { symbol: 'SOL', side: 'long', pnl: 0.92, how: 'its take profit' },
] as const

type Cg = { rank: number | null; volume24hUsd: number | null; change7d: number | null }
type View = 'trades' | 'rules' | 'practice' | 'past' | 'log'
const VIEW_NAMES: Record<View, string> = { trades: 'Its trades', rules: 'Rules', practice: 'Practice', past: 'Past prices', log: 'Log' }

export function AgentDesk() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const j = useJudge()
  const c = useCoaching()
  const a = useAgentNow('all', h.proposal ? null : c.reply)
  const ex = h.example
  const stranger = !ex && !v.preview && (!v.signedIn || v.guest)
  const L = h.learned
  const inh = L?.inherited ?? null
  const trading = h.ready.state === 'trading'

  // ---- the four views: on a phone the log is one of them; on a desktop it has its own column ------------------
  const views: View[] = trading ? ['trades', 'rules', 'past', 'log'] : ['rules', 'practice', 'past', 'log']
  const shown = wide ? views.filter(x => x !== 'log') : views
  const [view, setView] = useState<View>(() => (trading ? 'trades' : 'rules'))
  const [edit, setEdit] = useState(0)
  const pick = shown.includes(view) ? view : shown[0]
  const goView = (x: View) => {
    setView(x)
    window.setTimeout(() => document.getElementById('views')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30)
  }

  // Arriving with #call (the Desk's "Judge it") or #work (its log): land on it once it has drawn, under the bar.
  useEffect(() => {
    const hash = window.location.hash
    if (hash !== '#call' && hash !== '#work') return
    if (hash === '#work' && !wide) setView('log')
    let n = 0
    let id = 0
    const land = () => {
      const ready = hash === '#work' ? document.getElementById('work') : document.querySelector('[data-judge], [data-proposal]')
      if (ready) return document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      if (++n < 24) id = window.setTimeout(land, 150)
    }
    id = window.setTimeout(land, 80)
    return () => window.clearTimeout(id)
  }, [wide])

  // ---- what waits for you: its ask, when it trades and asks you first ---------------------------------------
  const pr = h.proposal
  const call = pr ? (
    <section id="call" className="px-4 py-4" style={{ borderTop: '1px solid var(--line)', scrollMarginTop: 72 }} data-agent-call>
      <ProposalCard key={`${pr.account}:${pr.id}`} p={pr} c={c} />
    </section>
  ) : null

  // ---- three figures: its practice, its real trades, your trades -------------------------------------------
  // The example's real trades belong to the example that has been trading; one you just unlocked here has none yet.
  const real = ex ? (h.demo === 'auto' ? { trades: 3, wins: 2, pnl: 1.42 } : { trades: 0, wins: 0, pnl: 0 }) : (v.me?.agent.real ?? null)
  const prac = h.record?.agent ?? null
  const pracWins = ex ? (h.readiness?.practice.recent.wins ?? null) : (v.me?.agent.stats.wins ?? null)
  const yours = h.record?.you.trades ?? L?.trades ?? 0
  const youPnl = h.record?.you.pnl ?? L?.pnl ?? 0
  const youWins = L?.wins ?? null
  const cells = (
    <Cells
      items={[
        { key: 'practice', l: <><i className="k-its" /> practice</>, v: prac && prac.trades ? signed(prac.pnl) : 'none yet', tone: prac && prac.trades ? tone(prac.pnl) : 'var(--ink-3)', s: prac && prac.trades ? (pracWins != null ? `${pracWins} of ${prac.trades} won` : plural(prac.trades, 'trade')) : 'practice money' },
        { key: 'its', l: <><i className="k-its" /> real</>, v: real && real.trades ? signed(real.pnl) : trading ? 'none yet' : 'locked', tone: real && real.trades ? tone(real.pnl) : 'var(--ink-3)', s: real && real.trades ? `${real.wins} of ${real.trades} won` : trading ? 'real USDC' : 'you unlock it' },
        { key: 'you', l: <><i className="k-you" /> you</>, v: yours ? signed(youPnl) : 'none yet', tone: yours ? tone(youPnl) : 'var(--ink-3)', s: yours ? (youWins != null ? `${youWins} of ${yours} won` : plural(yours, 'trade')) : 'your trades' },
      ]}
    />
  )

  // ---- Rules: its strategy as written, one row a rule (where it came from opens from the row), your marks --------
  const kept = h.rules
  const start = useStart()
  const lessons = !ex && !start.skipped && hasLessons(start.answers)
  const keys = new Set(kept.map(r => r.key))
  const texts = new Set(kept.map(r => r.text.trim().toLowerCase()))
  const lines = (L?.strategy?.lines ?? []).filter(l => !keys.has(l.key) && !texts.has(l.text.trim().toLowerCase()))
  const count = lines.length + kept.length
  const theirs = inh?.keep === 'theirs'
  const need = Math.max(1, h.readiness?.need ?? L?.needed ?? 5)
  const [wholeHead, setWholeHead] = useState(false)
  const rules = (
    <div data-agent-rules>
      {L?.strategy?.headline && (
        <button type="button" className={cx('block w-full text-left px-4 pt-3.5 pb-2.5 text-[17px] leading-[22px] font-[640] max-w-[620px]', !wholeHead && 'line-clamp-2')} aria-expanded={wholeHead} onClick={() => setWholeHead(o => !o)} data-agent-strategy>
          {L.strategy.headline}
        </button>
      )}
      {theirs && <Hd l={`From ${inh!.name}’s trades`} />}
      {count ? (
        <div role="list" style={{ borderTop: L?.strategy?.headline ? '1px solid var(--line)' : undefined }}>
          {lines.map(l => (
            <Open
              key={l.key}
              data={`rule-${l.key}`}
              hClassName="min-h-[48px]"
              head={
                <>
                  <span className="flex-1 min-w-0 font-semibold">{l.text}</span>
                  {l.impact != null && (
                    <span className="k-num font-[640]" style={{ color: l.impact > 0 ? 'var(--up)' : 'var(--ink-3)' }}>
                      {signed(l.impact)}
                    </span>
                  )}
                </>
              }
              words={[l.from, l.why].filter(Boolean).join(' · ') || undefined}
            />
          ))}
          {kept.map(r => (
            <RuleItem key={r.key} r={r} fresh={c.fresh === r.key} onSet={h.setRule} />
          ))}
        </div>
      ) : (
        <div className="px-4 py-3 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--line)' }} data-agent-rules-none>
          <span className="text-[14px] font-semibold">{stranger ? 'After your first 5 trades' : `After ${plural(need, 'more trade')}`}</span>
          <Ticks n={5} on={Math.max(0, 5 - (stranger ? 5 : need))} />
        </div>
      )}
      {!stranger && <StyleSec />}
      {!stranger && !ex && L?.strategy && (
        <div className="px-4 py-3">
          <button type="button" className="k-btn sm line press" onClick={() => (setEdit(e => e + 1), goView('past'))} data-agent-edit-go>
            Edit its rules
          </button>
        </div>
      )}
    </div>
  )

  // ---- Practice: the count toward ready, then each practice trade; open ones are yours to answer --------------
  const pracRows = ex ? exItems(h.readiness?.practice.n ?? 0) : [...j.items].sort((x, y) => y.openedAt - x.openedAt).slice(0, 8)
  const toReady = h.readiness?.practice.toReady ?? 10
  const pracN = h.readiness?.practice.n ?? 0
  const practice = (
    <div data-agent-practice>
      <div className="px-4 pt-3.5 pb-3 flex items-center gap-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <span className="k-num text-[22px] leading-[26px] font-[660]">
          {Math.min(pracN, toReady)} of {toReady}
        </span>
        <Ticks n={toReady} on={pracN} />
      </div>
      <Open
        data="practice-words"
        head={<span className="flex-1 k-small">Practice money, live prices. It opens one when your strategy fits.</span>}
        words={
          L?.strategy
            ? 'On your pairs and the busiest ones. Each one lands here, open or closed, and you can say whether you’d take it.'
            : lessons
              ? `Until your trades write its strategy, it practises the one your lessons wrote, on the busiest pairs: ${lessonsWords(start.answers)}. It doesn’t count toward ready.`
              : `Until it has your strategy, it practises the basics on the busiest pairs: ${BASICS_WORDS}. They don’t count toward ready.`
        }
      />
      {pracRows.length > 0 && (
        <div role="list">
          {pracRows.map(i => (
            <PracticeRow key={i.key} i={i} />
          ))}
        </div>
      )}
      <PairsSec />
    </div>
  )

  // ---- Its real trades: each one it placed with real money, how it ended, and its replay ----------------------
  const realRows = ex ? [] : (v.me?.you.closed ?? []).filter(p => p.who === 'agent').sort((x, y) => (y.closed_at ?? 0) - (x.closed_at ?? 0)).slice(0, 8)
  // The example that has been trading shows the three real trades its figure counts (+$1.42, 2 won), labelled as the example.
  const exReal = ex && h.demo === 'auto' ? EX_REAL : []
  const ended = (why: string | null) => (why === 'stop' ? 'its stop' : why === 'target' ? 'its take profit' : why === 'liquidated' ? 'liquidated' : 'closed')
  const realList =
    realRows.length || exReal.length || trading ? (
      <div data-agent-real-trades>
        <Hd l="Its real trades" r={real && real.trades ? `${plural(real.trades, 'trade')} · ${signed(real.pnl)}` : 'real USDC'} />
        {exReal.length ? (
          <div role="list" data-agent-real-example>
            {exReal.map((t, k) => (
              <Rec key={k} t={null} who="it" v={signed(t.pnl)} tone={tone(t.pnl)} why={`3× · ${t.how}`}>
                {t.side === 'long' ? 'Long' : 'Short'} {t.symbol}
              </Rec>
            ))}
          </div>
        ) : realRows.length ? (
          <div role="list">
            {realRows.map(p => (
              <button key={p.id} type="button" className="press w-full text-left" onClick={() => h.setReplay({ kind: 'trade', id: p.id })} data-agent-real-trade={p.id}>
                <Rec t={p.closed_at ? hm(p.closed_at) : null} who="it" v={p.pnl != null ? signed(p.pnl) : undefined} tone={p.pnl != null ? tone(p.pnl) : undefined} why={`${p.leverage}× · ${p.stop != null ? `stop ${px(p.stop)}` : 'no stop'} · ${ended(p.reason)} · replay`}>
                  {p.side === 'long' ? 'Long' : 'Short'} {p.symbol}
                </Rec>
              </button>
            ))}
          </div>
        ) : (
          <p className="px-4 pb-3 k-small" data-agent-real-none>
            None yet.
          </p>
        )}
      </div>
    ) : null

  // ---- Log: one row a step, its short form and its figure; a tap opens the sentence it wrote ------------------
  const stepKey = (st: { at: number; text: string }) => `${st.at}-${st.text.slice(0, 32)}`
  const isFresh = useFresh(a.steps.slice(0, 16).map(stepKey))
  const log = (n: number) => (
    <div id="work" style={{ scrollMarginTop: 72 }} data-agent-work>
      {wide && <Hd l="Its log" r="reads, practice and skips" />}
      {a.steps.length ? (
        <div role="list">
          {a.steps.slice(0, n).map((st, k) => (
            <LogRow key={`${stepKey(st)}-${k}`} st={st} fresh={isFresh(stepKey(st))} />
          ))}
        </div>
      ) : (
        <p className="px-4 py-3 k-small">Each thing it reads, skips or trades lands here.</p>
      )}
    </div>
  )

  const viewBody = (x: View) =>
    x === 'trades' ? (
      <>
        {realList}
        {practice}
      </>
    ) : x === 'rules' ? (
      rules
    ) : x === 'practice' ? (
      <>
        {realList}
        {practice}
      </>
    ) : x === 'past' ? (
      <PastSec edit={edit} />
    ) : (
      log(24)
    )
  const viewsSec = stranger ? null : (
    <div data-agent-views={pick}>
      <div id="views" className="px-4 pt-3 pb-1" style={{ scrollMarginTop: 64 }}>
        <div className={cx('k-seg slide', shown.length > 3 && 'four')} style={{ '--n': shown.length, '--i': shown.indexOf(pick) } as CSSProperties} role="tablist" aria-label="Your agent">
          {shown.map(x => (
            <button key={x} type="button" role="tab" aria-selected={pick === x} aria-pressed={pick === x} onClick={() => setView(x)} data-view={x}>
              {VIEW_NAMES[x]}
            </button>
          ))}
        </div>
      </div>
      <div key={pick} className="k-viewin">
        {viewBody(pick)}
      </div>
    </div>
  )

  // ---- its limits, inside yours: four figures; what "inside yours" means opens from the link ------------------
  const lev = Math.min(v.real.limits.maxLeverage, v.real.mine.now.maxLeverage)
  const per = stranger || ex ? REAL_LIMITS.perTradeUsd : v.real.size.perTradeUsd
  // Its day stop as the server holds it: its own, or yours when yours is tighter on this account.
  const dayStop = ex ? Math.min(REAL_LIMITS.dailyLossUsd ?? 10, (h.balance || 25) * v.real.mine.now.dailyPct) : stranger ? (REAL_LIMITS.dailyLossUsd ?? 10) : v.real.today.agentStopUsd
  const waiting = !stranger && !ex ? (v.real.waiting ?? null) : null
  const [inside, setInside] = useState(false)
  const limitWords = [
    waiting ? `Its real trades keep ${waiting.kept.join(', ')} until its new rules (${waiting.changes.join(', ')}) hold up in practice: ${waiting.n} of ${waiting.need} trades, ${signed(waiting.pnl)}.` : '',
    !stranger && !ex && trading && v.real.size.words.next ? v.real.size.words.next : '',
    'With real money it trades only rules its practice has proved. A change joins its real trades after 5 practice trades at $0 or better. Your limits are on your account, and its own sit inside them.',
  ].filter(Boolean)
  const limits = (
    <div className={cx('k-open', inside && 'on')} style={{ borderTop: '1px solid var(--line)' }} data-agent-limits>
      <div className="px-4 pt-3 flex items-baseline justify-between gap-3">
        <Lab>Its limits</Lab>
        <button type="button" className="k-small underline underline-offset-2" aria-expanded={inside} onClick={() => setInside(o => !o)} data-agent-limits-inside>
          inside yours
        </button>
      </div>
      <div className="grid grid-cols-4 mt-1" style={{ borderBottom: inside ? undefined : '1px solid var(--line)' }}>
        {[
          { v: per != null ? `$${per}` : 'yours', s: 'a trade' },
          { v: `${lev}×`, s: 'at most' },
          { v: `−$${Number(dayStop.toFixed(2))}`, s: 'ends its day' },
          { v: 'Stop', s: 'every order' },
        ].map((x, i) => (
          <div key={i} className="py-2.5" style={{ paddingLeft: 16, boxShadow: i ? 'inset 1px 0 0 var(--line)' : undefined }}>
            <span className="block k-num text-[16px] font-[680]">{x.v}</span>
            <span className="k-small">{x.s}</span>
          </div>
        ))}
      </div>
      <div className="k-fold" inert={!inside}>
        <div>
          <div className="k-words" data-agent-waiting={waiting ? '1' : undefined}>
            {limitWords.join(' ')}{' '}
            {!stranger && !ex && (
              <Link href="/account" className="underline underline-offset-2">
                Your limits
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  // ---- pass it on, and its public page -------------------------------------------------------------------------
  const [publicOpen, setPublicOpen] = useState(false)
  const pub = v.me?.public ?? null
  const buttons = stranger ? (
    <div className="px-4 py-4 flex gap-2.5">
      <button type="button" className="k-btn flex-1" onClick={() => v.connect()} data-agent-connect>
        Connect a wallet
      </button>
      <Link href="/agent?demo=auto" className="k-btn line flex-1">
        See an example
      </Link>
    </div>
  ) : (
    <div className="px-4 py-4" data-agent-buttons>
      <div className="flex gap-2.5">
        <Link href={ex ? '/agent/pass?demo=auto' : '/agent/pass'} className="k-btn line flex-1" data-agent-pass>
          Pass it on
        </Link>
        {ex ? (
          <Link href="/agents" className="k-btn line flex-1">
            Public agents
          </Link>
        ) : pub?.on ? (
          <a href={`/r/${encodeURIComponent(pub.name)}`} className="k-btn line flex-1" data-agent-public>
            Public page
          </a>
        ) : (
          <button type="button" className="k-btn line flex-1" aria-expanded={publicOpen} onClick={() => setPublicOpen(o => !o)} data-agent-public>
            Public page
          </button>
        )}
      </div>
      {!ex && (publicOpen || pub?.on) && (
        <div className="mt-3" data-agent-public-switch>
          <PublicSwitch bare />
        </div>
      )}
    </div>
  )

  const ask = stranger ? null : (
    <div style={{ borderTop: '1px solid var(--line)' }} data-agent-ask>
      <Hd l="Ask it" r="answers from your record" />
      <div className="px-4 pb-4">
        <Ask bare />
      </div>
    </div>
  )

  // A visitor: what it does, as the three states and three figures, before anything is theirs.
  const visitor = stranger ? (
    <div className="px-4 pt-3.5 pb-3.5" style={{ borderBottom: '1px solid var(--line)' }} data-agent-visitor>
      <States state="learning" />
      <div className="grid grid-cols-3 mt-3 text-[13px] leading-[18px]">
        <span>
          <b className="block k-num text-[16px]">5 trades</b>
          <span style={{ color: 'var(--ink-3)' }}>it learns from yours</span>
        </span>
        <span>
          <b className="block k-num text-[16px]">10</b>
          <span style={{ color: 'var(--ink-3)' }}>practice trades</span>
        </span>
        <span>
          <b className="block text-[16px]">You</b>
          <span style={{ color: 'var(--ink-3)' }}>unlock it</span>
        </span>
      </div>
    </div>
  ) : null

  const state = stranger ? visitor : <StateSec full onPast={() => goView('past')} onEdit={() => (setEdit(e => e + 1), goView('past'))} />

  if (!wide)
    return (
      <div className="k-page" data-agent-desk>
        <NowStrip its={a.its} call={a.call} />
        {state}
        {call}
        {inh && <Inherited inh={inh} />}
        {!stranger && cells}
        {viewsSec}
        {limits}
        {ask}
        {buttons}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(320px, 27vw, 384px) minmax(0, 1fr) clamp(288px, 28vw, 400px)' }} data-agent-desk>
      <div className="k-stick">
        <NowStrip its={a.its} call={a.call} />
        {state}
        {inh && <Inherited inh={inh} />}
        {limits}
        {buttons}
      </div>
      <div>
        {call}
        {!stranger && cells}
        {viewsSec}
        {ask}
      </div>
      <div className="k-stick">{!stranger && log(24)}</div>
    </div>
  )
}

/**
 * What it is doing now, drawn: watching a market (its ring breathes), the price, the last hourly candles with its
 * levels tagged, and CoinGecko's wider read in one row. With a trade open on this market, the label says so and the
 * trade's entry and stop are on the chart.
 */
function NowStrip({ its, call }: { its: ReturnType<typeof useAgentNow>['its']; call: ReturnType<typeof useAgentNow>['call'] }) {
  const h = useHx()
  const { v } = h
  const sym = v.market?.symbol ?? 'SOL'
  const lines = useMemo<AgentLine[]>(() => {
    const r = h.read
    if (!r) return []
    return [r.resistance, r.support].filter((l): l is NonNullable<typeof l> => l != null).map(l => ({ price: l.price, label: `${l.was} ${times(l.touches)}`, at: l.at }))
  }, [h.read])
  const realHere = its && its.marketId === v.marketId ? its : null
  const pracHere = !realHere && call && call.market_id === v.marketId ? call : null
  const open = realHere ?? pracHere
  const levels: Level[] = open ? [{ price: open.entry, tone: 'entry', who: 'agent' }, ...(open.stop != null ? [{ price: open.stop, tone: 'stop' as const, who: 'agent' as const }] : [])] : []
  const label = realHere ? `In a trade · ${sym}` : pracHere ? `Practice trade open · ${sym}` : `Watching ${sym} · 1h`
  const cg = useQuery({ queryKey: ['hx-cg', sym], queryFn: async () => fetch(`/api/market/context?symbol=${sym}`).then(r => (r.ok ? (r.json() as Promise<{ context: Cg | null }>) : { context: null })).then(d => d.context).catch(() => null), staleTime: 120_000 })
  return (
    <div style={{ borderBottom: '1px solid var(--line)' }} data-agent-now={realHere ? 'real' : pracHere ? 'practice' : 'watching'}>
      <div className="flex items-center gap-2 px-4 pt-3">
        <i className="k-live" aria-hidden />
        <Lab style={{ color: 'var(--ink)' }}>{label}</Lab>
        <span className="ml-auto k-num text-[17px] font-bold">{v.price != null ? px(v.price) : '…'}</span>
      </div>
      <div className="h-[132px] mt-1" data-agent-reads>
        <Chart market={v.marketId} tf="1h" live={v.price} levels={levels} agent={lines} agentKey={lines.map(l => l.price.toFixed(4)).join(',')} className="h-full" />
      </div>
      <div className="flex items-center gap-1.5 px-4 pt-1 pb-3 k-small whitespace-nowrap overflow-hidden">
        {cg.data?.change7d != null && (
          <span className="k-num">
            <b className="font-[640]" style={{ color: tone(cg.data.change7d) }}>
              {pct(cg.data.change7d, { sign: true })}
            </b>{' '}
            this week
          </span>
        )}
        {cg.data && (cg.data.rank != null || cg.data.volume24hUsd != null) && (
          <span className="k-num">
            · {cg.data.rank != null ? `#${cg.data.rank}` : 'unranked'}
            {cg.data.volume24hUsd != null ? ` · ${compact(cg.data.volume24hUsd)} today` : ''}
          </span>
        )}
        <a href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer" className="ml-auto underline underline-offset-2" data-cg-credit>
          Data by CoinGecko API
        </a>
      </div>
    </div>
  )
}

/** One step of its log: when, its ring, a few words and its figure. A tap opens the sentence it wrote. */
function LogRow({ st, fresh }: { st: AnyStep; fresh: boolean }) {
  const s = shortOf(st.text)
  return (
    <Open
      className={fresh ? 'fresh' : undefined}
      data={`step-${st.job}`}
      hClassName="gap-2.5"
      head={
        <>
          <span className="k-num text-[12px] w-[38px] shrink-0" style={{ color: 'var(--ink-3)' }}>
            {hm(st.at)}
          </span>
          <WhoMark who="it" />
          <span className="flex-1 min-w-0 truncate" style={st.skipped ? { color: 'var(--ink-3)' } : undefined}>
            {s.short}
          </span>
          {st.money != null ? (
            <span className="k-num font-[660]" style={{ color: tone(st.money) }}>
              {signed(st.money)}
            </span>
          ) : s.note ? (
            <span className="k-small whitespace-nowrap">{s.note}</span>
          ) : null}
        </>
      }
      words={st.text}
    />
  )
}

/** The example's practice trades, the same ones its checks count: SOL at 3×, a stop 1.2% or 2% away, newest first. */
function exItems(n: number): JudgeItem[] {
  return exPractice(n)
    .slice(0, 8)
    .map((pnl, i) => ({
      key: `ex-practice-${n - i}`,
      positionId: null,
      symbol: exPairOf(i),
      side: i % 3 === 2 ? ('short' as const) : ('long' as const),
      margin: 25,
      leverage: 3,
      size: 75,
      entry: 100,
      stop: i % 2 ? 98.8 : 98,
      target: null,
      why: '',
      open: false,
      pnl,
      how: pnl > 0 ? ('target' as const) : ('stop' as const),
      openedAt: 0,
      replay: null,
      verdict: null,
      waiting: false,
      example: true,
      trade: null,
    }))
}

/**
 * One practice trade: what it was, how it stands or ended, and your answer. An open one asks "Would you take it?":
 * one tap, kept on the trade, and your agent reads it the next time it writes your strategy.
 */
export function PracticeRow({ i }: { i: JudgeItem }) {
  const wy = useWouldYou()
  const [mine, setMine] = useState<'yes' | 'no' | null>(null)
  const said = mine ?? i.verdict
  const stop = i.stop != null && i.entry > 0 ? Math.abs(i.entry - i.stop) / i.entry : null
  const sp = stop != null ? Math.round(stop * 1000) / 10 : null
  const what = `${i.side === 'long' ? 'Long' : 'Short'} ${i.symbol} · ${i.leverage}×${sp != null ? ` · stop ${sp % 1 === 0 ? sp.toFixed(0) : sp.toFixed(1)}%` : ''}`
  const answer = (w: boolean) => {
    setMine(w ? 'yes' : 'no')
    if (i.example) return setExampleVerdict(i.key, w ? 'yes' : 'no')
    if (i.positionId != null) wy.mutate({ positionId: i.positionId, would: w }, { onError: () => setMine(null) })
  }
  const how = i.open ? 'open now' : i.how === 'stop' ? 'its stop filled' : i.how === 'target' ? 'its target filled' : i.how === 'liquidated' ? 'liquidated' : 'closed'
  return (
    <div className="px-4 py-2.5 text-[14px]" style={{ borderBottom: '1px solid var(--line)' }} role="listitem" data-practice-row={i.open ? 'open' : 'closed'} data-said={said ?? 'none'}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
        <span className="min-w-0 truncate font-[560]">{what}</span>
        <span className="k-num font-semibold" style={{ color: tone(i.pnl) }}>
          {signed(i.pnl)}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3">
        <span className="k-small min-w-0 truncate">
          {how}
          {i.lessons ? ' · your lessons' : i.basics ? ' · the basics' : ''}
          {said ? ` · you’d ${said === 'yes' ? 'take it' : 'skip it'}` : ''}
        </span>
        {i.open && !said && (
          <span className="flex gap-1.5 shrink-0" data-practice-answer>
            <button type="button" className="k-btn sm" onClick={() => answer(true)}>
              I’d take it
            </button>
            <button type="button" className="k-btn sm q" onClick={() => answer(false)}>
              I wouldn’t
            </button>
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * A rule it keeps with you: the rule, how often you kept it, and its switch. Where it came from and what it made or
 * cost open from the row.
 */
function RuleItem({ r, fresh, onSet }: { r: CoachRule; fresh: boolean; onSet: (key: string, active: boolean) => void }) {
  const [on, setOn] = useState(false)
  const from = [r.source === 'trades' ? (r.from ?? '') : sourceWords(r), whyAfterSource(r.why)].filter(Boolean).join(' · ')
  const kept = r.kept && r.kept.of > 0 ? `kept ${r.kept.kept} of ${r.kept.of}` : null
  const words = from
  return (
    <div className={cx('k-open', on && 'on')} role="listitem" style={{ background: fresh ? 'var(--panel)' : undefined, transition: 'background .6s ease' }} data-rule={r.key} data-source={r.source}>
      <div className="flex items-center pr-4 min-h-[48px]">
        <button type="button" className="k-open-h flex-1 min-w-0 pr-2" aria-expanded={on} onClick={() => setOn(o => !o)} disabled={!words}>
          <span className="flex-1 min-w-0 font-semibold" style={{ opacity: r.active ? 1 : 0.55, textDecoration: r.active ? undefined : 'line-through' }}>
            {r.text}
          </span>
          {kept && <span className="k-small whitespace-nowrap">{kept}</span>}
          {words && <i className="k-chev" aria-hidden />}
        </button>
        {r.impact != null && (
          <span className="k-num text-[14px] font-[640] mr-2.5" style={{ color: r.impact > 0 ? 'var(--up)' : 'var(--ink-3)', opacity: r.active ? 1 : 0.55 }}>
            {signed(r.impact)}
          </span>
        )}
        {r.locked ? (
          <span className="k-small whitespace-nowrap">always</span>
        ) : (
          <button type="button" role="switch" aria-checked={r.active} aria-label={`${r.text} ${r.active ? 'On' : 'Off'}`} className="k-chip k-hit press" style={r.active ? { boxShadow: 'inset 0 0 0 1px var(--ink)', color: 'var(--ink)', fontWeight: 660 } : {}} onClick={() => onSet(r.key, !r.active)} data-rule-switch={r.key}>
            {r.active ? 'On' : 'Off'}
          </button>
        )}
      </div>
      {words && (
        <div className="k-fold" inert={!on}>
          <div>
            <div className="k-words">{words}</div>
          </div>
        </div>
      )}
    </div>
  )
}

type Inh = { name: string; at: number; trades: number; wins: number; pnl: number; keep: 'theirs' | 'mine'; since: number }

/** A skill passed on to you: whose record it is, whose strategy your agent trades by, and letting it go. */
function Inherited({ inh }: { inh: Inh }) {
  const qc = useQueryClient()
  const [sure, setSure] = useState(false)
  const set = useMutation({
    mutationFn: (b: { keep: 'theirs' | 'mine' } | { drop: true }) => post<{ inherited: Inh | null }>('/api/agent/inherited', b),
    onSuccess: () => {
      setSure(false)
      qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} data-agent-inherited={inh.keep}>
      <div className="px-4 pt-3 flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-semibold min-w-0 truncate">
          From {inh.name} · {plural(inh.trades, 'trade')} · <span style={{ color: tone(inh.pnl) }}>{signed(inh.pnl)}</span>
        </span>
        <span className="k-small whitespace-nowrap">as of {dateOf(inh.at)}</span>
      </div>
      <div className="px-4 pt-2.5 pb-3.5">
        <div className="flex gap-2" role="radiogroup" aria-label="Whose strategy it trades by">
          {(['theirs', 'mine'] as const).map(k => (
            <button key={k} type="button" role="radio" aria-checked={inh.keep === k} aria-pressed={inh.keep === k} className="k-chip k-hit press" disabled={set.isPending} onClick={() => inh.keep !== k && set.mutate({ keep: k })} data-keep={k}>
              {k === 'theirs' ? `${inh.name}’s` : 'Yours'}
            </button>
          ))}
          <span className="flex-1" />
          {!sure && (
            <button type="button" className="k-chip k-hit press" onClick={() => setSure(true)} data-inherit-drop>
              Let it go
            </button>
          )}
        </div>
        {sure && (
          <div className="mt-3 p-3 rounded-[6px]" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-inherit-sure>
            <p className="text-[14px] leading-[19px]">Let {inh.name}’s skill go? Its rules and lessons leave your agent, and this link can’t be used again. Your own trades and record stay.</p>
            <div className="flex gap-2.5 mt-2.5">
              <button type="button" className="k-btn sm line flex-1" onClick={() => setSure(false)}>
                Keep it
              </button>
              <button type="button" className="k-btn sm flex-1" disabled={set.isPending} onClick={() => set.mutate({ drop: true })}>
                Let it go
              </button>
            </div>
          </div>
        )}
        {set.error && (
          <p className="text-[13.5px] mt-2" style={{ color: 'var(--down)' }} role="alert">
            {set.error.message}
          </p>
        )}
      </div>
    </div>
  )
}
