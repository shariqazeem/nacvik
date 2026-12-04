'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import { useWide } from '@/components/venue/lib'
import { cx, Dot, Ex, Ring, SPRING } from './bits'
import { STEPS, useHx, type Who } from './state'
import { AgentPanel } from './AgentView'

/**
 * The frame's parts that say how you and your agent relate, everywhere the same: the two places (Trade,
 * Replays), the sentence of who does what (an ink dot for you, a magenta ring for it), the four steps it
 * earns, and its sheet. No meters, no beads: words, each with its mark.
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

const Mark = ({ who, size = 10 }: { who: Who; size?: number }) => (who === 'you' ? <Dot size={size * 0.86} /> : <Ring size={size} />)

/** "You trade. Your agent calls." Each half carries its mark; the whole line opens your agent's sheet. */
export function Relation({ next = false, className = '', size = 15, ex = true }: { next?: boolean; className?: string; size?: number; ex?: boolean }) {
  const h = useHx()
  const r = h.relation
  const half = (p: { who: Who; text: string }) => (
    <span className="flex items-center gap-[7px] whitespace-nowrap" style={{ color: p.who === 'agent' ? 'var(--agent-ink)' : 'var(--ink)' }}>
      <Mark who={p.who} size={size * 0.72} />
      {p.who === 'agent' ? (
        <span>
          <span style={{ color: 'var(--agent)' }}>{p.text.startsWith('Your agent') ? 'Your agent' : ''}</span>
          {p.text.startsWith('Your agent') ? p.text.slice('Your agent'.length) : p.text}
        </span>
      ) : (
        p.text
      )}
    </span>
  )
  return (
    <div className={cx('min-w-0', className)} data-relation>
      <div className="flex items-center justify-between gap-3 min-w-0">
        <button type="button" onClick={() => h.setSheet('agent')} className="press flex items-center gap-4 min-w-0 min-h-[36px] strong" style={{ fontSize: size }} aria-label={`${r.first.text} ${r.second.text} Open your agent.`} data-relation-open>
          {half(r.first)}
          {half(r.second)}
        </button>
        <span className="flex items-center gap-2 shrink-0">
          {ex && h.example && <Ex />}
          <TakeBack />
          <button type="button" onClick={() => h.setSheet('agent')} aria-label="Open your agent" className="press w-8 h-9 -mr-1.5 flex items-center justify-center">
            <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden>
              <path d="M2 1.5 6.5 6 2 10.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </span>
      </div>
      {next && (
        <p className="text-[13.5px] leading-snug num -mt-0.5" style={{ color: 'var(--ink-2)' }} data-relation-next>
          {r.next}
        </p>
      )}
    </div>
  )
}

/** One tap switches your agent off, from any screen. It only shows while your agent holds some of the trading. */
export function TakeBack({ big = false }: { big?: boolean }) {
  const h = useHx()
  if (h.seat === 'you') return null
  return (
    <button
      type="button"
      data-takeback-top
      onClick={() => h.setSeat('you')}
      className={cx('press shrink-0 rounded-full font-semibold flex items-center gap-1.5 whitespace-nowrap', big ? 'h-[48px] px-5 text-[15.5px] justify-center' : 'h-[28px] px-2.5 text-[12.5px]')}
      style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}
    >
      <Dot size={big ? 9 : 7} /> Take it back
    </button>
  )
}

/** Watches → Calls → Asks first → Trades: where your agent is, in words. Done steps in ink, the next ones quiet. */
export function StepsLine({ className = '' }: { className?: string }) {
  const h = useHx()
  const g = h.gates
  const sub = (i: number) => {
    if (i !== h.step) return null
    if (i === 0) return h.learned?.trades ? `${h.learned.trades} of your trades` : 'from your first trade'
    if (i === 1) return g ? `${Math.min(g.calls, g.callsToAsk)} of ${g.callsToAsk} calls` : null
    if (i === 2) return g ? `${Math.min(g.approved, g.approvedToAuto)} of ${g.approvedToAuto} yeses` : null
    return 'inside your limits'
  }
  return (
    <ol className={cx('grid grid-cols-4 gap-2', className)} data-steps aria-label="Your agent’s steps">
      {STEPS.map((s, i) => {
        const on = i === h.step
        const done = i < h.step
        return (
          <li key={s} className="min-w-0" aria-current={on ? 'step' : undefined} data-step-n={i}>
            <span className="block h-[3px] rounded-full mb-2" style={{ background: on ? 'var(--agent)' : done ? 'var(--ink)' : 'var(--line)' }} />
            <span className={cx('block text-[14px] leading-tight', on ? 'strong' : 'font-medium')} style={{ color: on || done ? 'var(--ink)' : 'var(--ink-3)' }}>
              {s}
            </span>
            {sub(i) && (
              <span className="block text-[12px] mt-0.5 num font-medium" style={{ color: 'var(--ink-3)' }}>
                {sub(i)}
              </span>
            )}
          </li>
        )
      })}
    </ol>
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
