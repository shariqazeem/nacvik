'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, type ReactNode } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import { usePathname } from 'next/navigation'
import { pct, usd } from '@/lib/client/format'
import { useWide } from '@/components/venue/lib'
import { Sheets } from '@/components/venue/Sheets'
import { AccountButton } from '@/components/wallet/Wallet'
import { DayView } from './Moments'
import { SinceExample, SinceLive } from './Since'
import { MarketSheet } from './MarketSheet'
import { TellMe } from './Push'
import { cx, Dot, Ex, Ring, SOFT, SPRING } from './bits'
import { HxProvider, useHx, type Who } from './state'
import { ReplayOverlay } from './Replay'
import { ReadExample, ReadLive } from './Read'
import { DeskTabs, DeskTop } from './desk/Bars'

/**
 * The frame every screen shares: the bars of the desk (desk/Bars.tsx) around the page, and the sheets,
 * overlays and the one toast above it. Desk, Trade, Agent and Learn are text tabs at the foot of a phone and
 * links in a desktop's top bar.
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
  // One line when your agent's state changes: it says it's ready, you unlock it, or you take it back.
  const c = h.crossed
  const said: Said | null = c ? { id: c.id, to: c.to, text: stateText(c.state, c.to) } : null
  const path = usePathname() ?? '/'
  // The desk's own pages lay themselves out edge to edge; older pages keep their centred column.
  const bare = path === '/' || path.startsWith('/agent') || path.startsWith('/pass/') || path.startsWith('/learn') || path.startsWith('/account')
  const tabs = !(path === '/' && (h.home === 'landing' || h.home === 'wait'))
  return (
    <div className="min-h-[100dvh] relative" style={{ color: 'var(--ink)', ['--top-x' as string]: v.preview && !wide ? '24px' : '0px' }}>
      {/* While the first screen is up, the desk behind it is out of reach: no focus, not read aloud. */}
      <div inert={first}>
      <DeskTop />
      <main className={cx('pt-[calc(53px+var(--top-x)+env(safe-area-inset-top))]', tabs ? 'pb-[calc(var(--bar-h)+12px+env(safe-area-inset-bottom))]' : 'pb-6', h.onTrade || bare ? 'lg:pt-[57px] lg:pb-0' : 'mx-auto max-w-[1320px] lg:px-10 lg:pt-[96px] lg:pb-14 pt-[calc(72px+var(--top-x)+env(safe-area-inset-top))]')}>{children}</main>
      </div>
      {!wide && !first && tabs && <DeskTabs />}
      <Said said={said} wide={wide} />
      <AnimatePresence>{h.demo === 'night' && h.onTrade && <DayView key="day" />}</AnimatePresence>
      <AnimatePresence>{h.back && h.demo === 'back' && h.onTrade && <SinceExample key="since-ex" />}</AnimatePresence>
      {!h.demo && v.signedIn && !v.guest && h.view === 'desk' && <SinceLive />}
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

const stateText = (state: 'learning' | 'ready' | 'trading', to: Who) =>
  to === 'you' ? (state === 'ready' ? 'Taken back. It’s still ready when you are.' : 'Back to learning. It keeps practising.') : state === 'ready' ? 'Your agent says it’s ready.' : 'Unlocked. It trades inside your limits.'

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
