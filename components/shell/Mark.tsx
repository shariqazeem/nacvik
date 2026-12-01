/**
 * Nacvik's mark: you and your agent. You are the solid ink dot; your agent is the hollow magenta ring,
 * the same two shapes the app uses everywhere (the ends of the race lines, your trades and its trades
 * on the chart). The agent always stays hollow and you always stay ink, never two filled dots.
 *
 * Geometry on a 100 × 52 grid: dot r 16 at (22, 26); ring r 14 with a stroke of 8 at (72, 26).
 */

export const AGENT = '#D21DBE'
export const AGENT_ON_DARK = '#F05BE3'

function Shapes({ dark }: { dark: boolean }) {
  return (
    <>
      <circle cx="22" cy="26" r="16" fill={dark ? '#FFFFFF' : '#0B0B0C'} />
      <circle cx="72" cy="26" r="14" fill="none" stroke={dark ? AGENT_ON_DARK : AGENT} strokeWidth="8" />
    </>
  )
}

/** The mark on its own: `size` is its height; it is a little under twice as wide. */
export function Mark({ size = 20, dark = false, className = '', title = 'Nacvik' }: { size?: number; dark?: boolean; className?: string; title?: string }) {
  return (
    <svg width={(size * 100) / 52} height={size} viewBox="0 0 100 52" className={className} role={title ? 'img' : undefined} aria-label={title || undefined} aria-hidden={title ? undefined : true}>
      <Shapes dark={dark} />
    </svg>
  )
}

/** The app-icon form: an ink tile with the white dot and the magenta ring. */
export function MarkTile({ size = 40, className = '', title = 'Nacvik' }: { size?: number; className?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} role="img" aria-label={title}>
      <rect width="100" height="100" rx="24" fill="#0B0B0C" />
      <g transform="translate(14 37) scale(.72)">
        <Shapes dark />
      </g>
    </svg>
  )
}

/** The lockup: the mark, then the lowercase wordmark in Archivo Black. */
export function Logo({ size = 22, dark = false, className = '' }: { size?: number; dark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center font-heading font-black leading-none ${dark ? 'text-white' : 'text-ink'} ${className}`} style={{ fontSize: size, gap: size * 0.34, letterSpacing: `${-size * 0.035}px` }}>
      <Mark size={Math.round(size * 0.56)} dark={dark} title="" />
      nacvik
    </span>
  )
}
