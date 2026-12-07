'use client'

/**
 * Your agent's three shapes, all taken from the mark: the hollow ring (the agent itself), the line
 * with two rings (its note under a word or a number), and the ring that fills one part per closed
 * trade until it knows you. Magenta appears nowhere else.
 */

export const AGENT = '#D21DBE'

export function AgentRing({ size = 14, className = '', stroke }: { size?: number; className?: string; stroke?: number }) {
  const w = stroke ?? Math.max(2, size * 0.16)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={`shrink-0 ${className}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={size / 2 - w / 2} fill="none" stroke={AGENT} strokeWidth={w} />
    </svg>
  )
}
