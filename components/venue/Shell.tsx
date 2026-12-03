'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { useEffect, useState, type ReactNode } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import { usd } from '@/lib/client/format'
import { RollingNumber } from '@/components/motion'
import { Logo, Mark } from '@/components/shell/Mark'
import { cx } from '@/components/ui'
import { AccountButton } from '@/components/wallet/Wallet'
import { Example, IcAccount, IcAgent, IcMarkets, IcTrade } from './bits'
import type { Tab } from './lib'
import { useVenue } from './store'
import { Sheets } from './Sheets'

/**
 * The frame every place shares. Phone: the logo and the two account chips on top, four places at the
 * bottom. Desktop: one bar with the logo, the four places, the chips and the wallet.
 */

const TABS: { key: Tab; href: string; label: string; Icon: (p: { size?: number; className?: string; on?: boolean }) => ReactNode }[] = [
  { key: 'trade', href: '/', label: 'Trade', Icon: IcTrade },
  { key: 'markets', href: '/markets', label: 'Markets', Icon: IcMarkets },
  { key: 'agent', href: '/agent', label: 'Agent', Icon: IcAgent },
  { key: 'account', href: '/account', label: 'Account', Icon: IcAccount },
]

export function Shell({ children }: { children: ReactNode }) {
  const v = useVenue()
  // The first paint waits for the session; after that the page never blanks again (a sign-in keeps your draft).
  const [first, setFirst] = useState(true)
  useEffect(() => {
    if (!v.loading) setFirst(false)
  }, [v.loading])
  return (
    <div className="min-h-[100dvh] bg-white text-ink">
      <header className="sticky top-0 z-40 bg-white/92 backdrop-blur-xl border-b border-line pt-[env(safe-area-inset-top)]">
        {/* phone */}
        <div className="lg:hidden h-[54px] px-4 flex items-center justify-between gap-3">
          <Link href="/" aria-label="Nacvik, trade" className="press shrink-0">
            <Logo size={20} />
          </Link>
          <Chips />
        </div>
        {v.preview && (
          <div className="lg:hidden h-[26px] flex items-center justify-center gap-1.5 bg-paper-2 text-[11px] font-medium text-ink-3">
            <Example /> Development preview. Not your account.
          </div>
        )}
        {/* desktop */}
        <div className="hidden lg:flex max-w-[1440px] mx-auto px-6 h-[60px] items-center gap-7">
          <Link href="/" aria-label="Nacvik, trade" className="shrink-0">
            <Logo size={22} />
          </Link>
          <nav className="flex items-center" aria-label="Main">
            {TABS.map(t => {
              const on = v.tab === t.key
              return (
                <Link key={t.key} href={t.key === 'trade' && v.marketId !== 'pac-SOL' ? `/?m=${encodeURIComponent(v.marketId)}` : t.href} aria-current={on ? 'page' : undefined} className={cx('relative h-[60px] px-3.5 text-[14.5px] flex items-center gap-2 transition-colors', on ? 'text-ink font-semibold' : 'text-ink-3 font-medium hover:text-ink')}>
                  {t.key === 'agent' && <IcAgent size={15} on={on} />}
                  {t.label}
                  {on && <motion.span layoutId="venue-topline" className="absolute left-3 right-3 -bottom-px h-[2.5px] rounded-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                </Link>
              )
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {v.preview && (
              <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-3 whitespace-nowrap mr-2">
                <Example /> Development preview. Not your account.
              </span>
            )}
            <Chips />
            <AccountButton />
          </div>
        </div>
      </header>

      <main className="pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-0">
        {first ? (
          <div className="max-w-[1120px] mx-auto px-4 lg:px-8 pt-4 lg:pt-10" aria-busy="true" aria-label="Loading">
            <div className="h-[420px] rounded-[22px] bg-paper-2 animate-pulse" />
          </div>
        ) : (
          children
        )}
      </main>

      {v.tab !== 'trade' && (
        <footer className="hidden lg:block border-t border-line mt-20">
          <div className="max-w-[1120px] mx-auto px-8 py-7 flex items-center gap-3 text-[13px] text-ink-3">
            <Mark size={11} title="" />
            <span>
              <b className="font-semibold text-ink-2">Nacvik.</b> Perps on Solana, with an agent that learns how you trade. Markets from Pacifica and Jupiter, market context from CoinGecko. Not financial advice.
            </span>
          </div>
        </footer>
      )}

      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xl border-t border-line pb-[env(safe-area-inset-bottom)]" aria-label="Main">
        <div className="grid grid-cols-4 h-[62px] pt-[6px]">
          {TABS.map(t => {
            const on = v.tab === t.key
            return (
              <Link key={t.key} href={t.key === 'trade' && v.marketId !== 'pac-SOL' ? `/?m=${encodeURIComponent(v.marketId)}` : t.href} aria-current={on ? 'page' : undefined} className={cx('relative flex flex-col items-center justify-center gap-[3px] press', on ? 'text-ink' : 'text-[#A1A1AA]')}>
                {on && <motion.span layoutId="venue-tab" className="absolute top-[5px] h-[3px] w-5 rounded-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                <t.Icon size={22} on={on} />
                <span className={cx('text-[10.5px] leading-none', on ? 'font-semibold' : 'font-medium')}>{t.label}</span>
              </Link>
            )
          })}
        </div>
      </nav>

      <Sheets />
      <OneToast />
    </div>
  )
}

/**
 * The two accounts, in the corner from the first second. Practice is solid, with its balance. Real money
 * is a dashed outline until it opens; then it carries its USDC balance in ink.
 */
export function Chips() {
  const v = useVenue()
  const on = v.mode
  const bal = v.real.account?.equity ?? 0
  return (
    <div className="flex items-stretch gap-1.5" role="group" aria-label="Account">
      <button onClick={() => v.setMode('practice')} aria-pressed={on === 'practice'} data-chip="practice" className={cx('press h-[38px] rounded-[12px] px-2.5 text-left border-[1.5px] bg-white transition-colors', on === 'practice' ? 'border-ink' : 'border-line')}>
        <span className="block text-[10px] font-semibold text-ink-3 leading-none">Practice</span>
        <span className="block mt-[4px] text-[13.5px] font-bold leading-none num">{v.loading ? <span className="inline-block w-[58px] h-[11px] rounded-full bg-paper-2 align-middle" /> : v.signedIn ? <RollingNumber value={usd(v.practice.equity)} /> : '$1,000 free'}</span>
      </button>
      <button
        onClick={() => v.setMode('real')}
        aria-pressed={on === 'real'}
        data-chip="real"
        className={cx('press h-[38px] rounded-[12px] px-2.5 text-left border-[1.5px] transition-colors', v.realOpen ? (on === 'real' ? 'bg-ink text-white border-ink' : 'bg-white border-line') : 'bg-white border-dashed border-[#B9B9BE]')}
      >
        <span className={cx('block text-[10px] font-semibold leading-none', on === 'real' ? 'text-white/60' : 'text-ink-3')}>Real money</span>
        <span className={cx('block mt-[4px] text-[13.5px] font-bold leading-none num', !v.realOpen && 'text-ink-3 !font-semibold')}>{v.loading ? <span className="inline-block w-[58px] h-[11px] rounded-full bg-paper-2 align-middle" /> : v.realOpen ? <RollingNumber value={usd(bal)} /> : 'USDC · Solana'}</span>
      </button>
    </div>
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
