'use client'

import { motion } from 'framer-motion'
import { cx, SPRING } from './bits'
import { useHx } from './state'
import { TakeBack } from './Ready'

export { TakeBack }

/**
 * The frame's parts, everywhere the same: the three places (Today, Trade, Playbook). Your agent is not a place:
 * it is the chip in the header, on every screen. How ready it is lives in Ready.tsx: the thirteen marks and the
 * mode it is in.
 */

type Place = 'today' | 'desk' | 'replays'
// The agent's page and the handover hang off Today's next step, so Today stays lit on both.
const placeOn = (view: string, k: Place) => (k === 'desk' ? view === 'desk' || view === 'markets' : k === 'today' ? view === 'today' || view === 'agent' || view === 'pass' : view === k)

/** The three places: the one next step, where you trade, and what you both know (rules, lessons, every trade). */
export function Tabs({ big = false, className = '' }: { big?: boolean; className?: string }) {
  const h = useHx()
  // A count of your own closed trades only: an example has none, and nothing here counts toward a goal.
  const n = h.example ? 0 : (h.v.me?.you.closed.length ?? 0)
  const items: { k: Place; label: string; on: boolean; n?: number }[] = [
    { k: 'today', label: 'Today', on: placeOn(h.view, 'today') },
    { k: 'desk', label: 'Trade', on: placeOn(h.view, 'desk') },
    { k: 'replays', label: 'Playbook', on: placeOn(h.view, 'replays'), n },
  ]
  return (
    <nav aria-label="Main" className={cx('flex items-center', big ? 'gap-7' : 'gap-4', className)} data-tabs>
      {items.map(t => (
        <button
          key={t.k}
          type="button"
          onClick={() => h.go(t.k)}
          aria-current={t.on ? 'page' : undefined}
          data-tab={t.k}
          className={cx('press relative flex items-center gap-1 whitespace-nowrap', big ? 'h-[64px] text-[16px]' : 'h-[44px] text-[15px]')}
          style={{ color: t.on ? 'var(--ink)' : 'var(--ink-3)', fontWeight: t.on ? 700 : 500 }}
        >
          {t.label}
          {t.n ? (
            <span className="num text-[11px] font-semibold -mt-2" style={{ color: 'var(--ink-3)' }}>
              {t.n}
            </span>
          ) : null}
          {t.on && <motion.span layoutId="tab-line" transition={SPRING} className="absolute left-0 right-0 bottom-[7px] h-[2px] rounded-full" style={{ background: 'var(--ink)' }} />}
        </button>
      ))}
    </nav>
  )
}

/** The phone's three places, at the foot of every screen, where a thumb already is. */
export function BottomTabs() {
  const h = useHx()
  const items: { k: Place; label: string }[] = [
    { k: 'today', label: 'Today' },
    { k: 'desk', label: 'Trade' },
    { k: 'replays', label: 'Playbook' },
  ]
  return (
    <nav aria-label="Main" className="fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)]" style={{ background: 'var(--paper)', borderTop: '1px solid var(--line)' }} data-bottom-tabs>
      <div className="h-[56px] grid grid-cols-3 max-w-[560px] mx-auto">
        {items.map(t => {
          const on = placeOn(h.view, t.k)
          return (
            <button key={t.k} type="button" onClick={() => h.go(t.k)} aria-current={on ? 'page' : undefined} data-tab={t.k} className="press flex flex-col items-center justify-center gap-[5px] text-[11.5px] leading-none" style={{ color: on ? 'var(--ink)' : 'var(--ink-3)', fontWeight: on ? 700 : 500 }}>
              <TabIcon k={t.k} on={on} />
              {t.label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function TabIcon({ k, on }: { k: Place; on: boolean }) {
  const w = on ? 1.9 : 1.6
  // Today is the two of you: your ink dot beside its magenta ring, the mark's own eyes.
  if (k === 'today')
    return (
      <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden>
        <circle cx="7.5" cy="11" r={on ? 4.6 : 4} fill={on ? 'var(--ink)' : 'currentColor'} />
        <circle cx="18.5" cy="11" r="4.4" fill="none" stroke={on ? 'var(--agent)' : 'currentColor'} strokeWidth={on ? 2.8 : 2.2} />
      </svg>
    )
  // The playbook: a page of rules.
  if (k === 'replays')
    return (
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">
        <rect x="4.5" y="3.5" width="13" height="15" rx="2.6" fill={on ? 'currentColor' : 'none'} />
        <path d="M8 8.5h6M8 11.5h6M8 14.5h3.5" stroke={on ? 'var(--paper)' : 'currentColor'} />
      </svg>
    )
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round">
      <path d="M7 3.5v3M7 15.5v3M15 5.5v3M15 13.5v3" />
      <rect x="4.8" y="6.5" width="4.4" height="9" rx="1" fill={on ? 'currentColor' : 'none'} />
      <rect x="12.8" y="8.5" width="4.4" height="5" rx="1" />
    </svg>
  )
}
