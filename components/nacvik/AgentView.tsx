'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { compact, pct, px, usd } from '@/lib/client/format'
import { reach } from '@/lib/client/hooks'
import { useWide, type AgentLevel } from '@/components/venue/lib'
import { Chart } from './Chart'
import { PublicSwitch } from './PublicAgent'
import { Limits, Paused, useAgentNow, useJobLine, type AnyStep } from './Desk'
import { Beside } from './PassView'
import { Costs } from './PictureArea'
import { ProposalCard, Rules, useCoaching } from './Proposal'
import { clock, cx, Dot, Ex, Ring, signed, tone, Voice, Wire } from './bits'
import { JOBS, useHx, type JobKey } from './state'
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

export function AgentView() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const c = useCoaching()
  const a = useAgentNow('all', h.proposal ? null : c.reply)
  const line = useJobLine()
  const sym = v.market?.symbol ?? 'SOL'
  const cg = useQuery({ queryKey: ['hx-cg', sym], queryFn: async () => fetch(`/api/market/context?symbol=${sym}`).then(r => (r.ok ? (r.json() as Promise<{ context: Cg | null }>) : { context: null })).then(d => d.context).catch(() => null), staleTime: 120_000 })
  const s = h.learned?.strategy ?? null
  const last = v.me?.you.closed[0] ?? null
  const have = h.learned?.trades ?? v.me?.you.stats.trades ?? 0
  const need = Math.max(0, h.learned ? h.learned.needed : 5 - have)
  const pr = h.proposal
  const asks = useRef<HTMLDivElement>(null)
  const toAsks = () => (setPicked('propose'), setTimeout(() => asks.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60))
  // Which station is open: the live one, until you choose another.
  const [picked, setPicked] = useState<JobKey | 'none' | null>(null)
  const openKey = picked ?? a.job
  const ev = (k: JobKey): AnyStep | undefined => a.steps.find(x => x.job === k && !x.skipped)

  const ahead: Record<JobKey, string> = {
    read: 'Every look: the 1-hour chart, its levels and the wider market.',
    notice: 'When you change a word in your trade or move a stop.',
    learn: need > 0 ? `After ${need} more of your trades.` : 'After each close, it checks its rules against the result.',
    propose: 'When price reaches a level your strategy trades.',
    place: h.seat === 'together' ? 'When you say yes to what it asks.' : 'When a trade fits every limit.',
    manage: 'When a trade it placed is open.',
    close: 'When its stop or its take profit fills.',
    debrief: 'After the next close.',
  }
  const hands: Record<JobKey, string> = {
    read: 'It reads from your first minute.',
    notice: 'Yours until your first trade. Then it notices every word you change.',
    learn: `Yours for ${need || 'a few'} more ${need === 1 ? 'trade' : 'trades'}. Then it writes your strategy.`,
    propose: s ? (h.gates?.canAsk || h.example ? 'Yours. Choose “It asks you first” on the Handover page and it brings you trades.' : `Yours until it has made 5 calls on your strategy. ${h.gates?.calls ?? 0} so far.`) : 'Yours until it has written your strategy.',
    place: h.seat === 'together' ? 'Yours: it places only what you say yes to.' : 'Yours until you hand it over, on the Handover page.',
    manage: 'Yours until it places a trade. Then its stop is in the order.',
    close: 'Yours until it places a trade. Then its stop or take profit closes it.',
    debrief: 'Yours until your first close. Then it debriefs every trade.',
  }

  const body: Record<JobKey, ReactNode> = {
    read: (
      <>
        <div className="grid grid-cols-3 gap-3">
          <Cell k={`${sym} now`}>{v.price != null ? px(v.price) : undefined}</Cell>
          <Cell k="Below" color="var(--agent-ink)">
            {!h.read ? undefined : h.read.support ? <LevelValue l={h.read.support} /> : 'no level yet'}
          </Cell>
          <Cell k="Above" color="var(--agent-ink)">
            {!h.read ? undefined : h.read.resistance ? <LevelValue l={h.read.resistance} /> : 'no level yet'}
          </Cell>
        </div>
        <Chart market={v.marketId} tf="1h" live={v.price} quiet agent={[h.read?.resistance, h.read?.support].filter(Boolean).map(l => ({ price: l!.price, label: '', at: l!.at }))} agentKey="agentview" className="h-[124px] lg:h-[168px] mt-3" />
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
          1-hour candles, live from Pacifica. Wider market:{' '}
          <a href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer" className="underline underline-offset-[3px]" data-cg-credit>
            data provided by CoinGecko
          </a>
          .
        </p>
      </>
    ),
    notice:
      h.jobs.notice === 'agent' ? (
        <div className="grid gap-2">
          {(h.example ? ['You set a stop before opening, 14 times out of 14. I’ll do the same.', 'You lowered leverage after seeing the liquidation price, 5 times. I keep to the leverage you settle on.', 'You opened 4 trades inside 15 minutes of a loss. Those lost $9.60.'] : v.habits.length ? v.habits.map(x => x.text) : v.noticed.slice(0, 3).map(x => x.text)).map((t, i) => (
            <Voice key={i}>{t}</Voice>
          ))}
        </div>
      ) : (
        <Plain>Change a word in your trade. It notices which word, and what you do next.</Plain>
      ),
    learn: s ? (
      <>
        {s.headline && <Voice size={19}>{s.headline}</Voice>}
        <p className="text-[13px] mt-2" style={{ color: 'var(--ink-3)' }}>
          Written by Claude from your own {h.learned?.trades} trades. Its {h.rules.length} rules are in the Playbook below.
        </p>
      </>
    ) : (
      <>
        <div className="flex gap-1.5 max-w-[300px]">
          {[0, 1, 2, 3, 4].map(i => (
            <span key={i} className="block h-[8px] flex-1 rounded-full" style={{ background: i < have ? 'var(--agent)' : 'var(--agent-line)' }} />
          ))}
        </div>
        <p className="text-[15px] mt-2.5" style={{ color: 'var(--ink-2)' }}>
          {Math.min(have, 5)} of 5 of your trades. After five it writes your strategy in plain words, with what each habit made or cost you.
        </p>
      </>
    ),
    propose: pr ? (
      <ProposalCard key={`${pr.account}:${pr.id}`} p={pr} c={c} />
    ) : c.reply ? (
      <Voice size={19}>{c.reply}</Voice>
    ) : ev('propose') ? (
      <Voice>{ev('propose')!.text}</Voice>
    ) : (
      <Plain>{s ? `It looks for ${s.sides.join(' and ')} setups on ${s.markets.map(m => m.symbol).join(', ')} that fit your strategy, and says yes or no to each one, with its reason.` : 'You find the trade. Once it has your strategy, it finds trades that fit it and tells you why.'}</Plain>
    ),
    place: (
      <>
        {ev('place') && <Voice className="mb-3">{ev('place')!.text}</Voice>}
        <Limits today={h.today} />
        <p className="text-[13px] mt-2" style={{ color: 'var(--ink-3)' }}>
          The server checks these. Every number your agent proposes is cut back to fit before an order exists.
        </p>
      </>
    ),
    manage: a.its ? (
      <div className="grid grid-cols-4 gap-3">
        <Cell k="In at">{px(a.its.entry)}</Cell>
        <Cell k="Stop">{a.its.stop != null ? px(a.its.stop) : 'none'}</Cell>
        <Cell k="So far" color={tone(a.itsPnl)}>
          {signed(a.itsPnl)}
        </Cell>
        <Cell k="Worst case" color="var(--down)">
          {signed(a.itsWorst)}
        </Cell>
      </div>
    ) : ev('manage') ? (
      <Voice>{ev('manage')!.text}</Voice>
    ) : (
      <Plain>A stop goes in with every order. It never moves a stop further away.</Plain>
    ),
    close: ev('close') ? (
      <div className="flex items-baseline justify-between gap-3">
        <Voice>{ev('close')!.text}</Voice>
        {ev('close')!.money != null && (
          <span className="sent num text-[24px]" style={{ color: tone(ev('close')!.money) }}>
            {signed(ev('close')!.money ?? 0)}
          </span>
        )}
      </div>
    ) : (
      <Plain>At its stop or its take profit. You can close anything yourself, any time.</Plain>
    ),
    debrief: ev('debrief') ? (
      <Voice>{ev('debrief')!.text}</Voice>
    ) : last?.note ? (
      <>
        <Voice>{[...last.note.bad, ...last.note.good][0] ?? 'A clean one. Nothing to fix.'}</Voice>
        <p className="text-[13px] mt-1.5 num" style={{ color: 'var(--ink-3)' }}>
          Your last trade: {last.side} {last.symbol} {last.leverage}×. {last.note.numbers}
        </p>
      </>
    ) : (
      <Plain>Close your first trade and it tells you what went right and what cost you, in dollars.</Plain>
    ),
  }

  // ---- 1. what it says now ----------------------------------------------------------------------
  const head = (
    <header data-agent-head>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2.5 text-[14px] lg:text-[15px]" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={wide ? 26 : 22} live />
          <span>
            <span className="font-semibold" style={{ color: 'var(--agent)' }}>Your agent</span>
            <span className="font-medium"> · {a.state} · </span>
            <span className="strong" data-step>
              {a.verb}
            </span>
          </span>
          {h.example && <Ex />}
        </span>
        {a.left != null && (
          <span className="text-[13.5px] font-medium num whitespace-nowrap" style={{ color: 'var(--agent-ink)' }} data-next-look>
            {a.left > 0 ? `Next look in ${mmss(a.left)}` : 'Looking now'}
          </span>
        )}
      </div>
<Paused className="mt-2" />
            <AnimatePresence mode="wait" initial={false}>
        <motion.h1 key={a.text} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="voice text-[26px] lg:text-[34px] leading-[1.16] mt-3 min-h-[60px]" style={{ color: 'var(--ink)' }} data-agent-sentence>
          {a.waiting || !a.text ? (
            <span className="grid gap-3 py-2">
              <span className="skel block h-[20px] w-[90%]" />
              <span className="skel block h-[20px] w-[58%]" />
            </span>
          ) : (
            a.text
          )}
        </motion.h1>
      </AnimatePresence>
      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <Wire jobs={h.jobs} hot={a.job} bead={9} gap={4} />
        <span className="text-[13.5px] font-medium" style={{ color: 'var(--ink-2)' }}>
          {h.agentJobs} of 8 jobs {h.agentJobs === 1 ? 'is' : 'are'} your agent’s now.
        </span>
        {pr && (
          <button onClick={toAsks} className="press h-9 px-3.5 rounded-full text-[13.5px] font-semibold lg:hidden" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            It asks you now
          </button>
        )}
      </div>
    </header>
  )

  // ---- 2. your trades beside its calls, and its real trades on your account ------------------------
  const has = h.record && (h.record.you.trades > 0 || h.record.agent.trades > 0)
  const itsReal = h.example ? { trades: 3, wins: 2, pnl: 1.42 } : (v.me?.agent.real ?? null)
  const record = (
    <section data-record>
      <h2 className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
        Your trades beside its calls {h.example && <Ex />}
      </h2>
      {has ? (
        <div className="mt-2">
          <Beside r={h.record!} height={wide ? 150 : 104} names={['You', 'Calls']} />
        </div>
      ) : (
        <div className="mt-2.5 grid gap-2">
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

  const skills = <Skills />

  // ---- 3. the eight stations --------------------------------------------------------------------
  const stations = (
    <section className="relative" data-stations>
      <span aria-hidden className="absolute left-[11px] top-5 bottom-5 w-[2px]" style={{ background: 'var(--line)' }} />
      {JOBS.map(j => {
        const k = j.key
        const its = h.jobs[k] === 'agent'
        const live = its && a.job === k
        const done = its && !live ? ev(k) : undefined
        const open = openKey === k
        const text = !its ? hands[k] : live ? line(k) : done ? done.text : k === 'read' ? `${line(k)}. ${ahead[k]}` : ahead[k]
        return (
          <div key={k} className="relative" data-station={k} data-kind={!its ? 'yours' : live ? 'live' : done ? 'done' : 'ahead'}>
            <button type="button" aria-expanded={open} onClick={() => setPicked(open ? 'none' : k)} className="press w-full flex items-start gap-3 text-left min-h-[46px] py-2.5">
              <span className="relative w-6 h-6 shrink-0 flex items-center justify-center rounded-full" style={{ background: 'var(--panel)' }}>
                {its ? <Ring size={live ? 22 : 15} live={live} color={live || done ? undefined : 'var(--ink-3)'} /> : <Dot size={11} />}
              </span>
              <span className={cx('w-[78px] lg:w-[92px] shrink-0 text-[16px] lg:text-[17px] leading-6', live ? 'strong' : 'font-medium')} style={{ color: its ? 'var(--agent-ink)' : 'var(--ink)' }}>
                {j.verb}
              </span>
              <span className={cx('flex-1 min-w-0 text-[14.5px] lg:text-[15px] leading-snug pt-[2px]')} style={{ color: !its ? 'var(--ink-2)' : live ? 'var(--agent-ink)' : done ? 'var(--ink-2)' : 'var(--ink-3)' }}>
                {text}
                {done?.money != null && (
                  <b className="font-semibold num" style={{ color: tone(done.money) }}>
                    {' '}
                    {signed(done.money)}
                  </b>
                )}
              </span>
              <span className="shrink-0 text-[12.5px] font-medium num leading-6" style={{ color: live ? 'var(--agent-ink)' : 'var(--ink-3)' }}>
                {live ? 'now' : done ? clock(done.at) : its ? (k === 'read' ? 'each look' : 'ahead') : 'yours'}
              </span>
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                  <div ref={k === 'propose' ? asks : undefined} className={cx('relative mb-3 mt-1 rounded-[20px] scroll-mt-[150px]', k === 'propose' && pr ? 'ml-0 lg:ml-9 p-4 lg:p-5' : 'ml-9 p-3.5 lg:p-4')} style={{ background: 'var(--raised)', boxShadow: its ? 'inset 2px 0 0 var(--agent), inset 0 0 0 1px var(--line)' : 'inset 0 0 0 1px var(--line)' }} data-station-body data-asks={k === 'propose' && pr ? '1' : undefined}>
                    {its ? body[k] : <Plain>{k === 'place' || k === 'manage' || k === 'close' || k === 'propose' ? `${hands[k]} ${h.locked ?? ''}`.trim() : hands[k]}</Plain>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </section>
  )

  // ---- 5. the Playbook --------------------------------------------------------------------------
  const playbook = (
    <section data-playbook>
      <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
        The Playbook {h.example && <Ex />}
      </h2>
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

  // ---- 6 and 7. today's log, and when it looks next -----------------------------------------------
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  const today = a.steps.filter(x => x.at * 1000 >= day.getTime())
  const shown = today.length ? today : a.steps.slice(0, 6)
  const log = (
    <section data-log>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
          {today.length || !a.steps.length ? 'Today' : 'Its last steps'} {h.example && <Ex />}
        </h2>
        <span className="text-[13.5px] font-medium num" style={{ color: 'var(--agent-ink)' }}>
          {a.left != null ? `Next look in ${mmss(a.left)}` : h.example ? '' : h.seat === 'you' ? 'It looks when you trade' : ''}
        </span>
      </div>
      <div className="mt-3">
        {shown.length ? (
          shown.map((st, i) => (
            <div key={`${st.at}-${i}`} className="flex gap-3 py-2.5 text-[15px] leading-snug" style={{ borderTop: '1px solid var(--line)' }} data-log-row={st.skipped ? 'skip' : st.job}>
              <span className="num w-11 shrink-0 font-medium" style={{ color: 'var(--ink-3)' }}>
                {clock(st.at)}
              </span>
              <span className="w-[72px] shrink-0 font-semibold" style={{ color: st.skipped ? 'var(--ink-3)' : 'var(--agent-ink)' }}>
                {st.skipped ? 'Skips' : JOBS.find(x => x.key === st.job)?.verb}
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

  const toPass = (
    <button onClick={() => h.go('pass')} className="press w-full h-[56px] rounded-[18px] text-[16.5px] font-semibold flex items-center justify-center gap-3" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-to-pass>
      <span className="block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} />
      <span className="block w-[13px] h-[13px] rounded-full" style={{ border: '3.4px solid var(--agent)' }} />
      The handover
    </button>
  )

  const Panel = ({ children, k }: { children: ReactNode; k: string }) => (
    <div className="rounded-[24px] p-4 lg:p-6 min-w-0" style={{ background: 'var(--panel)' }} data-panel={k}>
      {children}
    </div>
  )
  if (wide)
    return (
      <div data-agent-view>
        {head}
        <div className="mt-8">{Panel({ k: 'skills', children: skills })}</div>
        <div className="grid grid-cols-2 gap-6 items-start mt-6">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            {Panel({ k: 'stations', children: stations })}
            {Panel({ k: 'log', children: log })}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            {Panel({ k: 'record', children: record })}
            {Panel({ k: 'playbook', children: playbook })}
            {Panel({ k: 'ask', children: <Ask /> })}
      {!h.example && Panel({ k: 'public', children: <PublicSwitch /> })}
            {toPass}
          </div>
        </div>
      </div>
    )
  return (
    <div className="px-4 grid grid-cols-[minmax(0,1fr)] gap-5 pb-4" data-agent-view>
      {head}
      {Panel({ k: 'skills', children: skills })}
      {Panel({ k: 'record', children: record })}
      {Panel({ k: 'stations', children: stations })}
      {Panel({ k: 'playbook', children: playbook })}
      {Panel({ k: 'log', children: log })}
      {Panel({ k: 'ask', children: <Ask /> })}
      {!h.example && Panel({ k: 'public', children: <PublicSwitch /> })}
      {toPass}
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
        {(v.real.account?.equity ?? 0) > 0 ? `, ${usd(v.real.account?.equity ?? 0)} on Pacifica` : ''}.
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
 * What it has learned, as six skills you can check: each says what it does now because of your trades, and
 * opens the groups of trades behind it, with what each made or cost. Over it, how far it has read your
 * Pacifica history.
 */
function Skills() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const [open, setOpen] = useState<string | null>(null)
  const got = h.example ? EX_SKILLS : (h.learned?.skills ?? [])
  const list: Skill[] = SKILL_KEYS.map(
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
  // Signed out, nothing is learned yet: the cards say what each skill will find out.
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const hist = h.example ? null : (v.me?.history ?? null)
  const reading = hist != null && (hist.importing || hist.running)
  const status = h.example
    ? 'Read 14 of your trades in 3 markets.'
    : stranger
      ? 'Connect your wallet and it reads your Pacifica history first.'
      : reading
        ? `Reading your Pacifica history${hist.trades ? `: ${hist.trades} ${hist.trades === 1 ? 'trade' : 'trades'} so far` : ''}.`
        : hist && hist.trades > 0
          ? `Read ${hist.trades} of your ${hist.trades === 1 ? 'trade' : 'trades'} in ${hist.markets} ${hist.markets === 1 ? 'market' : 'markets'}${hist.first ? `, back to ${monthOf(hist.first)}` : ''}.${hist.elsewhere ? ` ${hist.elsewhere} made on Pacifica’s own app.` : ''}`
          : 'It learns from your first closed trade, here or on Pacifica’s own app.'
  return (
    <section data-skills>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
          {stranger ? 'What it learns' : 'What it has learned'} {h.example && <Ex />}
        </h2>
        <span className="text-[13.5px] font-medium num" style={{ color: 'var(--agent-ink)' }}>
          {stranger ? '6 skills, from your trades' : `${learnedN} of 6 skills`}
        </span>
      </div>
      <p className="text-[14px] mt-2 flex items-center gap-2 num" style={{ color: 'var(--ink-2)' }} data-history-line>
        <Ring size={11} live={reading} /> {status}
      </p>
      <div className={cx('mt-3 grid gap-2', wide ? 'grid-cols-3' : 'grid-cols-1')}>
        {list.map(sk => {
          const on = sk.state === 'learned'
          const isOpen = open === sk.key
          const max = Math.max(0.01, ...sk.bars.map(b => Math.abs(b.pnl)))
          return (
            <div key={sk.key} className="rounded-[18px] min-w-0" style={{ background: 'var(--raised)', boxShadow: on ? 'inset 0 0 0 1px var(--line), inset 3px 0 0 var(--agent)' : 'inset 0 0 0 1px var(--line)' }} data-skill={sk.key} data-state={sk.state}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : sk.key)} className="press w-full text-left px-4 py-3.5" disabled={!sk.bars.length}>
                <span className="flex items-center justify-between gap-3">
                  <span className="strong text-[16.5px]">{sk.name}</span>
                  <span className="flex items-center gap-1.5 text-[12.5px] font-medium num" style={{ color: on ? 'var(--agent-ink)' : 'var(--ink-3)' }}>
                    <Ring size={10} color={on ? undefined : 'var(--ink-3)'} />
                    {on ? 'learned' : sk.need > 0 ? `${stranger ? 'after' : ''} ${sk.need}${stranger ? '' : ' more'} ${sk.need === 1 ? 'trade' : 'trades'}`.trim() : 'waiting for a strategy'}
                  </span>
                </span>
                {sk.line ? (
                  <span className="block text-[14.5px] leading-snug mt-1.5" style={{ color: on ? 'var(--ink)' : 'var(--ink-2)' }}>
                    {sk.line}
                  </span>
                ) : (
                  <span className="block text-[14.5px] leading-snug mt-1.5" data-skill-ask>
                    <span style={{ color: 'var(--ink)' }}>{SKILL_ASK[sk.key].q}</span> <span style={{ color: 'var(--ink-2)' }}>{SKILL_ASK[sk.key].does}</span>
                  </span>
                )}
                {sk.bars.length > 0 && !isOpen && (
                  <span className="block text-[12.5px] font-medium mt-2" style={{ color: 'var(--ink-3)' }}>
                    From {sk.n} of your trades · see them
                  </span>
                )}
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    <div className="px-4 pb-3.5 grid gap-2" data-skill-bars>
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
    </section>
  )
}
