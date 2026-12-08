'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { usePublicAgent, usePublicAgents, useSetPublic, type PublicAgent, type PublicOrder, type PublicSide } from '@/lib/client/agent'
import { px, usd } from '@/lib/client/format'
import { tell } from '@/components/venue/bits'
import { shortAddr } from '@/components/venue/lib'
import { Beside } from './PassView'
import { cx, Dot, Ring, signed, tone } from './bits'
import { JOBS, useHx } from './state'

/**
 * An agent in public, at /r/<name>: its calls beside its trader's real trades, both real records, the rules
 * it trades by and where each came from, its steps with times, and its real orders with their stops. Every
 * number is the server's. Nothing here is an example: an empty part says what is true.
 */

function Logo({ size = 20 }: { size?: number }) {
  return (
    <span className="inline-flex items-center leading-none" style={{ fontSize: size, gap: size * 0.36, fontWeight: 900, letterSpacing: '-0.035em' }}>
      <span className="inline-flex items-center" style={{ gap: size * 0.2 }}>
        <Dot size={size * 0.56} />
        <Ring size={size * 0.56} />
      </span>
      nacvik
    </span>
  )
}

const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const time = (sec: number) => new Date(sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const when = (sec: number) => `${day(sec)}, ${time(sec)}`
/** What it does now: learns, makes calls (no money), asks before each real trade, or trades real USDC on its own. */
function statusOf(a: PublicAgent['agent']): string {
  if (a.mode === 'auto') return 'trades real USDC on its own'
  if (a.mode === 'ask') return 'asks its trader before each real trade'
  return a.status === 'learning' ? 'learning how its trader trades' : 'making calls, no money yet'
}
const HOW: Record<string, string> = { stop: 'stop filled', target: 'take profit filled', liquidated: 'liquidated', you: 'closed by the trader', agent: 'closed by the agent', settled: 'settled' }

function Panel({ children, className = '', ...rest }: { children: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <section {...rest} className={cx('min-w-0 rounded-[24px] p-5 lg:p-6', className)} style={{ background: 'var(--panel)' }}>
      {children}
    </section>
  )
}
const H2 = ({ children }: { children: ReactNode }) => <h2 className="sent text-[20px] lg:text-[22px] leading-none">{children}</h2>
const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="text-[15px] leading-snug mt-3" style={{ color: 'var(--ink-2)' }}>
    {children}
  </p>
)

function Side({ who, s, label, unit = 'trade' }: { who: 'agent' | 'trader'; s: Pick<PublicSide, 'trades' | 'wins' | 'pnl'> & Partial<PublicSide>; label?: string; unit?: 'trade' | 'call' }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
        {who === 'agent' ? <Ring size={11} /> : <Dot size={9} />} {label ?? (who === 'agent' ? 'The agent' : 'Its trader')}
      </div>
      <div className="wide num text-[30px] lg:text-[38px] leading-none mt-1.5" style={{ color: s.trades ? tone(s.pnl) : 'var(--ink-3)' }}>
        {s.trades ? signed(s.pnl) : '$0.00'}
      </div>
      <div className="text-[14px] num mt-1.5" style={{ color: 'var(--ink-2)' }}>
        {s.trades ? `${s.trades} ${s.trades === 1 ? unit : `${unit}s`}, ${s.wins} won` : `No closed ${unit}s yet`}
      </div>
      {s.trades > 0 && s.best != null && s.worst != null && (
        <div className="text-[13px] num mt-0.5" style={{ color: 'var(--ink-3)' }}>
          best {signed(s.best)} · worst {signed(s.worst)}
        </div>
      )}
    </div>
  )
}

