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

/** The agent's line with a hollow ring at each end, drawn under the word it disagrees with. */
export function AgentLine({ className = '' }: { className?: string }) {
  return (
    <span className={`pointer-events-none block h-3 ${className}`} aria-hidden>
      <span className="absolute left-[5px] right-[5px] top-1/2 -translate-y-1/2 h-[2.4px] bg-agent" />
      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[11px] h-[11px] rounded-full bg-white border-[2.2px] border-agent" />
      <span className="absolute right-0 top-1/2 -translate-y-1/2 w-[11px] h-[11px] rounded-full bg-white border-[2.2px] border-agent" />
    </span>
  )
}

/** The ring that fills as you trade: one part per closed trade, closed when it knows you. */
export function LearningRing({ done, of = 5, size = 56, className = '' }: { done: number; of?: number; size?: number; className?: string }) {
  const w = Math.max(3, size * 0.11)
  const r = size / 2 - w / 2
  const c = size / 2
  const full = done >= of
  const gapDeg = full ? 0 : 10
  const seg = 360 / of
  const arc = (i: number) => {
    const a0 = ((i * seg + gapDeg / 2 - 90) * Math.PI) / 180
    const a1 = (((i + 1) * seg - gapDeg / 2 - 90) * Math.PI) / 180
    return `M${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)}`
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={`shrink-0 ${className}`} role="img" aria-label={full ? 'Your agent knows you' : `${done} of ${of} trades`}>
      {full ? (
        <circle cx={c} cy={c} r={r} fill="none" stroke={AGENT} strokeWidth={w} />
      ) : (
        Array.from({ length: of }).map((_, i) => <path key={i} d={arc(i)} fill="none" stroke={i < done ? AGENT : '#E4E4E0'} strokeWidth={w} strokeLinecap="round" style={{ transition: 'stroke .4s ease' }} />)
      )}
    </svg>
  )
}
