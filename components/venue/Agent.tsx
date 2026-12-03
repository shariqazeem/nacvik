'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useMemo, useState } from 'react'
import type { PositionView } from '@/lib/views'
import { ago, px, usd } from '@/lib/client/format'
import { useAgentAction } from '@/lib/client/hooks'
import { useNow } from '@/components/kit'
import { cx } from '@/components/ui'
import { AgentRing } from '@/components/agent/AgentMarks'
import { AskAgent } from '@/components/agent/AskAgent'
import { Btn, Example, tell } from './bits'
import { useCandles } from './Chart'
import { agentRead, plain, readLine } from './lib'
import { useVenue } from './store'
import { statusLine } from './Trade'

/** Your agent's own place: what it is doing, what it noticed, your strategy, its trades beside yours, and its real-money mode. */
export function AgentScreen() {
  const v = useVenue()
  const a = v.me?.agent
  const learned = a?.learned ?? null
  const h1 = useCandles(v.marketId, '1h')
  const read = useMemo(() => agentRead(h1.data, v.price), [h1.data, v.price == null, v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const line = !v.signedIn
    ? 'I’m your agent. I know nothing about how you trade yet. I learn from every trade you make, even the small things.'
    : learned?.strategy?.headline
      ? learned.strategy.headline
      : v.practice.trades === 0
        ? `I haven’t read a trade of yours yet. ${v.market ? readLine(v.market.symbol, read, px) : ''}`
        : learned && learned.needed > 0
          ? `I’ve read ${v.practice.trades} of your trades. ${learned.needed} more and I’ll write your strategy down.`
          : v.market
            ? readLine(v.market.symbol, read, px)
            : ''

  return (
    <div className="px-4 pt-6 lg:px-8 lg:pt-10 max-w-[1120px] mx-auto">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12 lg:items-start">
        <div className="min-w-0">
          <header className="flex items-start gap-5 lg:gap-6">
            <span className="relative grid place-items-center w-[44px] h-[44px] lg:w-[52px] lg:h-[52px] shrink-0 mt-0.5">
              <span className="absolute inset-0 rounded-full border-2 border-agent dr-breathe" />
              <span className="lg:hidden grid"><AgentRing size={44} stroke={8.5} /></span>
              <span className="hidden lg:grid"><AgentRing size={52} stroke={10} /></span>
            </span>
            <div className="min-w-0">
              <h1 className="font-heading font-black tight text-[30px] lg:text-[40px] leading-[1]">Your agent</h1>
              <p className="text-[13.5px] text-ink-3 mt-1.5">{statusLine(a?.status, v.practice.trades, v.signedIn)}</p>
            </div>
          </header>
          <p className="mt-5 text-[19px] lg:text-[22px] leading-[1.3] font-semibold [text-wrap:pretty]">{line}</p>
          {!v.signedIn && (
            <>
              {/* Before you start it is already working: its read of the chart you're on, in its own words. */}
              {v.market && <p className="mt-3 text-[15px] lg:text-[16px] text-ink-2 leading-snug [text-wrap:pretty]">{readLine(v.market.symbol, read, px)}</p>}
              <Btn className="mt-5" onClick={() => v.open('onboard')}>
                Start with $1,000 practice USDC
              </Btn>
            </>
          )}

          <Noticed />
          {v.signedIn && <Strategy />}
          {v.signedIn && <Beside />}
        </div>

        <aside className="mt-9 lg:mt-0 grid gap-6 lg:sticky lg:top-[84px]">
          {v.signedIn && <AskAgent trades={v.practice.trades} />}
          {v.realOpen && <RealMode />}
          {!v.realOpen && (
            <button onClick={() => v.open('road')} className="rounded-[22px] border-[1.5px] border-dashed border-[#B9B9BE] p-4 text-left press">
              <div className="text-[14px] font-semibold">Real money, with your agent</div>
              <p className="text-[13.5px] text-ink-2 mt-1 leading-snug">Once your real account is open you choose: off, ask me first, or on its own. Your agent only places orders.</p>
              <p className="text-[12.5px] text-ink-3 mt-2 num">
                {Math.min(v.path.clean, v.path.needed)} of {v.path.needed} clean trades
              </p>
            </button>
          )}
        </aside>
      </div>
    </div>
  )
}

function H({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 mt-10">
      <h2 className="font-heading font-black tight text-[21px]">{children}</h2>
      {note && <span className="text-[12.5px] text-ink-3">{note}</span>}
    </div>
  )
}

/** Three things it noticed, each opening to the trades behind it. */
function Noticed() {
  const v = useVenue()
  const [open, setOpen] = useState<string | null>(null)
  const all = useMemo(() => new Map([...(v.me?.you.open ?? []), ...(v.me?.you.closed ?? [])].map(p => [p.id, p])), [v.me])
  return (
    <section>
      <H>What I noticed</H>
      {v.habits.length === 0 ? (
        <p className="mt-2 text-[14.5px] text-ink-2 leading-snug">Nothing yet. Build a practice trade and change a word or two: I note the stop you set, the leverage you settle on and the reason you give.</p>
      ) : (
        <div className="mt-2 divide-y divide-line border-y border-line">
          {v.habits.map(h => {
            const on = open === h.key
            const trades = h.ids.map(id => all.get(id)).filter((p): p is PositionView => Boolean(p))
            return (
              <div key={h.key}>
                <button onClick={() => setOpen(on ? null : h.key)} aria-expanded={on} className="w-full flex items-start gap-3 py-3.5 text-left press">
                  <AgentRing size={14} className="mt-[4px]" />
                  <span className="min-w-0 flex-1 text-[15px] leading-snug font-medium">{h.text}</span>
                  <span className="shrink-0 text-[12.5px] text-ink-3 num mt-[2px] flex items-center gap-1">
                    {h.count}
                    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden className={cx('transition-transform', on && 'rotate-180')}>
                      <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {on && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                      <div className="pl-[26px] pb-3 grid gap-1.5">
                        {trades.slice(0, 6).map(p => (
                          <div key={p.id} className="flex items-baseline justify-between gap-3 text-[13.5px]">
                            <span className="text-ink-2 num">
                              {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}× · {usd(p.margin).replace('.00', '')}
                              {p.stop != null ? ` · stop ${px(p.stop)}` : ' · no stop'}
                            </span>
                            <span className={cx('num font-semibold', p.pnl == null ? 'text-ink-3' : p.pnl > 0.004 ? 'text-up' : p.pnl < -0.004 ? 'text-down' : 'text-ink')}>{p.pnl == null ? 'open' : usd(p.pnl, { sign: true })}</span>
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
      )}
    </section>
  )
}

/** Your strategy in sentences, once it has read five trades. */
function Strategy() {
  const v = useVenue()
  const learned = v.me?.agent.learned ?? null
  const s = learned?.strategy ?? null
  if (!s)
    return (
      <section>
        <H>Your strategy</H>
        <p className="mt-2 text-[14.5px] text-ink-2 leading-snug num">
          {learned && learned.needed > 0 ? `I write it after five closed trades. ${learned.needed} to go.` : 'I write it after five closed trades: your rules in plain sentences, each with the trades behind it.'}
        </p>
      </section>
    )
  const lines = s.lines?.length ? s.lines : s.rules.map((text, i) => ({ key: String(i), text, why: undefined, impact: undefined }))
  return (
    <section>
      <H note={s.by === 'claude' ? 'Written by your agent from your record' : `From your ${learned?.trades ?? 0} trades`}>Your strategy</H>
      <ol className="mt-2 divide-y divide-line border-y border-line">
        {lines.map((l, i) => (
          <li key={l.key} className="flex gap-3.5 py-3.5">
            <span className="num text-[13px] font-bold text-ink-3 w-4 mt-[2px]">{i + 1}</span>
            <div className="min-w-0">
              <div className="text-[15.5px] font-semibold leading-snug">{l.text}</div>
              {l.why && <div className="text-[13.5px] text-ink-2 mt-1 leading-snug">{l.why}</div>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

type Pt = { t: number; v: number }

/** A balance over time, from closed trades: starts at the start, steps by each result, ends at what it is worth now. */
function series(closed: PositionView[], start: number, equity: number, from: number, now: number): Pt[] {
  const rows = closed.filter(p => p.closed_at != null).sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0))
  const out: Pt[] = [{ t: from, v: start }]
  let bal = start
  for (const p of rows) {
    bal += p.pnl ?? 0
    out.push({ t: p.closed_at as number, v: bal })
  }
  out.push({ t: now, v: equity })
  return out
}

/** A smooth line through the points (monotone, so it never overshoots a balance that was never reached). */
function smooth(pts: [number, number][]): string {
  if (pts.length < 2) return ''
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[i + 1]
    const mx = (x0 + x1) / 2
    d += `C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`
  }
  return d
}

/** You and your agent from the same $1,000, as two smooth balance lines; then its last trades, with its reasons. */
function Beside() {
  const v = useVenue()
  const now = useNow(60_000)
  const act = useAgentAction()
  const me = v.me
  if (!me) return null
  const a = me.agent
  const firsts = [...me.you.closed, ...a.closed, ...me.you.open, ...a.open].map(p => p.opened_at)
  const from = firsts.length ? Math.min(...firsts) - 600 : now - 3600
  const you = series(me.you.closed, me.you.start, me.you.equity, from, now)
  const its = series(a.closed, a.start, a.equity, from, now)
  const all = [...you, ...its].map(p => p.v)
  let lo = Math.min(...all)
  let hi = Math.max(...all)
  const pad = Math.max(2, (hi - lo) * 0.25)
  lo -= pad
  hi += pad
  const W = 600
  const Hh = 150
  const R = 8
  const x = (t: number) => ((t - from) / Math.max(1, now - from)) * (W - R)
  const y = (val: number) => 10 + ((hi - val) / (hi - lo)) * (Hh - 20)
  const path = (s: Pt[]) => smooth(s.map(p => [x(p.t), y(p.v)]))
  const trading = a.status === 'trading'
  const can = a.status === 'ready' || a.status === 'paused' || trading
  const trades = [...a.open, ...a.closed].slice(0, 4)
  const toggle = () => act.mutate(trading ? 'pause' : 'start', { onSuccess: () => tell(trading ? 'Paused. It keeps learning from your trades.' : 'Started. It trades your strategy on its own practice USDC.', 'ok'), onError: e => tell(e instanceof Error ? e.message : 'That didn’t work.', 'error') })
  return (
    <section>
      <H note="Same live prices, $1,000 each">Beside you</H>
      <div className="mt-3 flex items-end gap-6">
        <div>
          <div className="text-[12px] text-ink-3 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-ink" /> You
          </div>
          <div className="num font-heading font-black tight text-[22px] leading-tight">{usd(me.you.equity)}</div>
        </div>
        <div>
          <div className="text-[12px] text-ink-3 flex items-center gap-1.5">
            <AgentRing size={10} /> Your agent
          </div>
          <div className="num font-heading font-black tight text-[22px] leading-tight">{usd(a.equity)}</div>
        </div>
        {can && (
          <button onClick={toggle} disabled={act.isPending} className={cx('ml-auto shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-[14px] font-semibold press disabled:opacity-50', trading ? 'border border-line bg-white' : 'bg-ink text-white')}>
            {trading ? 'Pause trading' : 'Start trading'}
          </button>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full mt-3 select-none" style={{ height: 112 }} preserveAspectRatio="none" role="img" aria-label="Your balance and your agent’s balance over time">
        <line x1={0} x2={W} y1={y(me.you.start)} y2={y(me.you.start)} stroke="#E6E6E3" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        <g className="dr-print" style={{ animationDuration: '1s' }}>
          <path d={path(its)} fill="none" stroke="#D21DBE" strokeWidth={2.2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path d={path(you)} fill="none" stroke="#0B0B0C" strokeWidth={2.4} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </g>
      </svg>
      <div className="flex justify-between text-[11.5px] text-ink-3 num -mt-1">
        <span>$1,000 each at the start</span>
        <span>now</span>
      </div>
      {!can && <p className="mt-3 text-[14px] text-ink-2 leading-snug">It starts trading beside you once it has your strategy, after five closed trades. Its money is practice USDC too.</p>}
      {trades.length > 0 && (
        <div className="mt-4 divide-y divide-line border-y border-line">
          {trades.map(p => (
            <div key={p.id} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[14.5px] font-semibold flex items-center gap-2">
                  <AgentRing size={12} /> {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} <span className="num text-ink-3">{p.leverage}×</span>
                </span>
                <span className="flex items-baseline gap-2.5">
                  <span className="text-[12px] text-ink-3 num">{ago(p.closed_at ?? p.opened_at, now)}</span>
                  <span className={cx('num text-[14.5px] font-bold', p.pnl == null ? 'text-ink-3' : p.pnl > 0.004 ? 'text-up' : p.pnl < -0.004 ? 'text-down' : 'text-ink')}>{p.pnl == null ? 'open' : usd(p.pnl, { sign: true })}</span>
                </span>
              </div>
              {p.why && <p className="mt-1 pl-5 text-[13.5px] text-ink-2 leading-snug">“{plain(p.why)}”</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const MODES = [
  ['off', 'Off', 'It trades practice only.'],
  ['ask', 'Ask me first', 'It brings each trade to you: Place it or Skip this one.'],
  ['auto', 'On its own', 'It places trades inside the limits and tells you why.'],
] as const

/** Your agent and your real account: its mode, the limits that hold it, and the way to take the key back. */
function RealMode() {
  const v = useVenue()
  const [busy, setBusy] = useState(false)
  const r = v.real
  const set = async (m: 'off' | 'ask' | 'auto') => {
    if (m === r.agentMode) return
    if (m !== 'off' && !r.key.bound) return v.open('approve')
    setBusy(true)
    try {
      await v.money.setAgentMode(m)
    } catch (e) {
      tell(e instanceof Error ? e.message : 'That didn’t change. Try again.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="rounded-[24px] bg-ink text-white p-5" data-real-mode>
      <div className="flex items-center justify-between">
        <h2 className="font-heading font-black tight text-[19px]">Real money</h2>
        <span className="flex items-center gap-2 text-white/55">
          {v.money.example && <Example dark />}
          <span className="num text-[13px] font-semibold text-white">{usd(r.account?.equity ?? 0)} USDC</span>
        </span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-1 p-1 rounded-[14px] bg-white/10" role="radiogroup" aria-label="Your agent’s mode on real money">
        {MODES.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={r.agentMode === k} disabled={busy} onClick={() => set(k)} data-mode={k} className={cx('relative h-10 rounded-[11px] text-[13.5px] font-semibold press', r.agentMode === k ? 'text-ink' : 'text-white/70')}>
            {r.agentMode === k && <motion.span layoutId="agent-mode" className="absolute inset-0 rounded-[11px] bg-white" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-[13.5px] text-white/70 leading-snug min-h-[38px]">{MODES.find(m => m[0] === r.agentMode)?.[2]} Your agent only places orders.</p>
      <dl className="mt-4 divide-y divide-white/12 border-y border-white/12 text-[13.5px]">
        {[
          ['Each trade', `up to $${r.limits.perTradeUsd}`],
          ['Leverage', `${r.limits.maxLeverage}× at most`],
          ['Stop loss', 'on every order'],
          ['Daily loss', `stops for the day at −$${r.limits.dailyLossUsd}`],
        ].map(([a, b]) => (
          <div key={a} className="flex justify-between py-2.5">
            <dt className="text-white/55">{a}</dt>
            <dd className="font-semibold num">{b}</dd>
          </div>
        ))}
      </dl>
      {r.key.bound ? (
        <button onClick={() => v.open('key')} data-key className="mt-4 w-full h-11 rounded-[13px] border border-white/25 text-[14.5px] font-semibold press">
          Take the key back
        </button>
      ) : (
        <button onClick={() => v.open('approve')} className="mt-4 w-full h-11 rounded-[13px] bg-white text-ink text-[14.5px] font-semibold press">
          Approve trading
        </button>
      )}
      <p className="mt-2.5 text-[12px] text-white/50 leading-snug text-center">Withdrawals go to your own wallet.</p>
    </section>
  )
}