function Order({ o }: { o: PublicOrder }) {
  return (
    <div className="py-3" style={{ borderTop: '1px solid var(--line)' }} data-public-order>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[15.5px] font-semibold num flex items-center gap-2 min-w-0">
          {o.who === 'agent' ? <Ring size={11} /> : <Dot size={9} />}
          <span>
            {o.side === 'long' ? 'Long' : 'Short'} {o.symbol} · ${o.marginUsd} at {o.leverage}×
          </span>
        </span>
        <span className="num font-semibold text-[15.5px] shrink-0" style={{ color: o.pnl != null ? tone(o.pnl) : 'var(--ink-3)' }}>
          {o.pnl != null ? signed(o.pnl) : 'open'}
        </span>
      </div>
      <div className="text-[13.5px] num mt-1 leading-snug" style={{ color: 'var(--ink-2)' }}>
        {o.fill != null ? `In at ${px(o.fill)}` : 'Fill not shown yet'} · {o.stop != null ? `stop ${px(o.stop)}` : 'no stop'}
        {o.target != null ? ` · take profit ${px(o.target)}` : ''}
        {o.exit != null ? ` · out at ${px(o.exit)}` : ''}
        {o.how ? ` · ${HOW[o.how] ?? o.how}` : ''}
      </div>
      {o.why && (
        <div className="text-[13.5px] mt-1 leading-snug" style={{ color: 'var(--ink-2)' }}>
          {o.why}
        </div>
      )}
      <div className="text-[12.5px] num mt-1" style={{ color: 'var(--ink-3)' }}>
        {o.who === 'agent' ? 'Placed by the agent' : 'Placed by the trader'} · {when(o.at)}
        {o.closedAt ? ` to ${when(o.closedAt)}` : ''} · real USDC
      </div>
    </div>
  )
}

/**
 * A rule's reason is written to its trader. In public, "From your correction…" and "From your trades." only
 * repeat the source line under it, so they go; a reason that starts with "Your" is about its trader.
 */
function publicWhy(why: string | null | undefined): string | null {
  const w = (why ?? '').trim()
  if (!w || /^From your\b/i.test(w)) return null
  return w.replace(/^Your\b/, 'Its trader’s')
}

export function PublicAgentView({ name, initial }: { name: string; initial?: PublicAgent | null }) {
  // The server already read this agent: the page arrives filled, and a missing one needs no request at all.
  const q = usePublicAgent(initial === null ? null : name)
  const a = q.data ?? initial ?? null
  const pending = initial === undefined && q.isPending
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-public={a ? 'on' : pending ? 'loading' : 'none'}>
      <header className="sticky top-0 z-30" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="mx-auto max-w-[1180px] px-5 lg:px-10 h-[57px] lg:h-[64px] flex items-center justify-between gap-3">
          <Link href="/" aria-label="Nacvik">
            <Logo size={20} />
          </Link>
          <Link href="/" className="press h-10 px-4 rounded-full text-[14px] font-semibold flex items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-public-start>
            Get your agent
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-6 lg:pt-10 pb-16">{a ? <Body a={a} /> : pending ? <Loading /> : <None name={name} />}</main>
    </div>
  )
}

function Loading() {
  return (
    <div className="grid gap-4" aria-busy>
      <span className="skel block h-[18px] w-[180px]" />
      <span className="skel block h-[40px] w-[70%]" />
      <span className="skel block h-[220px] w-full !rounded-[24px]" />
    </div>
  )
}

function None({ name }: { name: string }) {
  return (
    <div className="max-w-[560px] pt-8" data-public-none>
      <h1 className="sent text-[26px] lg:text-[32px] leading-tight">{name ? <>There’s no public agent called “{name}”.</> : 'There’s no public agent by that name.'}</h1>
      <Quiet>Its trader may have switched the page off, or the name may be different. Agents are public only when their trader chooses.</Quiet>
      <Link href="/" className="press mt-5 inline-flex h-[52px] px-6 rounded-[18px] text-[16px] font-semibold items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
        Get your own agent
      </Link>
    </div>
  )
}

