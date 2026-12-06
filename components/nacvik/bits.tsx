'use client'

import { motion } from 'framer-motion'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SVGProps } from 'react'
import { JOBS, type JobKey, type Who } from './state'

export const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ')
export const SPRING = { type: 'spring', stiffness: 380, damping: 32 } as const
export const SOFT = { type: 'spring', stiffness: 170, damping: 24 } as const

/** You: the solid ink dot. */
export function Dot({ size = 14, className = '', style }: { size?: number; className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cx('inline-block rounded-full shrink-0', className)} style={{ width: size, height: size, background: 'var(--ink)', ...style }} />
}
/** Your agent: the hollow magenta ring. Never filled. */
export function Ring({ size = 14, className = '', live = false, style, color = 'var(--agent)' }: { size?: number; className?: string; live?: boolean; style?: CSSProperties; color?: string }) {
  return (
    <span aria-hidden className={cx('relative inline-block shrink-0', className)} style={{ width: size, height: size, ...style }}>
      {live && <span className="hx-breathe absolute inset-0 rounded-full" style={{ border: `${size > 24 ? 1.5 : 1}px solid ${color}` }} />}
      <span className="absolute inset-0 rounded-full" style={{ border: `${Math.max(2, size * 0.27)}px solid ${color}` }} />
    </span>
  )
}

/** A line your agent wrote, in its own voice. */
export function Voice({ children, className = '', size = 17 }: { children: ReactNode; className?: string; size?: number }) {
  return (
    <p className={cx('voice', className)} style={{ fontSize: size, lineHeight: 1.28, color: 'var(--agent-ink)' }}>
      {children}
    </p>
  )
}

export function Ex({ className = '' }: { className?: string }) {
  return (
    <span className={cx('cap inline-block rounded-[5px] px-1.5 py-[2px] align-middle', className)} style={{ fontSize: 11, letterSpacing: '.06em', color: 'var(--ink-3)', border: '1px solid var(--line)' }}>
      Example
    </span>
  )
}

/**
 * The wire: trading's eight jobs as eight beads between you and your agent. A job in your hands is an
 * ink dot on your side; a job your agent has taken is a magenta ring on its side. Beads only ever cross
 * one at a time, so the gap tells you at a glance how much of the work has changed hands.
 */
export function Wire({ jobs, bead = 10, gap = 5, className = '', hot = null, line = true, onBead, hit = 36 }: { jobs: Record<JobKey, Who>; bead?: number; gap?: number; className?: string; hot?: JobKey | null; line?: boolean; onBead?: (k: JobKey) => void; hit?: number }) {
  const yours = JOBS.filter(j => jobs[j.key] === 'you')
  const its = JOBS.filter(j => jobs[j.key] === 'agent')
  // The eight jobs sit in four pairs: reading and noticing, learning and finding, placing and managing, closing and debriefing.
  const Bead = (j: (typeof JOBS)[number], who: Who, first: boolean) => {
    const pairGap = !first && JOBS.indexOf(j) % 2 === 0 ? gap * 0.9 : 0
    const dot = (
      <motion.span
        className="relative block rounded-full shrink-0"
        style={{ width: bead, height: bead }}
        initial={false}
        transition={{ backgroundColor: { duration: 0.3 }, boxShadow: { duration: 0.3 }, scale: { duration: 0.6, ease: 'easeOut' } }}
        animate={{ backgroundColor: who === 'you' ? 'var(--ink)' : 'var(--paper)', boxShadow: who === 'you' ? 'inset 0 0 0 0px var(--agent)' : `inset 0 0 0 ${Math.max(2, bead * 0.27)}px var(--agent)`, scale: hot === j.key ? [1, 1.7, 1] : 1 }}
      />
    )
    const label = who === 'you' ? j.yours : j.agents
    return onBead ? (
      <motion.button
        key={j.key}
        layout
        transition={{ layout: SOFT }}
        type="button"
        data-bead={j.key}
        aria-label={label}
        onClick={e => (e.stopPropagation(), onBead(j.key))}
        className="relative shrink-0 flex items-center justify-center"
        style={{ zIndex: 1, marginLeft: pairGap, height: Math.max(hit, bead), paddingInline: gap / 2, marginInline: -gap / 2 + (pairGap ? 0 : 0) }}
      >
        {dot}
      </motion.button>
    ) : (
      <motion.span key={j.key} layout transition={{ layout: SOFT }} title={label} className="relative shrink-0 block" style={{ zIndex: 1, marginLeft: pairGap }}>
        {dot}
      </motion.span>
    )
  }
  return (
    <span className={cx('relative flex items-center', className)} style={{ gap }} role={onBead ? 'group' : 'img'} aria-label={`Your agent does ${its.length} of the 8 jobs in a trade; you do ${yours.length}.`}>
      {line && <span aria-hidden className="absolute left-0 right-0 top-1/2 h-px" style={{ background: 'var(--line)' }} />}
      {yours.map((j, i) => Bead(j, 'you', i === 0))}
      <motion.span layout transition={SOFT} className="flex-1" style={{ minWidth: bead }} />
      {its.map((j, i) => Bead(j, 'agent', i === 0))}
    </span>
  )
}

