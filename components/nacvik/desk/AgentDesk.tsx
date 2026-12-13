'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { post } from '@/lib/client/hooks'
import { compact, pct, px } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { useWide } from '@/components/venue/lib'
import { useNow } from '@/components/kit'
import { Ask } from '../Ask'
import { useAgentNow } from '../Desk'
import { JudgeCard, useJudge, type JudgeItem } from '../Judge'
import { ProposalCard, useCoaching, whyAfterSource } from '../Proposal'
import { sourceWords } from '@/lib/course/rules'
import type { CoachRule } from '@/lib/client/agent'
import { PublicSwitch } from '../PublicAgent'
import { signed, tone } from '../bits'
import { useHx } from '../state'
import { SwitchSec } from './DeskView'
import { Cells, Hd, hm, Lab, Mark, Rec, RuleRow, useFresh, type StepN } from './kit'

/**
 * The Agent page, as the desk draws it: what your agent is (the plate), what it may do (the switch), what it has
 * done (three figures, and on a desktop its steps, its calls and its work) and what it trades by (its rules with
 * the dollars behind them, and its limits). A waiting call or ask sits under the switch, at #call.
 */

const DAY = 86_400
const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const STEP_NAME = ['Watching', 'Shadow mode', 'Supervised', 'On its own'] as const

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
  const step = h.step as StepN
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
  const trades = L?.strategy ? `Trades ${markets.length ? markets.join(', ') : 'SOL'}` : 'Learning from your trades'
  const sub = stranger ? 'It starts with your first trade.' : inh ? `${trades} · from ${inh.name}’s agent` : trades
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

  // ---- what waits for you: an ask, or a call to judge --------------------------------------------------------
  const pr = h.proposal
  const waitingCall = step === 1 && j.shown ? j.shown : null
  const call =
    pr || waitingCall ? (
      <section id="call" className="px-4 py-4" style={{ borderTop: '1px solid var(--line)', scrollMarginTop: 72 }} data-agent-call>
        {pr ? <ProposalCard key={`${pr.account}:${pr.id}`} p={pr} c={c} /> : <JudgeCard key={waitingCall!.key} item={waitingCall!} rest={j.rest.length} onNext={j.next} onAnswer={() => j.hold(waitingCall!.key)} onDone={() => h.go('today')} />}
      </section>
    ) : null

  // ---- three figures: its real trades, its calls you judged, your trades -----------------------------------
  const real = ex ? { trades: 3, wins: 2, pnl: 1.42 } : (v.me?.agent.real ?? null)
  const judged = j.items.filter(i => i.verdict != null)
  const said = judged.filter(i => i.verdict === 'yes').length
  const youPnl = h.record?.you.pnl ?? L?.pnl ?? 0
  const youWins = L?.wins ?? null
  const cells = (
    <Cells
      items={[
        { key: 'its', l: <><i className="k-its" /> trades</>, v: real && real.trades ? signed(real.pnl) : 'none yet', tone: real && real.trades ? tone(real.pnl) : 'var(--ink-3)', s: real && real.trades ? `${real.trades} · ${real.wins} won` : 'real money' },
        { key: 'calls', l: <><i className="k-its" /> calls</>, v: judged.length ? `${said} of ${judged.length}` : String(h.record?.agent.trades ?? 0), s: judged.length ? 'you said yes' : 'no money' },
        { key: 'you', l: <><i className="k-you" /> you</>, v: yours ? signed(youPnl) : 'none yet', tone: yours ? tone(youPnl) : 'var(--ink-3)', s: yours ? `${yours}${youWins != null ? ` · ${youWins} won` : ''}` : 'your trades' },
      ]}
    />
  )

  // ---- what it trades by: its rules, with the dollars behind them, and the rules you made -------------------
  // One list: its strategy's lines, then the rules it keeps with you (each with its switch), never the same rule twice.
  const kept = h.rules
  const keys = new Set(kept.map(r => r.key))
  const texts = new Set(kept.map(r => r.text.trim().toLowerCase()))
  const lines = (L?.strategy?.lines ?? []).filter(l => !keys.has(l.key) && !texts.has(l.text.trim().toLowerCase()))
  const count = lines.length + kept.length
  const allTrades = kept.every(r => r.source === 'trades')
  const theirs = inh?.keep === 'theirs'
  const need = Math.max(1, h.gates?.need ?? L?.needed ?? 5)
  const rules = (
    <div data-agent-rules>
      <Hd l="The rules it trades by" r={count ? (theirs ? `${count} · from ${inh!.name}’s trades` : allTrades ? `${count} · from your trades` : String(count)) : undefined} />
      {L?.strategy?.headline && (
        <p className="px-4 pb-2.5 text-[16px] leading-[22px] font-[560] max-w-[620px]" data-agent-strategy>
          {L.strategy.headline}
        </p>
      )}
      {count ? (
        <div role="list">
          {lines.map(l => (
            <RuleRow key={l.key} r={l.text} f={l.why} v={l.impact != null ? signed(l.impact) : undefined} tone={l.impact == null ? undefined : l.impact > 0 ? 'var(--up)' : 'var(--ink-3)'} />
          ))}
          {kept.map(r => (
            <RuleLine key={r.key} r={r} fresh={c.fresh === r.key} onSet={h.setRule} />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-3 k-small" data-agent-rules-none>
          {stranger ? 'It writes them from your trades, after your first five.' : `It writes them from your trades, after ${plural(need, 'more trade')}.`}
        </p>
      )}
    </div>
  )

  // ---- its limits, inside yours ---------------------------------------------------------------------------------
  const lev = Math.min(v.real.limits.maxLeverage, v.real.mine.now.maxLeverage)
  const per = stranger || ex ? REAL_LIMITS.perTradeUsd : v.real.size.perTradeUsd
  const dayStop = stranger || ex ? REAL_LIMITS.dailyLossUsd : (v.real.size.dayStopUsd ?? REAL_LIMITS.dailyLossUsd)
  const limits = (
    <div className="px-4 py-3" style={{ borderTop: '1px solid var(--line)' }} data-agent-limits>
      <Lab>Its limits, inside yours</Lab>
      <p className="k-num text-[14px] font-semibold mt-1">
        {per != null ? `$${per} a trade` : 'Your size'} · {lev}× · −${dayStop} ends its day · a stop on every order
      </p>
      {!stranger && !ex && v.real.size.words.next && <p className="k-small mt-1">{v.real.size.words.next}</p>}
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

  // ---- how it got here (desktop): each step, and what earned it -------------------------------------------------
  const ready = v.me?.events?.find(e => e.kind === 'agent_ready')?.at ?? null
  const r = h.ready
  const steps: { n: StepN; at: number | null; earned: string }[] = [
    { n: 0, at: inh ? inh.since : firstTrade, earned: inh ? `it took ${inh.name}’s skill, as of ${dateOf(inh.at)}` : step > 0 ? 'you made 5 trades; it wrote your strategy' : `you trade; it watches · ${r.you} of 5 trades` },
    { n: 1, at: step >= 1 ? (ex ? now - 8 * DAY : ready) : null, earned: step > 1 ? 'it made 5 calls; you judged each before its result' : step === 1 ? `it calls with no money; you judge · ${r.calls} of 5 calls` : 'it calls with no money; you judge each one' },
    { n: 2, at: null, earned: step > 2 ? 'it asked before each trade; you said yes 3 times' : step === 2 ? `it asks before each trade · ${r.yes} of 3 yeses` : 'it asks before each real trade' },
    { n: 3, at: null, earned: step === 3 ? 'you let it trade on its own' : 'it trades on its own, inside its limits and yours' },
  ]
  const path = (
    <div data-agent-path>
      <Hd l="How it got here" />
      {steps.map(s => {
        const done = s.n < step
        const on = s.n === step
        return (
          <div key={s.n} className="grid grid-cols-[56px_minmax(0,1fr)] gap-2 px-4 py-2.5 text-[13.5px] leading-[19px]" style={{ borderBottom: '1px solid var(--line)', color: done || on ? 'var(--ink)' : 'var(--ink-3)' }} data-agent-step={done ? 'done' : on ? 'on' : 'not-yet'}>
            <span className="k-num" style={{ color: 'var(--ink-3)' }}>
              {s.at != null && (done || on) ? dateOf(s.at) : on ? 'now' : done ? 'done' : 'next'}
            </span>
            <span>
              <b className="font-semibold">{STEP_NAME[s.n]}</b> <span style={{ color: 'var(--ink-3)' }}>· {s.earned}</span>
            </span>
          </div>
        )
      })}
    </div>
  )

  // ---- its calls, judged before you saw the result (desktop) ---------------------------------------------------
  // The ones you judged, and while it is in Shadow mode, the ones waiting for you.
  const callRows = j.items.filter(i => i.verdict != null || (step === 1 && i.waiting)).slice(0, 8)
  const calls = callRows.length ? (
    <div data-agent-calls>
      <Hd l="Its calls, judged blind" r="no money" />
      {callRows.map((i, k) => (
        <CallRow key={i.key} i={i} n={callRows.length - k} above={Boolean(call) && i.key === waitingCall?.key} onJudge={() => (j.hold(i.key), document.getElementById('call')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))} />
      ))}
    </div>
  ) : null

  // ---- its work: what it read, noticed, skipped and traded, with times -----------------------------------------
  const work = (n: number) => (
    <div id="work" style={{ scrollMarginTop: 72 }} data-agent-work>
      <Hd l="Its work" r="trades, calls and skips" />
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
            <SwitchSec />
          </div>
        )}
        {call}
        {inh && <Inherited inh={inh} />}
        {!stranger && cells}
        {rules}
        {limits}
        {buttons}
        {!stranger && calls}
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
            <SwitchSec />
          </div>
        )}
        {inh && <Inherited inh={inh} />}
        {!stranger && path}
        {limits}
        {buttons}
      </div>
      <div>
        {call}
        {!stranger && cells}
        {rules}
        {!stranger && calls}
        {reads}
        {ask}
      </div>
      <div className="k-stick">{work(16)}</div>
    </div>
  )
}