function Body({ a }: { a: PublicAgent }) {
  const pa = a.calls
  const py = a.real.you
  const curve = (s: PublicSide) => [0, ...s.curve.map(c => c.pnl)]
  const hasCurve = pa.curve.length > 0 || py.curve.length > 0
  const steps = [...a.steps].sort((x, y) => y.at - x.at)
  const orders = [...a.orders].sort((x, y) => y.at - x.at)
  const realAny = a.real.agent.trades + a.real.you.trades > 0
  return (
    <>
      <div className="flex items-center gap-2.5 text-[14px]">
        <Ring size={26} live={a.agent.status === 'trading' || a.agent.status === 'asking'} />
        <span>
          <span className="font-semibold" style={{ color: 'var(--agent)' }}>
            {a.name}’s agent
          </span>
          <span className="font-medium"> · {statusOf(a.agent)}</span>
        </span>
      </div>
      {/* The strategy is written to its trader ("You trade SOL…"), so here it reads as a quote. */}
      <h1 className="sent text-[26px] lg:text-[40px] leading-[1.12] mt-3 max-w-[900px]" data-public-headline>
        {a.agent.headline ? `“${a.agent.headline}”` : 'It hasn’t written a strategy yet. It needs five of its trader’s closed trades first.'}
      </h1>
      <p className="text-[13.5px] mt-2.5 num" style={{ color: 'var(--ink-3)' }}>
        {a.agent.headline ? (a.agent.by === 'claude' ? 'Written by Claude from its trader’s own trades. ' : 'Written from its trader’s own trades. ') : ''}
        Public since {day(a.publicSince)}
        {a.agent.startedAt ? ` · trading since ${day(a.agent.startedAt)}` : ''}
        {a.wallet ? ` · ${shortAddr(a.wallet, 4, 4)}` : ''}
      </p>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-4 lg:gap-6 mt-6 lg:mt-8 items-start">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:gap-6">
          <Panel data-public-record="calls">
            <div className="flex items-baseline justify-between gap-3">
              <H2>Its calls beside its trader’s trades</H2>
              <span className="text-[13px] font-medium whitespace-nowrap" style={{ color: 'var(--ink-3)' }}>
                live prices
              </span>
            </div>
            {hasCurve ? (
              <div className="mt-4">
                <Beside r={{ you: { pnl: py.pnl, trades: py.trades, curve: curve(py) }, agent: { pnl: pa.pnl, trades: pa.trades, curve: curve(pa) } }} height={170} names={['Trader', 'Calls']} />
              </div>
            ) : (
              <Quiet>No closed trades or calls yet.</Quiet>
            )}
            <div className="grid grid-cols-2 gap-4 mt-5">
              <Side who="agent" label="Its calls" unit="call" s={pa} />
              <Side who="trader" label="Its trader, real USDC" s={py} />
            </div>
            <p className="text-[13px] leading-snug mt-4" style={{ color: 'var(--ink-3)' }}>
              A call is a trade with no money on live prices, $25 at 3× at most, closed like a real one. The agent earns real trades with them.
            </p>
          </Panel>

          <Panel data-public-record="real">
            <div className="flex items-baseline justify-between gap-3">
              <H2>Real USDC</H2>
              <span className="text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
                Solana mainnet
              </span>
            </div>
            {realAny ? (
              <div className="grid grid-cols-2 gap-4 mt-4">
                <Side who="agent" s={a.real.agent} />
                <Side who="trader" s={a.real.you} />
              </div>
            ) : (
              <Quiet>No closed real trades yet.</Quiet>
            )}
            <div className="mt-4" data-public-orders>
              <div className="text-[13px] font-medium mb-1" style={{ color: 'var(--ink-3)' }}>
                Real orders, each with its stop
              </div>
              {orders.length ? orders.map((o, i) => <Order key={i} o={o} />) : <Quiet>No real orders yet.</Quiet>}
            </div>
            <div className="mt-4" data-public-deposits>
              <div className="text-[13px] font-medium mb-1" style={{ color: 'var(--ink-3)' }}>
                Deposits
              </div>
              {a.deposits.length ? (
                a.deposits.map((d, i) => (
                  <div key={i} className="flex items-baseline justify-between gap-3 py-2 text-[15px] num" style={{ borderTop: '1px solid var(--line)' }}>
                    <span className="font-semibold">{usd(d.amount)} USDC</span>
                    <span style={{ color: 'var(--ink-2)' }}>
                      {day(d.at)}
                      {d.tx && (
                        <>
                          {' · '}
                          <a href={`https://solscan.io/tx/${d.tx}`} target="_blank" rel="noreferrer" className="underline underline-offset-4" data-public-tx>
                            on Solscan
                          </a>
                        </>
                      )}
                    </span>
                  </div>
                ))
              ) : (
                <Quiet>No deposits yet.</Quiet>
              )}
            </div>
          </Panel>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:gap-6">
          <Panel data-public-playbook>
            <H2>The playbook</H2>
            {a.playbook.length ? (
              <div className="mt-2">
                {a.playbook.map((r, i) => (
                  <div key={r.key + i} className="py-3" style={{ borderTop: i ? '1px solid var(--line)' : undefined, opacity: r.active ? 1 : 0.55 }} data-public-rule>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[16px] font-semibold leading-snug">{r.text}</span>
                      {r.impact != null && (
                        <span className="num font-semibold text-[15px] shrink-0" style={{ color: tone(r.impact) }}>
                          {signed(r.impact)}
                        </span>
                      )}
                    </div>
                    {publicWhy(r.why) && (
                      <div className="text-[13.5px] mt-1 leading-snug" style={{ color: 'var(--ink-2)' }}>
                        {publicWhy(r.why)}
                      </div>
                    )}
                    <div className="text-[12.5px] mt-1 num" style={{ color: 'var(--ink-3)' }}>
                      {r.source === 'correction' ? 'From its trader’s correction' : r.source === 'lesson' ? (r.fromTrade ? `From its trader’s trade ${r.fromTrade}, a lesson they both keep` : 'From a lesson on its trader’s trades') : 'From its trader’s own trades'} · {day(r.at)}
                      {r.locked ? ' · always on' : r.active ? '' : ' · switched off'}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Quiet>No rules yet. It writes them after five of its trader’s closed trades, and each correction adds one.</Quiet>
            )}
          </Panel>

          <Panel data-public-steps>
            <H2>Every step, with its time</H2>
            {steps.length ? (
              <div className="mt-2">
                {steps.map((s, i) => (
                  <div key={s.id} className="flex gap-3 py-2.5 text-[15px] leading-snug" style={{ borderTop: i ? '1px solid var(--line)' : undefined }} data-public-step>
                    <span className="num w-[92px] shrink-0 text-[13px] pt-[2px] font-medium" style={{ color: 'var(--ink-3)' }}>
                      {when(s.at)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <b className="font-semibold">{s.skipped ? 'Skips' : (JOBS.find(j => j.key === s.job)?.verb ?? 'Does')}.</b> <span style={{ color: 'var(--ink-2)' }}>{s.text}</span>
                      <span className="text-[12.5px]" style={{ color: 'var(--ink-3)' }}>
                        {' '}
                        {s.account === 'real' ? 'real USDC' : s.job === 'learn' || s.job === 'notice' ? '' : 'no money'}
                      </span>
                    </span>
                    {s.money != null && (
                      <span className="num font-semibold shrink-0" style={{ color: tone(s.money) }}>
                        {signed(s.money)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <Quiet>No steps yet.</Quiet>
            )}
          </Panel>
        </div>
      </div>

      <div className="mt-8 lg:mt-10 flex flex-wrap items-center justify-between gap-4 pt-6" style={{ borderTop: '1px solid var(--line)' }}>
        <p className="text-[15px] leading-snug max-w-[620px]" style={{ color: 'var(--ink-2)' }}>
          Nacvik: learn perps on real money, and train the agent that trades for you. Every trade teaches you, and every lesson trains it. Past results don’t tell you future ones, and real USDC can be lost.
        </p>
        <Link href="/" className="press h-[52px] px-6 rounded-[18px] text-[16px] font-semibold flex items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          Get your own agent
        </Link>
      </div>
    </>
  )
}

/** "See a real agent at work": the newest public agent, and only when one exists. */
export function SeeReal({ className = '' }: { className?: string }) {
  const q = usePublicAgents()
  const first = q.data?.agents?.[0]
  if (!first) return null
  return (
    <Link href={`/r/${encodeURIComponent(first.name)}`} data-see-real className={cx('press inline-flex items-center gap-2 text-[14.5px] font-semibold underline underline-offset-4', className)}>
      <Ring size={12} /> See a real agent at work
    </Link>
  )
}

/** The owner's switch: a name, public on or off, and whether the wallet shows. Then the link, to copy. */
export function PublicSwitch({ bare = false }: { bare?: boolean } = {}) {
  const h = useHx()
  const { v } = h
  const set = useSetPublic()
  const cur = v.me?.public ?? null
  const [name, setName] = useState('')
  useEffect(() => {
    if (cur?.name) setName(cur.name)
  }, [cur?.name])
  if (h.example) return null
  const guest = v.guest || !v.wallet
  const run = (b: { on: boolean; name?: string; showWallet?: boolean }) =>
    set.mutate(b, { onError: e => tell(e.message || 'That didn’t go through. Try again.', 'error'), onSuccess: d => d.public.on && !cur?.on && tell('Your agent is public.', 'ok') })
  const on = Boolean(cur?.on)
  const link = cur?.url ?? ''
  return (
    <div data-public-owner>
      {!bare && <h2 className="sent text-[22px] lg:text-[24px] leading-none">Your agent in public</h2>}
      {guest ? (
        <p className="text-[15px] leading-snug mt-3" style={{ color: 'var(--ink-2)' }} data-public-guest>
          Connect your Solana wallet to make your agent public.
        </p>
      ) : (
        <>
          <p className="text-[14.5px] leading-snug mt-2.5" style={{ color: 'var(--ink-2)' }}>
            A page anyone can open: its calls beside your trades, its rules, its steps and its real orders. Off until you switch it on.
          </p>
          <label className="block mt-3.5">
            <span className="block text-[13px] font-medium mb-1.5" style={{ color: 'var(--ink-3)' }}>
              Its name, in the link
            </span>
            <span className="flex gap-2">
              <input value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24))} placeholder="yourname" data-public-name aria-label="Public name" className="flex-1 min-w-0 h-11 rounded-[14px] px-3.5 text-[15.5px] font-medium outline-none" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)' }} />
              {on && name && name !== cur?.name && (
                <button type="button" disabled={set.isPending} onClick={() => run({ on: true, name, showWallet: cur?.showWallet ?? false })} className="press h-11 px-4 rounded-[14px] text-[14.5px] font-semibold disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                  Save
                </button>
              )}
            </span>
          </label>
          <div className="mt-3.5">
            <Switch busy={set.isPending} k="on" label="Make my agent public" note={on ? 'Anyone with the link can see it.' : 'Only you can see it now.'} checked={on} onChange={() => run({ on: !on, name: name || undefined, showWallet: cur?.showWallet ?? false })} />
            <Switch busy={set.isPending} k="wallet" label="Show my wallet" note="Adds your address and a Solscan link to each deposit. Off unless you choose it." checked={Boolean(cur?.showWallet)} onChange={() => run({ on, name: name || cur?.name || undefined, showWallet: !cur?.showWallet })} />
          </div>
          {on && link && (
            <div className="mt-1 flex items-center gap-2 rounded-[14px] pl-3.5 pr-1.5 h-12" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)' }} data-public-link>
              <a href={link} target="_blank" rel="noreferrer" className="flex-1 min-w-0 text-[14.5px] font-medium num break-all leading-tight">
                {link.replace(/^https?:\/\//, '')}
              </a>
              <button type="button" onClick={() => navigator.clipboard?.writeText(link).then(() => tell('Link copied.', 'ok'))} className="press h-9 px-3.5 rounded-full text-[13.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                Copy
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** An on/off row. Declared here, not inside its owner, so a refetch mid-tap can't remount the button and lose the tap. */
function Switch({ label, note, checked, onChange, k, busy }: { label: string; note: string; checked: boolean; onChange: () => void; k: string; busy: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>
      <span className="min-w-0">
        <span className="block text-[15.5px] font-semibold">{label}</span>
        <span className="block text-[13.5px] leading-snug mt-0.5" style={{ color: 'var(--ink-2)' }}>
          {note}
        </span>
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={busy} onClick={onChange} data-public-switch={k} className="press shrink-0 h-9 px-4 rounded-full text-[13.5px] font-semibold disabled:opacity-50" style={checked ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)', color: 'var(--ink-2)' }}>
        {checked ? 'On' : 'Off'}
      </button>
    </div>
  )
}
