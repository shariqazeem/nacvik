'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { AgentRing } from '@/components/agent/AgentMarks'
import { IconX } from '@/components/icons'
import { RollingNumber, useFlash } from '@/components/motion'
import { cx } from '@/components/ui'

/** A live price that rolls to each new value. Its tick is a soft paper flash, never green or red: those mean money. */
export function LiveInk({ value, format, className = '' }: { value: number; format: (n: number) => string; className?: string }) {
  const flash = useFlash(value)
  return (
    <span className={cx('rounded-[6px] px-0.5 -mx-0.5 transition-colors duration-500', flash ? 'bg-[#EDEDEA]' : 'bg-transparent', className)}>
      <RollingNumber value={format(value)} />
    </span>
  )
}

/** The quiet stamp on numbers that aren't real yet. */
export function Example({ className = '', dark = false }: { className?: string; dark?: boolean }) {
  return <span className={cx('label inline-flex items-center h-[18px] px-1.5 rounded-[5px] !text-[9.5px] !tracking-[0.1em] align-middle', dark ? 'bg-white/12 text-white/60' : 'bg-paper-2 text-ink-3', className)}>Example</span>
}

/** Your agent speaking: its ring, then one or two short lines in its own voice. */
export function AgentSays({ children, by, className = '', size = 'md', live = false }: { children: ReactNode; by?: ReactNode; className?: string; size?: 'sm' | 'md' | 'lg'; live?: boolean }) {
  return (
    <div className={cx('flex gap-3 items-start', className)}>
      <span className="relative mt-[3px] shrink-0 grid place-items-center" style={{ width: size === 'lg' ? 22 : 18, height: size === 'lg' ? 22 : 18 }}>
        {live && <span className="absolute inset-0 rounded-full border-2 border-agent dr-breathe" />}
        <AgentRing size={size === 'lg' ? 22 : size === 'sm' ? 15 : 18} />
      </span>
      <div className="min-w-0">
        <div className={cx('text-ink leading-snug', size === 'lg' ? 'text-[18px] font-semibold' : size === 'sm' ? 'text-[13.5px]' : 'text-[15px]')}>{children}</div>
        {by && <div className="text-[12px] text-ink-3 mt-1">{by}</div>}
      </div>
    </div>
  )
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

/** Clean practice trades toward the real account: ink arcs, one per trade (ink is you; magenta stays the agent's). */
export function RoadRing({ done, of = 5, size = 18, light = false }: { done: number; of?: number; size?: number; light?: boolean }) {
  const w = Math.max(2.2, size * 0.14)
  const r = size / 2 - w / 2
  const c = size / 2
  const seg = 360 / of
  const gap = done >= of ? 0 : 14
  const arc = (i: number) => {
    const a0 = ((i * seg + gap / 2 - 90) * Math.PI) / 180
    const a1 = (((i + 1) * seg - gap / 2 - 90) * Math.PI) / 180
    return `M${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)}`
  }
  const on = light ? '#FFFFFF' : '#0B0B0C'
  const off = light ? 'rgba(255,255,255,.25)' : '#D9D9D5'
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden>
      {done >= of ? <circle cx={c} cy={c} r={r} fill="none" stroke={on} strokeWidth={w} /> : Array.from({ length: of }).map((_, i) => <path key={i} d={arc(i)} fill="none" stroke={i < done ? on : off} strokeWidth={w} strokeLinecap="round" style={{ transition: 'stroke .5s ease' }} />)}
    </svg>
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
    <span className={cx('num inline-flex items-center gap-[4px] whitespace-nowrap', className)} aria-label={`${up ? 'up' : 'down'} ${abs}${suffix}`}>
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden className="shrink-0">
        {up ? <path d="M4 1.2 7 6.6H1z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /> : <path d="M4 6.8 7.2 1.4H.8z" fill="currentColor" />}
      </svg>
      <span aria-hidden>
        {abs}
        {suffix}
      </span>
    </span>
  )
}

/** One calm number with its label above it, the venue's stat strip in paper. */
export function Stat({ label, children, className = '' }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="text-[11.5px] font-medium text-ink-3 whitespace-nowrap">{label}</div>
      <div className="num text-[14.5px] font-semibold text-ink mt-0.5 whitespace-nowrap">{children}</div>
    </div>
  )
}

