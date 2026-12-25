import type { ReactNode } from 'react'
import { Beside } from '@/components/stage'
import { Money } from '@/components/ui/kit'
import { sidesOf } from '../agent/now'
import { count } from '../past/words'

type Made = { side: 'long' | 'short'; pnl: number }

/**
 * Who stands where on a climb: whose trades it began with, its practice, and under the ring what the title doesn't say.
 * `own`: it's yours, on the page you share it from. `from`: who trained it, where you know them by name. `trading`:
 * whoever trained it is in the ring, not at the start. `note`: what else there is to say of it, under its name there.
 * `more`: on a phone, one more line of that.
 */
export function Names({ you, practice, rules, trading, ring, note, more, own, from = 'Its trader' }: { you: Made[]; practice: Made[]; rules: boolean; trading?: boolean; ring: string; note?: ReactNode; more?: ReactNode; own?: boolean; from?: string }) {
  const sides = (l: Made[]) =>
    sidesOf(l).map(s => (
      <span key={s.words} className="wide num">
        {s.words} {s.pnl != null && <Money n={s.pnl} />}
      </span>
    ))
  return (
    <>
      {!trading && (
        <Beside at="start">
          <b>{own ? 'You' : from}</b>
        </Beside>
      )}
      <Beside at="yours" className="under">
        {you.length ? (
          <>
            {own ? (
              <>
                <span className="wide">{count(you.length, 'trade')} of yours</span>
                <span className="tall">{you.length} of yours</span>
              </>
            ) : trading ? (
              `${you.length} of its trader’s`
            ) : (
              count(you.length, 'trade')
            )}
            {sides(you)}
          </>
        ) : (
          'No trades yet'
        )}
      </Beside>
      {rules && practice.length > 0 && (
        <Beside at="its" className="under">
          {practice.length} in practice
          {sides(practice)}
        </Beside>
      )}
      <Beside at="ring">
        <b>{ring}</b>
        {note && <span>{note}</span>}
        {more && <span className="tall">{more}</span>}
      </Beside>
    </>
  )
}
