'use client'

import { priceWords } from '@/components/stage/chart'
import { cx, Down, tone } from '@/components/ui/kit'
import { pct } from '@/lib/client/format'

/** The market, its price, and its day. `when`: the moment you're looking at, when that isn't now. */
export function Head({ symbol, price, change, when, onMarket }: { symbol: string; price: number | null; change: number | null; when?: string | null; onMarket: () => void }) {
  return (
    <div className="head">
      <button type="button" className="market" aria-label={`${symbol}. Choose a market`} onClick={onMarket}>
        {symbol}
        <Down />
      </button>
      {price != null && <span className="at num">{priceWords(price)}</span>}
      {price != null && change != null && <span className={cx('day num', tone(change * 100))}>{pct(change, { sign: true })}{!when && <small> 24h</small>}</span>}
      {when && <span className="when num">{when}</span>}
    </div>
  )
}
