'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { post } from '@/lib/client/hooks'
import { compact, pct, px } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { useWide } from '@/components/venue/lib'
import { useNow } from '@/components/kit'
import { Ask } from '../Ask'
import { useAgentNow } from '../Desk'
import { setExampleVerdict, useJudge, type JudgeItem } from '../Judge'
import { useWouldYou } from '@/lib/client/agent'
import { ProposalCard, useCoaching, whyAfterSource } from '../Proposal'
import { sourceWords } from '@/lib/course/rules'
import type { CoachRule } from '@/lib/client/agent'
import { PublicSwitch } from '../PublicAgent'
import { signed, tone } from '../bits'
import { exPairOf, exPractice, useHx } from '../state'
import { StateSec } from './AgentState'
import { PastSec } from './PastSec'
import { Cells, Hd, hm, Lab, Mark, Rec, RuleRow, useFresh } from './kit'
import { PairsSec } from './PairsSec'
import { StyleSec } from './StyleSec'
import { BASICS_WORDS } from '@/lib/agent/basics'
import { useStart } from '@/lib/client/start'
import { hasLessons, lessonsWords } from '@/lib/course/start'

/**
 * The Agent page, as the desk draws it: what your agent is (the plate), where it is (Learning, Ready, Trading, with
 * its checks and Unlock or Take it back), what it learned from you (its rules, with the dollars behind them), its
 * practice (with practice money, each open one yours to answer), its work, and its limits. An ask sits under its
 * state, at #call.
 */

const DAY = 86_400
const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type Cg = { rank: number | null; volume24hUsd: number | null; change7d: number | null }

