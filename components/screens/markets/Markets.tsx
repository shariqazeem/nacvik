'use client'

import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { toMarket, usePick } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { priceWords } from '@/components/stage/chart'
import { useStage } from '@/components/stage'
import { cx, Down, Go, Its, Page, TextLink, tone, Ways } from '@/components/ui/kit'
import { useEarly } from '@/lib/client/early'
import { failed } from '@/lib/client/failed'
import { compact, pct } from '@/lib/client/format'
import { useMarkets, usePrices } from '@/lib/client/hooks'
import type { Market } from '@/lib/markets/types'
import { find, kindsOf, nameOf, type Kind } from '../trade/find'
import { COLUMNS, inOrder, keyOf, ORDERS, type By, type Order, type OrderKey } from './sort'
import './markets.css'

/** So many of them have a live price; the rest is as new as the list itself, at most half a minute. */
const LIVE = 40

/**
 * Every market, in one table: search it, look through one kind, sort by any column. A press on one opens it on Trade. The
 * same list opens over the chart from the market's name (components/screens/trade/Markets.tsx); this one has more to
 * compare. A phone has room for one number beside the price: the one it's sorted by.
 */
export function Markets() {
  const { v } = useHx()
  const { perps } = v
  const asked = useMarkets()
  const [kind, setKind] = useState<Kind>('all')
  const [typed, setTyped] = useState('')
  const [order, setOrder] = useState<Order>({ by: 'volume', down: true })
  const table = useRef<HTMLTableElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useEarly(field, typed, setTyped)
  const pick = usePick()
  useStage({ place: 'corner', ring: null })

  // Its order is worked out when you ask for one, not with every new number: a row never moves away under your finger.
  const looked = useDeferredValue(typed)
  const now = useRef(perps)
  now.current = perps
  const ids = useMemo(() => inOrder(find(now.current, kind, looked), order, looked).map(m => m.id), [kind, looked, order, perps.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(perps.map(m => [m.id, m])), [perps])
  const list = ids.map(id => byId.get(id)).filter(m => m != null)
  const live = usePrices(useMemo(() => ids.slice(0, LIVE), [ids])).data
  const kinds = useMemo(() => kindsOf(perps), [perps])

  // The markets you've traded: your agent read those trades.
  const { me } = v
  const traded = useMemo(() => new Set([...(me?.you.open ?? []), ...(me?.you.closed ?? [])].map(p => p.market_id)), [me])
  const some = list.some(m => traded.has(m.id))

  useEffect(() => {
    if (window.matchMedia('(hover: hover)').matches) field.current?.focus({ preventScroll: true })
  }, [])
  /** Up and down go from the field through the rows, and back to it. */
  const step = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const all = [...(table.current?.querySelectorAll<HTMLElement>('tbody a') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLElement)
    if (!by || !all.length || (at < 0 && by < 0)) return
    e.preventDefault()
    if (at + by < 0) field.current?.focus()
    else all[Math.min(all.length - 1, at + by)].focus()
  }
  const sort = (by: By) => setOrder(o => (o.by === by ? { by, down: !o.down } : { by, down: COLUMNS.find(c => c.by === by)!.down }))

  const lost = !perps.length && failed(asked)
  return (
    <Page flow className="markets" onKeyDown={step} data-is={lost ? 'failed' : perps.length ? 'there' : 'reading'}>
      <h1 className="sr">Markets</h1>
      <div className="find">
        <input ref={field} type="text" inputMode="search" enterKeyHint="go" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={perps.length ? `Search ${perps.length} markets` : 'Search markets'} aria-label="Search markets" value={typed} onChange={e => setTyped(e.target.value)} onKeyDown={e => e.key === 'Enter' && typed.trim() && list.length > 0 && pick(list[0].id)()} />
      </div>
      <div className="kinds-of">
        <Ways as="kinds" name="What kind" value={typed.trim() ? 'all' : kind} words={kinds.length > 1 ? kinds : [['all', 'All']]} onPick={k => (setTyped(''), setKind(k))} />
        {some && (
          <p className="wide">
            <Its /> You’ve traded it, and your agent read how
          </p>
        )}
      </div>
      {lost ? (
        <p className="plain">
          The markets didn’t load.{' '}
          <TextLink onPress={() => void asked.refetch()}>{asked.isFetching ? 'Trying again' : 'Try again'}</TextLink>
        </p>
      ) : perps.length > 0 && !list.length ? (
        <p className="plain">No market called “{typed.trim()}”.</p>
      ) : (
        <table ref={table}>
          <thead>
            <tr>
              {COLUMNS.map(c => (
                <th key={c.by} className={c.by === 'name' ? 'called' : c.by} scope="col" aria-sort={order.by === c.by ? (order.down ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => sort(c.by)}>
                    {c.words}
                    <i className={cx('way', order.by === c.by && 'on', !order.down && 'flipped')} aria-hidden>
                      <Down />
                    </i>
                  </button>
                </th>
              ))}
              <th className="one-of" scope="col">
                <Pick order={order} onPick={setOrder} />
              </th>
            </tr>
          </thead>
          <tbody>
            {perps.length
              ? list.map(m => <Line key={m.id} m={m} price={live?.[m.id]?.price ?? m.price} change={live?.[m.id]?.change24h ?? m.change24h} by={order.by} traded={traded.has(m.id)} pick={pick} />)
              : Array.from({ length: 18 }, (_, i) => (
                  <tr key={i} className="grey" aria-hidden>
                    <td colSpan={COLUMNS.length + 1}>
                      <i />
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      )}
      {list.length > 0 && <p className={cx('sub', order.by !== 'funding' && 'wide')}>Funding goes from one side to the other every hour. Over zero, longs pay shorts.</p>}
    </Page>
  )
}

/** A phone's way to sort: its own list of choices, under the words. */
function Pick({ order, onPick }: { order: Order; onPick: (o: Order) => void }) {
  const at = keyOf(order) ?? 'traded'
  return (
    <label>
      <span>
        {ORDERS.find(o => o.key === at)!.words}
        <Down />
      </span>
      <select aria-label="Sort by" value={at} onChange={e => onPick(ORDERS.find(o => o.key === (e.target.value as OrderKey))!.order)}>
        {ORDERS.map(o => (
          <option key={o.key} value={o.key}>
            {o.words}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Funding for an hour, with the side that gets it: +0.0013% is paid by longs. */
const funding = (f: number) => (Math.abs(f) < 5e-7 ? '0%' : `${f < 0 ? '−' : '+'}${Number(Math.abs(f * 100).toFixed(Math.abs(f) >= 1e-3 ? 2 : 4))}%`)

const Line = memo(function Line({ m, price, change, by, traded, pick }: { m: Market; price: number | null; change: number | null; by: By; traded: boolean; pick: ReturnType<typeof usePick> }) {
  const day = change == null ? null : Math.abs(change) < 0.0005 ? 0 : change
  const cells: Record<Exclude<By, 'name' | 'price'>, ReactNode> = {
    day: day == null ? '' : <span className={day ? tone(day * 100) : 'grey'}>{pct(day, { sign: day !== 0, dp: 1 })}</span>,
    volume: m.volume24h == null ? '' : compact(m.volume24h),
    funding: m.funding == null ? '' : funding(m.funding),
    lev: `${m.maxLeverage}×`,
  }
  return (
    // The whole line answers a press. A keyboard and a screen reader have the link in it.
    <tr onClick={pick(m.id)}>
      <th className="called" scope="row">
        <Go href={toMarket(m.id)}>
          <b>{m.symbol}</b>
          {traded && <Its />}
          {nameOf(m) && <span className="wide">{nameOf(m)}</span>}
        </Go>
      </th>
      <td className="price num">{price != null ? priceWords(price) : ''}</td>
      <td className="day num">{cells.day}</td>
      <td className="volume num">{cells.volume}</td>
      <td className="funding num">{cells.funding}</td>
      <td className="lev num">{cells.lev}</td>
      <td className="one-of num">
        {cells[by === 'name' || by === 'price' || by === 'volume' ? 'day' : by]}
      </td>
    </tr>
  )
})
