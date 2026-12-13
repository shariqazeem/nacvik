'use client'

import Link from 'next/link'
import { useMemo } from 'react'
import { usePublicAgent, usePublicAgents, type PublicAgent, type PublicOrder, type PublicSide } from '@/lib/client/agent'
import { px, usd } from '@/lib/client/format'
import { shortAddr, useWide } from '@/components/venue/lib'
import { Beside } from '../Beside'
import { signed, tone } from '../bits'
import { JOBS } from '../state'
import { Cells, dayOf, Hd, hm, Lab, Mark, Rec, RuleRow, WhoMark } from './kit'

/**
 * An agent in public (/r/<name>), as the desk draws it: let a stranger check its record. The plate, its practice
 * and real trades beside its trader's, its real orders each with its stop (losses included), the rules it trades
 * by and where each came from, and on a desktop its work with times and other public agents, newest first.
 * Opt-in by its trader; never ranked by profit.
 */

const date = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const when = (sec: number) => {
  const d = dayOf(sec)
  return `${d || 'today'} ${hm(sec)}`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const HOW: Record<string, string> = { stop: 'stop filled', target: 'take profit filled', liquidated: 'liquidated', you: 'closed by its trader', agent: 'closed by the agent', settled: 'settled' }

function statusOf(a: PublicAgent['agent']): string {
  if (a.mode === 'auto') return 'Trades real USDC on its own'
  if (a.mode === 'ask') return 'Asks its trader before each real trade'
  return a.status === 'learning' ? 'Learning how its trader trades' : 'Practising, with practice money'
}

/** A rule's reason is written to its trader; in public, "From your…" only repeats its source, and "Your" is its trader's. */
function publicWhy(why: string | null | undefined): string | null {
  const w = (why ?? '').trim()
  if (!w || /^From your\b/i.test(w)) return null
  return w.replace(/^Your\b/, 'Its trader’s')
}

export function PublicDesk({ name, initial }: { name: string; initial?: PublicAgent | null }) {
  // The server already read this agent: the page arrives filled, and a missing one needs no request at all.
  const q = usePublicAgent(initial === null ? null : name)
  const a = q.data ?? initial ?? null
  const pending = initial === undefined && q.isPending
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-public={a ? 'on' : pending ? 'loading' : 'none'}>
      <header className="sticky top-0 z-30" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="h-[56px] px-4 lg:px-6 flex items-center justify-between gap-3">
          <Link href="/" className="press flex items-center gap-2.5" aria-label="Nacvik">
            <Mark size={13} />
            <span className="k-word">nacvik</span>
          </Link>
          <Link href="/" className="k-btn sm" data-public-start>
            Train your own
          </Link>
        </div>
      </header>
      {a ? <Body a={a} /> : pending ? <Loading /> : <None name={name} />}
    </div>
  )
}

function Loading() {
  return (
    <div className="k-page px-4 pt-4 grid gap-3" aria-busy>
      <span className="skel block h-[120px]" />
      <span className="skel block h-[64px]" />
      <span className="skel block h-[200px]" />
    </div>
  )
}

function None({ name }: { name: string }) {
  return (
    <div className="k-page px-4 pt-8" data-public-none>
      <h1 className="k-disp" style={{ fontSize: 28, lineHeight: '30px' }}>
        {name ? <>There’s no public agent called “{name}”.</> : 'There’s no public agent by that name.'}
      </h1>
      <p className="text-[15px] leading-[21px] mt-2" style={{ color: 'var(--ink-2)' }}>
        Its trader may have switched the page off, or the name may be different. Agents are public only when their trader chooses.
      </p>
      <Link href="/agents" className="k-btn line mt-5">
        See public agents
      </Link>
    </div>
  )
}

