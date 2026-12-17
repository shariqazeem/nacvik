'use client'

import Link from 'next/link'
import { heldWords, times } from '@/lib/agent/held'
import { zoneWidthWords } from '@/lib/agent/style'
import { useMarksHeld } from '@/lib/client/marks'
import { useHx } from '../state'
import { Lab, Open, Split, You } from './kit'

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/**
 * Your marks, as it reads them (lib/agent/style.ts): how many you drew, and since then how often price came to
 * them, turned and went through, as one split bar. How you analyse and how it draws its own levels are its words,
 * one tap away.
 */
export function StyleSec() {
  const h = useHx()
  const s = h.example ? null : h.v.me?.agent.style
  const held = useMarksHeld(Boolean(s?.marks)).data
  if (!s) return null
  const { level, zone, trend } = s.counts
  const tools = [zone ? plural(zone, 'zone') : '', level ? plural(level, 'level') : '', trend ? plural(trend, 'line') : ''].filter(Boolean)
  if (!tools.length)
    return (
      <div className="px-4 py-3 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--line)' }} data-agent-style data-style="none">
        <Lab className="flex items-center gap-2">
          <You /> Your marks · none yet
        </Lab>
        <Link href="/trade" className="k-chip k-hit press">
          Draw one
        </Link>
      </div>
    )
  const on = s.symbols.length ? ` on ${andList(s.symbols)}` : ''
  const its =
    s.tool === 'zone' && s.zoneHalf != null
      ? `Its levels are zones too, about ${zoneWidthWords(s.zoneHalf)}, on every pair, and a dip into one counts the way it counts in yours.`
      : s.tool === 'level'
        ? 'Its levels are drawn as levels, like yours, and it trades at yours first.'
        : s.tool === 'trend'
          ? 'It trades at your lines where you draw them; on other pairs it marks levels.'
          : 'Draw a few more of one kind, and it draws its own the same way.'
  const came = held?.came ?? 0
  return (
    <div data-agent-style data-style={s.tool ?? 'none'}>
      <div className="px-4 pt-3 pb-3" style={{ borderBottom: '1px solid var(--line)' }} data-marks-held={held ? '1' : '0'} data-came={came} data-turned={held?.turned ?? 0} data-through={held?.through ?? 0}>
        <div className="flex items-baseline justify-between gap-3">
          <Lab className="flex items-center gap-2">
            <You /> Your {plural(s.marks, 'mark')}
            {on}
          </Lab>
          <span className="k-small k-num whitespace-nowrap">{came ? `price came ${times(came)}` : 'price not there yet'}</span>
        </div>
        {came > 0 && held && (
          <>
            <div className="mt-2.5">
              <Split a={held.turned} b={held.through} />
            </div>
            <div className="mt-1.5 flex justify-between text-[13px] font-semibold k-num">
              <span>turned {held.turned}</span>
              <span style={{ color: 'var(--ink-3)' }}>went through {held.through}</span>
            </div>
          </>
        )}
      </div>
      <Open
        data="style-words"
        head={<span className="flex-1">How you analyse</span>}
        words={`You draw ${andList(tools)}${on}.${held && came && heldWords(held) ? ` Since you drew them, price came to your marks ${times(came)}: ${heldWords(held)}.` : ''} ${its}`}
      />
    </div>
  )
}
