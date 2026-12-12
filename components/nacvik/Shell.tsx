'use client'

import { Face, type Eye } from './kit/Face'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import { pct, px, usd } from '@/lib/client/format'
import { useWide } from '@/components/venue/lib'
import { Sheets } from '@/components/venue/Sheets'
import { AccountButton } from '@/components/wallet/Wallet'
import { DayView } from './Moments'
import { SinceExample, SinceLive } from './Since'
import { MarketSheet } from './MarketSheet'
import { TellMe } from './Push'
import { cx, Dot, Ex, Ring, Skel, SOFT, SPRING, tone } from './bits'
import { HxProvider, useHx, type StepN, type Who } from './state'
import { BottomTabs, Tabs } from './Frame'
import { marketIntent } from './MarketSheet'
import { TokenIcon } from '@/components/kit'
import { fundingText, venueName } from '@/components/venue/lib'
import { ReplayOverlay } from './Replay'
import { ReadExample, ReadLive } from './Read'

/**
 * The frame every screen shares. On top: the mark, the market you are on and what you have (tap it for your
 * account). The three places (Trade, Agent, Replays) are tabs at the foot of a phone and in a desktop's top bar.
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
  // The trade screen is the first screen too: signed out, your agent is already reading the chart, and Long or
  // Short opens the real ticket to try. Nothing slides over it.
  void looked
  const first = false
  // One line when your agent's step changes: up when it earns the next one, down when you take it back.
  const c = h.crossed
  const said: Said | null = c ? { id: c.id, to: c.to, text: stepText(c.step, c.to) } : null
  return (
    <div className="min-h-[100dvh] relative" style={{ color: 'var(--ink)', ['--top-x' as string]: v.preview && !wide ? '24px' : '0px' }}>
      {/* While the first screen is up, the desk behind it is out of reach: no focus, not read aloud. */}
      <div inert={first}>
      <Top />
      <main className={cx('pt-[calc(57px+var(--top-x)+env(safe-area-inset-top))] pb-[calc(var(--bar-h)+28px+env(safe-area-inset-bottom))]', h.onTrade ? 'lg:pt-[64px] lg:pb-0' : 'mx-auto max-w-[1320px] lg:px-10 lg:pt-[100px] lg:pb-14 pt-[calc(72px+var(--top-x)+env(safe-area-inset-top))]')}>{children}</main>
      </div>
      {!wide && !first && <BottomTabs />}
      <Said said={said} wide={wide} />
      <AnimatePresence>{h.demo === 'night' && h.onTrade && <DayView key="day" />}</AnimatePresence>
      <AnimatePresence>{h.back && h.demo === 'back' && h.onTrade && <SinceExample key="since-ex" />}</AnimatePresence>
      {!h.demo && v.signedIn && !v.guest && (h.view === 'desk' || h.view === 'today') && <SinceLive />}
      {!h.demo && v.signedIn && !v.guest && !v.preview && <ReadLive />}
      {h.demo === 'read' && <ReadExample />}
      <MarketSheet />
      <AccountSheet />
      <ReplayOverlay />
      <Sheets />
      <OneToast />
    </div>
  )
}

/** The mark: your dot and its ring. With `eye`, drawn as your agent's face, its ring saying what it is doing. */
export function Logo({ size = 19, word = true, eye }: { size?: number; word?: boolean; eye?: Eye }) {
  return (
    <span className="inline-flex items-center leading-none" style={{ fontSize: size, gap: size * 0.36, fontWeight: 900, letterSpacing: '-0.035em' }}>
      {eye ? (
        <Face eye={eye} size={Math.round(size * 1.12)} blink />
      ) : (
        <span className="inline-flex items-center" style={{ gap: size * 0.2 }}>
          <Dot size={size * 0.56} />
          <Ring size={size * 0.56} />
        </span>
      )}
      {word && 'nacvik'}
    </span>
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
  const trade = h.onTrade
  // Your agent's chip, on every screen once it is yours; on a phone's trade screen the market takes its place.
  const chip = !trade && (h.example || (v.signedIn && !v.guest))
  // Its face in the corner of every screen: watching you trade, learning from your calls, then on its own.
  const [landed, setLanded] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const on = () => {
      setLanded(true)
      clearTimeout(t)
      t = setTimeout(() => setLanded(false), 6000)
    }
    window.addEventListener('nacvik:landed', on)
    return () => (window.removeEventListener('nacvik:landed', on), clearTimeout(t))
  }, [])
  const eye: Eye = h.ready.step >= 3 ? 'own' : landed || h.ready.step >= 1 ? 'learning' : 'watching'
  if (!wide)
    return (
      <header className="fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top)]" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="h-[56px] px-4 flex items-center gap-3">
          <button onClick={() => h.go('today')} className="press shrink-0 h-10 flex items-center" aria-label="Nacvik, today">
            <Logo size={18} word={!trade && !chip} eye={eye} />
          </button>
          {trade && <MarketPill />}
          {chip && <AgentChip />}
          <span className="flex-1" />
          <Balance tight={chip} />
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
        <div className="flex items-center gap-6 xl:gap-9 shrink-0">
          <button onClick={() => h.go('today')} className="press" aria-label="Nacvik, today">
            <Logo size={22} eye={eye} />
          </button>
          <Tabs big />
        </div>
        {(h.example || (v.signedIn && !v.guest)) && <AgentChip />}
        {trade ? <MarketLine /> : <span className="flex-1" />}
        <div className="flex items-center gap-4 shrink-0">
          {v.preview && <Preview />}
          {trade && <LimitsLine />}
          <Balance big />
          <span className="flex items-center gap-2">
            {/* In the bar at every desktop width; on a phone, in your account sheet. */}
            <NightButton />
            <AccountButton />
          </span>
        </div>
      </div>
    </header>
  )
}

