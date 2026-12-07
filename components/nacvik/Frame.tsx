'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import { useWide } from '@/components/venue/lib'
import { cx, SPRING } from './bits'
import { useHx } from './state'
import { AgentPanel } from './AgentView'
import { TakeBack } from './Ready'

export { TakeBack }

/**
 * The frame's parts, everywhere the same: the three places (Trade, Agent, Replays). How ready your agent is
 * lives in Ready.tsx: the thirteen marks and the mode it is in.
 */

type Place = 'desk' | 'agent' | 'replays'
const placeOn = (view: string, k: Place) => (k === 'desk' ? view === 'desk' || view === 'markets' || view === 'pass' : view === k)

/** The three places: where you trade, your agent, and where every trade plays back. */
export function Tabs({ big = false, className = '' }: { big?: boolean; className?: string }) {
  const h = useHx()
  // A count of your own closed trades only: an example has none, and nothing here counts toward a goal.
  const n = h.example ? 0 : (h.v.me?.you.closed.length ?? 0)
  const items: { k: Place; label: string; on: boolean; n?: number }[] = [
    { k: 'desk', label: 'Trade', on: placeOn(h.view, 'desk') },
    { k: 'agent', label: 'Agent', on: placeOn(h.view, 'agent') },
    { k: 'replays', label: 'Replays', on: placeOn(h.view, 'replays'), n },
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
    { k: 'desk', label: 'Trade' },
    { k: 'agent', label: 'Agent' },
    { k: 'replays', label: 'Replays' },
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
  if (k === 'agent')
    return (
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
        <circle cx="11" cy="11" r="6.4" fill="none" stroke="var(--agent)" strokeWidth={on ? 3.6 : 2.6} />
      </svg>
    )
  if (k === 'replays')
    return (
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4.6 8.2A7 7 0 1 1 4 11.6" />
        <path d="M4.2 3.9v4.5h4.5" />
        <path d="M9.6 8.4v5.2l4-2.6-4-2.6Z" fill={on ? 'currentColor' : 'none'} />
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

/**
 * Your agent's sheet: on a phone it rises from the bottom over the desk; on a desktop it slides in from the
 * right. Its steps, what it has learned, its strategy, today and Ask. Escape or the dimmed page closes it.
 */
export function AgentSheet() {
  const h = useHx()
  const wide = useWide()
  const open = h.sheet === 'agent'
  const close = () => {
    h.setSheet(null)
    if (h.view === 'agent') h.go('desk')
  }
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', k)
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', k)
      document.body.style.overflow = was
    }
  }) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AnimatePresence>
      {open && (
        <motion.div key="agent-sheet" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="fixed inset-0 z-[65]" style={{ background: 'rgba(11,11,12,.38)' }} onClick={close} data-agent-sheet>
          <motion.div
            role="dialog"
            aria-modal
            aria-label="Your agent"
            onClick={e => e.stopPropagation()}
            initial={wide ? { x: 60, opacity: 0 } : { y: 80 }}
            animate={wide ? { x: 0, opacity: 1 } : { y: 0 }}
            exit={wide ? { x: 60, opacity: 0 } : { y: 80, opacity: 0 }}
            transition={SPRING}
            className={cx('absolute overflow-y-auto overscroll-contain', wide ? 'right-0 top-0 bottom-0 w-[520px]' : 'left-0 right-0 bottom-0 top-[max(28px,env(safe-area-inset-top))] rounded-t-[28px]')}
            style={{ background: 'var(--paper)', boxShadow: wide ? '-24px 0 60px rgba(11,11,12,.12)' : undefined }}
          >
            {!wide && <span aria-hidden className="block mx-auto mt-2.5 w-10 h-[5px] rounded-full" style={{ background: 'var(--line)' }} />}
            <AgentPanel onClose={close} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
