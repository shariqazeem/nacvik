'use client'

import { useQuery } from '@tanstack/react-query'

import Link from 'next/link'
import { useState } from 'react'
import toast from 'react-hot-toast'
import type { Rule } from '@/lib/agent/learn'
import { MIN_TRADES } from '@/lib/agent/learn'
import { held, px, usd } from '@/lib/client/format'
import { useAgentAction, useMe, useSession, type Me } from '@/lib/client/hooks'
import type { PositionView } from '@/lib/views'
import { Sheet, useNow } from '../kit'
import { plain } from '../trade/Trades'
import { cx } from '../ui'
import { AgentRing, LearningRing } from './AgentMarks'
import { Race, type RacePoint } from './Race'

/** Agent trades it needs before going live is offered: one good week on practice isn't a record. */
export const LIVE_AFTER = 5

/**
 * Your agent, in the order you meet it: a ring that fills one part per trade you close; then your
 * strategy as a few short rules, each with the money behind it, and one button to start it; then the
 * race, you and it from the same $1,000 on the same prices, with its trades and the reason for each.
 */
export function AgentScreen() {
  const session = useSession()
  const me = useMe()
  if (!session.isLoading && !session.data?.wallet) return <Intro />
  const d = me.data
  if (!d)
    return (
      <div className="max-w-[1100px] mx-auto px-4 md:px-8 pt-6">
        <div className="h-[300px] rounded-[28px] bg-paper-2 animate-pulse" />
      </div>
    )
  const a = d.agent
  if (a.status === 'learning' || !a.learned?.strategy) return <Learning me={d} />
  if (a.status === 'ready') return <Ready me={d} />
  return <Trading me={d} />
}

function Page({ children }: { children: React.ReactNode }) {
  return <div className="max-w-[1100px] mx-auto px-4 md:px-8 pt-5 md:pt-10 pb-28 md:pb-16">{children}</div>
}

function Intro() {
  return (
    <Page>
      <div className="max-w-[560px]">
        <LearningRing done={0} size={72} />
        <h1 className="font-heading font-black tight text-[36px] md:text-[48px] leading-[1.02] mt-6">Your agent learns from your trades.</h1>
        <p className="text-[17px] text-ink-2 mt-4 leading-snug">Close 5 practice trades. It writes your strategy from them, your best moves minus your mistakes, then trades it beside you with its own $1,000 practice USDC.</p>
        <Link href="/trade" className="mt-7 h-[56px] w-full sm:w-auto sm:px-8 rounded-[16px] bg-ink text-white text-[17px] font-semibold inline-grid place-items-center press">
          Place a practice trade
        </Link>
        <p className="text-[13px] text-ink-3 mt-3">No wallet needed to practise.</p>
      </div>
    </Page>
  )
}

function Learning({ me }: { me: Me }) {
  const l = me.agent.learned
  const done = Math.min(MIN_TRADES, l?.trades ?? me.you.stats.trades)
  const left = Math.max(0, MIN_TRADES - done)
  return (
    <Page>
      <div className="grid md:grid-cols-[minmax(0,1fr)_400px] gap-10 items-start">
        <div>
          <div className="flex items-center gap-5">
            <LearningRing done={done} size={88} />
            <div>
              <div className="num text-[15px] font-semibold text-ink-3">
                {done} of {MIN_TRADES} trades
              </div>
              <h1 className="font-heading font-black tight text-[32px] md:text-[44px] leading-[1.02] mt-1">Your agent is learning you.</h1>
            </div>
          </div>
          <p className="text-[17px] text-ink-2 mt-5 leading-snug max-w-[560px]">
            {left === 0
              ? 'It has your 5 trades and is writing your strategy now.'
              : `${left} more ${left === 1 ? 'trade' : 'trades'}, on a Hard Day or in practice. Then it writes your strategy from them, what you do when you win minus what cost you, and trades it beside you.`}
          </p>
          <div className="mt-6 flex gap-2 flex-wrap">
            <Link href="/day/play" className="h-[52px] px-6 rounded-[15px] bg-ink text-white text-[16px] font-semibold inline-grid place-items-center press">
              Play a Hard Day
            </Link>
            <Link href="/trade" className="h-[52px] px-6 rounded-[15px] border border-line text-[16px] font-semibold inline-grid place-items-center press hover:border-ink">
              Practise today
            </Link>
          </div>
        </div>
        <div className="grid gap-2.5">
          <h2 className="text-[13px] font-semibold text-ink-3">What it noticed so far</h2>
          <NoticedList me={me} />
        </div>
      </div>
    </Page>
  )
}

