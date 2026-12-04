'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import { pct, px, usd } from '@/lib/client/format'
import { TokenIcon } from '@/components/kit'
import { useWide, venueName } from '@/components/venue/lib'
import { Sheets } from '@/components/venue/Sheets'
import { AccountButton } from '@/components/wallet/Wallet'
import { liquidationPrice, TAKER_FEE } from '@/lib/practice/math'
import { lossAtStop, marginForRisk } from '@/lib/client/real'
import { useSession } from '@/lib/client/hooks'
import { rememberLook } from '@/lib/look'
import { Picture, type Fan } from './Picture'
import { DayView } from './Moments'
import { SinceExample, SinceLive } from './Since'
import { SeeReal } from './PublicAgent'
import { MarketSheet } from './MarketSheet'
import { TellMe } from './Push'
import { cx, Dot, Ex, Ring, signed, Skel, SOFT, SPRING, tone, Wire } from './bits'
import { HxProvider, JOBS, useHx, type JobKey, type StepN, type Who } from './state'
import { AgentSheet, Tabs } from './Frame'
import { ReplayOverlay } from './Replay'

/**
 * The frame every screen shares. On top: the mark, the two places (Trade, Replays) and three readouts (you
 * have, at risk now, today). How you and your agent relate is said in words on the screens themselves
 * ("You trade. Your agent calls."), and its sheet opens from any of them.
 */
export function Shell({ children, looked = false }: { children: ReactNode; looked?: boolean }) {
  return (
    <HxProvider>
      <Frame looked={looked}>{children}</Frame>
    </HxProvider>
  )
}

type Said = { id: number; text: string; to: Who }

