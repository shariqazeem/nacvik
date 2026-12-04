'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { compact, pct, px, usd } from '@/lib/client/format'
import { reach } from '@/lib/client/hooks'
import { useWide, type AgentLevel } from '@/components/venue/lib'
import { Chart } from './Chart'
import { PublicSwitch } from './PublicAgent'
import { AskHold, Paused, useAgentNow, useAskOffer } from './Desk'
import { Beside } from './PassView'
import { Costs } from './PictureArea'
import { ProposalCard, Rules, useCoaching } from './Proposal'
import { clock, cx, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { useHx } from './state'
import { StepsLine, TakeBack } from './Frame'
import type { Skill } from '@/lib/agent/skills'

/**
 * Your agent at work. What it says now, the six skills it has learned from your trades, your trades beside
 * its calls, and the eight jobs of a trade on one line: a finished job is one line of evidence with its
 * time, the live one is open with its numbers, a job ahead says what would start it, and a job still in
 * your hands says what would hand it over. Under that: what it asks, the Playbook it trades by, today's
 * log, and a place to ask it anything.
 */

type Cg = { rank: number | null; marketCapUsd: number | null; volume24hUsd: number | null; change7d: number | null }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`

function Cell({ k, children, color }: { k: string; children?: ReactNode; color?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
        {k}
      </div>
      <div className="num sent text-[19px] lg:text-[21px] mt-0.5 leading-tight" style={{ color }}>
        {children ?? <span className="skel block h-[19px] lg:h-[21px] w-[72%] my-[2px]" />}
      </div>
    </div>
  )
}
/** A level's price, and under it what price did there: held, turned down, or turned. */
const LevelValue = ({ l }: { l: AgentLevel }) => (
  <>
    {px(l.price)}
    <span className="block mt-0.5 text-[12.5px] font-medium tracking-normal" style={{ color: 'var(--ink-2)' }} data-level-was>
      {l.was} {l.touches}×
    </span>
  </>
)
const Plain = ({ children }: { children: ReactNode }) => (
  <p className="text-[15px] leading-snug" style={{ color: 'var(--ink-2)' }}>
    {children}
  </p>
)

export function AgentPanel({ onClose }: { onClose: () => void }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const c = useCoaching()
  const a = useAgentNow('all', h.proposal ? null : c.reply)
  const sym = v.market?.symbol ?? 'SOL'
  const cg = useQuery({ queryKey: ['hx-cg', sym], queryFn: async () => fetch(`/api/market/context?symbol=${sym}`).then(r => (r.ok ? (r.json() as Promise<{ context: Cg | null }>) : { context: null })).then(d => d.context).catch(() => null), staleTime: 120_000 })
  const g = h.gates
  const pr = h.proposal
  const offer = useAskOffer()
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)

  // ---- 1. where it is, in one sentence, and the one thing you can do about it -----------------------
  const need = Math.max(1, g?.need ?? h.learned?.needed ?? 5)
  const callsLeft = g ? Math.max(0, g.callsToAsk - g.calls) : 5
  const yesLeft = g ? Math.max(0, g.approvedToAuto - g.approved) : 3
  const big =
    h.step === 3
      ? 'It trades on its own, inside your limits. One tap takes it back.'
      : h.step === 2
        ? yesLeft > 0
          ? `It asks before every real trade. ${yesLeft} more ${yesLeft === 1 ? 'yes' : 'yeses'}, then it can trade on its own.`
          : 'It has earned trading on its own, inside your limits.'
        : h.step === 1
          ? callsLeft > 0
            ? `${callsLeft === 1 ? 'One more call' : `${callsLeft} more calls`}, then it can ask you before each real trade.`
            : 'It has earned asking you first. Nothing is placed until you say yes.'
          : stranger
            ? 'Connect your wallet and it reads your trading history first. Then it learns from every trade you make.'
            : `${need} more of your trades, then it writes your strategy.`
  const explain =
    h.step === 1 && callsLeft > 0
      ? 'A call is a trade with no money, on live prices, sized like its real trade would be.'
      : h.step === 0
        ? 'It reads the chart with you and notices what you do. Every trade you close teaches it.'
        : h.step === 2
          ? 'It brings you the trade with its worst case in dollars. You say yes, no, or coach it.'
          : 'At most $25 a trade, 3×, −$10 a day, or your own limits where they’re tighter.'
  const head = (
    <header data-agent-head>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2.5 text-[22px] lg:text-[26px] strong" style={{ color: 'var(--agent)' }}>
          <Ring size={wide ? 24 : 21} live /> Your agent {h.example && <Ex />}
        </span>
        <button type="button" onClick={onClose} className="press h-10 px-3 -mr-3 text-[15px] font-medium" style={{ color: 'var(--ink-2)' }} data-sheet-close>
          Close
        </button>
      </div>
      <StepsLine className="mt-5" />
      <h1 className="sent text-[21px] lg:text-[24px] leading-[1.22] mt-6 [text-wrap:balance]" data-agent-big>
        {big}
      </h1>
      <p className="text-[14px] leading-snug mt-1.5" style={{ color: 'var(--ink-2)' }}>
        {explain}
      </p>
      {offer && (
        <div className="mt-4">
          <AskHold />
        </div>
      )}
      {h.step === 2 && g?.canAuto && (
        <button type="button" onClick={() => h.go('pass')} className="press mt-4 w-full h-[52px] rounded-[16px] text-[16px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-to-pass>
          Let it trade on its own
        </button>
      )}
      {h.seat !== 'you' && (
        <div className="mt-4">
          <TakeBack big />
        </div>
      )}
    </header>
  )

  // ---- 2. what it says now -----------------------------------------------------------------------------
  const now = (
    <section className="rounded-[20px] p-4 lg:p-5" style={{ background: 'var(--panel)' }} data-agent-now>
      <div className="flex items-center justify-between gap-3 text-[13px] font-medium" style={{ color: 'var(--agent-ink)' }}>
        <span className="flex items-center gap-2">
          <Ring size={11} live /> <span style={{ color: 'var(--agent)' }}>Now</span> · {a.state}
        </span>
        {a.left != null && <span className="num whitespace-nowrap">{a.left > 0 ? `Next look in ${mmss(a.left)}` : 'Looking now'}</span>}
      </div>
      {pr ? (
        <div className="mt-3">
          <ProposalCard key={`${pr.account}:${pr.id}`} p={pr} c={c} />
        </div>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={a.text} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="mt-2 min-h-[48px]" data-agent-sentence>
            {a.waiting || !a.text ? (
              <span className="grid gap-2 py-1">
                <span className="skel block h-[14px] w-[90%]" />
                <span className="skel block h-[14px] w-[58%]" />
              </span>
            ) : (
              <Voice size={wide ? 19 : 18}>{a.text}</Voice>
            )}
          </motion.div>
        </AnimatePresence>
      )}
      <Paused className="mt-2" />
    </section>
  )

  // ---- 3. your trades beside its calls, and its real trades on your account ------------------------
  const has = h.record && (h.record.you.trades > 0 || h.record.agent.trades > 0)
  const itsReal = h.example ? { trades: 3, wins: 2, pnl: 1.42 } : (v.me?.agent.real ?? null)
  const record = (
    <section data-record>
      <h2 className="sent text-[20px] lg:text-[22px] leading-none flex items-center gap-3">
        Your trades beside its calls {h.example && <Ex />}
      </h2>
      {has ? (
        <div className="mt-3">
          <Beside r={h.record!} height={wide ? 140 : 104} names={['You', 'Calls']} />
        </div>
      ) : (
        <div className="mt-3 grid gap-2">
          <div className="flex items-center gap-3 text-[14.5px]" style={{ color: 'var(--ink-2)' }}>
            <Dot size={9} /> Your line starts with your first closed trade.
          </div>
          <div className="flex items-center gap-3 text-[14.5px]" style={{ color: 'var(--ink-2)' }}>
            <Ring size={11} /> Its line starts with its first call: a trade with no money, on live prices.
          </div>
        </div>
      )}
      <p className="text-[12.5px] mt-2 leading-snug" style={{ color: 'var(--ink-3)' }}>
        {itsReal && itsReal.trades > 0 ? (
          <span className="num">
            Its real trades on your account: <b className="font-semibold" style={{ color: tone(itsReal.pnl) }}>{signed(itsReal.pnl)}</b> in {itsReal.trades}, {itsReal.wins} up.
          </span>
        ) : (
          'Calls carry no money. Each is the size its real trade would be on your account, so the two lines compare.'
        )}
      </p>
    </section>
  )

  // ---- 4. its strategy ---------------------------------------------------------------------------------
  const strategy = (
    <section data-playbook>
      <h2 className="sent text-[20px] lg:text-[22px] leading-none flex items-center gap-3">
        Its strategy {h.example && <Ex />}
      </h2>
      {h.learned?.strategy?.headline && (
        <Voice size={17} className="mt-3">
          {h.learned.strategy.headline}
        </Voice>
      )}
      <h3 className="text-[13px] font-medium mt-4" style={{ color: 'var(--ink-3)' }}>
        What costs you
      </h3>
      <Costs list={h.learned?.mistakes ?? []} need={h.learned ? h.learned.needed : 5} />
      <h3 className="text-[13px] font-medium mt-6 mb-1 flex items-center justify-between gap-3" style={{ color: 'var(--ink-3)' }}>
        <span>The rules it trades by</span>
        {h.rules.length > 0 && (
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1.5">
              <Dot size={7} /> from you
            </span>
            <span className="flex items-center gap-1.5">
              <Ring size={9} /> from your trades
            </span>
          </span>
        )}
      </h3>
      <Rules rules={h.rules} fresh={c.fresh} onSet={h.setRule} />
    </section>
  )

  // ---- 5. the market it reads, with CoinGecko's wider read --------------------------------------------
  const market = (
    <section data-reads>
      <h2 className="sent text-[20px] lg:text-[22px] leading-none">The chart it reads</h2>
      <div className="grid grid-cols-3 gap-3 mt-3">
        <Cell k={`${sym} now`}>{v.price != null ? px(v.price) : undefined}</Cell>
        <Cell k="Below" color="var(--agent-ink)">
          {!h.read ? undefined : h.read.support ? <LevelValue l={h.read.support} /> : 'no level yet'}
        </Cell>
        <Cell k="Above" color="var(--agent-ink)">
          {!h.read ? undefined : h.read.resistance ? <LevelValue l={h.read.resistance} /> : 'no level yet'}
        </Cell>
      </div>
      <Chart market={v.marketId} tf="1h" live={v.price} quiet agent={[h.read?.resistance, h.read?.support].filter(Boolean).map(l => ({ price: l!.price, label: '', at: l!.at }))} agentKey="agentview" className="h-[124px] lg:h-[150px] mt-3" />
      {cg.data || cg.isPending ? (
        <div className="grid grid-cols-3 gap-3 mt-3" data-context>
          <Cell k="CoinGecko rank">{cg.data ? (cg.data.rank != null ? `#${cg.data.rank}` : 'unranked') : undefined}</Cell>
          <Cell k="Traded today">{cg.data ? (cg.data.volume24hUsd != null ? compact(cg.data.volume24hUsd) : 'not listed') : undefined}</Cell>
          <Cell k="This week" color={cg.data?.change7d != null ? tone(cg.data.change7d) : undefined}>
            {cg.data ? (cg.data.change7d != null ? pct(cg.data.change7d, { sign: true }) : 'not listed') : undefined}
          </Cell>
        </div>
      ) : (
        <p className="text-[14px] mt-3" style={{ color: 'var(--ink-2)' }} data-context="none">
          CoinGecko has no wider-market read for {sym} right now. It trades on the chart alone.
        </p>
      )}
      <p className="text-[12.5px] mt-2.5" style={{ color: 'var(--ink-3)' }}>
        Live 1-hour candles. Wider market:{' '}
        <a href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer" className="underline underline-offset-[3px]" data-cg-credit>
          data provided by CoinGecko
        </a>
        .
      </p>
    </section>
  )

  // ---- 6. today's log ------------------------------------------------------------------------------------
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  const today = a.steps.filter(x => x.at * 1000 >= day.getTime())
  const shown = today.length ? today : a.steps.slice(0, 6)
  const log = (
    <section data-log>
      <h2 className="sent text-[20px] lg:text-[22px] leading-none flex items-center gap-3">
        {today.length || !a.steps.length ? 'Today' : 'Its last steps'} {h.example && <Ex />}
      </h2>
      <div className="mt-3">
        {shown.length ? (
          shown.map((st, i) => (
            <div key={`${st.at}-${i}`} className="flex gap-3 py-2.5 text-[15px] leading-snug" style={{ borderTop: '1px solid var(--line)' }} data-log-row={st.skipped ? 'skip' : st.job}>
              <span className="num w-11 shrink-0 font-medium" style={{ color: 'var(--ink-3)' }}>
                {clock(st.at)}
              </span>
              <span className="flex-1 min-w-0" style={{ color: st.skipped ? 'var(--ink-3)' : 'var(--ink-2)' }}>
                {st.text}
              </span>
              {st.money != null && (
                <span className="num font-semibold whitespace-nowrap" style={{ color: tone(st.money) }}>
                  {signed(st.money)}
                </span>
              )}
            </div>
          ))
        ) : (
          <Plain>Nothing yet today. Each thing it reads, notices, skips or trades lands here with its time.</Plain>
        )}
      </div>
    </section>
  )

  const line = <span aria-hidden className="block h-px" style={{ background: 'var(--line)' }} />
  return (
    <div className="px-5 lg:px-7 pt-3 lg:pt-6 pb-[max(28px,env(safe-area-inset-bottom))] grid grid-cols-[minmax(0,1fr)] gap-6" data-agent-view>
      {head}
      {now}
      <Six />
      {line}
      {record}
      {line}
      {strategy}
      {line}
      {log}
      {line}
      <section data-ask-panel>
        <Ask />
      </section>
      {!h.example && (
        <>
          {line}
          <PublicSwitch />
        </>
      )}
      {line}
      {market}
    </div>
  )
}

