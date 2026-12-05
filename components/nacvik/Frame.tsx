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
 * The frame's parts, everywhere the same: the two places (Trade, Replays) and your agent's sheet. How ready
 * your agent is lives in Ready.tsx: the thirteen marks and the mode it is in.
 */

/** The two places: where you trade, and where every trade plays back. */
export function Tabs({ big = false, className = '' }: { big?: boolean; className?: string }) {
  const h = useHx()
  // A count of your own closed trades only: an example has none, and nothing here counts toward a goal.
  const n = h.example ? 0 : (h.v.me?.you.closed.length ?? 0)
  const items = [
    { k: 'desk' as const, label: 'Trade', on: h.view !== 'replays' },
    { k: 'replays' as const, label: 'Replays', on: h.view === 'replays', n },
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
