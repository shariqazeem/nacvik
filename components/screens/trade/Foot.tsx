'use client'

import { useState } from 'react'
import { Down, Go, Ways } from '@/components/ui/kit'
import type { Tool } from '@/components/stage/chart'
import type { Tf } from '@/lib/markets/types'
import { KINDS } from './marks'

const SIZES: readonly (readonly [Tf, string])[] = [
  ['1m', '1m'],
  ['5m', '5m'],
  ['15m', '15m'],
  ['1h', '1h'],
  ['4h', '4h'],
  ['1d', '1D'],
]

/**
 * Under the chart: how long a candle is, and with nothing in your hand, what else you can do here. Without room for all of
 * it the sizes are one word, which opens in the place of the rest (trade.css says when).
 */
export function Foot({ tf, onTf, wait, now, tool, onTool, studying, onStudy, told, tools }: {
  tf: Tf
  onTf: (tf: Tf) => void
  /** Candles of this length aren't there yet, and it's taking a while: the chart still has the ones before. */
  wait: string | null
  /** You've gone back in time: the way to now. */
  now: (() => void) | null
  /** You're drawing on the chart, and this is what. */
  tool: Tool | null
  onTool: (k: Tool) => void
  /** You're choosing indicators. */
  studying: boolean
  onStudy: () => void
  /** What tells you: whether its list is open. null while nothing does. */
  told: { on: boolean; onPress: () => void } | null
  /** null while something else is going on. */
  tools: { /** Its levels are on the chart. null while it has no rules, and so none to show. */ levels: boolean | null; onLevels: () => void } | null
}) {
  const [open, setOpen] = useState(false)
  if (tool)
    return (
      <div className="foot drawing">
        <Ways as="frames" name="What you draw" value={tool} words={KINDS} onPick={onTool} />
      </div>
    )
  return (
    <div className="foot tools" data-open={open || undefined}>
      <button type="button" className="size" aria-expanded={open} aria-label={`How long a candle is: ${SIZES.find(s => s[0] === tf)?.[1]}`} onClick={() => setOpen(true)}>
        {SIZES.find(s => s[0] === tf)?.[1]}
        <Down />
      </button>
      {/* A tap on the one that's chosen says you're done here as well. */}
      <div className="sizes-of" onClick={() => setOpen(false)}>
        <Ways as="frames" name="How long a candle is" value={tf} words={SIZES} onPick={onTf} />
      </div>
      {wait ? (
        <span className="grey" role="status">
          {wait}
        </span>
      ) : (now || tools) && (
        <div className="frames">
          {now && (
            <button type="button" className="now" onClick={now}>
              Now
            </button>
          )}
          {tools && (
            <>
              <button type="button" aria-pressed={studying} onClick={onStudy}>
                Indicators
              </button>
              <button type="button" onClick={() => onTool('level')}>
                Draw
              </button>
              {told && (
                <button type="button" aria-pressed={told.on} onClick={told.onPress}>
                  Alerts
                </button>
              )}
              {tools.levels != null && (
                <button type="button" aria-pressed={tools.levels} onClick={tools.onLevels}>
                  Levels
                </button>
              )}
              <Go href="/agent/trades">Trades</Go>
            </>
          )}
        </div>
      )}
    </div>
  )
}