// ---- tab icons, on the app's 24px grid ----------------------------------------------------------------
type I = { size?: number; className?: string }
export const IcMarkets = ({ size = 22, className = '' }: I) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden>
    <path d="M4 6h10M4 12h16M4 18h7" />
    <circle cx="18" cy="6" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="15" cy="18" r="1.6" fill="currentColor" stroke="none" />
  </svg>
)
export const IcTrade = ({ size = 22, className = '' }: I) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M7 3v3M7 16v5M17 3v5M17 18v3" />
    <rect x="4.5" y="6" width="5" height="10" rx="1.2" />
    <rect x="14.5" y="8" width="5" height="10" rx="1.2" fill="currentColor" />
  </svg>
)
export const IcAgent = ({ size = 22, className = '', on = false }: I & { on?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
    <circle cx="12" cy="12" r="6.2" stroke={on ? '#D21DBE' : 'currentColor'} strokeWidth={on ? 3.4 : 2.6} />
  </svg>
)
export const IcAccount = ({ size = 22, className = '' }: I) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
    <circle cx="12" cy="12" r="7.6" fill="currentColor" />
  </svg>
)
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
export const IcArrow = ({ size = 16, className = '', dir = 'up' }: I & { dir?: 'up' | 'down' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden style={{ transform: dir === 'down' ? 'scaleY(-1)' : undefined }}>
    <path d="M7 17 17 7M9 7h8v8" />
  </svg>
)

/** One message at a time, at the bottom: a new one replaces the last. */
export function tell(text: string, kind: 'ok' | 'error' | 'plain' = 'plain') {
  const o = { id: 'venue' }
  if (kind === 'ok') toast.success(text, o)
  else if (kind === 'error') toast.error(text, o)
  else toast(text, o)
}

/** How steep the road is at each step: slow at first, then up to the line (a bonding curve's shape). */
const rise = (t: number) => 0.14 * t + 0.86 * t * t * t

/**
 * The road to real money as a small drawing: your clean practice trades rising to a line, and the line is
 * real money on Solana mainnet. You are the ink dot. It is a drawing of where you are, never a score.
 */
export function Road({ clean, of = 5, height = 96, dark = false, label = true, className = '' }: { clean: number; of?: number; height?: number; dark?: boolean; label?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const T = label ? 24 : 8
  const B = height - 8
  const L = 7
  const R = W - 9
  const pt = (t: number) => [L + t * (R - L), B - rise(t) * (B - T)] as const
  const path = (from: number, to: number) => {
    let d = ''
    const n = 36
    for (let i = 0; i <= n; i++) {
      const [x, y] = pt(from + ((to - from) * i) / n)
      d += `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    }
    return d
  }
  const t = Math.max(0, Math.min(1, clean / of))
  const fg = dark ? '#FFFFFF' : '#0B0B0C'
  const quiet = dark ? 'rgba(255,255,255,.35)' : '#C9C9CF'
  const [yx, yy] = pt(t)
  return (
    <div ref={box} className={cx('relative', className)} style={{ height }} role="img" aria-label={`${Math.min(clean, of)} of ${of} clean practice trades toward real money`}>
      {W > 0 && (
        <svg width={W} height={height} className="absolute inset-0 select-none" style={{ overflow: 'visible' }}>
          {label && (
            <text x={0} y={T - 9} fontSize={10.5} fontWeight={700} letterSpacing="0.08em" fill={fg}>
              REAL MONEY · SOLANA MAINNET
            </text>
          )}
          <line x1={0} x2={W} y1={T} y2={T} stroke={fg} strokeWidth={t >= 1 ? 2.2 : 1.3} />
          <path d={path(t, 1)} fill="none" stroke={quiet} strokeWidth={1.6} strokeDasharray="1.5 6" strokeLinecap="round" />
          {t > 0 && <path key={clean} d={path(0, t)} fill="none" stroke={fg} strokeWidth={2.6} strokeLinecap="round" className="dr-print" />}
          {Array.from({ length: of }).map((_, i) => {
            const [x, y] = pt((i + 1) / of)
            const on = i + 1 <= clean
            return <circle key={i} cx={x} cy={y} r={on ? 3.2 : 2.6} fill={on ? fg : dark ? '#0B0B0C' : '#FFFFFF'} stroke={on ? fg : quiet} strokeWidth={1.3} />
          })}
          <motion.g initial={false} animate={{ x: yx, y: yy }} transition={{ duration: 0.9, ease: [0.3, 0.7, 0.2, 1] }}>
            <circle r={5.6} fill={fg} stroke={dark ? '#0B0B0C' : '#FFFFFF'} strokeWidth={1.8} />
          </motion.g>
        </svg>
      )}
    </div>
  )
}
