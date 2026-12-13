'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { compact, pct, px, usd } from '@/lib/client/format'
import { reach } from '@/lib/client/hooks'
import { useWide, type AgentLevel } from '@/components/venue/lib'
import { Chart } from './Chart'
import { PublicSwitch } from './PublicAgent'
import { AskOffer, Paused, useAgentNow, useAskOffer } from './Desk'
import { JudgeCard, useJudge } from './Judge'
import { Beside } from './PassView'
import { Costs } from './PictureArea'
import { ProposalCard, Rules, useCoaching } from './Proposal'
import { clock, cx, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { useHx } from './state'
import { TakeBack } from './Frame'
import { AgentTrack, MarkList, ModeWord } from './Ready'
import { RuleMark } from './Debrief'
import { REAL_LIMITS } from '@/lib/live/limits'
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

export function AgentPanel({ onClose }: { onClose?: () => void }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const c = useCoaching()
  const a = useAgentNow('all', h.proposal ? null : c.reply)
  // Arriving with #call (Today's "Judge it"): land on the call once it has drawn, under the bar.
  useEffect(() => {
    if (window.location.hash !== '#call') return
    let n = 0
    let id = 0
    const land = () => {
      const el = document.querySelector('[data-judge], [data-proposal]')
      if (el) return document.getElementById('call')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      if (++n < 24) id = window.setTimeout(land, 150)
    }
    id = window.setTimeout(land, 80)
    return () => window.clearTimeout(id)
  }, [])
  const sym = v.market?.symbol ?? 'SOL'
  const cg = useQuery({ queryKey: ['hx-cg', sym], queryFn: async () => fetch(`/api/market/context?symbol=${sym}`).then(r => (r.ok ? (r.json() as Promise<{ context: Cg | null }>) : { context: null })).then(d => d.context).catch(() => null), staleTime: 120_000 })
  const g = h.gates
  const pr = h.proposal
  const r = h.ready
  const offer = useAskOffer()
  const j = useJudge()
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const [fold, setFold] = useState<string | null>(null)
  const toggle = (k: string) => setFold(f => (f === k ? null : k))
  const [sizeOpen, setSizeOpen] = useState(false)

  // ---- 1. where it is: the mode, one sentence, its track, and the one thing to do ---------------------
  const need = Math.max(1, g?.need ?? h.learned?.needed ?? 5)
  const callsLeft = g ? Math.max(0, g.callsToAsk - g.calls) : 5
  const yesLeft = g ? Math.max(0, g.approvedToAuto - g.approved) : 3
  const lev = Math.min(v.real.limits.maxLeverage, v.real.mine.now.maxLeverage)
  const per = stranger || h.example ? REAL_LIMITS.perTradeUsd : v.real.size.perTradeUsd
  const sizeWord = per != null ? `$${per}` : 'Your size'
  const dayStop = stranger || h.example ? REAL_LIMITS.dailyLossUsd : (v.real.size.dayStopUsd ?? REAL_LIMITS.dailyLossUsd)
  const say = stranger
    ? 'Connect your wallet. It reads your trades first, then learns from every one you make.'
    : h.step === 0
      ? `It learns from your trades. ${need} more, then it writes your strategy.`
      : h.step === 1
        ? callsLeft > 0
          ? `It calls with no money, and you judge each one. ${callsLeft} more, then it can ask you before each real trade.`
          : 'Its calls earned it: it can ask you before each real trade.'
        : h.step === 2
          ? pr
            ? 'It’s asking you about a trade. Nothing is placed until you say yes.'
            : yesLeft > 0
              ? `It asks before every real trade. ${yesLeft} more ${yesLeft === 1 ? 'yes' : 'yeses'}, then it can trade on its own.`
              : 'It has earned trading on its own, inside your limits.'
          : 'It trades on its own, inside its limits and yours.'
  const btn = 'press w-full lg:max-w-[340px] h-[54px] rounded-[16px] text-[16px] font-semibold flex items-center justify-center gap-2.5'
  const ink = { background: 'var(--ink)', color: 'var(--on-ink)' }
  const toChart = () => (onClose ? onClose() : h.go('desk'))
  const action = stranger ? (
    <button type="button" onClick={() => v.connect()} className={btn} style={ink} data-agent-do="connect">
      Connect wallet
    </button>
  ) : h.step === 3 ? (
    <TakeBack big />
  ) : h.step === 2 && g?.canAuto ? (
    <button type="button" onClick={() => h.go('pass')} className={btn} style={ink} data-to-pass>
      Let it trade on its own
    </button>
  ) : offer ? (
    <button type="button" onClick={() => h.go('pass')} className={btn} style={ink} data-see-evidence>
      <Ring size={12} color="var(--on-ink)" /> See its calls, then decide
    </button>
  ) : pr ? null : (
    <button type="button" onClick={toChart} className={btn} style={ink} data-agent-do={h.step === 0 ? 'trade' : 'watch'}>
      {h.step === 0 ? 'Make a trade' : 'Watch it work'}
    </button>
  )
  const head = (
    <header data-agent-head>
      <div className="flex items-center justify-between gap-3 min-h-[40px]">
        <span className="flex items-center gap-2.5 text-[16.5px] lg:text-[18px] strong" style={{ color: 'var(--agent)' }}>
          <Ring size={wide ? 17 : 15} live /> Your agent {h.example && <Ex />}
        </span>
        <span className="flex items-center gap-1">
          {h.seat !== 'you' && h.step !== 3 && <TakeBack />}
          {onClose && (
            <button type="button" onClick={onClose} className="press h-10 px-3 -mr-3 text-[15px] font-medium" style={{ color: 'var(--ink-2)' }} data-sheet-close>
              Close
            </button>
          )}
        </span>
      </div>
      <h1 className="sent text-[34px] lg:text-[40px] leading-none mt-3" data-agent-mode>
        <ModeWord step={r.step} />
      </h1>
      <p className="text-[16px] lg:text-[17px] leading-snug mt-2.5 [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }} data-agent-big>
        {say}
      </p>
      <AgentTrack className="mt-5" />
      {action && <div className="mt-5">{action}</div>}
    </header>
  )

  // ---- 2. what it says now -----------------------------------------------------------------------------
  const now = (
    <section id="call" className="rounded-[20px] p-4 lg:p-5" style={{ background: 'var(--panel)', scrollMarginTop: 76 }} data-agent-now>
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
      ) : h.step === 1 && j.shown ? (
        <div className="mt-3">
          <JudgeCard key={j.shown.key} item={j.shown} rest={j.rest.length} onNext={j.next} onAnswer={() => j.hold(j.shown!.key)} onDone={() => h.go('pass')} />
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

  // ---- 3. its limits, as four tiles --------------------------------------------------------------------
  const sizeRule = stranger || h.example ? 'It starts at $25 a trade, 3×. Every 5 of its real trades that close even or better together, fees in, earn it the next size, up to yours. 5 that close down step it back.' : (v.real.size.words.last ? `${v.real.size.words.last} ` : '') + (v.real.size.words.next ?? 'It trades at your size now, inside your limits.')
  const tile = { boxShadow: 'inset 0 0 0 1px var(--line)' }
  const limits = (
    <section data-limits>
      <h2 className="sent text-[19px] lg:text-[21px] leading-none">Its limits</h2>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
        <button type="button" onClick={() => setSizeOpen(o => !o)} aria-expanded={sizeOpen} className="press text-left rounded-[14px] p-3.5 min-h-[78px] flex flex-col justify-between" style={{ ...tile, background: sizeOpen ? 'var(--panel)' : undefined }} data-limit="size">
          <span className="num text-[23px] lg:text-[25px] font-semibold leading-none">{sizeWord}</span>
          <span className="text-[12.5px] font-medium flex items-center justify-between gap-2" style={{ color: 'var(--ink-3)' }}>
            {per === REAL_LIMITS.perTradeUsd ? 'a trade, to start' : 'a trade, earned'}
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden style={{ transform: `rotate(${sizeOpen ? 90 : 0}deg)`, transition: 'transform .2s ease' }}>
              <path d="M4 2l4 4-4 4" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
        <div className="rounded-[14px] p-3.5 min-h-[78px] flex flex-col justify-between" style={tile} data-limit="lev">
          <span className="num text-[23px] lg:text-[25px] font-semibold leading-none">{lev}×</span>
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
            leverage, at most
          </span>
        </div>
        <div className="rounded-[14px] p-3.5 min-h-[78px] flex flex-col justify-between" style={tile} data-limit="stop">
          <span className="flex items-center gap-2 text-[19px] lg:text-[20px] font-semibold leading-none" style={{ color: 'var(--down)' }}>
            <svg width="22" height="4" viewBox="0 0 22 4" aria-hidden>
              <line x1="0" x2="22" y1="2" y2="2" stroke="var(--down)" strokeWidth="1.6" strokeDasharray="4 3" />
            </svg>
            Stop
          </span>
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
            on every order
          </span>
        </div>
        <div className="rounded-[14px] p-3.5 min-h-[78px] flex flex-col justify-between" style={tile} data-limit="day">
          <span className="num text-[23px] lg:text-[25px] font-semibold leading-none" style={{ color: 'var(--down)' }}>
            −${dayStop}
          </span>
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
            ends its day
          </span>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {sizeOpen && (
          <motion.p initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden text-[13.5px] leading-snug num" style={{ color: 'var(--ink-2)' }} data-size-next>
            <span className="block pt-2.5">{sizeRule} Your limits always come first.</span>
          </motion.p>
        )}
      </AnimatePresence>
    </section>
  )

  // ---- 4. the rest, one tap away ------------------------------------------------------------------------
  const has = h.record && (h.record.you.trades > 0 || h.record.agent.trades > 0)
  const itsReal = h.example ? { trades: 3, wins: 2, pnl: 1.42 } : (v.me?.agent.real ?? null)
  // While calls wait for your judgement their results stay covered here too: a total would give them away.
  const hideCalls = j.waiting.length > 0
  const record = (
    <div data-record>
      {has && hideCalls ? (
        <div className="flex items-center justify-between gap-3 text-[14.5px]" style={{ color: 'var(--ink-2)' }}>
          <span className="flex items-center gap-2.5 min-w-0">
            <Ring size={11} /> Its calls’ results show once you’ve judged them.
          </span>
          <button type="button" onClick={() => document.getElementById('call')?.scrollIntoView({ block: 'start', behavior: 'smooth' })} className="press shrink-0 h-9 px-3.5 rounded-[12px] text-[13.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
            Judge
          </button>
        </div>
      ) : has ? (
        <Beside r={h.record!} height={wide ? 140 : 104} names={['You', 'Calls']} />
      ) : (
        <div className="grid gap-2">
          <div className="flex items-center gap-3 text-[14.5px]" style={{ color: 'var(--ink-2)' }}>
            <Dot size={9} /> Your line starts with your first closed trade.
          </div>
          <div className="flex items-center gap-3 text-[14.5px]" style={{ color: 'var(--ink-2)' }}>
            <Ring size={11} /> Its line starts with its first call: a trade with no money.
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
      <MarkList className="mt-5" />
    </div>
  )
  const recordRight = has ? (
    <span className="inline-flex items-center gap-1.5">
      <Dot size={6} />
      <b className="font-semibold" style={{ color: tone(h.record!.you.pnl) }}>
        {signed(h.record!.you.pnl)}
      </b>
      <Ring size={8} className="ml-1.5" />
      {hideCalls ? (
        <b className="font-semibold" style={{ color: 'var(--ink-3)' }}>
          hidden
        </b>
      ) : (
        <b className="font-semibold" style={{ color: tone(h.record!.agent.pnl) }}>
          {signed(h.record!.agent.pnl)}
        </b>
      )}
    </span>
  ) : (
    'none yet'
  )

  const strategy = (
    <div data-playbook>
      {h.learned?.strategy?.headline && <Voice size={17}>{h.learned.strategy.headline}</Voice>}
      <h3 className={cx('text-[13px] font-medium', h.learned?.strategy?.headline ? 'mt-4' : '')} style={{ color: 'var(--ink-3)' }}>
        What costs you
      </h3>
      <Costs list={h.learned?.mistakes ?? []} need={h.learned ? h.learned.needed : 5} />
      <h3 className="text-[13px] font-medium mt-6 mb-1 flex items-center justify-between gap-3" style={{ color: 'var(--ink-3)' }}>
        <span>The rules you both trade by</span>
        {h.rules.length > 0 && (
          <span className="flex items-center gap-1.5">
            <RuleMark size={11} /> you both keep
          </span>
        )}
      </h3>
      <Rules rules={h.rules} fresh={c.fresh} onSet={h.setRule} />
    </div>
  )
  const strategyRight = h.learned?.strategy?.headline ? `${h.rules.length} ${h.rules.length === 1 ? 'rule' : 'rules'}` : stranger ? 'after 5 trades' : `after ${need} more ${need === 1 ? 'trade' : 'trades'}`

  const market = (
    <div data-reads>
      <div className="grid grid-cols-3 gap-3">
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
    </div>
  )

  const day = new Date()
  day.setHours(0, 0, 0, 0)
  const today = a.steps.filter(x => x.at * 1000 >= day.getTime())
  const shown = today.length ? today : a.steps.slice(0, 6)
  const log = (
    <div data-log>
      {shown.length ? (
        shown.map((st, i) => (
          <div key={`${st.at}-${i}`} className="flex gap-3 py-2.5 text-[15px] leading-snug" style={{ borderTop: i ? '1px solid var(--line)' : undefined }} data-log-row={st.skipped ? 'skip' : st.job}>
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
  )
  const logRight = today.length ? `${today.length} today · ${clock(today[0].at)}` : a.steps.length ? `last at ${clock(a.steps[0].at)}` : 'nothing yet'

  return (
    <div className="px-5 lg:px-7 pt-3 lg:pt-6 pb-[max(28px,env(safe-area-inset-bottom))] grid grid-cols-[minmax(0,1fr)] gap-8" data-agent-view>
      {head}
      {now}
      <SkillTiles />
      {limits}
      <div style={{ borderBottom: '1px solid var(--line)' }} data-folds>
        <Fold k="record" title="Trades and calls" mark={<PairGlyph />} right={recordRight} open={fold === 'record'} onToggle={() => toggle('record')}>
          {record}
        </Fold>
        <Fold k="strategy" title="The playbook" mark={<RuleMark size={12} />} right={strategyRight} open={fold === 'strategy'} onToggle={() => toggle('strategy')}>
          {strategy}
        </Fold>
        <Fold k="log" title={today.length || !a.steps.length ? 'Its day' : 'Its last steps'} mark={<Ring size={11} live={Boolean(a.left != null && a.left <= 0)} />} right={logRight} open={fold === 'log'} onToggle={() => toggle('log')}>
          {log}
        </Fold>
        <Fold k="ask" title="Ask your agent" mark={<Dot size={8} />} right="on Claude" open={fold === 'ask'} onToggle={() => toggle('ask')}>
          <Ask bare />
        </Fold>
        {!h.example && (
          <Fold k="public" title="Your agent in public" mark={<Ring size={11} />} right={v.me?.public?.on ? 'on' : 'off'} open={fold === 'public'} onToggle={() => toggle('public')}>
            <PublicSwitch bare />
          </Fold>
        )}
        <Fold k="reads" title="The chart it reads" mark={<Ring size={11} />} right={v.price != null ? `${sym} ${px(v.price)}` : sym} open={fold === 'reads'} onToggle={() => toggle('reads')}>
          {market}
        </Fold>
      </div>
    </div>
  )
}

/** You and your agent together: a dot and a ring, small. */
function PairGlyph() {
  return (
    <span className="flex items-center gap-[2px]" aria-hidden>
      <Dot size={6} />
      <Ring size={8} />
    </span>
  )
}

/** A section folded to one row: what it is, where it stands, and a tap to open it in place. */
function Fold({ k, title, mark, right, open, onToggle, children }: { k: string; title: string; mark: ReactNode; right: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section style={{ borderTop: '1px solid var(--line)' }} data-fold={k} data-open={open ? '1' : undefined}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="press w-full min-h-[58px] flex items-center gap-3 text-left">
        <span className="w-4 shrink-0 flex justify-center">{mark}</span>
        <span className="flex-1 min-w-0 text-[16px] strong truncate">{title}</span>
        <span className="min-w-0 max-w-[50%] truncate text-[13px] num font-medium text-right" style={{ color: 'var(--ink-3)' }}>
          {right}
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0" style={{ transform: `rotate(${open ? 90 : 0}deg)`, transition: 'transform .2s ease' }}>
          <path d="M4 2l4 4-4 4" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }} className="overflow-hidden">
            <div className="pb-5 pt-1">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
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
export function Ask({ bare = false }: { bare?: boolean }) {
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
      {!bare && <h2 className="sent text-[22px] lg:text-[24px] leading-none">Ask your agent</h2>}
      {asked && (
        <div className={bare ? '' : 'mt-4'}>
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
        <div className={cx('flex gap-2 flex-wrap', bare ? '' : 'mt-4')}>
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
/** The trades each skill needs before it's learned (lib/agent/skills.ts). */
const SKILL_NEED: Record<(typeof SKILL_KEYS)[number], number> = { markets: 3, direction: 4, entries: 4, size: 3, exits: 3, habits: 3 }
/** Pacifica's fill times are in milliseconds, our own records in seconds: read either. */
const monthOf = (t: number) => new Date(t < 1e12 ? t * 1000 : t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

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

/**
 * The six skills as tiles: each one a meter of your trades that show it, and its ring once your agent has learned
 * it. A tap opens what it does now because of you, and the groups of trades behind it with what each made or cost.
 */
export function SkillTiles() {
  const h = useHx()
  const { v } = h
  const [open, setOpen] = useState<string | null>(null)
  const got = h.example ? EX_SKILLS : (h.learned?.skills ?? [])
  const list: Skill[] = SIX_ORDER.map(k => got.find(x => x.key === k) ?? { key: k, name: k[0].toUpperCase() + k.slice(1), state: 'learning', line: '', n: 0, need: SKILL_NEED[k], bars: [] })
  const learnedN = list.filter(x => x.state === 'learned').length
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const hist = h.example ? null : (v.me?.history ?? null)
  const reading = hist != null && (hist.importing || hist.running)
  const status = h.example
    ? 'Read 14 of your trades in 3 markets.'
    : stranger
      ? 'Connect your wallet and it reads your trading history first.'
      : reading
        ? `Reading your trading history${hist.trades ? `: ${hist.trades} ${hist.trades === 1 ? 'trade' : 'trades'} so far` : ''}.`
        : hist && hist.trades > 0
          ? `Read ${hist.trades} of your ${hist.trades === 1 ? 'trade' : 'trades'} in ${hist.markets} ${hist.markets === 1 ? 'market' : 'markets'}${hist.first ? `, back to ${monthOf(hist.first)}` : ''}.${hist.elsewhere ? ` ${hist.elsewhere} made outside Nacvik.` : ''}`
          : 'It learns from your first closed trade.'
  const sel = list.find(x => x.key === open) ?? null
  const max = sel ? Math.max(0.01, ...sel.bars.map(b => Math.abs(b.pnl))) : 1
  return (
    <section data-skills data-six>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="sent text-[19px] lg:text-[21px] leading-none flex items-center gap-3">
          What it learned {h.example && <Ex />}
        </h2>
        <span className="text-[13px] font-medium num" style={{ color: 'var(--agent-ink)' }}>
          {learnedN} of 6 skills
        </span>
      </div>
      <div className="grid grid-cols-3 lg:grid-cols-6 gap-2 mt-3">
        {list.map(sk => {
          const on = sk.state === 'learned'
          const total = SKILL_NEED[sk.key]
          const filled = on ? total : stranger ? 0 : Math.max(0, Math.min(total, total - sk.need))
          const isOpen = open === sk.key
          return (
            <button key={sk.key} type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : sk.key)} className="press text-left rounded-[14px] p-3 min-h-[86px] flex flex-col justify-between min-w-0" style={{ boxShadow: `inset 0 0 0 ${isOpen ? 1.5 : 1}px ${isOpen ? 'var(--ink)' : 'var(--line)'}` }} data-skill={sk.key} data-state={sk.state}>
              <span className="text-[14.5px] strong truncate">{sk.name}</span>
              <span className="flex gap-[3px] mt-3" aria-hidden>
                {Array.from({ length: total }, (_, i) => (
                  <span key={i} className="h-[5px] flex-1 rounded-full" style={{ background: i < filled ? 'var(--ink)' : 'var(--line)' }} />
                ))}
              </span>
              <span className="flex items-center gap-1.5 text-[11.5px] num font-medium mt-1.5 min-w-0" style={{ color: on ? 'var(--agent-ink)' : 'var(--ink-3)' }}>
                {on && <Ring size={9} />}
                <span className="truncate">{on ? 'learned' : stranger ? `after ${total} trades` : `${filled} of ${total}`}</span>
              </span>
            </button>
          )
        })}
      </div>
      <AnimatePresence initial={false} mode="wait">
        {sel && (
          <motion.div key={sel.key} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="mt-2 rounded-[16px] p-4" style={{ background: 'var(--panel)' }} data-skill-detail={sel.key}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15.5px] strong flex items-center gap-2">
                {sel.state === 'learned' && <Ring size={10} />} {sel.name}
              </span>
              <button type="button" onClick={() => setOpen(null)} className="press h-8 px-2 -mr-2 text-[13.5px] font-medium" style={{ color: 'var(--ink-2)' }}>
                Close
              </button>
            </div>
            <p className="text-[14.5px] leading-snug mt-1" style={{ color: sel.line ? 'var(--ink-2)' : 'var(--ink-3)' }} data-skill-line>
              {sel.line || SIX_Q[sel.key]}
            </p>
            {sel.bars.length > 0 && (
              <div className="grid gap-2 mt-3" data-skill-bars>
                {sel.bars.map(b => (
                  <div key={b.label} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                      <span className="font-medium truncate">
                        {b.label}
                        <span className="font-normal num" style={{ color: 'var(--ink-3)' }}>
                          {' '}
                          · {b.n} {b.n === 1 ? 'trade' : 'trades'}
                          {sel.key !== 'habits' ? ` · ${b.wins} up` : ''}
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
            )}
          </motion.div>
        )}
      </AnimatePresence>
      <p className="text-[13px] mt-3 flex items-center gap-2 num" style={{ color: 'var(--ink-3)' }} data-history-line>
        <Ring size={10} live={reading} /> {status}
      </p>
    </section>
  )
}
