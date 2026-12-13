'use client'

import Link from 'next/link'
import { heldWords, times } from '@/lib/agent/held'
import { zoneWidthWords } from '@/lib/agent/style'
import { useMarksHeld } from '@/lib/client/marks'
import { useHx } from '../state'
import { Hd, Its } from './kit'

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/**
 * How you analyse, read from the marks you draw (lib/agent/style.ts): your tools, how wide you draw zones, and
 * on which pairs. Its own levels are drawn the same way on every pair, and when you draw zones it trades a dip
 * into one of its zones the way you mark yours.
 */
export function StyleSec() {
  const h = useHx()
  const s = h.example ? null : h.v.me?.agent.style
  const held = useMarksHeld(Boolean(s?.marks)).data
  if (!s) return null
  const { level, zone, trend } = s.counts
  const tools = [zone ? plural(zone, 'zone') : '', level ? plural(level, 'level') : '', trend ? plural(trend, 'line') : ''].filter(Boolean)
  return (
    <div data-agent-style data-style={s.tool ?? 'none'}>
      <Hd l="How you analyse" r={s.marks ? `from ${plural(s.marks, 'mark')} you drew` : 'from the marks you draw'} />
      <div className="px-4 pb-3">
        {tools.length ? (
          <>
            <p className="text-[15px] leading-[21px]">
              You draw {andList(tools)}
              {s.symbols.length ? ` on ${andList(s.symbols)}` : ''}.
            </p>
            {held && (
              <p className="k-small mt-1.5" data-marks-held data-came={held.came} data-turned={held.turned} data-through={held.through}>
                {held.came
                  ? `Since you drew them, price came to your marks ${times(held.came)}${heldWords(held) ? `: ${heldWords(held)}` : ''}.`
                  : 'Price hasn’t come to your marks since you drew them. Each time it does, you’ll see if it turned or went through.'}
              </p>
            )}
            <p className="k-small mt-1.5 flex items-start gap-2">
              <span className="mt-[5px] shrink-0">
                <Its />
              </span>
              <span>
                {s.tool === 'zone' && s.zoneHalf != null
                  ? `Its levels are zones too, about ${zoneWidthWords(s.zoneHalf)}, on every pair, and a dip into one counts the way it counts in yours.`
                  : s.tool === 'level'
                    ? 'Its levels are drawn as levels, like yours, and it trades at yours first.'
                    : s.tool === 'trend'
                      ? 'It trades at your lines where you draw them; on other pairs it marks levels.'
                      : 'Draw a few more of one kind, and it draws its own the same way.'}
              </span>
            </p>
          </>
        ) : (
          <p className="k-small">
            Draw a level, a zone or a line on the chart. It learns how you analyse from what you draw, and draws its own the same way.{' '}
            <Link href="/trade" className="underline underline-offset-2">
              Open the chart
            </Link>
          </p>
        )}
      </div>
    </div>
  )
}
