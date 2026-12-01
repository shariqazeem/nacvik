'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'
import { IconAgentLine, IconCandles, IconCurve, IconHardDay } from '../icons'
import { cx } from '../ui'
import { AccountButton } from '../wallet/Wallet'
import { useMe } from '@/lib/client/hooks'
import { usd } from '@/lib/client/format'
import { Logo, Mark } from './Mark'

const ITEMS = [
  { href: '/day', label: 'Hard Days', icon: IconHardDay, match: (p: string) => p === '/' || p.startsWith('/day') },
  { href: '/trade', label: 'Practice', icon: IconCandles, match: (p: string) => p.startsWith('/trade') },
  { href: '/agent', label: 'Your agent', icon: IconAgentLine, match: (p: string) => p.startsWith('/agent') },
  { href: '/graduate', label: 'Graduate', icon: IconCurve, match: (p: string) => p.startsWith('/graduate') || p.startsWith('/live') },
]

/** The desktop bar. */
export function TopNav() {
  const path = usePathname() ?? '/'
  return (
    <header className="hidden md:block sticky top-0 z-50 bg-white/90 backdrop-blur-xl border-b border-line">
      <div className="max-w-[1320px] mx-auto px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        <Link href="/" className="flex items-center gap-2.5 shrink-0 group">
          <Logo size={23} />
        </Link>
        <nav className="flex items-center gap-1">
          {ITEMS.map(item => {
            const active = item.match(path)
            const Icon = item.icon
            return (
              <Link key={item.href} href={item.href} className={cx('relative h-16 px-3.5 text-[15px] flex items-center gap-2 transition-colors', active ? 'text-ink font-semibold' : 'text-ink-3 font-medium hover:text-ink')}>
                {active && <motion.span layoutId="topnav-line" className="absolute left-3 right-3 -bottom-px h-[2.5px] rounded-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>
        <div className="flex items-center gap-3">
          <Balance />
          <AccountButton />
        </div>
      </div>
    </header>
  )
}

/** Your practice USDC, always in view on desktop once you've started. */
function Balance() {
  const me = useMe()
  const b = me.data?.you
  if (!b) return null
  return <span className="h-10 px-3.5 rounded-full bg-paper-2 text-[14px] font-semibold num grid place-items-center">{usd(b.equity)} practice USDC</span>
}

/** The phone's top bar: the mark and the wallet. Navigation lives in the tab bar. */
export function MobileTop() {
  return (
    <header className="md:hidden sticky top-0 z-50 bg-white/90 backdrop-blur-xl border-b border-line pt-[env(safe-area-inset-top)]">
      <div className="h-[52px] px-4 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2 press">
          <Logo size={19} />
        </Link>
        <AccountButton />
      </div>
    </header>
  )
}

/** The phone tab bar. */
export function TabBar() {
  const path = usePathname() ?? '/'
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-xl border-t border-line pb-[env(safe-area-inset-bottom)]" aria-label="Main">
      <div className="grid grid-cols-4 h-[62px]">
        {ITEMS.map(item => {
          const active = item.match(path)
          const Icon = item.icon
          return (
            <Link key={item.href} href={item.href} className={cx('relative flex flex-col items-center justify-center gap-1 transition-colors', active ? 'text-ink' : 'text-[#A1A1AA] active:text-ink-3')}>
              {active && <motion.span layoutId="tab-dot" className="absolute top-0 h-[2.5px] w-7 rounded-b-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
              <Icon size={23} weight={active ? 2.2 : 1.9} />
              <span className={cx('text-[10.5px] leading-none', active ? 'font-semibold' : 'font-medium')}>{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

const CODE_URL = process.env.NEXT_PUBLIC_CODE_URL

export function Footer() {
  return (
    <footer className="border-t border-line mt-16">
      <div className="max-w-[1320px] mx-auto px-5 md:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-sm text-ink-3">
        <div className="flex items-center gap-3">
          <Mark size={12} />
          <span>
            <b className="font-semibold text-ink-2">Nacvik.</b> Practise perps on Solana with practice USDC and real-time prices. Live trades run on Pacifica, a perps exchange on Solana, with your real USDC. Not financial advice.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-medium">
          <Link href="/day" className="hover:text-ink">
            Hard Days
          </Link>
          <Link href="/trade" className="hover:text-ink">
            Practice
          </Link>
          <Link href="/agent" className="hover:text-ink">
            Your agent
          </Link>
          <Link href="/graduate" className="hover:text-ink">
            Graduate
          </Link>
          {CODE_URL && (
            <a href={CODE_URL} target="_blank" rel="noreferrer" className="hover:text-ink">
              Code
            </a>
          )}
        </div>
      </div>
    </footer>
  )
}
