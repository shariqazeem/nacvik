'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { IconX } from '@/components/icons'
import { cx } from '@/components/ui'

/** The quiet stamp on numbers that aren't real yet. */
export function Example({ className = '', dark = false }: { className?: string; dark?: boolean }) {
  return <span className={cx('label inline-flex items-center h-[18px] px-1.5 rounded-[5px] !text-[9.5px] !tracking-[0.1em] align-middle', dark ? 'bg-white/12 text-white/60' : 'bg-paper-2 text-ink-3', className)}>Example</span>
}

/**
 * A bottom sheet on phones and a centred card on desktop. `see` keeps the page readable behind it (no
 * dark shade), so the chart keeps answering while you build a trade.
 */
export function Sheet({ open, onClose, children, title, see = false, tall = false, wide = false, z = 70 }: { open: boolean; onClose: () => void; children: ReactNode; title?: ReactNode; see?: boolean; tall?: boolean; wide?: boolean; z?: number }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            key="shade"
            className={cx('fixed inset-0', see ? 'bg-gradient-to-b from-transparent via-transparent to-white/40 pointer-events-none md:pointer-events-auto md:bg-black/30' : 'bg-black/35 backdrop-blur-[1.5px]')}
            style={{ zIndex: z }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal
            className={cx(
              'fixed inset-x-0 bottom-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 bg-white text-ink rounded-t-[26px] md:rounded-[24px] overflow-y-auto overscroll-contain shadow-[0_-12px_40px_rgba(11,11,12,0.12)] md:shadow-2xl',
              tall ? 'max-h-[92vh] md:max-h-[88vh]' : 'max-h-[86vh]',
              wide ? 'md:w-[600px]' : 'md:w-[480px]',
            )}
            style={{ zIndex: z + 1 }}
            // Centred with the CSS `translate` property, which framer-motion's `transform` (the y slide) leaves alone.
            initial={{ y: 60, opacity: 0, x: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 38 }}
          >
            <div className="md:hidden flex justify-center pt-2.5">
              <span className="w-10 h-[5px] rounded-full bg-line" />
            </div>
            {title !== undefined && (
              <div className="flex items-center justify-between gap-3 px-5 md:px-6 pt-3 md:pt-5">
                <div className="min-w-0 flex-1">{title}</div>
                <button onClick={onClose} className="w-9 h-9 rounded-full bg-paper-2 grid place-items-center text-ink-2 press shrink-0" aria-label="Close">
                  <IconX size={15} />
                </button>
              </div>
            )}
            <div className="px-5 md:px-6 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">{children}</div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  )
}

export function Btn({ children, onClick, tone = 'ink', disabled, className = '', size = 'lg', type = 'button' }: { children: ReactNode; onClick?: () => void; tone?: 'ink' | 'line' | 'paper' | 'white'; disabled?: boolean; className?: string; size?: 'lg' | 'md' | 'sm'; type?: 'button' | 'submit' }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'rounded-[16px] font-semibold press inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap',
        size === 'lg' ? 'h-[54px] px-6 text-[16.5px]' : size === 'md' ? 'h-12 px-5 text-[15px] rounded-[14px]' : 'h-10 px-4 text-[14px] rounded-[12px]',
        tone === 'ink' && 'bg-ink text-white hover:bg-[#26262A]',
        tone === 'line' && 'border border-line bg-white text-ink hover:border-ink',
        tone === 'paper' && 'bg-paper-2 text-ink hover:bg-[#EDEDEA]',
        tone === 'white' && 'bg-white text-ink',
        className,
      )}
    >
      {children}
    </button>
  )
}

/**
 * A market's move in ink, with a small triangle drawn like the candles: hollow when up, solid when down.
 * Green and red-orange stay for your profit and loss only.
 */
export function Change({ value, className = '', suffix = '' }: { value: number | null | undefined; className?: string; suffix?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cx('num text-ink-3', className)}>—</span>
  const up = value >= 0
  const abs = `${Math.abs(value * 100).toFixed(2)}%`
  return (
    <span className={cx('num inline-flex items-center gap-[4px] whitespace-nowrap', className)}>
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden className="shrink-0">
        {up ? <path d="M4 1.2 7 6.6H1z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /> : <path d="M4 6.8 7.2 1.4H.8z" fill="currentColor" />}
      </svg>
      <span className="sr-only">{up ? 'up ' : 'down '}</span>
      <span>
        {abs}
        {suffix}
      </span>
    </span>
  )
}

// ---- tab icons, on the app's 24px grid ----------------------------------------------------------------
type I = { size?: number; className?: string }
export const IcWallet = ({ size = 20, className = '' }: I) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M19 7V5.5A1.5 1.5 0 0 0 17.5 4h-12A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
    <path d="M21 9h-5a3 3 0 0 0 0 6h5V9z" />
  </svg>
)
export const IcCheck = ({ size = 16, className = '' }: I) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M5 12.5 10 17 19 7.5" />
  </svg>
)

/** One message at a time, at the bottom: a new one replaces the last. */
export function tell(text: string, kind: 'ok' | 'error' | 'plain' = 'plain') {
  const o = { id: 'venue' }
  if (kind === 'ok') toast.success(text, o)
  else if (kind === 'error') toast.error(text, o)
  else toast(text, o)
}
