'use client'

import { priceWords } from '@/components/stage/chart'
import { Btn, cash, Do, Main, Money, TextLink, tone, Twice, Wrong } from '@/components/ui/kit'
import { wholeWords } from '@/components/screens/past/words'
import { pct, usd } from '@/lib/client/format'
import type { Pos } from '@/components/venue/store'
import { wayOn } from './fate'
import { useBefore } from './hand'
import { only, useMeant } from './meant'
import { makesAt } from './open'
import { keyOf, type useClose } from './press'
import type { Next } from './Rest'

/**
 * A trade that's open, with your money in it: yours, or your agent's own. What it makes if it closes now, both fees in, is
 * the one number; everything else is on the chart.
 */
export function Running({ trade: p, money, prices, example, can, price, fee, closing, say, held, old, gap, rest, stopAt, targetAt, onLine, onNext }: {
  trade: Pos
  money: string
  /** What its prices are, when they aren't the ones now. */
  prices: string | null
  /** Nothing here is anyone's, so there's nothing to close: the button starts yours. */
  example: boolean
  /** Nacvik has your approval to place orders. Without it, it can't close by a rule either. */
  can: boolean
  price: number
  fee: number
  closing: ReturnType<typeof useClose>
  /** Why a line of it isn't where you let it go. */
  say: string | null
  /** A hand is on one of its lines. */
  held: boolean
  /** How old the reading of your account is, once that's worth saying. */
  old: string | null
  /** How far its price was from CoinGecko's when it opened, for one you opened just now. */
  gap: number | null
  /** It was an order at a price, and not all of it has filled yet. */
  rest: string | null
  /** Where a stop or a target could go, for a trade that has none. null when it can't be set here. */
  stopAt: number | null
  targetAt: number | null
  onLine: (part: 'stop' | 'target', to: number) => void
  onNext: (n: Next) => void
}) {
  const its = p.by === 'agent'
  const now = makesAt({ side: p.side, entry: p.entry, amount: p.real.amount }, price, fee)
  const meant = useMeant(`${money} ${keyOf(p)}`)
  const side = p.side === 'long' ? 'Long' : 'Short'
  // Both can be so at once, and neither is left out.
  const no = [closing.no, say].filter(w => w).join(' ')
  // It wouldn't close, or a line wouldn't move, because Nacvik can't place your orders any more: that can be put right here.
  const on = no ? wayOn(no) : null
  // Trying again takes the words away, and their place stays until you let go.
  const was = useBefore(held, no)
  return (
    <Do>
      <div className="order" data-land tabIndex={-1}>
        <h1 className={tone(now)} data-goes={its ? undefined : p.symbol}>
          <Money n={now} />
        </h1>
        <p className="num whole">
          <span>
            {its ? `Its ${p.side}` : side}
            {its ? ', ' : ' '}
            {cash(p.margin)} at {p.lev}×.
          </span>{' '}
          <span>{money}.</span> {(prices || old) && <span>{prices ?? old}.</span>}
        </p>
        {rest && <p className="grey num">{rest}</p>}
        {p.real.closes &&
          (can ? (
            <p className="grey">{wholeWords(p.real.closing ? `It’s closing this: ${p.real.closing}.` : `It closes ${p.real.closes}.`)}</p>
          ) : (
            <p className="grey">
              {wholeWords(p.real.closing ? `Its rule says to close this now: ${p.real.closing}.` : `Its rule closes this ${p.real.closes}.`)} Without your approval it can’t. <TextLink onPress={() => onNext('approve')}>Let Nacvik place your orders</TextLink>
            </p>
          ))}
        {p.stop == null && (
          <p>
            <b className="down">No stop.</b> {p.liq ? `Only liquidation at ${priceWords(p.liq)} closes it.` : 'Nothing closes it but you.'} {stopAt != null && <TextLink onPress={() => onLine('stop', stopAt)}>Set one at {priceWords(stopAt)}</TextLink>}
          </p>
        )}
        {p.stop != null && p.target == null && targetAt != null && (
          <p className="grey">
            No target. <TextLink onPress={() => onLine('target', targetAt)}>Add one at {priceWords(targetAt)}</TextLink>
          </p>
        )}
        {gap != null && p.stop != null && (p.target != null || targetAt == null) && <p className="grey num">Opened {pct(gap)} from CoinGecko’s price.</p>}
      </div>
      <Wrong>
        {on ? (
          <>
            {no} <TextLink onPress={() => onNext(on.next)}>{on.words}</TextLink>
          </>
        ) : (
          no || (held && was ? <span style={{ visibility: 'hidden' }}>{was}</span> : null)
        )}
      </Wrong>
      <Main>
        {example ? (
          <Btn href="/agent" out>Train your own</Btn>
        ) : (
          <Twice
            // The finger that held its yes can still be down when the trade opens: letting go doesn't ask to close it.
            {...only(meant)}
            sure={`Close now, about ${usd(now, { sign: true })}`}
            onSure={closing.run}
            busy={closing.going != null}
            doing={closing.going === 'checking' ? 'Checking if it closed' : 'Closing'}
          >
            {its ? 'Close its trade' : 'Close trade'}
          </Twice>
        )}
      </Main>
    </Do>
  )
}