/** One call in the record: what it was, what you said, and what it did, once you've said it. */
function CallRow({ i, n, above, onJudge }: { i: JudgeItem; n: number; above: boolean; onJudge: () => void }) {
  const stop = i.stop != null && i.entry > 0 ? Math.abs(i.entry - i.stop) / i.entry : null
  const sp = stop != null ? Math.round(stop * 1000) / 10 : null
  const what = `Call ${n} · ${i.side} ${i.symbol}${sp != null ? ` · stop ${sp % 1 === 0 ? sp.toFixed(0) : sp.toFixed(1)}%` : ''}`
  let right: ReactNode
  if (i.waiting && i.verdict == null && above) right = <span className="k-small">in the card</span>
  else if (i.waiting && i.verdict == null)
    right = (
      <button type="button" className="k-btn sm" onClick={onJudge} data-call-judge>
        Judge it
      </button>
    )
  else
    right = (
      <span className="k-num font-semibold" style={{ color: i.open ? 'var(--ink-3)' : tone(i.pnl) }}>
        {i.open ? 'open' : signed(i.pnl)}
      </span>
    )
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-2.5 text-[14px]" style={{ borderBottom: '1px solid var(--line)' }} data-call-row={i.verdict ?? 'none'}>
      <span className="min-w-0 truncate">{what}</span>
      <span className="k-small whitespace-nowrap">{i.verdict === 'yes' ? 'You said yes' : i.verdict === 'no' ? 'You said no' : i.waiting ? 'waiting for you' : 'before judging'}</span>
      <span className="text-right min-w-[64px]">{right}</span>
    </div>
  )
}

/** A rule it keeps with you: where it came from, what it made or cost, and its switch. */
function RuleLine({ r, fresh, onSet }: { r: CoachRule; fresh: boolean; onSet: (key: string, active: boolean) => void }) {
  // The header says they come from your trades; a rule says where it came from only when it was a correction or a lesson.
  const f = [r.source === 'trades' ? '' : sourceWords(r), whyAfterSource(r.why), r.kept && r.kept.of > 0 ? `you kept it ${r.kept.kept} of ${r.kept.of}` : ''].filter(Boolean).join(' · ')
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
        <b style={{ color: 'var(--ink)' }}>{inh.keep === 'theirs' ? `${inh.name}’s strategy` : 'your own strategy'}</b>, and earns each step again with you.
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