export function AgentDesk() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const now = useNow()
  const j = useJudge()
  const c = useCoaching()
  const a = useAgentNow('all', h.proposal ? null : c.reply)
  // A step's own words and time name it, so a new one slides in at the top and the rest keep their rows.
  const stepKey = (st: { at: number; text: string }) => `${st.at}-${st.text.slice(0, 32)}`
  const isFresh = useFresh(a.steps.slice(0, 16).map(stepKey))
  const ex = h.example
  const stranger = !ex && !v.preview && (!v.signedIn || v.guest)
  const L = h.learned
  const inh = L?.inherited ?? null

  // Arriving with #call (the Desk's "Judge it") or #work: land on it once it has drawn, under the bar.
  useEffect(() => {
    const hash = window.location.hash
    if (hash !== '#call' && hash !== '#work') return
    let n = 0
    let id = 0
    const land = () => {
      const ready = hash === '#work' ? document.getElementById('work') : document.querySelector('[data-judge], [data-proposal]')
      if (ready) return document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      if (++n < 24) id = window.setTimeout(land, 150)
    }
    id = window.setTimeout(land, 80)
    return () => window.clearTimeout(id)
  }, [])

  // ---- the plate ------------------------------------------------------------------------------------------
  const yours = h.record?.you.trades ?? L?.trades ?? 0
  const firstTrade = ex ? now - 11 * DAY : (v.me?.you.closed ?? []).reduce<number | null>((m, p) => (p.opened_at != null && (m == null || p.opened_at < m) ? p.opened_at : m), null)
  const markets = (L?.strategy?.markets ?? []).map(m => m.symbol)
  const trades = L?.strategy ? `${h.ready.mode} · ${markets.length ? markets.join(', ') : 'SOL'}` : 'Learning from your trades and marks'
  const sub = stranger ? 'It learns from your first trade.' : inh ? `${trades} · from ${inh.name}’s agent` : trades
  const plate = (
    <div className="k-plate" data-agent-plate>
      <div className="hdr">
        <Mark size={17} />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold leading-tight">Your agent</span>
          <span className="k-small">{sub}</span>
        </span>
      </div>
      <div>
        <Lab>Learned from</Lab>
        <span className="v k-num">{inh ? `${inh.name}’s ${plural(inh.trades, 'trade')}, as of ${dateOf(inh.at)}` : stranger ? 'your trades' : yours ? plural(yours, 'trade') : 'no trades yet'}</span>
      </div>
      <div className="since">
        <Lab>Since</Lab>
        <span className="v k-num">{inh ? dateOf(inh.since) : firstTrade != null ? dateOf(firstTrade) : 'your first trade'}</span>
      </div>
    </div>
  )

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
  const youPnl = h.record?.you.pnl ?? L?.pnl ?? 0
  const youWins = L?.wins ?? null
  const cells = (
    <Cells
      items={[
        { key: 'practice', l: <><i className="k-its" /> practice</>, v: prac && prac.trades ? signed(prac.pnl) : 'none yet', tone: prac && prac.trades ? tone(prac.pnl) : 'var(--ink-3)', s: prac && prac.trades ? `${plural(prac.trades, 'trade')}${pracWins != null ? ` · ${pracWins} won` : ''}` : 'practice money' },
        { key: 'its', l: <><i className="k-its" /> real</>, v: real && real.trades ? signed(real.pnl) : 'none yet', tone: real && real.trades ? tone(real.pnl) : 'var(--ink-3)', s: real && real.trades ? `${real.trades} · ${real.wins} won` : 'once unlocked' },
        { key: 'you', l: <><i className="k-you" /> you</>, v: yours ? signed(youPnl) : 'none yet', tone: yours ? tone(youPnl) : 'var(--ink-3)', s: yours ? `${yours}${youWins != null ? ` · ${youWins} won` : ''}` : 'your trades' },
      ]}
    />
  )

  // ---- what it trades by: its rules, with the dollars behind them, and the rules you made -------------------
  // One list: its strategy's lines, then the rules it keeps with you (each with its switch), never the same rule twice.
  const kept = h.rules
  // Start here (lib/course/start.ts): once you've answered enough, its practice before your trades is your lessons'.
  const start = useStart()
  const lessons = !ex && !start.skipped && hasLessons(start.answers)
  const keys = new Set(kept.map(r => r.key))
  const texts = new Set(kept.map(r => r.text.trim().toLowerCase()))
  const lines = (L?.strategy?.lines ?? []).filter(l => !keys.has(l.key) && !texts.has(l.text.trim().toLowerCase()))
  const count = lines.length + kept.length
  const allTrades = kept.every(r => r.source === 'trades')
  const theirs = inh?.keep === 'theirs'
  const need = Math.max(1, h.readiness?.need ?? L?.needed ?? 5)
  const rules = (
    <div data-agent-rules>
      <Hd l={theirs ? `What it learned from ${inh!.name}` : 'What it learned from you'} r={count ? (theirs ? `${count} · from ${inh!.name}’s trades` : allTrades ? `${count} · from your trades` : String(count)) : undefined} />
      {L?.strategy?.headline && (
        <p className="px-4 pb-2.5 text-[16px] leading-[22px] font-[560] max-w-[620px]" data-agent-strategy>
          {L.strategy.headline}
        </p>
      )}
      {count ? (
        <div role="list">
          {lines.map(l => (
            <RuleRow key={l.key} r={l.text} f={[l.from, l.why].filter(Boolean).join(' · ') || undefined} v={l.impact != null ? signed(l.impact) : undefined} tone={l.impact == null ? undefined : l.impact > 0 ? 'var(--up)' : 'var(--ink-3)'} />
          ))}
          {kept.map(r => (
            <RuleLine key={r.key} r={r} fresh={c.fresh === r.key} onSet={h.setRule} />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-3 k-small" data-agent-rules-none>
          {stranger ? 'It writes them from your trades and the marks you draw, after your first five trades.' : `It writes them from your trades and the marks you draw, after ${plural(need, 'more trade')}.`}
        </p>
      )}
    </div>
  )

  // ---- its limits, inside yours ---------------------------------------------------------------------------------
  const lev = Math.min(v.real.limits.maxLeverage, v.real.mine.now.maxLeverage)
  const per = stranger || ex ? REAL_LIMITS.perTradeUsd : v.real.size.perTradeUsd
  // Its day stop as the server holds it: its own, or yours when yours is tighter on this account.
  // The example's: the same rule on its own balance, as its ready card says.
  const dayStop = ex
    ? Math.min(REAL_LIMITS.dailyLossUsd ?? 10, h.balance * v.real.mine.now.dailyPct)
    : stranger
      ? (REAL_LIMITS.dailyLossUsd ?? 10)
      : v.real.today.agentStopUsd
  const waiting = !stranger && !ex ? (v.real.waiting ?? null) : null
  const limits = (
    <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }} data-agent-limits>
      <Lab>Its limits, inside yours</Lab>
      <p className="k-num text-[14px] font-semibold mt-1">
        {per != null ? `up to $${per} a trade` : 'Your size'} · {lev}× · −${Number(dayStop.toFixed(2))} ends its day · a stop on every order
      </p>
      {!stranger && !ex && h.ready.state === 'trading' && v.real.size.words.next && <p className="k-small mt-1">{v.real.size.words.next}</p>}
      {waiting && (
        <p className="text-[13.5px] leading-[18px] mt-2" style={{ color: 'var(--ink-2)' }} data-agent-waiting>
          Its real trades keep {waiting.kept.join(', ')} until its new rules ({waiting.changes.join(', ')}) hold up in practice: {waiting.n} of {waiting.need} trades, {signed(waiting.pnl)}.
        </p>
      )}
      {!stranger && !ex && h.ready.state !== 'trading' && <p className="k-small mt-1">With real money it trades only rules its practice has proved. A change joins its real trades after 5 practice trades at $0 or better.</p>}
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

  // ---- its real trades: each one it placed with real money, how it ended, and its replay ------------------------
  const realRows = ex ? [] : (v.me?.you.closed ?? []).filter(p => p.who === 'agent').sort((x, y) => (y.closed_at ?? 0) - (x.closed_at ?? 0)).slice(0, 8)
  const ended = (why: string | null) => (why === 'stop' ? 'its stop' : why === 'target' ? 'its take profit' : why === 'liquidated' ? 'liquidated' : 'closed')
  const realList =
    realRows.length || h.ready.state === 'trading' ? (
      <div data-agent-real-trades>
        <Hd l="Its real trades" r={real && real.trades ? `${plural(real.trades, 'trade')} · ${signed(real.pnl)}` : 'real USDC'} />
        {realRows.length ? (
          <div role="list">
            {realRows.map(p => (
              <button key={p.id} type="button" className="press w-full text-left" onClick={() => h.setReplay({ kind: 'trade', id: p.id })} data-agent-real-trade={p.id}>
                <Rec t={p.closed_at ? hm(p.closed_at) : null} who="it" v={p.pnl != null ? signed(p.pnl) : undefined} tone={p.pnl != null ? tone(p.pnl) : undefined} why={`${p.leverage}× · ${p.stop != null ? `stop ${px(p.stop)}` : 'no stop'} · ended at ${ended(p.reason)} · replay`}>
                  {p.side === 'long' ? 'Long' : 'Short'} {p.symbol}
                </Rec>
              </button>
            ))}
          </div>
        ) : (
          <p className="px-4 pb-3 k-small" data-agent-real-none>
            None yet. Each one lands here with its replay.
          </p>
        )}
      </div>
    ) : null

  // ---- its practice: with practice money on live prices; each open one is yours to answer ---------------------
  const pracRows = ex ? exItems(h.readiness?.practice.n ?? 0) : [...j.items].sort((x, y) => y.openedAt - x.openedAt).slice(0, 8)
  const practice = (
    <div data-agent-practice>
      <Hd l="Its practice" r={prac && prac.trades ? `practice money · ${plural(prac.trades, 'trade')}` : 'practice money, live prices'} />
      {pracRows.length ? (
        <div role="list">
          {pracRows.map(i => (
            <PracticeRow key={i.key} i={i} />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-3 k-small" data-agent-practice-none>
          {L?.strategy
            ? 'It opens a practice trade when your strategy fits the market, on your pairs and the busiest ones. Each one lands here, open or closed.'
            : lessons
              ? `Until your trades write its strategy, it practises the one your lessons wrote, on the busiest pairs: ${lessonsWords(start.answers)}. It doesn’t count toward ready. Each one lands here.`
              : `Until it has your strategy, it practises the basics on the busiest pairs: ${BASICS_WORDS}. They don’t count toward ready. Each one lands here.`}
        </p>
      )}
      <PairsSec />
    </div>
  )

  // ---- its work: what it read, noticed, skipped and traded, with times -----------------------------------------
  const work = (n: number) => (
    <div id="work" style={{ scrollMarginTop: 72 }} data-agent-work>
      <Hd l="Its work" r="reads, practice and skips" />
      {a.steps.length ? (
        a.steps.slice(0, n).map((st, k) => (
          <Rec key={`${stepKey(st)}-${k}`} t={hm(st.at)} who="it" v={st.money != null ? signed(st.money) : undefined} tone={st.money != null ? tone(st.money) : undefined} fresh={isFresh(stepKey(st))}>
            <span style={st.skipped ? { color: 'var(--ink-3)' } : undefined}>{st.text}</span>
          </Rec>
        ))
      ) : (
        <p className="px-4 pb-3 k-small">Each thing it reads, notices, skips or trades lands here with its time.</p>
      )}
    </div>
  )

  // ---- what it reads: the market, with CoinGecko's wider read -----------------------------------------------------
  const sym = v.market?.symbol ?? 'SOL'
  const cg = useQuery({ queryKey: ['hx-cg', sym], queryFn: async () => fetch(`/api/market/context?symbol=${sym}`).then(r2 => (r2.ok ? (r2.json() as Promise<{ context: Cg | null }>) : { context: null })).then(d => d.context).catch(() => null), staleTime: 120_000 })
  const reads = (
    <div data-agent-reads>
      <Hd l="What it reads" r={v.price != null ? `${sym} ${px(v.price)}` : sym} />
      <Cells
        items={[
          { key: 'below', l: 'Below', v: h.read?.support ? px(h.read.support.price) : 'no level yet', tone: 'var(--agent-ink)', s: h.read?.support ? `${h.read.support.was} ${plural(h.read.support.touches, 'time')}` : undefined },
          { key: 'above', l: 'Above', v: h.read?.resistance ? px(h.read.resistance.price) : 'no level yet', tone: 'var(--agent-ink)', s: h.read?.resistance ? `${h.read.resistance.was} ${plural(h.read.resistance.touches, 'time')}` : undefined },
          { key: 'week', l: 'This week', v: cg.data?.change7d != null ? pct(cg.data.change7d, { sign: true }) : cg.isPending ? '…' : 'not listed', tone: cg.data?.change7d != null ? tone(cg.data.change7d) : undefined, s: cg.data ? `${cg.data.rank != null ? `#${cg.data.rank}` : 'unranked'}${cg.data.volume24hUsd != null ? ` · ${compact(cg.data.volume24hUsd)} today` : ''}` : undefined },
        ]}
      />
      <p className="px-4 py-2.5 k-small">
        Its levels come from live 1-hour candles.{' '}
        <a href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer" className="underline underline-offset-2" data-cg-credit>
          Data by CoinGecko API
        </a>
      </p>
    </div>
  )

  const ask = stranger ? null : (
    <div data-agent-ask>
      <Hd l="Ask your agent" r="answers from your record" />
      <div className="px-4 pb-4">
        <Ask bare />
      </div>
    </div>
  )

  if (!wide)
    return (
      <div className="k-page" data-agent-desk>
        <div className="px-4 pt-3 pb-3">{plate}</div>
        {!stranger && (
          <div style={{ borderTop: '1px solid var(--line)' }}>
            <StateSec full />
          </div>
        )}
        {call}
        {inh && <Inherited inh={inh} />}
        {!stranger && cells}
        {rules}
        {!stranger && <StyleSec />}
        {!stranger && <PastSec />}
        {!stranger && realList}
        {!stranger && practice}
        {limits}
        {buttons}
        {!stranger && work(6)}
        {reads}
        {ask}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(320px, 27vw, 384px) minmax(0, 1fr) clamp(288px, 28vw, 400px)' }} data-agent-desk>
      <div className="k-stick">
        <div className="p-4">{plate}</div>
        {!stranger && (
          <div style={{ borderTop: '1px solid var(--line)' }}>
            <StateSec full />
          </div>
        )}
        {inh && <Inherited inh={inh} />}
        {limits}
        {buttons}
      </div>
      <div>
        {call}
        {!stranger && cells}
        {rules}
        {!stranger && <StyleSec />}
        {!stranger && <PastSec />}
        {!stranger && realList}
        {!stranger && practice}
        {reads}
        {ask}
      </div>
      <div className="k-stick">{work(16)}</div>
    </div>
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

/** A rule it keeps with you: where it came from, what it made or cost, and its switch. */
function RuleLine({ r, fresh, onSet }: { r: CoachRule; fresh: boolean; onSet: (key: string, active: boolean) => void }) {
  // Where each rule came from: the trades behind it, the lesson's trade, or you.
  const f = [r.source === 'trades' ? (r.from ?? '') : sourceWords(r), whyAfterSource(r.why), r.kept && r.kept.of > 0 ? `you kept it ${r.kept.kept} of ${r.kept.of}` : ''].filter(Boolean).join(' · ')
  return (
    <div className="k-rule" role="listitem" style={{ background: fresh ? 'var(--panel)' : undefined, transition: 'background .6s ease' }} data-rule={r.key} data-source={r.source}>
      <span className="min-w-0" style={{ opacity: r.active ? 1 : 0.55 }}>
        <span className="r" style={{ textDecoration: r.active ? undefined : 'line-through' }}>
          {r.text}
        </span>
        {f && <span className="f">{f}</span>}
      </span>
      <span className="v flex items-start gap-2.5">
        {r.impact != null && <span style={{ color: r.impact > 0 ? 'var(--up)' : 'var(--ink-3)', opacity: r.active ? 1 : 0.55 }}>{signed(r.impact)}</span>}
        {r.locked ? (
          <span className="k-small whitespace-nowrap leading-[19px]">always on</span>
        ) : (
          <button type="button" role="switch" aria-checked={r.active} aria-label={`${r.text} ${r.active ? 'On' : 'Off'}`} className="k-chip k-hit press" style={{ marginTop: -5, ...(r.active ? { boxShadow: 'inset 0 0 0 1px var(--ink)', color: 'var(--ink)', fontWeight: 660 } : {}) }} onClick={() => onSet(r.key, !r.active)} data-rule-switch={r.key}>
            {r.active ? 'On' : 'Off'}
          </button>
        )}
      </span>
    </div>
  )
}

type Inh = { name: string; at: number; trades: number; wins: number; pnl: number; keep: 'theirs' | 'mine'; since: number }

/** A skill passed on to you: whose strategy your agent trades by, and letting it go. */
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
      <Hd l="Passed on to you" r={`as of ${dateOf(inh.at)}`} />
      <p className="px-4 text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
        {inh.name}’s {plural(inh.trades, 'trade')}, {inh.wins} won, {signed(inh.pnl)}. It trades by{' '}
        <b style={{ color: 'var(--ink)' }}>{inh.keep === 'theirs' ? `${inh.name}’s strategy` : 'your own strategy'}</b>, and becomes ready again on your account, from its practice here.
      </p>
      <div className="px-4 pt-3 pb-4">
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
