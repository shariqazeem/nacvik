'use client'

import type { Side } from '@/lib/practice/math'

/**
 * A trade you've set up somewhere else, on its way to Trade: in the lessons, or with a stop you tried on a market's days.
 * It opens nothing: Trade takes it once, puts its lines on the chart, and the button there is still yours to press.
 */
export type Carried = {
  market: string
  side: Side
  /** How far the stop is from the price, as a share: 0.015 is 1.5%. The same for the target. */
  stopPct?: number
  targetPct?: number
  /** A stop at a price of its own: just past a level you drew. */
  stop?: number
  lev?: number
  /** How much of the account the stop may cost, as a share. */
  riskPct?: number
  from: 'lessons' | 'moves'
}

const KEY = 'nv-carried'
/** Later than this you've gone somewhere else first. */
const FOR = 10 * 60_000

export function carry(trade: Carried) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...trade, at: Date.now() }))
  } catch {
    // Private mode: Trade opens as it always does.
  }
}

/** What's on its way to this market, once: asked again, it's gone. */
export function carried(market: string): Carried | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    sessionStorage.removeItem(KEY)
    const { at, ...t } = JSON.parse(raw) as Carried & { at: number }
    return t.market === market && Date.now() - at < FOR && (t.side === 'long' || t.side === 'short') ? t : null
  } catch {
    return null
  }
}
