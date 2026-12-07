'use client'

import Link from 'next/link'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { IconX } from './icons'
import { cx } from './ui'

/**
 * The second the server rendered the page. The browser's first render uses it too, so clocks hydrate to
 * exactly the server's HTML.
 */
export const RenderedAt = createContext<number | null>(null)
let hydrating = true

/** The current unix second, ticking. */
export function useNow(everyMs = 1000): number {
  const rendered = useContext(RenderedAt)
  const [now, setNow] = useState(() => (hydrating && rendered != null ? rendered : Math.floor(Date.now() / 1000)))
  useEffect(() => {
    hydrating = false
    setNow(Math.floor(Date.now() / 1000))
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return now
}

export function ActionButton({
  children,
  onClick,
  href,
  tone = 'black',
  disabled,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  href?: string
  tone?: 'black' | 'white' | 'up' | 'down'
  disabled?: boolean
  className?: string
}) {
  const cls = cx(
    'h-[54px] w-full rounded-[14px] font-semibold text-[16px] grid place-items-center px-5 transition-all active:scale-[0.99]',
    tone === 'black' && 'bg-ink text-white hover:bg-[#26262A]',
    tone === 'white' && 'bg-white text-ink border border-line hover:border-ink',
    tone === 'up' && 'bg-up text-white hover:brightness-105',
    tone === 'down' && 'bg-down text-white hover:brightness-105',
    disabled && 'opacity-40 pointer-events-none',
    className,
  )
  if (href)
    return (
      <Link href={href} className={cls}>
        <span>{children}</span>
      </Link>
    )
  return (
    <button onClick={onClick} disabled={disabled} className={cls}>
      <span>{children}</span>
    </button>
  )
}

/** A bottom sheet on phones, a centred card on desktop. */
export function Sheet({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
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
          <motion.div key="shade" className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal
            className={cx(
              'fixed z-[61] inset-x-0 bottom-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 bg-white text-ink rounded-t-[24px] md:rounded-[22px] max-h-[88vh] overflow-y-auto shadow-2xl',
              wide ? 'md:w-[640px]' : 'md:w-[520px]',
            )}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
          >
            <div className="md:hidden flex justify-center pt-2.5">
              <span className="w-10 h-1.5 rounded-full bg-line" />
            </div>
            <div className="flex items-center justify-between px-5 md:px-6 pt-4 md:pt-6">
              <div className="font-heading text-xl font-black tight">{title}</div>
              <button onClick={onClose} className="w-9 h-9 rounded-full border border-line grid place-items-center text-ink-2 press" aria-label="Close">
                <IconX size={16} />
              </button>
            </div>
            <div className="px-5 md:px-6 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">{children}</div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  )
}

export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={cx('text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3', className)}>{children}</div>
}

/** A token's icon, or its first letters on a plain disc when it has none. */
/** The widths Next's image optimizer makes (its default image sizes). */
const OPT_WIDTHS = [16, 32, 48, 64, 96, 128, 256]

/**
 * Token icons often live on IPFS or Arweave gateways that rate-limit, redirect or answer with text,
 * which the browser blocks. Those go through an image CDN that caches and resizes them; Jupiter's own
 * icon CDN is fine as it is, and CoinGecko's logos are resized on this server by Next's optimizer.
 */
function iconUrl(src: string, size: number): string {
  try {
    const u = new URL(src)
    if (u.host === 'coin-images.coingecko.com' || u.host === 'assets.coingecko.com') {
      const w = OPT_WIDTHS.find(x => x >= size * 2) ?? 256
      return `/_next/image?url=${encodeURIComponent(src)}&w=${w}&q=80`
    }
    if (u.host === 'static.datapi.jup.ag' || u.host === 'app.pacifica.fi' || u.origin === (typeof window !== 'undefined' ? window.location.origin : '')) return src
    return `https://wsrv.nl/?url=${encodeURIComponent(src)}&w=${size * 2}&h=${size * 2}&fit=cover&output=webp`
  } catch {
    return src
  }
}

export function TokenIcon({ src, symbol, size = 28, className = '' }: { src?: string | null; symbol: string; size?: number; className?: string }) {
  // Kept per address, so a new market's logo gets its own chance to load or fail.
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const letters = symbol.replace(/^k(?=[A-Z])/, '').slice(0, 3)
  const url = src ? iconUrl(src, size) : null
  if (url && failed !== url)
    // While the logo loads (a cold image cache can take a second) its letters hold the place: never an empty circle.
    return (
      <span className={cx('relative rounded-full bg-paper-2 shrink-0 overflow-hidden grid place-items-center', className)} style={{ width: size, height: size }}>
        {loaded !== url && (
          <span aria-hidden className="font-semibold text-ink-3" style={{ fontSize: Math.max(8, size * 0.3) }}>
            {letters}
          </span>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={el => {
            // A cached logo can finish before the page wakes up and never fire onLoad.
            if (el?.complete && el.naturalWidth > 0 && loaded !== url) setLoaded(url)
          }}
          src={url}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          onLoad={() => setLoaded(url)}
          onError={() => setFailed(url)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      </span>
    )
  return (
    <span className={cx('rounded-full bg-ink text-white grid place-items-center shrink-0 font-semibold', className)} style={{ width: size, height: size, fontSize: Math.max(8, size * 0.32) }}>
      {letters}
    </span>
  )
}
