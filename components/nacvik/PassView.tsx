'use client'

import Link from 'next/link'
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { usd } from '@/lib/client/format'
import { shortAddr, useWide } from '@/components/venue/lib'
import { useSignIn } from '@/components/wallet/Wallet'
import { Limits } from './Desk'
import { Money } from './Money'
import { TellMe } from './Push'
import { cx, Dot, Ex, Ring, signed, SOFT, SPRING, tone, Voice } from './bits'
import { JOBS, useHx, type JobKey, type Record2, type Seat, type Who } from './state'

/**
 * The handover. Not a setting: a thing you do. Press and hold, and the dot travels into the ring while
 * the jobs cross the page one at a time; let go early and they all come back. Taking it back is one tap,
 * because giving work away should take longer than getting it back. The evidence for each step is drawn
 * right beside it: its record next to yours, what it learned from you, the habits of yours it will skip.
 */

const NEXT: Record<Seat, Seat | null> = { you: 'together', together: 'agent', agent: null }
const TITLE: Record<Seat, string> = { you: 'You trade.', together: 'It asks you first.', agent: 'Your agent trades.' }
const SUB: Record<Seat, string> = {
  you: 'Your agent reads the chart with you, notices what you do and debriefs every trade. The trading is yours.',
  together: 'Your agent finds the trade and manages it. Nothing is placed until you say yes.',
  agent: 'Your agent does the whole trade, inside the limits. One tap switches it off. Withdrawals go to your own wallet.',
}
// Where the dot and the ring sit for each seat, on a 320 × 132 stage: [dot x, dot size, ring x, ring size].
const GEO: Record<Seat, [number, number, number, number]> = { you: [74, 84, 246, 54], together: [160, 44, 160, 116], agent: [58, 28, 196, 116] }
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function PassView() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const next = NEXT[h.seat]
  const [prog, setProg] = useState(0)
  const [holding, setHolding] = useState(false)
  const [moment, setMoment] = useState<Seat | null>(null)
  const raf = useRef(0)
  const t0 = useRef(0)
  const onReal = h.example ? h.money === 'real' : v.mode === 'real' && v.realOpen
  const itsTrades = h.record?.agent.trades ?? 0
  // Real money is only handed over on evidence: its own practice record, beside yours.
  const why = h.locked ?? (onReal && !h.example && itsTrades === 0 ? 'First let it trade practice USDC beside you. Hand over on Practice, then come back.' : null)
  const can = next != null && why == null
  const pending: JobKey[] = h.seat === 'you' ? ['propose', 'manage', 'close'] : h.seat === 'together' ? ['place'] : []
  const ms = h.seat === 'you' ? 2100 : 1500

  const stop = () => {
    cancelAnimationFrame(raf.current)
    setHolding(false)
    setProg(0)
  }
  const start = () => {
    if (!can || !next || holding) return
    setHolding(true)
    t0.current = performance.now()
    const tick = (t: number) => {
      // True speed: the clock decides how far the work has crossed, never the frame rate.
      const p = Math.min(1, (t - t0.current) / ms)
      setProg(p)
      if (p < 1) raf.current = requestAnimationFrame(tick)
      else {
        setHolding(false)
        setProg(0)
        h.setSeat(next)
        setMoment(next)
      }
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  useEffect(() => {
    if (!moment) return
    const t = setTimeout(() => setMoment(null), 2600)
    return () => clearTimeout(t)
  }, [moment])
  const back = () => (h.setSeat('you'), setMoment('you'))

  // While you hold, the jobs cross one at a time.
  const n = pending.length
  const crossedN = Math.min(n, Math.floor(workDone(prog) * n + 0.02))
  const jobs = { ...h.jobs } as Record<JobKey, Who>
  pending.slice(0, crossedN).forEach(j => (jobs[j] = 'agent'))
  const yours = JOBS.filter(j => jobs[j.key] === 'you')
  const its = JOBS.filter(j => jobs[j.key] === 'agent')
  const reserve = JOBS.filter(j => h.jobs[j.key] === 'agent').length + n

  const head = (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          The handover · {onReal ? 'real USDC' : 'practice USDC'} {h.example && <Ex />}
        </span>
        <span className="flex items-center gap-1.5" aria-hidden>
          {(['you', 'together', 'agent'] as Seat[]).map(s => (
            <span key={s} className="block h-[5px] rounded-full transition-all duration-300" style={{ width: s === h.seat ? 26 : 12, background: s === h.seat ? (s === 'you' ? 'var(--ink)' : 'var(--agent)') : 'var(--line)' }} />
          ))}
        </span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={h.seat} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <h1 className="wide text-[34px] lg:text-[54px] leading-[1.02] mt-2" data-seat-title>
            {TITLE[h.seat]}
          </h1>
          <p className="text-[15.5px] lg:text-[17px] leading-snug mt-2 max-w-[520px]" style={{ color: 'var(--ink-2)' }}>
            {SUB[h.seat]}
          </p>
        </motion.div>
      </AnimatePresence>
    </div>
  )

  // ---- the hero: its practice record beside yours -------------------------------------------------
  const r = h.record
  const has = r != null && (r.you.trades > 0 || r.agent.trades > 0)
  const hero = (
    <section data-evidence="record" className="min-w-0">
      <h2 className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
        The evidence: its practice record beside yours {h.example && <Ex />}
      </h2>
      {has ? (
        <>
          <div className="mt-2">
            <Beside r={r} height={wide ? 190 : 132} />
          </div>
          <p className="text-[14.5px] lg:text-[15.5px] leading-snug mt-2 num" style={{ color: 'var(--ink-2)' }} data-verdict>
            {r.agent.trades > 0 ? (
              <>
                Same prices, same days. You: <b className="font-semibold" style={{ color: tone(r.you.pnl) }}>{signed(r.you.pnl)}</b> in {r.you.trades} {r.you.trades === 1 ? 'trade' : 'trades'}. Your agent: <b className="font-semibold" style={{ color: tone(r.agent.pnl) }}>{signed(r.agent.pnl)}</b> in {r.agent.trades}.
              </>
            ) : (
              <>Your line is drawn. Your agent’s line starts when it trades practice USDC beside you.</>
            )}
          </p>
        </>
      ) : (
        <div className="mt-3 rounded-[20px] px-4 py-5 grid gap-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          <div className="flex items-center gap-3 text-[15px]" style={{ color: 'var(--ink-2)' }}>
            <Dot size={10} /> Your line starts with your first close.
          </div>
          <div className="flex items-center gap-3 text-[15px]" style={{ color: 'var(--ink-2)' }}>
            <Ring size={12} /> Your agent’s line starts once it trades practice USDC beside you.
          </div>
          <p className="text-[13px]" style={{ color: 'var(--ink-3)' }}>
            Nothing is handed over until both lines are on this chart.
          </p>
        </div>
      )}
    </section>
  )

  // ---- the job sheet: what is in whose hands ------------------------------------------------------
  const sheet = (
    <LayoutGroup>
      <div className="grid grid-cols-2 gap-4 lg:gap-10 [--job:36px] lg:[--job:42px]" data-jobs>
        <div>
          <div className="text-[13px] font-medium pb-2 flex items-center justify-between" style={{ borderBottom: '2px solid var(--ink)' }}>
            <span>In your hands</span>
            <span className="num">{yours.length}</span>
          </div>
          {yours.map(j => (
            <Job key={j.key} j={j} who="you" />
          ))}
          <div className="mt-1.5 pt-2 grid gap-0.5" style={{ borderTop: yours.length ? '1px solid var(--line)' : undefined }}>
            {['The limits', 'Switching it off', 'Withdrawals to your wallet'].map(x => (
              <div key={x} className="flex items-center gap-2.5 min-h-[26px] text-[13.5px] font-medium leading-tight" style={{ color: 'var(--ink-2)' }}>
                <span className="block w-[11px] h-[11px] rounded-[3px] shrink-0" style={{ background: 'var(--ink)' }} /> {x}
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[13px] font-medium pb-2 flex items-center justify-between" style={{ borderBottom: '2px solid var(--agent)', color: 'var(--agent-ink)' }}>
            <span>In your agent’s</span>
            <span className="num">{its.length}</span>
          </div>
          {/* Room for every job this hold brings, so the sheet keeps its height while you hold and the button
              stays under your finger. */}
          <div style={{ minHeight: `calc(var(--job) * ${reserve})` }}>
            {its.map(j => (
              <Job key={j.key} j={j} who="agent" />
            ))}
          </div>
        </div>
      </div>
    </LayoutGroup>
  )

  const hold = (
    <div className="grid gap-3" data-hold-panel>
      {next && <Crossing pending={pending} prog={prog} can={can} />}
      {next && (
        <button
          data-hold
          disabled={!can}
          onPointerDown={e => {
            e.currentTarget.setPointerCapture?.(e.pointerId)
            start()
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && !e.repeat && start()}
          onKeyUp={e => (e.key === 'Enter' || e.key === ' ') && stop()}
          onContextMenu={e => e.preventDefault()}
          className="relative w-full min-h-[60px] rounded-[20px] overflow-hidden text-[16px] lg:text-[17px] font-semibold select-none touch-none"
          style={{ background: can ? 'var(--ink)' : 'transparent', color: can ? 'var(--on-ink)' : 'var(--ink-2)', boxShadow: can ? undefined : 'inset 0 0 0 1.5px var(--line)', WebkitTouchCallout: 'none' }}
        >
          <span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${prog * 100}%`, background: 'var(--on-ink)', opacity: 0.24 }} />
          <span className="relative flex items-center justify-center gap-3 px-4 py-3">
            {can && <span className="block rounded-full shrink-0" style={{ width: 10, height: 10, background: 'var(--on-ink)' }} />}
            <span className="leading-tight">{can ? (holding ? 'Keep holding' : next === 'together' ? 'Hold to hand over: it asks you first' : 'Hold again: your agent trades') : why}</span>
          </span>
        </button>
      )}
      {next && can && (
        <p className="text-[12.5px] text-center -mt-1" style={{ color: 'var(--ink-3)' }}>
          Let go early and nothing changes.{onReal ? ' Real USDC: only what you put in is at risk, and you can lose it.' : ''}
        </p>
      )}
      {h.seat !== 'you' && (
        <button data-takeback onClick={back} className="press w-full h-[54px] rounded-[18px] text-[16px] font-semibold flex items-center justify-center gap-2.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
          <Dot size={11} /> Take it back
        </button>
      )}
      {h.seat !== 'you' && (
        <p className="text-[12.5px] text-center -mt-1" style={{ color: 'var(--ink-3)' }}>
          One tap switches your agent off. Trades it has open keep their stops.
        </p>
      )}
      {(h.seat === 'together' || (next === 'together' && can)) && <TellMe />}
    </div>
  )

  const limits = (
    <section data-limits-section>
      <Limits today={onReal ? h.today : undefined} />
      <p className="text-[12.5px] mt-2 leading-snug" style={{ color: 'var(--ink-3)' }}>
        The server holds these on every real order, yours and your agent’s. Practice has no limits, so you can learn what they are for.
      </p>
      <p className="text-[12.5px] mt-1.5 leading-snug" style={{ color: 'var(--ink-3)' }} data-real-markets>
        With real USDC your agent trades only markets CoinGecko also prices, and each order is checked against it first. It doesn’t trade stock, metal, oil or FX perps with real USDC.
      </p>
      <p className="text-[12.5px] mt-2.5 flex gap-4 font-semibold" data-doc-links>
        <Link href="/risks" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What can go wrong
        </Link>
        <Link href="/privacy" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What Nacvik keeps
        </Link>
      </p>
    </section>
  )

  return (
    <div className="px-4 lg:px-0 pb-6" data-pass>
      {wide ? (
        <>
          <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-x-16 items-end">
            {head}
            {hero}
          </div>
          <div className="grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-x-16 mt-12 items-start">
            {sheet}
            <div className="grid gap-7">
              {hold}
              {limits}
            </div>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
          {head}
          {hero}
          {sheet}
          {hold}
          {limits}
        </div>
      )}
      <div className="mt-12 lg:mt-16 grid grid-cols-[minmax(0,1fr)] gap-12 lg:gap-14">
        <Checklist />
        <Money />
      </div>
      <AnimatePresence>{moment && <Moment key={moment} seat={moment} />}</AnimatePresence>
    </div>
  )
}

/**
 * How much of the work has crossed, from how far the hold is. The work is all across by four fifths of the
 * hold, so the last job is seen landing in your agent's list before the moment takes the screen.
 */
function workDone(prog: number) {
  return Math.min(1, prog / 0.8)
}

/**
 * The crossing, drawn. Your dot on the left, your agent's ring on the right, and between them the jobs
 * this hold moves. Each bead travels in its own part of the hold, with its name above or below the line
 * so no two names touch. Let go and they slide home.
 */
function Crossing({ pending, prog, can }: { pending: JobKey[]; prog: number; can: boolean }) {
  const n = pending.length
  const ease = (t: number) => t * t * (3 - 2 * t)
  const w = workDone(prog)
  return (
    <div className="relative h-[92px]" aria-hidden data-crossing>
      <span className="absolute left-[30px] right-[34px] top-1/2 h-[2px] -translate-y-1/2 rounded-full" style={{ background: 'var(--line)' }} />
      <span className="absolute left-0 top-1/2 -translate-y-1/2">
        <Dot size={22} />
      </span>
      <span className="absolute right-0 top-1/2 -translate-y-1/2">
        <Ring size={26} live={prog > 0} />
      </span>
      {pending.map((k, i) => {
        // Each job crosses in its own share of the hold. The first to cross waits nearest the agent and lands
        // farthest in, so a crossing bead never passes another, and labels never stack in flight.
        const t = ease(Math.max(0, Math.min(1, w * n - i)))
        const from = 14 + (n - 1 - i) * 13
        const to = 86 - i * 13
        const x = from + (to - from) * t
        const its = t > 0.5
        const up = i % 2 === 0
        const j = JOBS.find(q => q.key === k)!
        return (
          <span key={k} className="absolute top-1/2" style={{ left: `${x}%`, transition: prog === 0 ? 'left .45s cubic-bezier(.3,.7,.2,1)' : 'none', opacity: can ? 1 : 0.6 }} data-crossing-bead={k}>
            <span className="absolute -translate-x-1/2 -translate-y-1/2">{its ? <Ring size={17} /> : <Dot size={14} />}</span>
            <span className="absolute -translate-x-1/2 whitespace-nowrap text-[12.5px] font-medium" style={{ top: up ? -36 : 18, color: its ? 'var(--agent-ink)' : 'var(--ink)' }}>
              {j.short}
            </span>
            <span className="absolute -translate-x-1/2 w-px" style={{ top: up ? -18 : 8, height: 10, background: its ? 'var(--agent-line)' : 'var(--line)' }} />
          </span>
        )
      })}
    </div>
  )
}

/** Your real account, as the steps it takes: each one opens the real thing. */
function Checklist() {
  const h = useHx()
  const { v } = h
  const signIn = useSignIn()
  const wide = useWide()
  const ex = h.example
  const earned = ex || v.path.ready || v.realOpen
  const wallet = ex || Boolean(v.preview) || v.realOpen || (!v.guest && Boolean(v.wallet))
  const funded = ex ? h.demo !== 'grad' : (v.real.account?.balance ?? 0) > 0
  const approved = ex ? h.demo !== 'grad' : v.real.key.bound
  const needed = v.path.needed || 5
  const rows: { k: string; ok: boolean; title: string; note: string; cta: string; go: () => void; ready: boolean }[] = [
    { k: 'earn', ok: earned, title: 'Earn it with five clean trades', note: earned ? 'Done. A stop every time, small risk, 5× or less.' : `${Math.min(v.path.clean, needed)} of ${needed}. A stop before you open, 5% or less at risk, 5× or less.`, cta: 'See the five', go: () => v.open('road'), ready: true },
    { k: 'wallet', ok: wallet, title: 'Connect wallet', note: wallet ? (v.wallet && !ex ? `${shortAddr(v.wallet, 4, 4)} · Solana` : 'Connected.') : 'A Solana wallet. Your practice record comes with you.', cta: signIn.busy ? 'Check your wallet…' : 'Connect', go: () => signIn.open(), ready: true },
    { k: 'usdc', ok: funded, title: 'Add USDC', note: funded ? (ex ? 'In your Pacifica account.' : `${usd(v.real.account?.balance ?? 0)} in your Pacifica account.`) : 'From your wallet to your own Pacifica account. Withdrawals go to your own wallet.', cta: 'Add USDC', go: () => v.open('deposit'), ready: earned && wallet },
    { k: 'approve', ok: approved, title: 'Approve trading', note: approved ? 'A trading key places orders inside the limits.' : 'You approve a trading key in your wallet. It places orders inside the limits.', cta: 'Approve', go: () => v.open('approve'), ready: earned && wallet && funded },
  ]
  const done = rows.filter(x => x.ok).length
  const nextRow = rows.find(x => !x.ok)
  return (
    <section data-checklist>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
          Your real account {ex && <Ex />}
        </h2>
        <span className="text-[13.5px] font-medium num" style={{ color: 'var(--ink-3)' }}>
          {done === rows.length ? 'ready' : `${done} of ${rows.length}`}
        </span>
      </div>
      <div className="mt-3 lg:grid lg:grid-cols-4 lg:gap-4">
        {rows.map((x, i) => {
          const isNext = nextRow?.k === x.k
          return (
            <div key={x.k} className="flex lg:flex-col items-start gap-3 py-3.5 lg:p-4 lg:rounded-[20px] border-t lg:border-t-0" style={{ borderColor: 'var(--line)', boxShadow: wide ? `inset 0 0 0 ${isNext ? 1.5 : 1}px ${isNext ? 'var(--ink)' : 'var(--line)'}` : undefined }} data-check={x.k} data-ok={x.ok ? '1' : '0'}>
              <span className="mt-[2px] w-[22px] h-[22px] rounded-full shrink-0 flex items-center justify-center num text-[12px] font-semibold" style={x.ok ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: `inset 0 0 0 1.5px ${isNext ? 'var(--ink)' : 'var(--ink-3)'}`, color: isNext ? 'var(--ink)' : 'var(--ink-3)' }}>
                {x.ok ? (
                  <svg width="11" height="9" viewBox="0 0 11 9" aria-hidden>
                    <path d="M1 4.6 4 7.5 10 1.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className="flex-1 min-w-0">
                <span className={cx('block text-[16px] leading-tight', x.ok || isNext ? 'strong' : 'font-medium')} style={{ color: x.ok || isNext ? 'var(--ink)' : 'var(--ink-2)' }}>
                  {x.title}
                </span>
                <span className="block text-[13.5px] leading-snug mt-1 num" style={{ color: 'var(--ink-3)' }}>
                  {x.note}
                </span>
                {x.k === 'usdc' && (
                  <span className="block text-[13.5px] leading-snug mt-1.5" style={{ color: 'var(--ink-2)' }} data-everything>
                    Your agent can trade everything in your Pacifica account, within the limits. Add only what you’d let it trade.
                  </span>
                )}
              </span>
              {!x.ok && (
                <button type="button" onClick={x.go} disabled={ex || !x.ready || (x.k === 'wallet' && signIn.busy)} data-check-go={x.k} className="press shrink-0 h-10 px-4 rounded-full text-[14px] font-semibold disabled:opacity-40 lg:mt-1" style={isNext ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                  {x.cta}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** The moment itself: the dot and the ring find their new places, full screen, then the app comes back. */
function Moment({ seat }: { seat: Seat }) {
  const g = GEO[seat]
  const from = seat === 'together' ? GEO.you : seat === 'agent' ? GEO.together : GEO.agent
  const k = 1.9
  const line = { you: 'It’s back in your hands.', together: 'It asks you first.', agent: 'Your agent trades.' }[seat]
  const says = { you: 'Understood. I’ll keep reading and noticing.', together: 'I’ll bring you each trade with my reason. You place it, skip it or correct it.', agent: 'I’ll trade your way, inside the limits. One tap switches me off.' }[seat]
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} className="fixed inset-0 z-[80] flex flex-col items-center justify-center px-6" style={{ background: 'var(--paper)' }} data-moment={seat}>
      <div className="relative" style={{ width: 320 * k, height: 132 * k, maxWidth: '100vw' }}>
        <div className="absolute left-1/2 top-0" style={{ width: 320, height: 132, transform: `translateX(-50%) scale(${k})`, transformOrigin: 'top center' }}>
{/* Your agent's ring is a line, never a fill: it draws itself around its place, then holds. */}
          <svg className="absolute inset-0" width={320} height={132} viewBox="0 0 320 132" style={{ overflow: 'visible' }} aria-hidden>
            <motion.circle cx={g[2]} cy={66} r={g[3] / 2 - 3} fill="none" stroke="var(--agent)" strokeWidth={6} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.6, ease: 'easeOut', delay: 0.2 }} transform={`rotate(-90 ${g[2]} 66)`} data-moment-ring />
          </svg>
          <motion.span className="absolute top-1/2 left-0 rounded-full" initial={{ x: from[0] - from[1] / 2, y: -from[1] / 2, width: from[1], height: from[1] }} animate={{ x: g[0] - g[1] / 2, y: -g[1] / 2, width: g[1], height: g[1] }} transition={{ type: 'spring', stiffness: 120, damping: 14, delay: 0.15 }} style={{ background: 'var(--ink)' }} />
        </div>
      </div>
      <motion.h2 initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.55, ...SPRING }} className="wide text-[36px] lg:text-[60px] text-center mt-4 leading-none">
        {line}
      </motion.h2>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.95 }} className="mt-4 max-w-[420px] text-center">
        <Voice size={20}>{says}</Voice>
      </motion.div>
    </motion.div>
  )
}

/** The least the record's paper spans, in dollars. */
const MIN_SPAN = 10

/** Two lines on one paper: your practice trades in ink, your agent's in magenta, from the same start. */
export function Beside({ r, height = 120, names = ['You', 'Agent'] }: { r: Record2; height?: number; names?: [string, string] }) {
  const W = 340
  const H = height
  const all = [...r.you.curve, ...r.agent.curve, 0]
  // The paper spans at least $10 (about one stop at the first screen's trade), split around what's there, so a
  // first close of −$0.65 is a small dip and a stopped trade a real drop: the size of a move reads true.
  const pad = Math.max(0, MIN_SPAN - (Math.max(...all) - Math.min(...all))) / 2
  const lo = Math.min(...all) - pad
  const hi = Math.max(...all) + pad
  const span = hi - lo || 1
  const n = Math.max(r.you.curve.length, r.agent.curve.length, 2)
  const X = (i: number, _len: number) => 6 + (i / Math.max(1, n - 1)) * (W - 116)
  const Y = (p: number) => 12 + ((hi - p) / span) * (H - 24)
  const path = (c: number[]) => c.map((p, i) => `${i ? 'L' : 'M'}${X(i, c.length).toFixed(1)} ${Y(p).toFixed(1)}`).join(' ')
  const end = (c: number[]) => ({ x: X(c.length - 1, c.length), y: Y(c[c.length - 1] ?? 0) })
  const ye = end(r.you.curve)
  const ae = end(r.agent.curve)
  const close = Math.abs(ye.y - ae.y) < 30
  const yl = close ? (ye.y > ae.y ? ye.y + 12 : ye.y - 12) : ye.y
  const al = close ? (ye.y > ae.y ? ae.y - 12 : ae.y + 12) : ae.y
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ overflow: 'visible' }} role="img" aria-label={`You ${signed(r.you.pnl)} in ${r.you.trades} trades; your agent ${signed(r.agent.pnl)} in ${r.agent.trades}.`}>
      <line x1={0} x2={W - 110} y1={Y(0)} y2={Y(0)} strokeDasharray="2 4" style={{ stroke: 'var(--ink-3)' }} />
      <path d={path(r.you.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <path d={path(r.agent.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--agent)', animationDelay: '.5s' }} />}
      <circle cx={ye.x} cy={ye.y} r={6} style={{ fill: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <circle cx={ae.x} cy={ae.y} r={5.5} strokeWidth={3.4} style={{ fill: 'var(--paper)', stroke: 'var(--agent)' }} />}
      <g className="num" fontWeight={800}>
        <text x={ye.x + 14} y={yl - 2} fontSize={15} style={{ fill: 'var(--ink)' }}>
          {names[0]} {signed(r.you.pnl)}
        </text>
        <text x={ye.x + 14} y={yl + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
          {r.you.trades} {r.you.trades === 1 ? 'trade' : 'trades'}
        </text>
        {r.agent.curve.length > 1 && (
          <>
            <text x={ae.x + 14} y={al - 2} fontSize={15} style={{ fill: 'var(--agent)' }}>
              {names[1]} {signed(r.agent.pnl)}
            </text>
            <text x={ae.x + 14} y={al + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
              {r.agent.trades} trades
            </text>
          </>
        )}
      </g>
    </svg>
  )
}

/**
 * One job in the handover's two lists. Declared here, not inside the page: made during render it was a new
 * type every frame of the hold, so all eight rows remounted sixty times a second. A job that crosses still
 * animates between the lists by its layoutId.
 */
function Job({ j, who }: { j: (typeof JOBS)[number]; who: Who }) {
  return (
    // Opaque, only as wide as its words, and the arriving row on top: a job crossing to your agent passes
    // over the row sliding into its old place, instead of their words running through each other.
    <motion.div layoutId={`job-${j.key}`} transition={SOFT} className="relative flex w-fit pr-2 items-center gap-2.5 h-[var(--job)]" style={{ background: 'var(--paper)', zIndex: who === 'agent' ? 2 : 1 }} data-job={j.key} data-who={who}>
      {who === 'you' ? <Dot size={11} /> : <Ring size={13} />}
      <span className="strong text-[15.5px] lg:text-[18px]" style={{ color: who === 'agent' ? 'var(--agent-ink)' : 'var(--ink)' }}>
        {j.short}
      </span>
    </motion.div>
  )
}
