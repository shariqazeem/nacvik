import { useId } from 'react'

/**
 * Nacvik's mark, the struck question: your "?" crossed by your agent's line, with two hollow rings
 * where the line meets the glyph. Geometry on a 100-unit grid (brand/design/flagship/NOTES.md):
 * hook stroke 16, line 7 at y 42.5, rings r 6.4 at x 31 and 65.6, a 2.6 knockout around line and
 * rings. Below 48 px it switches to the heavier small-size cut so it holds in a tab bar or favicon.
 */

const HOOK = 'M31 47 L31 35 A19 19 0 0 1 69 35 C69 47 50 47 50 57 L50 64'
export const AGENT = '#D21DBE'
export const AGENT_ON_DARK = '#F05BE3'

function Glyph({ size, dark, edge }: { size: number; dark: boolean; edge: boolean }) {
  const id = 'k' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const small = size < 48
  const sw = small ? 17 : 16
  const h = small ? 8 : 7
  const r = small ? 7 : 6.4
  const rs = small ? 3.8 : 3.4
  const gap = 2.6
  const y = 42.5
  // The line runs to the frame, or (in a tile) past it, where the tile's edge crops it.
  const x0 = edge ? -20 : 4
  const x1 = edge ? 120 : 96
  const fg = dark ? '#FFFFFF' : '#0B0B0C'
  const ln = dark ? AGENT_ON_DARK : AGENT
  const rings = [31, 65.6]
  return (
    <>
      <defs>
        {/* A true knockout around the line and rings, and true holes in the rings: it sits on any ground. */}
        <mask id={`${id}g`} maskUnits="userSpaceOnUse" x="-30" y="-30" width="160" height="160">
          <rect x="-30" y="-30" width="160" height="160" fill="#fff" />
          <rect x={x0} y={y - h / 2 - gap} width={x1 - x0} height={h + gap * 2} fill="#000" />
          {rings.map(x => (
            <circle key={x} cx={x} cy={y} r={r + gap} fill="#000" />
          ))}
        </mask>
        <mask id={`${id}h`} maskUnits="userSpaceOnUse" x="-30" y="-30" width="160" height="160">
          <rect x="-30" y="-30" width="160" height="160" fill="#fff" />
          {rings.map(x => (
            <circle key={x} cx={x} cy={y} r={r - rs} fill="#000" />
          ))}
        </mask>
      </defs>
      <g mask={`url(#${id}g)`}>
        <path d={HOOK} fill="none" stroke={fg} strokeWidth={sw} />
        <circle cx="50" cy="79.5" r={sw / 2 + 0.6} fill={fg} />
      </g>
      <g mask={`url(#${id}h)`} fill={ln}>
        <rect x={x0} y={y - h / 2} width={x1 - x0} height={h} />
        {rings.map(x => (
          <circle key={x} cx={x} cy={y} r={r} />
        ))}
      </g>
    </>
  )
}

/** The mark on its own: ink on paper, or white with the on-dark line when `dark`. */
export function Mark({ size = 28, dark = false, className = '', title = 'Nacvik' }: { size?: number; dark?: boolean; className?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} role="img" aria-label={title} style={{ overflow: 'visible' }}>
      <Glyph size={size} dark={dark} edge={false} />
    </svg>
  )
}

/** The app-icon form: an ink tile, the mark at 78%, the line running to the tile's edges. */
export function MarkTile({ size = 40, className = '', title = 'Nacvik' }: { size?: number; className?: string; title?: string }) {
  const id = 'c' + useId().replace(/[^a-zA-Z0-9]/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} role="img" aria-label={title}>
      <defs>
        <clipPath id={id}>
          <rect width="100" height="100" rx="24" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width="100" height="100" fill="#0B0B0C" />
        <g transform="translate(50 51) scale(.78) translate(-50 -50)">
          <Glyph size={size} dark edge />
        </g>
      </g>
    </svg>
  )
}

/** The lockup: the mark and the lowercase wordmark in Archivo Black. */
export function Logo({ size = 22, dark = false, className = '' }: { size?: number; dark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center font-heading font-black leading-none ${dark ? 'text-white' : 'text-ink'} ${className}`} style={{ fontSize: size, gap: size * 0.28, letterSpacing: `${-size * 0.035}px` }}>
      <Mark size={Math.round(size * 1.12)} dark={dark} title="" />
      nacvik
    </span>
  )
}