/** What Claude writes, without the marks it writes it in. */
const tidy = (t: string) =>
  t
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '· ')
    .replace(/\*(\S[^*\n]*)\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')

/** Ask your agent: real Claude, answering from your own record, streamed as it writes. */
function Ask() {
  const { v } = useHx()
  // It answers from your record, so it needs your wallet (an old practice session has no record now).
  const on = v.signedIn && !v.guest
  const [q, setQ] = useState('')
  const [a, setA] = useState('')
  const [asked, setAsked] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ctrl = useRef<AbortController | null>(null)
  const ask = async (text: string) => {
    const t = text.trim()
    if (!t || busy) return
    setErr(null)
    setBusy(true)
    setAsked(t)
    setA('')
    setQ('')
    const c = new AbortController()
    ctrl.current = c
    try {
      const r = await reach('/api/agent/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: t, history: [] }), signal: c.signal })
      if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Your agent didn’t answer. Try again.')
      const reader = r.body.getReader()
      const dec = new TextDecoder()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const chunk = dec.decode(value, { stream: true })
        setA(x => x + chunk)
      }
    } catch (e) {
      // A TypeError here is the connection dropping mid-answer: plain words, not the browser's.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErr(e instanceof TypeError ? 'The connection dropped while your agent was answering. Ask again.' : e instanceof Error ? e.message : 'Your agent didn’t answer. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section data-ask>
      <h2 className="sent text-[22px] lg:text-[24px] leading-none">Ask your agent</h2>
      {asked && (
        <div className="mt-4">
          <p className="text-[15.5px] font-semibold flex items-center gap-2.5">
            <Dot size={9} /> {asked}
          </p>
          <div className="mt-2.5 flex gap-2.5">
            <Ring size={12} className="mt-[6px] shrink-0" live={busy} />
            <div className="voice text-[18px] leading-[1.36] flex-1 min-w-0 grid gap-2.5" style={{ color: 'var(--agent-ink)' }} data-answer>
              {a ? (
                tidy(a)
                  .split(/\n\n+/)
                  .map((para, i) => (
                    <p key={i} className="whitespace-pre-wrap">
                      {para}
                    </p>
                  ))
              ) : busy ? (
                <span className="grid gap-2 py-1">
                  <span className="skel block h-[13px] w-[88%]" />
                  <span className="skel block h-[13px] w-[52%]" />
                </span>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {!asked && (
        <div className="flex gap-2 flex-wrap mt-4">
          {['What’s my biggest mistake?', 'Is my agent ready to trade for me?'].map(st => (
            <button key={st} data-starter onClick={() => ask(st)} disabled={!on} className="press h-10 px-3.5 rounded-full text-[14px] font-medium disabled:opacity-40" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
              {st}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-2 mt-3"
        onSubmit={e => {
          e.preventDefault()
          void ask(q)
        }}
      >
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={on ? 'Why do I keep losing after a loss?' : 'Connect your wallet, then ask'} maxLength={400} aria-label="Your question" className="flex-1 min-w-0 h-12 rounded-[14px] px-4 text-[15px] outline-none bg-transparent" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)', color: 'var(--ink)' }} />
        <button type="submit" disabled={!on || !q.trim() || busy} className="press h-12 px-5 rounded-[14px] text-[15px] font-semibold disabled:opacity-40" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          Ask
        </button>
      </form>
      {err && (
        <p className="text-[13.5px] mt-2" style={{ color: 'var(--down)' }} role="alert">
          {err}
        </p>
      )}
      <p className="text-[12.5px] mt-2" style={{ color: 'var(--ink-3)' }}>
        Your agent runs on Claude. It answers from your record: {v.me?.you.stats.trades ?? 0} closed {(v.me?.you.stats.trades ?? 0) === 1 ? 'trade' : 'trades'}
        {(v.real.account?.equity ?? 0) > 0 ? `, ${usd(v.real.account?.equity ?? 0)} in your account` : ''}.
      </p>
    </section>
  )
}

// ---- the six skills: what it has learned from your trades, each one checkable ---------------------

const EX_SKILLS: Skill[] = [
  { key: 'markets', name: 'Markets', state: 'learned', line: 'It trades SOL and ETH. It leaves DOGE alone: −$7.10 there.', n: 14, need: 0, bars: [{ label: 'SOL', pnl: 4.18, n: 8, wins: 4 }, { label: 'ETH', pnl: -3.9, n: 3, wins: 1 }, { label: 'DOGE', pnl: -7.1, n: 3, wins: 1 }] },
  { key: 'direction', name: 'Direction', state: 'learned', line: 'Long or short, only with the 1-hour trend. Against the trend you lost $9.80.', n: 14, need: 0, bars: [{ label: 'Longs', pnl: 1.3, n: 9, wins: 5 }, { label: 'Shorts', pnl: -8.12, n: 5, wins: 1 }, { label: 'With the trend', pnl: 2.98, n: 8, wins: 5 }, { label: 'Against it', pnl: -9.8, n: 6, wins: 1 }] },
  { key: 'entries', name: 'Entries', state: 'learned', line: 'It waits for price to come back to a level, like your winning entries. Your chases cost $8.40.', n: 14, need: 0, bars: [{ label: 'At a level', pnl: 11.4, n: 6, wins: 5 }, { label: 'Chasing a run', pnl: -8.4, n: 5, wins: 0 }, { label: 'Neither', pnl: -9.82, n: 3, wins: 1 }] },
  { key: 'size', name: 'Size', state: 'learned', line: 'Your trades put about 1.8% of the account at risk at the stop. It trades at 3×, the leverage that worked for you, inside its limits.', n: 14, need: 0, bars: [{ label: '1–3×', pnl: 2.1, n: 9, wins: 5 }, { label: '4–7×', pnl: -5.02, n: 4, wins: 1 }, { label: '8× and up', pnl: -3.9, n: 1, wins: 0 }] },
  { key: 'exits', name: 'Exits', state: 'learned', line: 'Stop 1.6% away, take profit 3.2% away.', n: 14, need: 0, bars: [{ label: 'Stop', pnl: -12.3, n: 7, wins: 0 }, { label: 'Take profit', pnl: 9.1, n: 4, wins: 4 }, { label: 'By hand', pnl: -3.62, n: 3, wins: 2 }] },
  { key: 'habits', name: 'Habits', state: 'learned', line: 'It never copies the 2 habits that cost you $13.50.', n: 14, need: 0, bars: [{ label: 'A bigger trade after a loss', pnl: -9.6, n: 4, wins: 0 }, { label: 'Chasing a run', pnl: -3.9, n: 2, wins: 0 }] },
]
const SKILL_KEYS = ['markets', 'direction', 'entries', 'size', 'exits', 'habits'] as const
/** The order your trades can show them: a stop first, then size, then where you get in, then the rest. */
const SIX_ORDER = ['exits', 'size', 'entries', 'direction', 'markets', 'habits'] as const
/** Before any of your trades: the question each skill answers from them. */
const SIX_Q: Record<(typeof SKILL_KEYS)[number], string> = {
  exits: 'Where does the stop go, and the take profit?',
  size: 'How much at the stop, at what leverage?',
  entries: 'At a level, or after a run?',
  direction: 'With the trend, or against it?',
  markets: 'Which markets pay you?',
  habits: 'What costs you, and what it never copies.',
}
/** Before any of your trades: the question each skill answers from them, and what your agent does with the answer. */
const SKILL_ASK: Record<(typeof SKILL_KEYS)[number], { q: string; does: string }> = {
  markets: { q: 'Which markets pay you?', does: 'It trades those and leaves the rest alone.' },
  direction: { q: 'Do you win long or short, with the trend or against it?', does: 'It takes the side that works for you.' },
  entries: { q: 'Do you win at a level, or chasing a run?', does: 'It enters the way your winners did.' },
  size: { q: 'How much do you risk at the stop, and at what leverage?', does: 'It sizes like your best trades, inside its limits.' },
  exits: { q: 'How do your trades end: at the stop, the take profit, or by hand?', does: 'It sets the stop and take profit that fit you.' },
  habits: { q: 'What costs you: revenge trades, chasing, widened stops, too much leverage?', does: 'It never copies those.' },
}
/** The trades each skill needs before it's learned (lib/agent/skills.ts). */
const SKILL_NEED: Record<(typeof SKILL_KEYS)[number], number> = { markets: 3, direction: 4, entries: 4, size: 3, exits: 3, habits: 3 }
const monthOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

/**
 * The six skills, you and your agent side by side. Your column is your own trades that show the skill; its
 * column is whether it has learned it from them. Each row says what it does now because of you, and opens
 * the groups of trades behind it with what each made or cost. Over it, how far it has read your history.
 */
export function Six({ compact = false }: { compact?: boolean }) {
  const h = useHx()
  const { v } = h
  const [open, setOpen] = useState<string | null>(null)
  const got = h.example ? EX_SKILLS : (h.learned?.skills ?? [])
  const list: Skill[] = SIX_ORDER.map(
    k =>
      got.find(x => x.key === k) ?? {
        key: k,
        name: k[0].toUpperCase() + k.slice(1),
        state: 'learning',
        line: '',
        n: 0,
        need: SKILL_NEED[k],
        bars: [],
      },
  )
  const learnedN = list.filter(x => x.state === 'learned').length
  // Signed out, nothing is learned yet: the rows say what each skill will find out.
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const hist = h.example ? null : (v.me?.history ?? null)
  const reading = hist != null && (hist.importing || hist.running)
  const yours = h.example ? 14 : (v.me?.you.stats.trades ?? 0)
  const status = h.example
    ? 'Read 14 of your trades in 3 markets.'
    : stranger
      ? 'Connect your wallet and it reads your trading history first.'
      : reading
        ? `Reading your trading history${hist.trades ? `: ${hist.trades} ${hist.trades === 1 ? 'trade' : 'trades'} so far` : ''}.`
        : hist && hist.trades > 0
          ? `Read ${hist.trades} of your ${hist.trades === 1 ? 'trade' : 'trades'} in ${hist.markets} ${hist.markets === 1 ? 'market' : 'markets'}${hist.first ? `, back to ${monthOf(hist.first)}` : ''}.${hist.elsewhere ? ` ${hist.elsewhere} made outside Nacvik.` : ''}`
          : 'It learns from your first closed trade.'
  return (
    <section data-skills data-six>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className={cx('sent leading-none flex items-center gap-3', compact ? 'text-[17px]' : 'text-[20px] lg:text-[22px]')}>
          The six skills {h.example && <Ex />}
        </h2>
        <span className="text-[13px] font-medium num" style={{ color: 'var(--agent-ink)' }}>
          {stranger ? 'learned from your trades' : `${learnedN} of 6 learned`}
        </span>
      </div>
      {!compact && (
        <p className="text-[14px] mt-2 leading-snug" style={{ color: 'var(--ink-2)' }}>
          What every perps trader needs. You show them in your trades; your agent learns them from you.
        </p>
      )}
      <div className={cx('grid grid-cols-[minmax(0,1fr)_52px_64px] gap-x-2 items-end text-[12px] font-medium pb-1.5', compact ? 'mt-3' : 'mt-4')} style={{ color: 'var(--ink-3)', borderBottom: '1px solid var(--line)' }}>
        <span>Skill</span>
        <span className="flex items-center justify-center gap-1">
          <Dot size={6} /> You
        </span>
        <span className="flex items-center justify-center gap-1" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={8} /> Agent
        </span>
      </div>
      <div>
        {list.map(sk => {
          const on = sk.state === 'learned'
          const isOpen = open === sk.key
          const max = Math.max(0.01, ...sk.bars.map(b => Math.abs(b.pnl)))
          const n = Math.min(sk.n, yours || sk.n)
          return (
            <div key={sk.key} className="min-w-0" style={{ borderBottom: '1px solid var(--line)' }} data-skill={sk.key} data-state={sk.state}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : sk.key)} disabled={!sk.bars.length} className={cx('press w-full text-left grid grid-cols-[minmax(0,1fr)_52px_64px] gap-x-2 items-start', compact ? 'py-2.5' : 'py-3')}>
                <span className="min-w-0">
                  <span className={cx('block strong', compact ? 'text-[15px]' : 'text-[16px]')}>{sk.name}</span>
                  <span className={cx('block leading-snug mt-0.5', compact ? 'text-[13px]' : 'text-[14px]')} style={{ color: sk.line ? 'var(--ink-2)' : 'var(--ink-3)' }} data-skill-line>
                    {sk.line || SIX_Q[sk.key]}
                  </span>
                </span>
                <span className="flex flex-col items-center pt-1" title={n ? `${n} of your trades show it` : 'None of your trades yet'}>
                  {n > 0 ? <Dot size={10} /> : <span className="block w-[10px] h-[10px] rounded-full" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }} />}
                  <span className="text-[11.5px] mt-1 num font-medium" style={{ color: 'var(--ink-3)' }}>
                    {n > 0 ? `${n} ${n === 1 ? 'trade' : 'trades'}` : 'none yet'}
                  </span>
                </span>
                <span className="flex flex-col items-center pt-1">
                  {on ? <Ring size={12} /> : <span className="block w-[12px] h-[12px] rounded-full" style={{ border: '1.5px dashed var(--agent)' }} />}
                  <span className="text-[11.5px] mt-1 num font-medium text-center leading-tight" style={{ color: on ? 'var(--agent-ink)' : 'var(--ink-3)' }}>
                    {on ? 'learned' : stranger ? `after ${sk.need}` : sk.need > 0 ? `${sk.need} more` : 'waiting'}
                  </span>
                </span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    <div className="pb-3 grid gap-2" data-skill-bars>
                      {sk.bars.map(b => (
                        <div key={b.label} className="min-w-0">
                          <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                            <span className="font-medium truncate">
                              {b.label}
                              <span className="font-normal num" style={{ color: 'var(--ink-3)' }}>
                                {' '}
                                · {b.n} {b.n === 1 ? 'trade' : 'trades'}
                                {sk.key !== 'habits' ? ` · ${b.wins} up` : ''}
                              </span>
                            </span>
                            <span className="num font-semibold shrink-0" style={{ color: tone(b.pnl) }}>
                              {signed(b.pnl)}
                            </span>
                          </div>
                          <div className="mt-1 h-[5px] rounded-full overflow-hidden" style={{ background: 'var(--line)' }}>
                            <div className="h-full rounded-full" style={{ width: `${Math.max(4, (Math.abs(b.pnl) / max) * 100)}%`, background: tone(b.pnl) }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        })}
      </div>
      <p className="text-[13px] mt-2.5 flex items-center gap-2 num" style={{ color: 'var(--ink-3)' }} data-history-line>
        <Ring size={10} live={reading} /> {status}
      </p>
    </section>
  )
}