/** Something still loading, drawn in ink so no frame is ever blank. */
export function Skel({ w, h = 14, className = '' }: { w: number | string; h?: number; className?: string }) {
  return <span aria-hidden className={cx('skel inline-block align-middle', className)} style={{ width: w, height: h }} />
}

/**
 * SVG text on a paper halo, so a label reads over lines and candles. The halo is its own layer underneath,
 * never `paint-order`: Safari paints that glyph by glyph, and each letter's halo erases part of the one
 * before it ("L'qu'dat'cn").
 */
export function HaloText({ halo = 4, paper = 'var(--paper)', children, style, ...p }: SVGProps<SVGTextElement> & { halo?: number; paper?: string }) {
  const under: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(p)) if (!k.startsWith('data-') && k !== 'id') under[k] = val
  const { fill: _f, ...shape } = (style ?? {}) as CSSProperties & { fill?: string }
  return (
    <>
      <text {...under} style={shape} aria-hidden fill={paper} stroke={paper} strokeWidth={halo} strokeLinejoin="round">
        {children}
      </text>
      <text {...p} style={style}>
        {children}
      </text>
    </>
  )
}

/** Money with its sign, to the cent. Anything that rounds to zero is $0.00: never +$0.00 or −$0.00. */
export const signed = (n: number) => {
  const c = Math.round(n * 100) / 100
  return `${c > 0 ? '+' : c < 0 ? '−' : ''}$${Math.abs(c).toFixed(2)}`
}
export const tone = (n: number | null | undefined) => (n == null || Math.abs(n) < 0.005 ? 'var(--ink)' : n > 0 ? 'var(--up)' : 'var(--down)')

export function clock(sec: number) {
  const d = new Date(sec * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Hold to act. Money only moves on a deliberate hold: the fill crosses the button at true speed, and
 * letting go early changes nothing. A tap says so.
 */
export function HoldButton({ label, onDone, disabled = false, ms = 800, busy = false, hint = 'Keep holding', className = '', ...rest }: { label: ReactNode; onDone: () => void; disabled?: boolean; ms?: number; busy?: boolean; hint?: string; className?: string } & Record<`data-${string}`, string | undefined>) {
  const [p, setP] = useState(0)
  const [short, setShort] = useState(false)
  const raf = useRef(0)
  const t0 = useRef(0)
  const fired = useRef(false)
  const stop = () => {
    cancelAnimationFrame(raf.current)
    if (t0.current && !fired.current && performance.now() - t0.current < ms) {
      setShort(true)
      setTimeout(() => setShort(false), 1400)
    }
    t0.current = 0
    setP(0)
  }
  const start = () => {
    if (disabled || busy || t0.current) return
    fired.current = false
    t0.current = performance.now()
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0.current) / ms)
      setP(k)
      if (k >= 1) {
        fired.current = true
        t0.current = 0
        setP(0)
        onDone()
        return
      }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      onPointerDown={e => (e.currentTarget.setPointerCapture?.(e.pointerId), start())}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && !e.repeat && start()}
      onKeyUp={e => (e.key === 'Enter' || e.key === ' ') && stop()}
      onContextMenu={e => e.preventDefault()}
      className={cx('relative overflow-hidden w-full h-[56px] rounded-[18px] text-[17px] font-semibold num flex items-center justify-center gap-2.5 disabled:opacity-40 select-none', className)}
      style={{ background: 'var(--ink)', color: 'var(--on-ink)', touchAction: 'none', WebkitTouchCallout: 'none', transform: p > 0 ? 'scale(.985)' : undefined, transition: 'transform .15s ease' }}
    >
      <span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${p * 100}%`, background: 'var(--on-ink)', opacity: 0.22 }} />
      <span className="relative flex items-center gap-2.5">
        <span className="relative inline-block w-[18px] h-[18px]">
          {p > 0 && (
            <svg viewBox="0 0 18 18" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="9" cy="9" r="7.5" fill="none" stroke="var(--on-ink)" strokeOpacity=".3" strokeWidth="2" />
              <circle cx="9" cy="9" r="7.5" fill="none" stroke="var(--on-ink)" strokeWidth="2" strokeDasharray={`${p * 47.2} 47.2`} strokeLinecap="round" />
            </svg>
          )}
          <span aria-hidden className="absolute rounded-full" style={{ inset: p > 0 ? 5.5 : 4, background: 'var(--on-ink)', transition: 'inset .15s ease' }} />
        </span>
        {short ? hint : label}
      </span>
    </button>
  )
}

/** The CoinGecko price check that came back with your last real order on each market, for the open-trade card. */
export const priceChecks = new Map<string, { pacifica: number; coingecko: number | null }>()