type DayNote = { run: number; label: string | null; note: string | null; pnl: number; playedAt: number }

/** Its notes on your trades, practice and Hard Days together, newest first. */
function NoticedList({ me }: { me: Me }) {
  const days = useQuery({
    queryKey: ['days-home', me.wallet],
    queryFn: async () => {
      const r = await fetch('/api/days', { cache: 'no-store' })
      return r.ok ? ((await r.json()) as { record: DayNote[] }) : { record: [] }
    },
  })
  const items = [
    ...me.you.closed.map(p => ({ at: p.closed_at ?? p.opened_at, el: <Noticed key={`p${p.id}`} p={p} /> })),
    ...(days.data?.record ?? [])
      .filter(d => d.label)
      .map(d => ({ at: d.playedAt, el: <NoticedDay key={`d${d.run}`} d={d} /> })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
  if (!items.length) return <p className="text-[15px] text-ink-2 leading-snug">Nothing yet. Every trade you make comes back here with its note: the trend you traded, your leverage, your stop, what went right and wrong.</p>
  return <>{items.map(i => i.el)}</>
}

function NoticedDay({ d }: { d: DayNote }) {
  return (
    <Link href={`/day/${d.run}`} className="block rounded-[18px] bg-paper-2 px-4 py-3 press">
      <div className="flex items-baseline gap-2">
        <span className="font-semibold text-[15px]">{d.label}</span>
        <span className={cx('num ml-auto font-bold', d.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(d.pnl, { sign: true })}</span>
      </div>
      {d.note && (
        <p className="mt-1 flex gap-2 text-[14px] text-ink-2 leading-snug">
          <AgentRing size={12} className="mt-[4px]" />
          {d.note}
        </p>
      )}
    </Link>
  )
}

function Noticed({ p }: { p: PositionView }) {
  const pnl = p.pnl ?? 0
  const line = p.note ? (p.note.bad[0] ?? p.note.good[0]) : null
  return (
    <div className="rounded-[18px] bg-paper-2 px-4 py-3">
      <div className="flex items-baseline gap-2">
        <span className="font-semibold text-[15px]">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
        </span>
        <span className={cx('num ml-auto font-bold', pnl >= 0 ? 'text-up' : 'text-down')}>{usd(pnl, { sign: true })}</span>
      </div>
      {line && (
        <p className="mt-1 flex gap-2 text-[14px] text-ink-2 leading-snug">
          <AgentRing size={12} className="mt-[4px]" />
          {line}
        </p>
      )}
    </div>
  )
}

/** The strategy as short rules, each with what it cost or made you. */
function Rules({ me }: { me: Me }) {
  const s = me.agent.learned?.strategy
  if (!s) return null
  const lines: Rule[] = s.lines?.length ? s.lines : s.rules.map((t, i) => ({ key: String(i), text: t }))
  return (
    <ol className="grid">
      {lines.map((r, i) => (
        <li key={r.key} className="flex gap-4 py-3.5 border-t border-line first:border-t-0">
          <span className="num text-[13px] text-ink-3 w-4 pt-1 shrink-0">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[18px] font-bold leading-snug">{r.text}</div>
            {r.why && <div className="text-[14px] text-ink-2 mt-0.5 leading-snug">{r.why}</div>}
          </div>
          {r.impact != null && <span className={cx('num text-[15px] font-bold shrink-0 pt-1', r.impact >= 0 ? 'text-up' : 'text-down')}>{usd(r.impact, { sign: true })}</span>}
        </li>
      ))}
    </ol>
  )
}

function Ready({ me }: { me: Me }) {
  const action = useAgentAction()
  const l = me.agent.learned!
  const start = () =>
    action.mutate('start', {
      onSuccess: () => toast.success('Your agent is trading your strategy beside you, on practice USDC.'),
      onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t start your agent.'),
    })
  return (
    <Page>
      <div className="grid md:grid-cols-[minmax(0,1fr)_380px] gap-10 items-start">
        <div>
          <div className="flex items-center gap-3">
            <LearningRing done={MIN_TRADES} size={40} />
            <span className="text-[15px] font-semibold text-ink-3">It knows you, from your {l.trades} trades</span>
          </div>
          <h1 className="font-heading font-black tight text-[34px] md:text-[46px] leading-[1.02] mt-4">Your strategy, from your own trades.</h1>
          <div className="mt-6">
            <Rules me={me} />
          </div>
        </div>
        <div className="md:sticky md:top-[92px] rounded-[24px] bg-paper-2 p-5 md:p-6">
          <h2 className="font-heading font-black tight text-[24px] leading-tight">Start your agent</h2>
          <p className="text-[15px] text-ink-2 mt-2 leading-snug">It trades these rules with its own $1,000 practice USDC, beside you, on the same real-time prices. You both keep trading; you see who does better.</p>
          <button onClick={start} disabled={action.isPending} className="mt-5 h-[56px] w-full rounded-[16px] bg-ink text-white text-[17px] font-semibold press disabled:opacity-50">
            {action.isPending ? 'Starting…' : 'Start your agent'}
          </button>
          <p className="text-[12.5px] text-ink-3 mt-3">Practice only. Pause it any time. Its strategy updates every time you close a trade.</p>
        </div>
      </div>
    </Page>
  )
}

function points(ps: PositionView[], from: number): RacePoint[] {
  return ps.filter(p => p.closed_at && p.closed_at >= from).map(p => ({ at: p.closed_at!, pnl: p.pnl ?? 0 }))
}

export function raceOf(me: Me | undefined, now: number) {
  if (!me) return null
  const from = me.agent.startedAt ?? Math.min(...me.agent.closed.map(p => p.opened_at), now - 86_400)
  const you = points(me.you.closed, from)
  const agent = points(me.agent.closed, from)
  const youOpen = me.you.open.filter(p => p.opened_at >= from).reduce((s, p) => s + (p.upnl ?? 0), 0)
  const agentOpen = me.agent.open.reduce((s, p) => s + (p.upnl ?? 0), 0)
  const youTotal = you.reduce((s, p) => s + p.pnl, 0) + youOpen
  const agentTotal = agent.reduce((s, p) => s + p.pnl, 0) + agentOpen
  const youTrades = me.you.closed.filter(p => (p.closed_at ?? 0) >= from).length
  const agentTrades = me.agent.closed.length
  return { from, you, agent, youOpen, agentOpen, youTotal, agentTotal, youTrades, agentTrades, ahead: agentTotal - youTotal, ready: agentTrades >= LIVE_AFTER && agentTotal > youTotal && agentTotal > 0 }
}

function Trading({ me }: { me: Me }) {
  const action = useAgentAction()
  const now = useNow(5_000)
  const [all, setAll] = useState(false)
  const r = raceOf(me, now)!
  const a = me.agent
  const paused = a.status === 'paused'
  const lead = Math.abs(r.ahead)
  const fresh = r.agentTrades === 0 && r.youTrades === 0 && Math.abs(r.youOpen) + Math.abs(r.agentOpen) < 0.005
  const headline = fresh ? 'It’s trading beside you now.' : lead < 0.01 ? 'Even so far.' : r.ahead > 0 ? `It’s ${usd(lead)} ahead of you.` : `You’re ${usd(lead)} ahead of it.`
  const since = new Date(r.from * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const trades = [...a.open, ...a.closed]
  const toggle = () =>
    action.mutate(paused ? 'start' : 'pause', {
      onSuccess: () => toast.success(paused ? 'Your agent is trading again.' : 'Paused. It keeps learning from your trades.'),
      onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t change your agent.'),
    })
  return (
    <Page>
      <div className="flex items-center gap-2.5">
        <AgentRing size={16} />
        <span className="text-[14px] font-semibold text-ink-2">{paused ? 'Paused' : 'Trading your strategy beside you'}</span>
        <button onClick={toggle} disabled={action.isPending} className="ml-auto h-9 px-3.5 rounded-full border border-line text-[13.5px] font-semibold press hover:border-ink disabled:opacity-50">
          {paused ? 'Start again' : 'Pause'}
        </button>
      </div>
      <h1 className="font-heading font-black tight text-[34px] md:text-[48px] leading-[1.02] mt-4">{headline}</h1>
      <p className="text-[15px] text-ink-3 mt-2">
        Since {since}: the same $1,000 practice USDC each, the same real-time prices. {r.youTrades} {r.youTrades === 1 ? 'trade' : 'trades'} by you, {r.agentTrades} by your agent.
      </p>
      <Race you={r.you} agent={r.agent} youOpen={r.youOpen} agentOpen={r.agentOpen} from={r.from} to={now} className="h-[220px] md:h-[300px] mt-6" big />

      {r.ready ? (
        <Link href="/live" className="mt-6 flex items-center gap-4 rounded-[22px] bg-ink text-white p-5 press">
          <div className="min-w-0 flex-1">
            <div className="font-heading font-black text-[22px] tight leading-tight">It beat you. Take it live?</div>
            <div className="text-[14px] text-white/70 mt-1">Your strategy, your real USDC on Pacifica, inside limits you set.</div>
          </div>
          <span className="text-[24px]">→</span>
        </Link>
      ) : (
        <p className="mt-5 text-[14px] text-ink-2 leading-snug">
          {r.agentTrades < LIVE_AFTER ? `Going live opens once it has closed ${LIVE_AFTER} trades of its own and is ahead of you (${r.agentTrades} so far).` : 'Going live opens when it’s ahead of you.'}{' '}
          <Link href="/live" className="font-semibold text-ink underline underline-offset-2">
            How going live works
          </Link>
        </p>
      )}

      <div className="grid md:grid-cols-2 gap-10 mt-12">
        <section>
          <h2 className="font-heading font-black tight text-[24px]">Its trades</h2>
          <div className="grid gap-2.5 mt-4">
            {trades.length ? trades.slice(0, 6).map(p => <AgentTrade key={p.id} p={p} now={now} />) : <p className="text-[15px] text-ink-2 leading-snug">It checks your markets every minute and trades when your setup shows up. Its first trade lands here with the reason it got in.</p>}
            {trades.length > 6 && (
              <button onClick={() => setAll(true)} className="text-left text-[14px] font-semibold text-ink-2 hover:text-ink">
                All {trades.length} →
              </button>
            )}
          </div>
        </section>
        <section>
          <h2 className="font-heading font-black tight text-[24px]">Its strategy</h2>
          <p className="text-[14px] text-ink-3 mt-1">From your {a.learned?.trades ?? 0} trades. It updates every time you close one.</p>
          <div className="mt-3">
            <Rules me={me} />
          </div>
        </section>
      </div>
      <Sheet open={all} onClose={() => setAll(false)} title="Your agent’s trades" wide>
        <div className="grid gap-2.5">
          {trades.map(p => (
            <AgentTrade key={p.id} p={p} now={now} />
          ))}
        </div>
      </Sheet>
    </Page>
  )
}

function AgentTrade({ p, now }: { p: PositionView; now: number }) {
  const pnl = p.status === 'open' ? (p.upnl ?? 0) : (p.pnl ?? 0)
  const how = p.status === 'open' ? `open ${held(now - p.opened_at)}` : p.reason === 'target' ? 'take profit' : p.reason === 'stop' ? 'stop loss' : p.reason === 'liquidated' ? 'liquidated' : 'closed'
  return (
    <div className="rounded-[18px] border border-line px-4 py-3">
      <div className="flex items-baseline gap-2">
        <AgentRing size={12} className="self-center" />
        <span className="font-semibold text-[15px]">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
        </span>
        <span className="text-[13px] text-ink-3">· {how}</span>
        <span className={cx('num ml-auto font-bold', pnl >= 0 ? 'text-up' : 'text-down')}>{usd(pnl, { sign: true })}</span>
      </div>
      <div className="num text-[12.5px] text-ink-3 mt-1">
        from {px(p.entry)}
        {p.stop ? ` · stop loss ${px(p.stop)}` : ''}
        {p.target ? ` · take profit ${px(p.target)}` : ''}
      </div>
      {p.why && <p className="text-[14px] text-ink-2 mt-1.5 leading-snug">“{plain(p.why)}”</p>}
    </div>
  )
}
