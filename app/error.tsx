'use client'

import Link from 'next/link'
import { Dot, Ring } from '@/components/nacvik/bits'

/**
 * A screen that failed to draw: the app's own look, a way to try again, and one step to the trade screen.
 * Nothing on a screen holds your money: your trades, their stops and your USDC are where they were.
 */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-error-page>
      <header style={{ borderBottom: '1px solid var(--line)' }}>
        <div className="mx-auto max-w-[1180px] px-5 lg:px-10 h-[57px] lg:h-[64px] flex items-center">
          <Link href="/" aria-label="Nacvik" className="inline-flex items-center leading-none" style={{ fontSize: 20, gap: 7, fontWeight: 900, letterSpacing: '-0.035em' }}>
            <span className="inline-flex items-center" style={{ gap: 4 }}>
              <Dot size={11} />
              <Ring size={11} />
            </span>
            nacvik
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-10 lg:pt-16 pb-16">
        <div className="max-w-[560px]">
          <h1 className="sent text-[26px] lg:text-[32px] leading-tight">This screen didn’t load.</h1>
          <p className="mt-3 text-[16px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            Your trades, their stops and your USDC are where they were. Try again, or open the trade screen.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button type="button" onClick={reset} className="press inline-flex h-[52px] px-6 rounded-[18px] text-[16px] font-semibold items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              Try again
            </button>
            <Link href="/" className="press inline-flex h-[52px] px-6 rounded-[18px] text-[16px] font-semibold items-center" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }}>
              Open Nacvik
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}
