'use client'

import { priceExact } from '@/components/stage/chart'
import { Btn, cash, Do, Main, TextLink, Wrong } from '@/components/ui/kit'
import { pct, usd } from '@/lib/client/format'
import type { RealAtPrice } from '@/lib/client/real'
import { useDays } from '../past/days'
import { about } from './facts'
import { wayOn } from './fate'
import { only, useMeant } from './meant'
import { away, makesAt } from './open'
import type { Next } from './Rest'
import type { WaitingState } from './useWaiting'

/**
 * Your order that waits on the exchange for its price, with its stop. Nothing has to be done: it opens by itself. Once it has
 * filled it stands here until your account shows the trade, so the page is never empty while your money is in one.
 */
export function Waiting({ order: o, waiting: w, money, old, price, fee, onNext }: {
  order: RealAtPrice
  waiting: WaitingState
  money: string
  /** How old the reading of your account is, once that's worth saying. */
  old: string | null
  price: number | null
  fee: number
  onNext: (n: Next) => void
}) {
  const { dayIn } = useDays()
  const meant = useMeant(`waits ${o.id}`)
  const { side, symbol } = o
  const long = side === 'long'
  const makes = o.target == null ? null : makesAt({ side, entry: o.price, amount: o.notional / o.price }, o.target, fee)
  const on = w.no ? wayOn(w.no) : null
  // How far it still is: nothing once the price is there, or past it.
  const far = price != null && (long ? price > o.price : price < o.price) ? `, ${pct(away(price, o.price))} from here` : ''
  // While it only waits, that says more than the server's sentence, which has the price the title has.
  const plain = o.is === 'waiting' && /^It waits until /.test(o.words)
  const is = w.lands ? `${o.is === 'part' ? o.words : 'It filled.'} Your account doesn’t show the trade yet.` : (w.words ?? (plain ? `Opens by itself when ${symbol} ${long ? 'falls' : 'rises'} there${far}.` : o.words))
  return (
    <Do>
      <div className="order" data-land tabIndex={-1}>
        <h2 className="num">
          {long ? 'Long' : 'Short'} at {priceExact(o.price)}
        </h2>
        <p className="plain num">{is}</p>
        <ul className="facts num">
          <li>
            <b>{money}</b>
            {old && `. ${old}`}
          </li>
          <li>
            {cash(o.marginUsd)} at {o.leverage}×, {about(o.notional)} of {symbol}
          </li>
          <li>
            Stop at {priceExact(o.stop)}, loses {usd(o.worstUsd)}
          </li>
          <li>{o.target == null ? 'No target' : `Target at ${priceExact(o.target)}, makes ${usd(makes!)}`}</li>
          {o.is === 'waiting' && !w.lands && <li>It waits until {dayIn(o.expiresAt)} at most</li>}
        </ul>
      </div>
      <Wrong>
        {w.no && (
          <>
            {w.no} {on && <TextLink onPress={() => onNext(on.next)}>{on.words}</TextLink>}
          </>
        )}
      </Wrong>
      <Main>
        {w.lands ? (
          <Btn soft busy doing="Opening">
            Opening
          </Btn>
        ) : (
          <>
            <Btn {...only(meant)} soft onPress={() => w.run('change')} busy={w.going === 'change'} doing="Taking it back" disabled={w.going === 'leave' || o.is === 'sending'}>
              Change it
            </Btn>
            <Btn {...only(meant)} soft onPress={() => w.run('leave')} busy={w.going === 'leave'} doing="Cancelling" disabled={w.going === 'change'}>
              Cancel it
            </Btn>
          </>
        )}
      </Main>
    </Do>
  )
}