function Body({ a }: { a: PublicAgent }) {
  const wide = useWide()
  const calls = a.calls
  const you = a.real.you
  const its = a.real.agent
  const steps = useMemo(() => [...a.steps].sort((x, y) => y.at - x.at), [a.steps])
  const orders = useMemo(() => [...a.orders].sort((x, y) => y.at - x.at), [a.orders])
  const curve = (s: PublicSide) => [0, ...s.curve.map(c => c.pnl)]
  const hasCurve = calls.curve.length > 0 || you.curve.length > 0

  const plate = (
    <div className="k-plate" data-public-plate>
      <div className="hdr">
        <Mark size={17} />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold leading-tight">{a.name}’s agent</span>
          <span className="k-small">{statusOf(a.agent)}</span>
        </span>
      </div>
      <div>
        <Lab>Learned from</Lab>
        <span className="v k-num">{you.trades ? `${plural(you.trades, 'trade')} of its trader’s` : 'its trader’s trades'}</span>
      </div>
      <div className="since">
        <Lab>Public since</Lab>
        <span className="v k-num">{date(a.publicSince)}</span>
      </div>
    </div>
  )
  // The strategy is written to its trader ("You trade SOL…"), so here it reads as a quote.
  const strategy = (
    <div className="px-4 pb-3" data-public-headline>
      <p className="text-[16px] leading-[22px] font-[560] max-w-[620px]">{a.agent.headline ? `“${a.agent.headline}”` : 'It hasn’t written a strategy yet. It needs five of its trader’s closed trades first.'}</p>
      <p className="k-small mt-1">
        {a.agent.headline ? (a.agent.by === 'claude' ? 'Written by Claude from its trader’s own trades' : 'Written from its trader’s own trades') : 'Public'}
        {a.agent.startedAt ? ` · trading since ${date(a.agent.startedAt)}` : ''}
        {a.wallet ? ` · ${shortAddr(a.wallet, 4, 4)}` : ''}
      </p>
    </div>
  )
  const cells = (
    <Cells
      items={[
        { key: 'calls', l: <><i className="k-its" /> practice</>, v: calls.trades ? signed(calls.pnl) : 'none yet', tone: calls.trades ? tone(calls.pnl) : 'var(--ink-3)', s: calls.trades ? `${calls.trades} · ${calls.wins} won · no money` : 'practice money' },
        { key: 'its', l: <><i className="k-its" /> real</>, v: its.trades ? signed(its.pnl) : 'none yet', tone: its.trades ? tone(its.pnl) : 'var(--ink-3)', s: its.trades ? `${its.trades} · ${its.wins} won` : 'real USDC' },
        { key: 'you', l: <><i className="k-you" /> its trader</>, v: you.trades ? signed(you.pnl) : 'none yet', tone: you.trades ? tone(you.pnl) : 'var(--ink-3)', s: you.trades ? `${you.trades} · ${you.wins} won` : 'real USDC' },
      ]}
    />
  )
  const beside = hasCurve ? (
    <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }} data-public-beside>
      <div className="max-w-[420px]">
        <Beside r={{ you: { pnl: you.pnl, trades: you.trades, curve: curve(you) }, agent: { pnl: calls.pnl, trades: calls.trades, curve: curve(calls) } }} height={wide ? 132 : 120} names={['Trader', 'Practice']} />
      </div>
      <p className="k-small mt-2">A practice trade uses practice money on live prices and closes like a real one. The agent says it’s ready from them, and its trader decides whether to unlock it.</p>
    </div>
  ) : null

  const orderList = (
    <div data-public-orders>
      <Hd l="Real orders, each with its stop" r={orders.length ? `${orders.length} · Solana` : 'Solana'} />
      {orders.length ? orders.slice(0, 20).map((o, i) => <OrderRow key={`${o.at}-${i}`} o={o} />) : <p className="px-4 pb-3 k-small">No real orders yet.</p>}
    </div>
  )
  const deposits = a.deposits.length ? (
    <div data-public-deposits>
      <Hd l="Deposits" r="USDC" />
      {a.deposits.map((d, i) => (
        <div key={i} className="k-pos">
          <span className="w" />
          <span className="min-w-0">
            <span className="m">{usd(d.amount)} USDC</span>
            <span className="s">{date(d.at)}</span>
          </span>
          <span className="v">
            {d.tx ? (
              <a href={`https://solscan.io/tx/${d.tx}`} target="_blank" rel="noreferrer" className="underline underline-offset-2 text-[13px] font-medium" data-public-tx>
                on Solscan
              </a>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  ) : null

  const rules = (
    <div data-public-playbook>
      <Hd l="The rules it trades by" r={a.playbook.length ? `${a.playbook.length}` : undefined} />
      {a.playbook.length ? (
        a.playbook.map((r, i) => {
          const from = r.source === 'correction' ? 'From its trader’s correction' : r.source === 'lesson' ? (r.fromTrade ? `From its trader’s trade ${r.fromTrade}` : 'From a lesson on its trader’s trades') : 'From its trader’s own trades'
          const why = publicWhy(r.why)
          return (
            <div key={r.key + i} style={{ opacity: r.active ? 1 : 0.55 }} data-public-rule>
              <RuleRow r={r.text} f={`${from} · ${date(r.at)}${why ? ` · ${why}` : ''}${r.locked ? ' · always on' : r.active ? '' : ' · switched off'}`} v={r.impact != null ? signed(r.impact) : undefined} tone={r.impact == null ? undefined : r.impact > 0 ? 'var(--up)' : 'var(--ink-3)'} />
            </div>
          )
        })
      ) : (
        <p className="px-4 pb-3 k-small">No rules yet. It writes them after five of its trader’s closed trades, and each correction adds one.</p>
      )}
    </div>
  )

  const work = (n: number) => (
    <div data-public-steps>
      <Hd l="Its work" r="with times" />
      {steps.length ? (
        steps.slice(0, n).map(s => (
          <Rec key={s.id} t={when(s.at)} who="it" v={s.money != null ? signed(s.money) : undefined} tone={s.money != null ? tone(s.money) : undefined}>
            <b className="font-semibold">{s.skipped ? 'Skips' : (JOBS.find(j => j.key === s.job)?.verb ?? 'Does')}.</b> <span style={{ color: 'var(--ink-2)' }}>{s.text}</span>
            <span className="k-small"> {s.account === 'real' ? 'real USDC' : s.job === 'learn' || s.job === 'notice' ? '' : 'no money'}</span>
          </Rec>
        ))
      ) : (
        <p className="px-4 pb-3 k-small">Nothing yet.</p>
      )}
    </div>
  )

  const foot = (
    <div className="px-4 py-4" style={{ borderTop: '1px solid var(--line)' }} data-public-foot>
      <p className="k-small">Past trades, shown with their losses. Not advice, and not a promise. Real USDC can be lost.</p>
      <Link href="/" className="k-btn w-full mt-3">
        Train your own agent
      </Link>
    </div>
  )

  if (!wide)
    return (
      <div className="k-page" data-public-body>
        <div className="px-4 pt-3 pb-3">{plate}</div>
        {strategy}
        <div style={{ borderTop: '1px solid var(--line)' }}>{cells}</div>
        {beside}
        {orderList}
        {rules}
        {deposits}
        {work(8)}
        {foot}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(320px, 27vw, 384px) minmax(0, 1fr) clamp(288px, 28vw, 400px)' }} data-public-body>
      <div className="k-stick">
        <div className="p-4">{plate}</div>
        {strategy}
        {deposits}
        {foot}
      </div>
      <div>
        {cells}
        {beside}
        {orderList}
        {rules}
      </div>
      <div className="k-stick">
        {work(20)}
        <Others name={a.name} />
      </div>
    </div>
  )
}

/** A real order: who placed it, its size, its stop, how it ended, and what it made or cost. */
function OrderRow({ o }: { o: PublicOrder }) {
  const s = [o.fill != null ? `in ${px(o.fill)}` : 'fill not shown yet', o.stop != null ? `stop ${px(o.stop)}` : 'no stop', o.target != null ? `take profit ${px(o.target)}` : null, o.exit != null ? `out ${px(o.exit)}` : null, o.how ? (HOW[o.how] ?? o.how) : null].filter(Boolean).join(' · ')
  return (
    <div className="k-pos" data-public-order>
      <span className="w">
        <WhoMark who={o.who === 'agent' ? 'it' : 'you'} />
      </span>
      <span className="min-w-0">
        <span className="m">
          {o.side === 'long' ? 'Long' : 'Short'} {o.symbol} · ${o.marginUsd} at {o.leverage}×
        </span>
        <span className="s">
          {s} · {when(o.at)}
        </span>
        {o.why && <span className="s">{o.why}</span>}
      </span>
      <span className="v" style={{ color: o.pnl != null ? tone(o.pnl) : 'var(--ink-3)' }}>
        {o.pnl != null ? signed(o.pnl) : 'open'}
      </span>
    </div>
  )
}

/** Other public agents, newest first; never ranked by what they made. */
function Others({ name }: { name: string }) {
  const q = usePublicAgents()
  const list = (q.data?.agents ?? []).filter(x => x.name !== name).slice(0, 6)
  if (!list.length) return null
  return (
    <div data-public-others>
      <Hd l="Other public agents" r="newest first" />
      {list.map(x => (
        <Link key={x.name} href={`/r/${encodeURIComponent(x.name)}`} className="k-pos press">
          <span className="w">
            <WhoMark who="it" />
          </span>
          <span className="min-w-0">
            <span className="m">{x.name}’s agent</span>
            <span className="s">
              public since {date(x.publicSince)} · {plural(x.calls.trades, 'practice trade')}, {plural(x.real.you.trades + x.real.agent.trades, 'real trade')}
            </span>
          </span>
          <span className="v" />
        </Link>
      ))}
    </div>
  )
}
