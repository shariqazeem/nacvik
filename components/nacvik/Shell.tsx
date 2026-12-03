'use client'

import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import { pct, px, usd } from '@/lib/client/format'
import { TokenIcon } from '@/components/kit'
import { useWide, venueName } from '@/components/venue/lib'
import { Sheets } from '@/components/venue/Sheets'
import { AccountButton } from '@/components/wallet/Wallet'
import { liquidationPrice, TAKER_FEE } from '@/lib/practice/math'
import { Picture, type Fan } from './Picture'
import { DayView, Grad } from './Moments'
import { SinceExample, SinceLive } from './Since'
import { SeeReal } from './PublicAgent'
import { MarketSheet } from './MarketSheet'
import { TellMe } from './Push'
import { cx, Dot, Ex, Ring, signed, Skel, SOFT, SPRING, tone, Wire } from './bits'
import { HxProvider, JOBS, SEAT_NAME, useHx, type JobKey, type Who } from './state'

/**
 * The frame every screen shares, and it is the handover itself. On top: the mark, the market, and three
 * readouts (you have, at risk now, today). The wire, eight beads between your dot and your agent's ring,
 * is the way around: your side, the handover, your agent's side.
 */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <HxProvider>
      <Frame>{children}</Frame>
    </HxProvider>
  )
}

type Said = { id: number; text: string; to: Who }

function Frame({ children }: { children: ReactNode }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const first = !h.demo && !v.loading && !v.signedIn && !v.preview && h.view === 'desk'
  // One line under the wire: a job that just crossed, or the job of the bead you tapped.
  const [named, setNamed] = useState<Said | null>(null)
  const t = useRef<ReturnType<typeof setTimeout> | null>(null)
  const name = useCallback(
    (k: JobKey) => {
      const j = JOBS.find(x => x.key === k)!
      const to = h.jobs[k]
      const id = Date.now()
      setNamed({ id, to, text: to === 'agent' ? `${j.agents}.` : `${j.yours}.` })
      if (t.current) clearTimeout(t.current)
      t.current = setTimeout(() => setNamed(n => (n?.id === id ? null : n)), 2600)
    },
    [h.jobs],
  )
  const c = h.crossed
  const said: Said | null = c ? { id: c.id, to: c.to, text: crossedText(c.key, c.to) } : named
  return (
    <div className="min-h-[100dvh] relative" style={{ color: 'var(--ink)' }}>
      <Top name={name} />
      <main className={cx('pt-[calc(57px+env(safe-area-inset-top))] pb-[calc(var(--bar-h)+28px+env(safe-area-inset-bottom))]', h.view === 'desk' ? 'lg:pt-[64px] lg:pb-0' : 'mx-auto max-w-[1320px] lg:px-10 lg:pt-[100px] lg:pb-14 pt-[calc(72px+env(safe-area-inset-top))]')}>{children}</main>
      {!wide && <Bar said={said} name={name} />}
      {wide && <Said said={said} />}
      <AnimatePresence>{first && <First key="first" />}</AnimatePresence>
      <AnimatePresence>{h.grad && <Grad key="grad" />}</AnimatePresence>
      <AnimatePresence>{h.demo === 'night' && h.view === 'desk' && <DayView key="day" />}</AnimatePresence>
      <AnimatePresence>{h.back && h.demo === 'back' && h.view === 'desk' && <SinceExample key="since-ex" />}</AnimatePresence>
      {!h.demo && v.signedIn && h.view === 'desk' && <SinceLive />}
      <MarketSheet />
      <AccountSheet />
      <Sheets />
      <OneToast />
    </div>
  )
}

export function Logo({ size = 19, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="inline-flex items-center leading-none" style={{ fontSize: size, gap: size * 0.36, fontWeight: 900, letterSpacing: '-0.035em' }}>
      <span className="inline-flex items-center" style={{ gap: size * 0.2 }}>
        <Dot size={size * 0.56} />
        <Ring size={size * 0.56} />
      </span>
      {word && 'nacvik'}
    </span>
  )
}

