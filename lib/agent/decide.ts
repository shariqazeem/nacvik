import type { Side } from '@/lib/practice/math'
import { levelBefore } from '@/lib/levels'
import type { Strategy } from './learn'
import type { MarketRead } from './read'

/**
 * The agent's one decision rule, kept pure so the same strategy trades live practice, replays a Hard
 * Day, and sits the Five on exactly the same logic.
 */
/** Which way the strategy would trade this market now, with the reason in words; null to wait. */
export function decide(s: Strategy, r: MarketRead): { side: Side; why: string } | null {
  // It acts on moments, not states: a candle that just bounced off a level, or a pullback that just held.
  for (const side of s.sides) {
    const trendOk = !s.withTrendOnly || r.trend === (side === 'long' ? 'up' : 'down')
    if (!trendOk) continue
    const move = r.move1h ?? 0
    if (side === 'long' ? move > s.maxMove1h : move < -s.maxMove1h) continue
    const rsi = r.rsi15m ?? 50
    // Your marks are where you'd act, so a bounce at one is a setup whatever its usual entry: it trades at your marks.
    const atYours = side === 'long' ? r.supportYours : r.resistanceYours
    if (s.entry === 'level' || atYours) {
      if (side === 'long' && r.bouncedSupport && rsi < 45 && r.support)
        return { side, why: `Price dipped ${r.supportYours ?? `to ${fmt(r.support)}, ${levelBefore(r.supportWas)},`} and closed back above it${r.trend === 'up' ? ', with the 1-hour trend up' : ''}.` }
      if (side === 'short' && r.rejectedResistance && rsi > 55 && r.resistance)
        return { side, why: `Price rose ${r.resistanceYours ?? `to ${fmt(r.resistance)}, ${levelBefore(r.resistanceWas)},`} and closed back below it${r.trend === 'down' ? ', with the 1-hour trend down' : ''}.` }
    }
    if (s.entry !== 'level') {
      if (side === 'long' && r.heldPullbackUp && rsi < 60) return { side, why: 'The 1-hour trend is up, and price dipped to its recent average and held.' }
      if (side === 'short' && r.heldPullbackDown && rsi > 40) return { side, why: 'The 1-hour trend is down, and price bounced up to its recent average and turned down.' }
    }
  }
  return null
}

const fmt = (p: number) => (p >= 1000 ? `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : p >= 1 ? `$${p.toFixed(p >= 100 ? 2 : 3)}` : `$${Number(p.toPrecision(4))}`)