function Frame({ children, looked }: { children: ReactNode; looked: boolean }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  // Signed out, the first screen leads until you connect, or choose to look around first (this browser
  // session only). The server knows both, so the page arrives as the right one, with nothing sliding away.
  const [looking, setLooking] = useState(looked)
  const look = useCallback(() => {
    setLooking(true)
    rememberLook()
  }, [])
  const session = useSession()
  const previewQ = useSearchParams().get('preview')
  // An old practice session (a guest) trades nothing now, so it meets the first screen like anyone signed out.
  const first = !h.demo && session.data !== undefined && (!v.signedIn || v.guest) && !previewQ && !v.preview && h.view === 'desk' && !looking
  // One line when your agent's step changes: up when it earns the next one, down when you take it back.
  const c = h.crossed
  const said: Said | null = c ? { id: c.id, to: c.to, text: stepText(c.step, c.to) } : null
  return (
    <div className="min-h-[100dvh] relative" style={{ color: 'var(--ink)', ['--top-x' as string]: v.preview && !wide ? '24px' : '0px' }}>
      <Top />
      <main className={cx('pt-[calc(57px+var(--top-x)+env(safe-area-inset-top))] pb-[calc(var(--bar-h)+28px+env(safe-area-inset-bottom))]', h.view === 'desk' ? 'lg:pt-[64px] lg:pb-0' : 'mx-auto max-w-[1320px] lg:px-10 lg:pt-[100px] lg:pb-14 pt-[calc(72px+var(--top-x)+env(safe-area-inset-top))]')}>{children}</main>
      <Said said={said} wide={wide} />
      <AnimatePresence>{first && <First key="first" onLook={look} />}</AnimatePresence>
      <AnimatePresence>{h.demo === 'night' && h.view === 'desk' && <DayView key="day" />}</AnimatePresence>
      <AnimatePresence>{h.back && h.demo === 'back' && h.view === 'desk' && <SinceExample key="since-ex" />}</AnimatePresence>
      {!h.demo && v.signedIn && !v.guest && h.view === 'desk' && <SinceLive />}
      <MarketSheet />
      <AccountSheet />
      <AgentSheet />
      <ReplayOverlay />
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

/** You have · At risk now · Today, on your Pacifica account. Signed out, the place is the way in. */
function Readouts({ onClick, big = false }: { onClick?: () => void; big?: boolean }) {
  const h = useHx()
  const { v } = h
  const wait = v.loading && !h.demo
  if (!wait && !h.demo && !v.preview && (!v.signedIn || v.guest))
    return big ? null : (
      <button onClick={v.connect} data-readouts-connect className="press h-10 px-4 rounded-full text-[14px] font-semibold flex items-center gap-2" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
        <span className="inline-block w-2 h-2 rounded-full" style={{ background: 'var(--on-ink)' }} /> Connect wallet
      </button>
    )
  const items: { k: string; n: string; c?: string; w: number }[] = [
    { k: 'You have', n: usd(h.balance), w: 64 },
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
      {h.example && !onClick && <Ex />}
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
    <span className="flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap" style={{ color: 'var(--ink-3)' }} title="Development preview. Not your account.">
      <Ex /> <span className="hidden 2xl:inline">Development preview. Not your account.</span>
    </span>
  )
}

/** The top of every screen. */
function Top() {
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
        <div className="flex items-center gap-10 shrink-0 min-w-[252px]">
          <button onClick={() => h.go('desk')} className="press" aria-label="Nacvik, trade">
            <Logo size={22} />
          </button>
          <Tabs big />
        </div>
        <div className="flex-1" />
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

const stepText = (step: StepN, to: Who) =>
  to === 'you' ? 'It’s back in your hands. You trade.' : step === 1 ? 'Your agent wrote your strategy. Its calls start now.' : step === 2 ? 'Your agent asks you first now.' : 'Your agent trades on its own now, inside your limits.'

/** The line rises under the header, clear of the picture, on a phone and a desktop alike. */
function Said({ said, wide }: { said: Said | null; wide: boolean }) {
  return (
    <AnimatePresence>
      {said && (
        <motion.div key={said.id} initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }} transition={SPRING} className={cx('fixed z-50 left-1/2 -translate-x-1/2 pointer-events-none max-w-[calc(100vw-24px)]', wide ? 'top-[76px]' : 'top-[calc(64px+env(safe-area-inset-top))]')} data-crossed role="status">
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

/** The phone's account sheet, behind the readouts: your Pacifica account, your limits, night colours, your wallet. */
function AccountSheet() {
  const h = useHx()
  const { v } = h
  const open = h.sheet === 'account'
  const a = v.real.account
  const go = (fn: () => void) => () => {
    h.setSheet(null)
    setTimeout(fn, 180)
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
            <div className="mt-3 rounded-[18px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--raised)' }} data-acct-real>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
                  Real USDC · Solana mainnet {v.money.example && <Ex />}
                </span>
                <span className="num text-[12.5px]" style={{ color: 'var(--ink-3)' }}>
                  {usd(a?.available ?? 0)} free
                </span>
              </div>
              <div className="wide num text-[30px] leading-none mt-2">{usd(a?.equity ?? 0)}</div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={go(() => v.open('deposit'))} data-acct-add className="press h-11 rounded-[14px] text-[15px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                  Add USDC
                </button>
                <button onClick={go(() => v.open('withdraw'))} disabled={(a?.withdrawable ?? 0) <= 0} className="press h-11 rounded-[14px] text-[15px] font-semibold disabled:opacity-40" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
                  Withdraw
                </button>
              </div>
            </div>
            <button onClick={go(() => v.open('limits'))} className="press mt-2.5 w-full min-h-[52px] px-4 rounded-[18px] flex items-center justify-between gap-3 text-left" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-acct-limits>
              <span className="text-[15px] font-semibold">Your limits</span>
              <span className="num text-[13.5px]" style={{ color: 'var(--ink-2)' }}>
                {pct(v.real.mine.now.riskPct, { dp: v.real.mine.now.riskPct < 0.01 ? 1 : 0 })} a trade · {v.real.mine.now.maxLeverage}× · −{pct(v.real.mine.now.dailyPct, { dp: 0 })} a day
              </span>
            </button>
            {v.signedIn && !v.guest && <TellMe quiet className="mt-4 px-1" />}
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-[13.5px]" style={{ color: 'var(--ink-2)' }}>
                {v.wallet && !v.guest ? 'Signed in with your wallet.' : 'Connect your wallet to trade.'}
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
 * side and cross to your agent's, one job at a time. Under it the live market, already being read. The
 * way in is your wallet: your agent reads your Pacifica history first, and you trade real USDC.
 */
function First({ onLook }: { onLook: () => void }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const [n, setN] = useState(0)
  // The crossing plays once, in under four seconds: eight jobs, one at a time, then it rests.
  useEffect(() => {
    if (n >= 8) return
    const t = setTimeout(() => setN(x => x + 1), n === 0 ? 700 : 380)
    return () => clearTimeout(t)
  }, [n])
  const k = Math.min(8, n)
  const jobs = Object.fromEntries(JOBS.map((j, i) => [j.key, i < k ? 'agent' : 'you'])) as Record<JobKey, Who>
  const stage = k === 0 ? 0 : k <= 3 ? 1 : 2
  const lines = ['You trade.', 'Your agent learns how you trade.', 'Then it trades for you.']
  return (
    <motion.section exit={{ y: '-100%' }} transition={{ duration: 0.6, ease: [0.7, 0, 0.2, 1] }} className="fixed inset-0 z-[60] overflow-y-auto" style={{ background: 'var(--paper)' }} data-first>
      <div className="mx-auto max-w-[1400px] min-h-full px-5 lg:px-10 pt-5 lg:pt-8 pb-6 lg:pb-10 flex flex-col">
        <div className="flex items-center justify-between">
          <Logo size={wide ? 22 : 19} />
          <button onClick={onLook} data-look className="press h-10 px-4 rounded-full text-[14px] font-medium" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            Look around first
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
              Perps on Solana, with real USDC and small, capped losses. Your agent keeps what works for you and skips the habits that cost you.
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
                    {k === 0 ? 'A trade is eight jobs. Today all eight are yours.' : k >= 8 ? 'It earns each one. One tap takes it back.' : <span style={{ color: 'var(--agent-ink)' }}>{JOBS[k - 1].agents}.</span>}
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
          <button data-start onClick={v.connect} className="press w-full h-[58px] lg:h-[72px] rounded-[20px] lg:rounded-[24px] text-[17.5px] lg:text-[21px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} />
            Connect your Solana wallet
          </button>
        </div>
        <div className="lg:max-w-[620px]">
          <p className="text-[13px] mt-1 lg:mt-2.5 text-center lg:text-left font-medium" style={{ color: 'var(--ink-3)' }}>
            Your agent reads your trading history first. Then you trade real USDC from $10, with a stop on every order.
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
 * The first touch: drag the stop on the live chart and the loss follows your finger, in dollars. After that,
 * the limit that sizes every real trade: on a $100 account a stop may cost at most $2. Nothing is opened;
 * it is the same picture the desk uses.
 */
function Drill() {
  const h = useHx()
  const { v } = h
  const [stopPct, setStop] = useState(0.02)
  const [dragged, setDragged] = useState(false)
  const price = v.price
  const amount = 20
  const lev = 3
  const account = 100
  const cap = 2
  const size = amount * lev
  const liq = price != null ? liquidationPrice(price, 'long', lev, v.market?.maxLeverage ?? 20) : null
  // What it loses at the stop, the way every real order is checked: a fill that slipped, and the fee both ways.
  const risk = Math.min(amount, lossAtStop(size, stopPct, TAKER_FEE))
  const fitted = marginForRisk({ riskUsd: cap, stopPct, leverage: lev, fee: TAKER_FEE })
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
          Long SOL · $20 at 3× · live
        </span>
      </div>
      <Picture marketId="pac-SOL" live={price} read={h.read} fan={fan} onDragStop={drag} onDragEnd={() => setDragged(true)} invite className="h-[200px] lg:h-[380px] mt-2" />
      <p className="wide num text-[21px] lg:text-[32px] leading-[1.1] mt-2" data-drill-line>
        <span style={{ color: 'var(--down)' }}>{signed(-risk)}</span>, not your $20.
      </p>
      <p className="text-[14.5px] lg:text-[17px] leading-snug mt-1 num min-h-[40px]" style={{ color: 'var(--ink-2)' }}>
        {!dragged ? (
          <>That is what a stop loss does: it ends a losing trade at a loss you chose.</>
        ) : risk <= cap + 0.005 ? (
          <>
            On a ${account} account that’s <b className="font-semibold" style={{ color: 'var(--ink)' }}>{pct(risk / account, { dp: 1 })}</b>. Your limit keeps any one trade under 2% at its stop.
          </>
        ) : (
          <>
            On a ${account} account that’s {pct(risk / account, { dp: 1 })}, over the 2% limit. Nacvik would make it <b className="font-semibold" style={{ color: 'var(--ink)' }}>{usd(fitted)}</b>, so the stop costs ${cap}.
          </>
        )}
      </p>
    </div>
  )
}
