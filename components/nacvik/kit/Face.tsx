/**
 * Your agent's face: a head drawn in ink, whose eyes are the logo. The ink dot is you, the magenta ring is it.
 * The ring tells the truth about what it is doing:
 *   watching  an open ring, with a slow blink while prices stream
 *   reading   a dashed ring, turning (candles, your fills)
 *   drawing   a solid, heavier ring: its pen is down
 *   learning  a dot lands inside the ring (a lesson, a judged call)
 *   asking    the ring pulses (a call to judge, a trade it wants)
 *   own       a dot inside the ring, steady: it trades on its own
 *   off       grey: you took it back
 * The chart draws the same head on its rail (chart/paint.ts), so it is one body everywhere.
 */
export type Eye = 'watching' | 'reading' | 'drawing' | 'learning' | 'asking' | 'own' | 'off'

export function Face({ eye = 'watching', size = 22, blink = false, className, label }: { eye?: Eye; size?: number; blink?: boolean; className?: string; label?: string }) {
  const w = Math.round((size * 36) / 26)
  const ring = eye === 'off' ? 'var(--ink-3)' : 'var(--agent)'
  const still = eye === 'watching' || eye === 'own'
  return (
    <svg
      width={w}
      height={size}
      viewBox="0 0 36 26"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-face={eye}
      style={{ flex: 'none', overflow: 'visible' }}
    >
      <rect x="1.2" y="1.2" width="33.6" height="23.6" rx="8" fill="var(--paper)" stroke="var(--ink)" strokeWidth="2.2" />
      <g className={blink && still ? 'hx-blink' : undefined}>
        <circle cx="12.2" cy="13" r="3.7" fill={eye === 'off' ? 'var(--ink-3)' : 'var(--ink)'} />
        <circle
          cx="23.8"
          cy="13"
          r="4.3"
          fill="none"
          stroke={ring}
          strokeWidth={eye === 'drawing' ? 3.2 : 2.6}
          strokeDasharray={eye === 'reading' ? '3.1 2.3' : undefined}
          className={eye === 'reading' ? 'hx-eye-read' : eye === 'asking' ? 'hx-eye-ask' : undefined}
        />
        {(eye === 'learning' || eye === 'own') && <circle cx="23.8" cy="13" r="1.75" fill={ring} className={eye === 'learning' ? 'hx-eye-land' : undefined} />}
      </g>
    </svg>
  )
}
