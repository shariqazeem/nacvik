'use client'

import { Go, Ways } from '@/components/ui/kit'
import type { MarkKind } from '@/lib/client/marks'
import type { Tf } from '@/lib/markets/types'
import { KINDS } from './marks'

const SIZES: readonly (readonly [Tf, string])[] = [
  ['15m', '15m'],
  ['1h', '1h'],
  ['4h', '4h'],
  ['1d', '1D'],
]

/** Under the chart: how long a candle is, and with nothing in your hand, what else you can do here. */
export function Foot({ tf, onTf, wait, now, tool, onTool, tools }: {
  tf: Tf
  onTf: (tf: Tf) => void
  /** Candles of this length aren't there yet, and it's taking a while: the chart still has the ones before. */
  wait: string | null
  /** You've gone back in time: the way to now. */
  now: (() => void) | null
  /** You're drawing on the chart, and this is what. */
  tool: MarkKind | null
  onTool: (k: MarkKind) => void
  tools: { /** Its levels are on the chart. null while it has no rules, and so none to show. */ levels: boolean | null; onLevels: () => void } | null
}) {
  if (tool)
    return (
      <div className="foot">
        <Ways as="frames" name="What you draw" value={tool} words={KINDS} onPick={onTool} />
      </div>
    )
  return (
    <div className="foot">
      <Ways as="frames" name="How long a candle is" value={tf} words={SIZES} onPick={onTf} />
      {wait ? (
        <span className="grey" role="status">
          {wait}
        </span>
      ) : (now || tools) && (
        <div className="frames">
          {now && (
            <button type="button" onClick={now}>
              Now
            </button>
          )}
          {tools && (
            <>
              <button type="button" onClick={() => onTool('level')}>
                Mark
              </button>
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