/** You have · At risk now · Today, for the account that is live: practice, or real USDC. */
function Readouts({ onClick, big = false }: { onClick?: () => void; big?: boolean }) {
  const h = useHx()
  const { v } = h
  const real = h.money === 'real'
  const wait = v.loading && !h.demo
  const items: { k: string; n: string; c?: string; w: number }[] = [
    { k: real ? 'You have · real' : 'You have · practice', n: v.signedIn || h.demo ? usd(h.balance) : '$1,000.00', w: 64 },
    { k: 'At risk now', n: h.atRisk > 0.004 ? usd(h.atRisk) : '$0', w: 40 },
    { k: 'Today', n: Math.abs(h.today) < 0.005 ? '$0' : signed(h.today), c: tone(h.today), w: 44 },
  ]
  const C = onClick ? 'button' : 'div'
  return (
    <C onClick={onClick} data-readouts className={cx('flex items-center text-left', big ? 'gap-6' : 'gap-3.5', onClick && 'press')} aria-label={onClick ? 'Your account' : undefined}>
      {items.map(i => (
        <span key={i.k} className="block leading-none whitespace-nowrap">
          <span className="block text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
            {i.k}
          </span>
          <span className={cx('block num mt-[5px] font-semibold', big ? 'text-[16px] h-[16px]' : 'text-[14.5px] h-[15px]')} style={{ color: i.c }}>
            {wait ? <Skel w={i.w} h={12} /> : i.n}
          </span>
        </span>
      ))}
      {h.example && real && !onClick && <Ex />}
    </C>
  )
}

