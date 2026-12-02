'use client'

import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import type { RealPath } from '@/lib/path'
import { RULE_TEXT } from '@/lib/graduation/rules'
import { usd } from '@/lib/client/format'
import { cx } from '../ui'

/**
 * The road to real money, everywhere it matters: the switch on the trade screen carries your count, the
 * card says what counts and shows your last trades against it. Five clean practice trades and real money
 * opens with small limits.
 */

export type Mode = 'practice' | 'real'

const HABITS = ['A stop loss set before you open', '5% of your balance or less at risk at that stop', '5× leverage or less', 'Your stop never moved further away', 'No chasing a move that already ran', 'No bigger trade straight after a loss']

/** Practice or real money, with your count on the real side until it opens. */
export function ModeSwitch({ mode, onMode, path }: { mode: Mode; onMode: (m: Mode) => void; path: RealPath | null }) {
  return (
    <div className="grid grid-cols-2 p-1 rounded-[16px] bg-paper-2" role="tablist" aria-label="Practice or real money">
      {(['practice', 'real'] as const).map(m => (
        <button
          key={m}
          role="tab"
          aria-selected={mode === m}
          onClick={() => onMode(m)}
          className={cx('relative h-11 rounded-[12px] text-[15px] font-semibold press transition-colors', mode === m ? 'text-white' : 'text-ink-2 hover:text-ink')}
        >
          {mode === m && <motion.span layoutId="mode-pill" className="absolute inset-0 rounded-[12px] bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          <span className="relative inline-flex items-center gap-2">
            {m === 'practice' ? 'Practice' : 'Real money'}
            {m === 'real' && path && !path.ready && (
              <span className={cx('num text-[12px] font-bold px-1.5 py-0.5 rounded-full', mode === m ? 'bg-white/15 text-white' : 'bg-white text-ink-2')}>
                {path.clean}/{path.needed}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  )
}

/** Where you are on the road: the count, what counts, and your recent trades against it. */
export function RealPathCard({ path, onPractise, signedIn }: { path: RealPath | null; onPractise?: () => void; signedIn: boolean }) {
  const reduce = useReducedMotion()
  const clean = path?.clean ?? 0
  const needed = path?.needed ?? 5
  if (path?.ready)
    return (
      <div className="rounded-[22px] bg-ink text-white p-5">
        <div className="text-[13px] font-semibold text-white/60">{clean} clean practice trades</div>
        <div className="font-heading font-black text-[26px] tight leading-tight mt-1">You’re ready for real money.</div>
        <p className="text-[14.5px] text-white/75 mt-1.5 leading-snug">Your USDC on Solana, with small limits to start: a stop loss on every order and a daily loss stop. Only what you put in your trading account is at risk.</p>
        <Link href="/live" className="mt-4 h-[52px] rounded-[16px] bg-white text-ink text-[16px] font-semibold grid place-items-center press">
          Set up real money
        </Link>
      </div>
    )
  return (
    <div className="rounded-[22px] border border-line p-5">
      <div className="text-[13px] font-semibold text-ink-3">Real money opens after {needed} clean practice trades</div>
      <div className="flex items-baseline gap-2 mt-1">
        <span className="font-heading font-black text-[34px] tight leading-none num">{clean}</span>
        <span className="text-[15px] font-semibold text-ink-3">of {needed}</span>
      </div>
      <div className="grid gap-1 mt-3" style={{ gridTemplateColumns: `repeat(${needed}, minmax(0, 1fr))` }} aria-hidden>
        {Array.from({ length: needed }).map((_, i) => (
          <motion.span key={i} className={cx('h-[6px] rounded-full', i < clean ? 'bg-ink' : 'bg-[#E4E4E0]')} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: i * 0.06, duration: 0.3 }} style={{ originX: 0 }} />
        ))}
      </div>
      <div className="text-[13px] font-semibold text-ink mt-4">A clean trade has</div>
      <ul className="mt-1.5 grid gap-1">
        {HABITS.map(h => (
          <li key={h} className="flex items-start gap-2 text-[14px] text-ink-2 leading-snug">
            <svg width="14" height="14" viewBox="0 0 12 12" className="mt-[3px] shrink-0 text-ink" aria-hidden>
              <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {h}
          </li>
        ))}
      </ul>
      <p className="text-[12.5px] text-ink-3 mt-2.5 leading-snug">Profit doesn’t count either way: these are the habits that keep a real account alive.</p>
      {path && path.recent.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {path.recent.slice(0, 4).map(s => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className={cx('w-5 h-5 rounded-full grid place-items-center text-[11px] font-bold shrink-0', s.clean ? 'bg-ink text-white' : 'bg-[#FBEDE8] text-down')}>{s.clean ? '✓' : '✕'}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold truncate">{s.label}</span>
                <span className="block text-[12.5px] text-ink-3 truncate">{s.clean ? 'Counted' : RULE_TEXT[s.broken[0]]}</span>
              </span>
              <span className={cx('num text-[13px] font-semibold', s.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(s.pnl, { sign: true })}</span>
            </li>
          ))}
        </ul>
      )}
      {onPractise && (
        <button onClick={onPractise} className="mt-4 h-[50px] w-full rounded-[16px] bg-ink text-white text-[15.5px] font-semibold press">
          {signedIn ? 'Practise a clean trade' : 'Start practising, free'}
        </button>
      )}
    </div>
  )
}
