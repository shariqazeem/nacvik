import Link from 'next/link'
import { Dot, Ring } from '@/components/nacvik/bits'

/** Any address with nothing behind it: a 404, in the app's own look, one step from the trade screen. */
export default function NotFound() {
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-not-found>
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
          <h1 className="sent text-[26px] lg:text-[32px] leading-tight">Nothing at this address.</h1>
          <p className="mt-3 text-[16px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            Learn perps on real money, and train the agent that trades for you.
          </p>
          <Link href="/" className="press mt-5 inline-flex h-[52px] px-6 rounded-[18px] text-[16px] font-semibold items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Open Nacvik
          </Link>
        </div>
      </main>
    </div>
  )
}
