/**
 * The practice agent's hard limits, in one leaf module so anything can read them without an import cycle:
 * Claude's strategy is clamped to them (lib/agent/mind.ts), and so is every rule you coach it with
 * (lib/agent/coach.ts). Real money has its own, tighter set (lib/live/limits.ts).
 */
export const AGENT_LIMITS = { maxLeverage: 5, marginPct: [0.02, 0.2], stopPct: [0.005, 0.08], targetPct: [0.0075, 0.3], cooldownMin: [15, 240], maxPerDay: [1, 6] } as const

/** The smallest practice trade, in margin. */
export const MIN_PRACTICE_MARGIN = 1
