'use client'

import { useMemo } from 'react'
import { Go, Money, vars } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { TEST_LOSS_USD } from '@/lib/live/livetest'
import { sideWords } from '../past/words'
import { curved, type Box } from '../rules/run'
import { runsAt, sideOf, wayOf, xOf, yOf, type Ten } from './ten'

/**
 * The ten trades of a live test, over the floor it stops before. Each one it makes with your money is its ring with your
 * dot in it; the one it's looking for is its ring alone, and the ones to come are only their places. While you hold to
 * start, your dot goes into the first.
 *
 * `lose`: what the next trade would come to at its stop, or the open one, drawn as the drop it would be.
 */
const BOX: Box = { x0: 10, x1: 990, y0: 0, y1: 100 }
const dot = (x: number, y: number) => `M${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}h.001`
/** How far words reach to each side of a place, in the picture's thousandths: beside each other on a laptop, and the one a phone has room for. */
const [WORDS, PHONE] = [36, 104]

export function Places({ ten, lose, words }: { ten: Ten; lose: number | null; words: string | null }) {
  const { spots, top } = ten
  const made = useMemo(() => spots.filter(s => s.is === 'over' || s.is === 'open'), [spots])
  const ways = useMemo(() => made.map(s => wayOf(s, top, BOX)), [made, top])
  const zero = yOf(0, top, BOX)
  // The one its next loss would be: the open one, or the one it's about to make.
  const next = spots.find(s => s.is === 'open') ?? (made.length ? undefined : spots[0])
  const low = next && lose != null ? yOf((next.is === 'open' ? next.at - (next.trade?.pnl ?? 0) : 0) + lose, top, BOX) : null
  const last = made[made.length - 1]
  return (
    <div className="ten" style={vars({ '--zero': zero })}>
      <i className="floor" aria-hidden />
      <p className="low num">Stops before {usd(-TEST_LOSS_USD, { sign: true })}</p>
      <div className="room">
        <i className="zero" aria-hidden />
        <p className="nil num" style={vars({ '--far': runsAt(0, zero, 48, ways)[0] })}>
          $0
        </p>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
          {next && low != null && <path className="drop" d={`M${xOf(next.n, BOX)} ${yOf(next.at, top, BOX)}V${low}`} />}
          {ways.map((w, i) => (
            <path key={made[i].n} className="did" d={curved(w)} />
          ))}
          {spots.map(s => {
            const d = dot(xOf(s.n, BOX), yOf(s.at, top, BOX))
            return (
              <g key={s.n} data-is={s.is}>
                <path className="mark" d={d} />
                <path className="hole" d={d} />
                {(s.is === 'over' || s.is === 'open') && <path className="mine" d={d} />}
              </g>
            )
          })}
        </svg>
        {!made.length && spots[0]?.is === 'still' && <i className="goes-in" aria-hidden style={vars({ '--to': `${xOf(1, BOX) / 10}%` })} />}
        {next && low != null && (
          <div style={{ left: `${xOf(next.n, BOX) / 10}%`, ...vars({ '--y': low }) }}>
            <i className="falls" aria-hidden />
            <p className="risk num" data-before={next.n > 6 || undefined} data-under={low >= zero || undefined}>
              {words}
            </p>
          </div>
        )}
        <ol>
          {made.map(s => {
            const t = s.trade
            if (!t) return null
            const [x, y] = [xOf(s.n, BOX), yOf(s.at, top, BOX)]
            const near = runsAt(x, y, WORDS, ways)
            const wide = runsAt(x, y, PHONE, ways)
            // What its next loss would be is drawn under an open one, so its own result is over it.
            const side = s.is === 'open' ? 'over' : sideOf(y, t.pnl > 0, s === last ? wide : near)
            const k = side === 'over' ? 0 : 1
            const look = (
              <>
                <b>
                  <Money n={t.pnl} />
                </b>
                <span>{t.symbol}</span>
              </>
            )
            return (
              <li key={s.n} data-n={s.n} data-side={side} style={{ left: `${x / 10}%`, ...vars({ '--y': y, '--far': near[k], '--far-s': wide[k] }) }}>
                {s.is === 'open' ? (
                  <div aria-label={`Trade ${s.n}, open`}>{look}</div>
                ) : (
                  <Go href={`/agent/trades/${t.id}`} aria-label={`Trade ${s.n}: ${sideWords(t.symbol, t.side)}, ${usd(t.pnl, { sign: true })} in real USDC`}>
                    {look}
                  </Go>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