/**
 * Your agent, on every screen: its face, the mode it is in and how far along it is. One tap opens its page:
 * the mode, the thirteen marks, what it is doing, its skills and limits, Ask, Share, Take it back.
 */
function AgentChip() {
  const h = useHx()
  const r = h.ready
  const eye: Eye = r.step >= 3 ? 'own' : r.step >= 1 ? 'learning' : 'watching'
  const of = r.step >= 2 ? `${r.yes} of 3` : r.step === 1 ? `${r.calls} of 5` : `${r.you} of 5`
  return (
    <button
      type="button"
      onClick={() => h.go('agent')}
      aria-current={h.view === 'agent' ? 'page' : undefined}
      className="press shrink min-w-0 h-10 pl-2 pr-3.5 rounded-full flex items-center gap-2 text-[14px] font-semibold num"
      style={{ boxShadow: `inset 0 0 0 1.5px ${h.view === 'agent' ? 'var(--ink)' : 'var(--line)'}` }}
      data-agent-chip
    >
      <Face eye={eye} size={24} blink />
      <span className="truncate">
        {r.mode} · {of}
      </span>
    </button>
  )
}

/** The market you are on, as a pill: tap it for every market. */
function MarketPill() {
  const { v } = useHx()
  const m = v.market
  const sym = m?.symbol ?? 'SOL'
  return (
    <button type="button" onClick={() => ((marketIntent.tab = 'all'), v.open('market'))} className="press h-10 pl-1.5 pr-3 rounded-full flex items-center gap-2 min-w-0" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} aria-label={`Market ${sym}. Change market`} data-market-pill>
      {m ? <TokenIcon src={m.icon} symbol={sym} size={26} /> : <span aria-hidden className="skel inline-block shrink-0 !rounded-full" style={{ width: 26, height: 26 }} />}
      <span className="text-[15px] font-bold truncate">{sym}</span>
      <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden className="shrink-0">
        <path d="M1.5 1.5 5 5l3.5-3.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

/** The desktop's market line: the market, its price, the day's change, funding and how far it goes. */
function MarketLine() {
  const { v } = useHx()
  const m = v.market
  const ch = v.change
  const funding = m ? (v.prices?.[m.id]?.funding ?? m.funding ?? null) : null
  // The bar shows as many of 24h, funding and leverage as fit, in that order, and never cuts one in half.
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => {
      const opt = [...el.querySelectorAll<HTMLElement>('[data-opt]')]
      opt.forEach(o => (o.style.display = ''))
      for (let n = opt.length - 1; n >= 0 && el.scrollWidth > el.clientWidth + 1; n--) opt[n].style.display = 'none'
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [m?.id, v.price == null, ch == null])
  const item = (k: string, n: ReactNode, c?: string) => (
    <span className="block leading-none whitespace-nowrap" data-opt>
      <span className="block text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
        {k}
      </span>
      <span className="block num mt-[5px] text-[14px] font-semibold" style={{ color: c }}>
        {n}
      </span>
    </span>
  )
  return (
    <div ref={box} className="flex-1 min-w-0 flex items-center gap-6 overflow-hidden" data-market-line>
      <span className="flex items-center gap-2.5 shrink-0">
        {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={28} /> : <span aria-hidden className="skel inline-block !rounded-full" style={{ width: 28, height: 28 }} />}
        <span className="text-[17px] font-bold whitespace-nowrap" data-opt>
          {m ? venueName(m) : 'SOL-PERP'}
        </span>
      </span>
      <span className="wide num text-[22px] leading-none shrink-0" data-top-price>
        {v.price != null ? px(v.price) : <Skel w={96} h={18} />}
      </span>
      {item('24h', ch != null ? pct(ch, { sign: true }) : '…', ch != null ? tone(ch) : undefined)}
      {item('Funding', `${fundingText(funding)}/h`)}
      {item('Up to', m ? `${m.maxLeverage}×` : '…')}
    </div>
  )
}

/** Your limits, the rules every real trade is sized by: tap to change them. */
function LimitsLine() {
  const h = useHx()
  const { v } = h
  if (!h.example && !v.preview && (!v.signedIn || v.guest)) return null
  const n = v.real.mine.now
  return (
    <button type="button" onClick={() => v.open('limits')} className="press hidden 2xl:flex flex-col items-start leading-none whitespace-nowrap text-left" data-limits-line aria-label="Your limits. Change them">
      <span className="block text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>
        Your limits
      </span>
      <span className="block num mt-[5px] text-[14px] font-semibold">
        {pct(n.riskPct, { dp: n.riskPct < 0.01 ? 1 : 0 })} a trade · {n.maxLeverage}× · −{pct(n.dailyPct, { dp: 0 })} a day
      </span>
    </button>
  )
}

/** Shown once, the first time a signed-in account has a balance: where add, withdraw and your limits live. */
const ACCOUNT_HINT = 'nacvik:hint:account:v1'

/** What you have, one number, as a button that looks like one. Tap it for your account: add, withdraw, your limits, your wallet. */
function Balance({ big = false, hideConnect = false, tight = false }: { big?: boolean; hideConnect?: boolean; tight?: boolean }) {
  const h = useHx()
  const { v } = h
  const wait = v.loading && !h.demo
  // Signed in for real, or a development preview standing in for it (never the example account).
  const live = !wait && !h.demo && (Boolean(v.preview) || (v.signedIn && !v.guest))
  const [hint, setHint] = useState(false)
  useEffect(() => {
    if (!live) return setHint(false)
    let seen = true
    try {
      seen = localStorage.getItem(ACCOUNT_HINT) === '1'
    } catch {}
    if (seen) return
    const t = setTimeout(() => setHint(true), 1400)
    return () => clearTimeout(t)
  }, [live])
  const done = () => {
    setHint(false)
    try {
      localStorage.setItem(ACCOUNT_HINT, '1')
    } catch {}
  }
  if (!wait && !h.demo && !v.preview && (!v.signedIn || v.guest))
    return big || hideConnect ? null : (
      <button onClick={v.connect} data-balance-connect className="press h-10 px-4 rounded-full text-[14px] font-semibold flex items-center gap-2" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
        <span className="inline-block w-2 h-2 rounded-full" style={{ background: 'var(--on-ink)' }} /> Connect
      </button>
    )
  return (
    <span className="flex items-center gap-3">
      <span className="relative">
        <button
          type="button"
          onClick={() => (done(), h.setSheet('account'))}
          data-balance
          className={cx('press flex items-center gap-2 rounded-full whitespace-nowrap', tight ? 'h-10 px-3.5' : 'h-11 pl-3.5 pr-1.5')}
          style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--paper)' }}
          aria-label={`You have ${wait ? '' : usd(h.balance)}${h.example ? ', an example' : ''}. Your account: add, withdraw, your limits`}
        >
          {tight ? (
            <span className="num text-[15px] font-semibold">{wait ? <Skel w={52} h={12} /> : usd(h.balance)}</span>
          ) : (
          <span className="block leading-none text-left">
            <span className="block text-[10.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
              You have {h.example && <Ex />}
            </span>
            <span className={cx('block num mt-[4px] font-semibold', big ? 'text-[16px] h-[16px]' : 'text-[15px] h-[15px]')}>{wait ? <Skel w={56} h={12} /> : usd(h.balance)}</span>
          </span>
          )}
          {!tight && (
          <span aria-hidden className="w-8 h-8 rounded-full grid place-items-center" style={{ background: 'var(--panel)', color: 'var(--ink)' }}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          )}
        </button>
        <AnimatePresence>
          {hint && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4 }}
              transition={SPRING}
              className="absolute right-0 top-[calc(100%+12px)] z-50 w-[248px] rounded-[16px] p-3.5 origin-top-right"
              style={{ background: 'var(--ink)', color: 'var(--on-ink)', boxShadow: '0 12px 32px rgba(11,11,12,0.22)' }}
              role="status"
              data-account-hint
            >
              <span aria-hidden className="absolute -top-[6px] right-[22px] w-3 h-3 rotate-45" style={{ background: 'var(--ink)' }} />
              <span className="block text-[14px] font-semibold leading-snug">Your account is here.</span>
              <span className="block text-[13px] leading-snug mt-1" style={{ opacity: 0.78 }}>
                Add USDC, withdraw, and set your limits.
              </span>
              <span className="mt-3 flex items-center gap-2">
                <button type="button" onClick={() => (done(), h.setSheet('account'))} className="press h-9 px-3.5 rounded-full text-[13px] font-semibold" style={{ background: 'var(--on-ink)', color: 'var(--ink)' }}>
                  Open it
                </button>
                <button type="button" onClick={done} className="press h-9 px-3 rounded-full text-[13px] font-semibold" style={{ color: 'var(--on-ink)', opacity: 0.8 }}>
                  Got it
                </button>
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </span>
      {big && (
        <button type="button" onClick={() => v.open('deposit')} className="press hidden xl:block h-10 px-4 rounded-full text-[14px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-top-add>
          Add USDC
        </button>
      )}
    </span>
  )
}

const stepText = (step: StepN, to: Who) =>
  to === 'you' ? 'Back to calls. Its marks stay.' : step === 1 ? 'Strategy written. Shadow mode: its calls start now, no money.' : step === 2 ? 'Supervised: your agent asks you first now.' : 'On its own now, inside its limits and yours.'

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
