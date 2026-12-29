'use client'

import { usePick } from '@/components/app/held'
import { cx, Go, TextLink, tone } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import type { Line } from './line'

/** "1-hour" stays in one piece. */
const whole = (s?: string) => s?.split(/(\d+-\w+)/).map((x, i) => (i % 2 ? <span key={i} style={{ whiteSpace: 'nowrap' }}>{x}</span> : x))

/** Something to press beside the ring. `id`: it stays the same thing when its words change, so the keyboard stays on it. */
export type Act = { id?: string; words: string; onPress: () => void }

/** What stands beside the ring. A tap leads to your agent, or to what it's about; with something else to press in it, only that leads somewhere. */
export function Its({ line: l, acts = NONE, onSeen }: { line: Line; acts?: Act[]; onSeen?: () => void }) {
  const pick = usePick()
  const words = (
    <>
      <b>{l.title}</b>
      {(l.why || l.made != null) && (
        <span className="because">
          {l.made != null && <b className={`num ${tone(l.made)}`} style={{ display: 'inline', font: 'inherit', letterSpacing: 'inherit' }}>{usd(l.made, { sign: true })} </b>}
          {whole(l.why)}
          {l.more && <span className="wide">. {whole(l.more)}</span>}
        </span>
      )}
      {(l.rule || l.left) && (
        <span className="keeps" style={l.asks === 'said' ? { visibility: 'hidden' } : undefined}>
          {l.rule && (
            <span className="rule">
              <TextLink href={l.rule.href}>{l.rule.words}</TextLink>
              <span className="wide full">: {whole(l.rule.text)}</span>
            </span>
          )}
          {l.left && <span className="num">{l.left}</span>}
        </span>
      )}
    </>
  )
  const over = l.asks || l.room ? '' : undefined
  if (l.still || l.watch || l.rule || acts.length)
    return (
      <div className="its" role={l.still ? 'status' : undefined} data-over={over}>
        {words}
        {(l.watch || acts.length > 0) && (
          <span className={cx('acts', l.watch?.market && 'instead', l.made != null && 'beside')}>
            {l.watch && (
              <Go className="link" href={l.watch.href} onClick={l.watch.market ? pick(l.watch.market) : undefined}>
                {l.watch.words}
              </Go>
            )}
            {acts.map(a => (
              <TextLink key={a.id ?? a.words} onPress={a.onPress}>
                {a.words}
              </TextLink>
            ))}
          </span>
        )}
      </div>
    )
  return (
    <Go className="its" href={l.href ?? '/agent'} data-over={over} onClick={l.market ? pick(l.market) : l.news ? onSeen : undefined}>
      {words}
    </Go>
  )
}
const NONE: never[] = []