function NightButton() {
  const h = useHx()
  return (
    <button onClick={() => h.setNight(!h.night)} aria-label={h.night ? 'Day colours' : 'Night colours'} aria-pressed={h.night} data-night-toggle className="press w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
        <path d="M13.5 9.6A6 6 0 0 1 6.4 2.5a6 6 0 1 0 7.1 7.1Z" fill={h.night ? 'var(--ink)' : 'none'} stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

/** The market you're on. It opens the market sheet: every venue number, CoinGecko's context, and every other market. */
function MarketButton() {
  const { v } = useHx()
  const m = v.market
  return (
    <button onClick={() => v.open('market')} data-market className="press h-11 pl-2 pr-3.5 rounded-full flex items-center gap-2.5 text-left" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={28} /> : <Skel w={28} h={28} className="!rounded-full" />}
      <span className="leading-none">
        <span className="block text-[14.5px] strong">{m ? venueName(m) : <Skel w={70} h={11} />}</span>
        <span className="block num text-[12px] font-medium mt-[4px]" style={{ color: 'var(--ink-3)' }}>
          {v.price != null ? px(v.price) : <Skel w={50} h={9} />}{' '}
          <span style={{ color: tone(v.change) }}>{v.change != null ? pct(v.change, { sign: true }) : ''}</span>
        </span>
      </span>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="ml-0.5">
        <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

function Preview() {
  return (
    <span className="flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap" style={{ color: 'var(--ink-3)' }}>
      <Ex /> Development preview. Not your account.
    </span>
  )
}

/** The top of every screen. */
function Top({ name }: { name: (k: JobKey) => void }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  if (!wide)
    return (
      <header className="fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top)]" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="h-[56px] px-4 flex items-center justify-between gap-3">
          <button onClick={() => h.go('desk')} className="press shrink-0" aria-label="Nacvik, your desk">
            <Logo size={18} />
          </button>
          <Readouts onClick={() => h.setSheet('account')} />
        </div>
        {v.preview && (
          <div className="h-[24px] flex items-center justify-center" style={{ background: 'var(--line-2)' }}>
            <Preview />
          </div>
        )}
      </header>
    )
  return (
    <header className="fixed top-0 inset-x-0 z-40" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
      <div className="px-6 h-[64px] flex items-center gap-6">
        <div className="flex items-center gap-6 shrink-0 w-[252px]">
          <button onClick={() => h.go('desk')} className="press" aria-label="Nacvik, your desk">
            <Logo size={22} />
          </button>
        </div>
        <div className="flex-1 min-w-[430px] flex items-center justify-center gap-4">
          <Seat who="you" sub={false} />
          <div className="w-full max-w-[420px] min-w-0">
            <WireNav name={name} />
          </div>
          <Seat who="agent" sub={false} />
        </div>
        <div className="flex items-center gap-5 shrink-0">
          {v.preview && <Preview />}
          <Readouts big={!h.example} />
          <span className="flex items-center gap-2">
            <NightButton />
            <AccountButton />
          </span>
        </div>
      </div>
    </header>
  )
}

function Seat({ who, sub = true }: { who: Who; sub?: boolean }) {
  const h = useHx()
  const on = who === 'you' ? h.view === 'desk' : h.view === 'agent'
  const trading = who === 'you' ? h.seat !== 'agent' : h.seat !== 'you'
  const big = who === 'you' ? h.seat === 'you' : h.seat === 'agent'
  const word = who === 'you' ? (h.seat === 'you' ? 'trading' : h.seat === 'together' ? 'you say yes' : 'resting') : h.seat === 'agent' ? 'trading' : h.seat === 'together' ? 'asks first' : h.learned?.strategy ? 'watching' : 'learning'
  return (
    <button data-seat={who} onClick={() => h.go(who === 'you' ? 'desk' : 'agent')} aria-current={on ? 'page' : undefined} aria-label={who === 'you' ? `Your desk. You are ${word}.` : `Your agent. It is ${word}.`} className={cx('press flex items-center gap-2.5 shrink-0 min-h-[44px]', who === 'agent' && 'flex-row-reverse')}>
      <motion.span animate={{ scale: big ? 1 : 0.74 }} transition={SPRING} className="inline-flex">
        {who === 'you' ? <Dot size={sub ? 30 : 26} /> : <Ring size={sub ? 30 : 26} live={trading} />}
      </motion.span>
      <span className={cx('leading-none', who === 'agent' ? 'text-right' : 'text-left')}>
        <span className="block strong text-[15px]" style={{ color: who === 'agent' ? 'var(--agent-ink)' : 'var(--ink)', textDecoration: on ? 'underline' : undefined, textUnderlineOffset: 5, textDecorationThickness: 2 }}>
          {who === 'you' ? 'You' : 'Agent'}
        </span>
        {sub && (
          <span className="block text-[12px] font-medium mt-[5px]" style={{ color: 'var(--ink-3)' }}>
            {word}
          </span>
        )}
      </span>
    </button>
  )
}

/** The wire as the way around: its sentence opens the handover, and each bead names its job. */
function WireNav({ name, bead = 13, gap = 8 }: { name: (k: JobKey) => void; bead?: number; gap?: number }) {
  const h = useHx()
  const on = h.view === 'pass'
  return (
    <div data-wire className="min-w-0 flex flex-col justify-center gap-1">
      <div className="flex items-center justify-center gap-2.5">
        <button onClick={() => h.go('pass')} data-wire-state aria-current={on ? 'page' : undefined} className="press block text-center text-[14px] leading-none whitespace-nowrap min-w-0">
          <span className="strong" style={{ textDecoration: on ? 'underline' : undefined, textUnderlineOffset: 5, textDecorationThickness: 2 }}>
            {SEAT_NAME[h.seat]}
          </span>
          <span className="num font-medium" style={{ color: 'var(--ink-2)' }}>
            {' '}
            · {h.seat === 'you' ? 'your agent has ' : ''}
            {h.agentJobs} of 8 jobs
          </span>
        </button>
        <TakeBack />
      </div>
      <Wire jobs={h.jobs} bead={bead} gap={gap} hit={20} hot={h.crossed?.key ?? null} onBead={name} />
    </div>
  )
}

/** The phone's only bar, the height of a thumb. Who trades now, how much of the work has crossed, and the way to each side. */
function Bar({ said, name }: { said: Said | null; name: (k: JobKey) => void }) {
  // A sticky button above the bar moves up while the bar says something, so the line never covers it.
  const on = Boolean(said)
  useEffect(() => {
    document.documentElement.style.setProperty('--said-h', on ? '40px' : '0px')
    return () => void document.documentElement.style.removeProperty('--said-h')
  }, [on])
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)]" style={{ background: 'var(--paper)', borderTop: '1px solid var(--line)' }} data-dock aria-label="Main">
      <AnimatePresence initial={false}>
        {said && (
          <motion.div key={said.id} initial={{ height: 0, opacity: 0 }} animate={{ height: 40, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING} className="overflow-hidden" style={{ background: 'var(--panel)' }} data-crossed role="status">
            <div className="h-[40px] px-4 flex items-center justify-center gap-2 text-[14px] font-semibold whitespace-nowrap" style={{ color: said.to === 'agent' ? 'var(--agent-ink)' : 'var(--ink)' }}>
              <motion.span initial={{ x: -70 }} animate={{ x: 0 }} transition={SOFT} className="inline-flex">
                {said.to === 'agent' ? <Ring size={13} /> : <Dot size={11} />}
              </motion.span>
              {said.text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="h-[var(--bar-h)] px-4 pt-[14px]">
        <BarState />
        <div className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)_auto] gap-3.5 items-center">
          <Seat who="you" sub={false} />
          <BarWire name={name} />
          <Seat who="agent" sub={false} />
        </div>
      </div>
    </nav>
  )
}
function BarState() {
  const h = useHx()
  const on = h.view === 'pass'
  return (
    <div className="flex items-center justify-center gap-2.5 h-[20px]">
      <button onClick={() => h.go('pass')} data-wire-state aria-current={on ? 'page' : undefined} className="press block text-center text-[14px] leading-[20px] whitespace-nowrap min-w-0">
        <span className="strong" style={{ textDecoration: on ? 'underline' : undefined, textUnderlineOffset: 4, textDecorationThickness: 2 }}>
          {SEAT_NAME[h.seat]}
        </span>
        <span className="num font-medium" style={{ color: 'var(--ink-2)' }}>
          {' '}
          · {h.seat === 'you' ? 'your agent has ' : ''}
          {h.agentJobs} of 8 jobs
        </span>
        <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden className="inline-block ml-1.5 -mt-px">
          <path d="M2 1.5 6 5 2 8.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <TakeBack />
    </div>
  )
}
/** One tap switches your agent off, from any screen. It only shows while your agent holds some of the trading. */
function TakeBack() {
  const h = useHx()
  if (h.seat === 'you') return null
  return (
    <button type="button" data-takeback-top onClick={() => h.setSeat('you')} className="press shrink-0 h-[26px] px-2.5 rounded-full text-[12.5px] font-semibold flex items-center gap-1.5 whitespace-nowrap" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
      <Dot size={7} /> Take it back
    </button>
  )
}
function BarWire({ name }: { name: (k: JobKey) => void }) {
  const h = useHx()
  return <Wire jobs={h.jobs} bead={12} gap={7} hot={h.crossed?.key ?? null} onBead={name} />
}

const crossedText = (k: JobKey, to: Who) =>
  to === 'you'
    ? `${JOBS.find(x => x.key === k)?.short} is back in your hands.`
    : ({ read: 'Your agent reads the chart now.', notice: 'Your agent notices what you do now.', learn: 'Your agent wrote your strategy.', propose: 'Finding the trade is your agent’s job now.', place: 'Placing the order is your agent’s job now.', manage: 'Managing the trade is your agent’s job now.', close: 'Closing is your agent’s job now.', debrief: 'Your agent debriefs every trade now.' } as Record<JobKey, string>)[k]

/** On a wide screen the same line rises at the foot of the page, clear of the picture. */
function Said({ said }: { said: Said | null }) {
  return (
    <AnimatePresence>
      {said && (
        <motion.div key={said.id} initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }} transition={SPRING} className="fixed z-50 left-1/2 -translate-x-1/2 top-[76px] pointer-events-none" data-crossed role="status">
          <div className="flex items-center gap-2.5 h-10 pl-3.5 pr-4 rounded-full whitespace-nowrap text-[14px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            <motion.span initial={{ x: -14 }} animate={{ x: 0 }} transition={SOFT} className="inline-flex">
              {said.to === 'agent' ? <span className="block w-[14px] h-[14px] rounded-full" style={{ border: '3.6px solid var(--agent)' }} /> : <span className="block w-[12px] h-[12px] rounded-full" style={{ background: 'var(--on-ink)' }} />}
            </motion.span>
            {said.text}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** The phone's account sheet, behind the readouts: which account is live, night colours, your wallet. */
function AccountSheet() {
  const h = useHx()
  const { v } = h
  const open = h.sheet === 'account'
  const row = (mode: 'practice' | 'real', label: string, value: string, note: string) => {
    const on = v.mode === mode
    return (
      <button onClick={() => (v.setMode(mode), h.setSheet(null))} aria-pressed={on} data-mode={mode} className="press w-full h-[64px] px-4 rounded-[18px] flex items-center gap-3 text-left" style={{ boxShadow: `inset 0 0 0 ${on ? 2 : 1}px ${on ? 'var(--ink)' : 'var(--line)'}`, background: 'var(--raised)' }}>
        <span className="flex-1 min-w-0">
          <span className="block text-[15.5px] strong">{label}</span>
          <span className="block text-[12.5px] mt-0.5" style={{ color: 'var(--ink-3)' }}>
            {note}
          </span>
        </span>
        <span className="num text-[16px] font-semibold">{value}</span>
      </button>
    )
  }
  return (
    <AnimatePresence>
      {open && (
        <motion.div key="acct" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[70] flex items-end lg:items-center justify-center" style={{ background: 'rgba(11,11,12,.38)' }} onClick={() => h.setSheet(null)}>
          <motion.div initial={{ y: 60 }} animate={{ y: 0 }} exit={{ y: 60 }} transition={SPRING} onClick={e => e.stopPropagation()} role="dialog" aria-modal aria-label="Your account" className="w-full lg:w-[440px] rounded-t-[28px] lg:rounded-[28px] p-5 pb-[max(20px,env(safe-area-inset-bottom))]" style={{ background: 'var(--paper)' }}>
            <div className="flex items-center justify-between">
              <h2 className="text-[20px] strong">Your account</h2>
              <NightButton />
            </div>
            <div className="mt-4 grid gap-2.5">
              {row('practice', 'Practice', v.signedIn ? usd(v.practice.equity) : '$1,000.00', 'Free USDC on live prices')}
              {v.realOpen ? row('real', 'Real USDC', usd(v.real.account?.equity ?? 0), 'On Pacifica, Solana mainnet') : (
                <Link href="/account" onClick={() => h.setSheet(null)} className="press h-[64px] px-4 rounded-[18px] flex items-center gap-3" style={{ border: '1.5px dashed var(--line)' }}>
                  <span className="flex-1">
                    <span className="block text-[15.5px] strong">Real USDC</span>
                    <span className="block text-[12.5px] mt-0.5" style={{ color: 'var(--ink-3)' }}>
                      {v.path.ready ? 'Earned. Open it on the handover page.' : `Earn it with five clean trades: ${v.path.clean} of ${v.path.needed || 5}.`}
                    </span>
                  </span>
                </Link>
              )}
            </div>
            {v.signedIn && <TellMe quiet className="mt-4 px-1" />}
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-[13.5px]" style={{ color: 'var(--ink-2)' }}>
                {v.guest ? 'You’re a guest. A wallet keeps your trades.' : v.wallet ? 'Signed in with your wallet.' : 'Sign in to keep your trades.'}
              </span>
              <AccountButton />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** One message at a time: when a new one arrives, the one before it leaves. */
function OneToast() {
  const { toasts } = useToasterStore()
  useEffect(() => {
    toasts
      .filter(t => t.visible)
      .slice(1)
      .forEach(t => toast.dismiss(t.id))
  }, [toasts])
  return null
}

/**
 * The first ten seconds, signed out. The whole idea, shown before it is told: eight beads start on your
 * side and cross to your agent's, one job at a time. Under it the live market, already being read.
 */
function First() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const [n, setN] = useState(0)
  const [busy, setBusy] = useState(false)
  // The crossing plays once, in under four seconds: eight jobs, one at a time, then it rests.
  useEffect(() => {
    if (n >= 8) return
    const t = setTimeout(() => setN(x => x + 1), n === 0 ? 700 : 380)
    return () => clearTimeout(t)
  }, [n])
  const k = Math.min(8, n)
  const jobs = Object.fromEntries(JOBS.map((j, i) => [j.key, i < k ? 'agent' : 'you'])) as Record<JobKey, Who>
  const stage = k === 0 ? 0 : k <= 3 ? 1 : 2
  const start = async () => {
    setBusy(true)
    try {
      await v.ready()
    } catch {
      setBusy(false)
    }
  }
  const lines = ['You trade.', 'Your agent learns how you trade.', 'Then it trades for you.']
  return (
    <motion.section exit={{ y: '-100%' }} transition={{ duration: 0.6, ease: [0.7, 0, 0.2, 1] }} className="fixed inset-0 z-[60] overflow-y-auto" style={{ background: 'var(--paper)' }} data-first>
      <div className="mx-auto max-w-[1400px] min-h-full px-5 lg:px-10 pt-5 lg:pt-8 pb-6 lg:pb-10 flex flex-col">
        <div className="flex items-center justify-between">
          <Logo size={wide ? 22 : 19} />
          <button onClick={() => v.open('onboard')} data-signin className="press h-10 px-4 rounded-full text-[14px] font-medium" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            Sign in with a wallet
          </button>
        </div>

        <div className="flex-1 grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16 lg:items-center content-start lg:py-6">
          <div>
            <h1 className="wide text-[32px] lg:text-[60px] leading-[1.04] mt-5 lg:mt-0">
              {lines.map((l, i) => (
                <motion.span key={l} className="block [text-wrap:balance]" animate={{ opacity: stage >= i ? 1 : 0.22 }} transition={{ duration: 0.35 }}>
                  {i === 1 ? (
                    <>
                      Your <span style={{ color: stage >= i ? 'var(--agent)' : 'inherit', transition: 'color .2s ease' }}>agent</span> learns how you trade.
                    </>
                  ) : i === 2 ? (
                    <>
                      Then <span style={{ color: stage >= i ? 'var(--agent)' : 'inherit', transition: 'color .2s ease' }}>it</span> trades for you.
                    </>
                  ) : (
                    l
                  )}
                </motion.span>
              ))}
            </h1>
            <p className="text-[16px] lg:text-[21px] leading-snug font-medium mt-3 lg:mt-5 lg:max-w-[560px]" style={{ color: 'var(--ink-2)' }} data-answer-line>
              It keeps what works for you and skips the habits that cost you.
            </p>

            <div className="mt-5 lg:mt-9 lg:max-w-[560px]">
              <div className="flex items-center gap-3.5">
                <motion.span animate={{ scale: k >= 8 ? 0.6 : 1 }} transition={SPRING} className="inline-flex">
                  <Dot size={wide ? 44 : 36} />
                </motion.span>
                <Wire jobs={jobs} bead={wide ? 17 : 14} gap={wide ? 9 : 6} className="flex-1" />
                <motion.span animate={{ scale: k >= 8 ? 1.12 : k === 0 ? 0.7 : 0.9 }} transition={SPRING} className="inline-flex">
                  <Ring size={wide ? 44 : 36} live={k > 0} />
                </motion.span>
              </div>
              <div className="h-7 mt-3.5 relative">
                <AnimatePresence mode="wait">
                  <motion.p key={k} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="absolute inset-x-0 text-[15.5px] lg:text-[18px] font-bold text-center whitespace-nowrap">
                    {k === 0 ? 'A trade is eight jobs. Today all eight are yours.' : k >= 8 ? 'You set the limits. One tap switches it off.' : <span style={{ color: 'var(--agent-ink)' }}>{JOBS[k - 1].agents}.</span>}
                  </motion.p>
                </AnimatePresence>
              </div>
            </div>
          </div>

          <Drill />
        </div>

        {/* On a phone the start button waits at the foot of the screen, over a fade of paper, until its own
            place scrolls up to it. It's a child of the full-height column so that it can stick anywhere in it. */}
        <div className="sticky bottom-0 z-10 -mx-5 px-5 pt-4 pb-[calc(10px+env(safe-area-inset-bottom))] bg-[linear-gradient(to_top,var(--paper)_72%,transparent)] lg:static lg:mx-0 lg:px-0 lg:pt-0 lg:pb-0 lg:mt-8 lg:bg-none lg:max-w-[620px]" data-start-bar>
          <button data-start onClick={start} disabled={busy} className="press w-full h-[58px] lg:h-[72px] rounded-[20px] lg:rounded-[24px] text-[17.5px] lg:text-[21px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} />
            {busy ? 'Opening your desk…' : 'Start with $1,000 practice USDC'}
          </button>
        </div>
        <div className="lg:max-w-[620px]">
          <p className="text-[13px] mt-1 lg:mt-2.5 text-center lg:text-left font-medium" style={{ color: 'var(--ink-3)' }}>
            Free, on live prices. No wallet needed. Five clean trades earn your real account.
          </p>
          <div className="mt-3 text-center lg:text-left">
            <SeeReal />
          </div>
        </div>
      </div>
    </motion.section>
  )
}


/**
 * The first touch: drag the stop on the live chart and the loss follows your finger, in dollars. After
 * that, one more line: what ten stops in a row would leave. Nothing is opened; it is the same picture
 * the desk uses.
 */
function Drill() {
  const h = useHx()
  const { v } = h
  const [stopPct, setStop] = useState(0.02)
  const [dragged, setDragged] = useState(false)
  const price = v.price
  const amount = 100
  const lev = 5
  const size = amount * lev
  const liq = price != null ? liquidationPrice(price, 'long', lev, v.market?.maxLeverage ?? 20) : null
  const risk = Math.min(amount, size * stopPct + size * TAKER_FEE * 2)
  const fan: Fan | null = price != null ? { who: 'you', side: 'long', from: price, stop: price * (1 - stopPct), stopUsd: risk, target: null, targetUsd: null, liq, margin: amount, holding: false } : null
  const drag = (p: number) => {
    if (price == null || liq == null) return
    const max = ((price - liq) / price) * 0.94
    setStop(Math.round(Math.max(0.003, Math.min(max, (price - p) / price)) * 1000) / 1000)
  }
  return (
    <div className="mt-5 lg:mt-0 min-w-0" data-drill>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[15px] lg:text-[17px] strong">Try it: drag the stop.</span>
        <span className="text-[13px] font-medium num" style={{ color: 'var(--ink-3)' }}>
          Long SOL · $100 at 5× · live
        </span>
      </div>
      <Picture marketId="pac-SOL" live={price} read={h.read} fan={fan} onDragStop={drag} onDragEnd={() => setDragged(true)} invite className="h-[200px] lg:h-[380px] mt-2" />
      <p className="wide num text-[21px] lg:text-[32px] leading-[1.1] mt-2" data-drill-line>
        <span style={{ color: 'var(--down)' }}>{signed(-risk)}</span>, not your $100.
      </p>
      <p className="text-[14.5px] lg:text-[17px] leading-snug mt-1 num min-h-[40px]" style={{ color: 'var(--ink-2)' }}>
        {dragged ? (
          <>
            Ten stops in a row like this leave you <b className="font-semibold" style={{ color: 'var(--ink)' }}>${Math.max(0, Math.round(1000 - 10 * risk)).toLocaleString('en-US')}</b> of your $1,000. Without a stop, one bad trade can take the whole $100.
          </>
        ) : (
          <>That is what a stop loss does: it ends a losing trade at a loss you chose.</>
        )}
      </p>
    </div>
  )
}
