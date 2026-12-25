'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { stage, type Moment } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { clamp, smooth } from '@/components/stage/chart/scale'
import { agentRead } from '@/components/venue/lib'
import type { Money, Pos } from '@/components/venue/store'
import { AGENT_LIMITS } from '@/lib/agent/limits'
import { first, useFirst } from '@/lib/client/first'
import type { FirstTrade } from '@/lib/course/first'
import { FRAME_MS, type Candle, type Market, type Tf } from '@/lib/markets/types'
import { TAKER_FEE } from '@/lib/practice/math'
import { dayRing } from '../past/day'
import { dayOf, timeOf } from '../past/words'
import { away, type Purse } from './order'
import { past } from './start'
import { inSight } from './wind'

/**
 * Practice money, for someone who has none of their own here yet: a wallet that isn't connected, or an empty account. The
 * chart winds back one day in front of you, and there it stands still until you open a trade; then the day runs on, on the
 * prices that really came. Everything is in the shapes your account has, so the order, its lines and the open trade are the
 * same screens with other money in them. The rules of the day are lib/course/firstrun.ts.
 */

/** How long a whole day takes to wind back (ms), and the least it takes for a part of one. */
const BACK = 1_900
const LEAST = 700
const DAY = 86_400_000

/** The trade that closed last, until it's put away. Kept for the tab, as the day itself is: another page and back, and After is as you left it. */
let left: FirstTrade | null = null

/**
 * `can`: this market has a day like that, and this server lets strangers try it. `empty`: no money of yours is here. A trade
 * that's open there goes on until it has closed and you've seen what it made, whatever your account holds by then.
 */
export function useDay({ can, empty, market }: { can: boolean; empty: boolean; market: Market | undefined }) {
  const { id, symbol, maxLeverage } = market ?? {}
  /** The trade that has just closed. It belongs to its own market. */
  const [closed, setClosed] = useState(left)
  useEffect(() => void (left = closed), [closed])
  const [was, setWas] = useState(false)
  const open = first.now.trade != null
  const wanted = can && (empty || open || was || closed != null)
  const { now, past: answer, failed } = useFirst(useMemo(() => (wanted && id && symbol ? { id, symbol, maxLeverage: maxLeverage ?? 1 } : null), [wanted, id, symbol, maxLeverage]), wanted)
  const { clock, price, trade } = now
  if (was !== open) {
    setWas(open)
    setClosed(open ? null : (now.trades[now.trades.length - 1] ?? null))
  } else if (closed && symbol && closed.symbol !== symbol) setClosed(null)

  /** `live`: the chart is as it is now. `back`: on its way back. `there`: it stands at the day's own moment, at once when you come back to a trade on it. */
  const [at, setAt] = useState<'live' | 'back' | 'there'>(closed || open ? 'there' : 'live')
  const here = wanted && id != null && now.market?.id === id
  if (!wanted && at !== 'live') setAt('live')

  // The chart winds back once, when the day's prices are here. A trade that's still open from before goes on where it was.
  const way = useRef<{ from: number; to: number; t0: number | null } | null>(null)
  const wind = useCallback((from: number, to: number) => {
    way.current = { from, to, t0: null }
    setAt(isCalm() ? 'there' : 'back')
  }, [])
  useEffect(() => {
    if (!here || at !== 'live') return
    if (open || !first.span) setAt('there')
    else wind(first.span.to, first.now.clock)
  }, [here, at, open, wind])
  useEffect(() => {
    if (at !== 'back') return
    // Without a picture nobody asks for the next moment: then it's simply there.
    const late = setTimeout(() => setAt('there'), BACK * 3)
    return () => {
      clearTimeout(late)
      first.stand(null)
    }
  }, [at])

  /**
   * The day's clock, for the stage to ask before every frame (Scene.run): the day winding back, and while a trade is open
   * the day running on. It waits while you have hold of something: a line can't be put down on a price that runs away.
   */
  const last = useRef<number | null>(null)
  // The page's words hear of its price less often than it's drawn. The number beside the dot goes with the words, also in the
  // very frame that tells them: the chart is drawn first in it.
  const told = useRef(price)
  useLayoutEffect(() => void (told.current = price))
  useEffect(() => first.subscribe(() => void (told.current = first.now.price)), [])
  const run = useCallback(
    (cs: Candle[] | null, tf: Tf) =>
      (t: number): Moment | null => {
        const w = way.current
        if (at === 'back' && w) {
          w.t0 ??= t
          const k = Math.min(1, (t - w.t0) / Math.max(LEAST, (BACK * Math.abs(w.from - w.to)) / DAY))
          first.stand(k < 1 ? w.from + (w.to - w.from) * smooth(k) : null)
          if (k === 1) setAt('there')
          const { clock, price } = first.now
          const ms = FRAME_MS[tf]
          /** How many candles are in view, from the page's edge to the clock. */
          const seen = clamp((clock - stage.chart.time(0)) / ms || 120, 20, 400)
          return moment(cs, tf, told.current, cs?.length && price != null ? inSight(cs, ms, clock, price, seen, 1 - k) : null)
        }
        if (at !== 'there' || !open) {
          last.current = null
          return null
        }
        if (last.current != null && !stage.chart.holding) first.step(t - last.current)
        last.current = t
        return moment(cs, tf, told.current)
      },
    [at, open],
  )

  /** Where the day stands, or will once it has wound back. */
  const stands = at === 'back' && way.current ? way.current.to : clock
  const on = wanted && at !== 'live'
  /** Every hour of the day that had closed by then, for the levels: nothing on the screen knows what comes next. */
  const hour = Math.floor(clock / 3_600_000)
  const hours = useMemo(() => (here && at === 'there' ? first.hours() : []), [here, at, hour])
  const read = useMemo(() => agentRead(hours, first.now.price), [hours])
  const change = useMemo(() => {
    const before = hours[hours.length - 24]?.o
    return before && price ? price / before - 1 : null
  }, [hours, price])

  const mine: Pos | null = useMemo(() => {
    if (!on || !trade || !market || trade.symbol !== market.symbol) return null
    const { side, entry, stop, target, margin, lev, liq } = trade
    const openedAt = trade.at / 1000
    const amount = (margin * lev) / entry
    return { key: 'practice', by: 'you', marketId: market.id, symbol: market.symbol, side, lev, margin, entry, liq, stop, target, openedAt, real: { symbol: market.symbol, side, amount, entry, mark: entry, liquidation: liq, upnl: 0, marginUsd: margin, leverage: lev, stop, target, who: 'you', openedAt } }
  }, [on, trade?.at, trade?.stop, trade?.target, trade?.symbol, market?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const levels = read && [read.support, read.resistance]
  const known = useRef(levels)
  known.current = levels
  const doing: Pick<Money, 'place' | 'close' | 'move'> = useMemo(
    () => ({
      place: async o => {
        const stop = o.stopPrice!
        // The level its stop sits just past, if there's one: that's something your agent notices.
        const l = known.current?.find(l => l && away(past(o.side, l.price), stop) < 0.0012)
        const no = first.open({ side: o.side, margin: o.marginUsd, lev: o.leverage, stop, target: o.targetPrice ?? null, level: l ? { price: l.price, turns: l.touches } : null })
        if (no) throw new Error(no)
        return { orderId: null, fill: first.now.trade?.entry ?? null }
      },
      close: async () => first.close(),
      move: async ({ stop, target }) => {
        if (stop != null) first.move('stop', stop)
        if (target != null) first.move('target', target)
        return { stop: first.now.trade?.stop ?? null, target: first.now.trade?.target ?? null }
      },
    }),
    [],
  )

  return {
    /** It's practice money here. */
    wanted,
    /** And the chart stands on its day. */
    on,
    /** A trade can be set up: the day stands where it should. */
    ready: here && at === 'there',
    /** The day's prices can't be read. */
    failed,
    clock,
    /** The moment beside the price: "Yesterday, 17:20". */
    when: on ? `${dayOf(clock / 1000)}, ${timeOf(clock / 1000)}` : null,
    /** What its prices are. The day begins yesterday, and runs on past midnight. */
    prices: !stands || dayOf(stands / 1000) === 'Yesterday' ? 'Yesterday’s prices' : 'Earlier prices',
    price: here ? price : null,
    change,
    run,
    /** These candles as they stood at that moment. */
    cut: useCallback((cs: Candle[] | null, tf: Tf) => (here ? cut(cs, tf) : null), [here]),
    read,
    purse: useMemo<Purse>(() => ({ equity: now.balance, free: now.balance, fee: TAKER_FEE, mine: null, exact: true }), [now.balance]),
    /** The most its agent may ever use, so nobody practises what they couldn't do. */
    maxLev: Math.max(1, Math.min(AGENT_LIMITS.maxLeverage, maxLeverage ?? 1)),
    mine,
    /** A practice trade is open on another market: one at a time. */
    elsewhere: on && trade && trade.symbol !== symbol ? trade.symbol : null,
    balance: now.balance,
    /** None closed yet. */
    fresh: !now.trades.length,
    /** The day has run out. */
    out: on && now.over,
    closed,
    /** The ring they'd have: a strand for every practice trade they closed. */
    ring: useMemo(() => dayRing(now.trades), [now.trades]),
    /** What trading that way did on the last 30 days, once it's been counted. */
    past: answer.data ?? null,
    forget: useCallback(() => setClosed(null), []),
    /** The same day from its start: it winds back again. */
    again: useCallback(() => {
      const { clock } = first.now
      first.again()
      setClosed(null)
      wind(clock, first.now.clock)
    }, [wind]),
    ...doing,
  }
}
export type Day = ReturnType<typeof useDay>

/** Candles as they stood at the day's clock, the newest still being made. */
function cut(cs: Candle[] | null, tf: Tf): Candle[] | null {
  if (!cs) return null
  const { closed, forming } = first.chart(cs, tf)
  return forming ? [...cs.slice(0, closed), forming] : cs.slice(0, closed)
}
function moment(cs: Candle[] | null, tf: Tf, said: number | null, prices: Moment['prices'] = null): Moment | null {
  const { clock, price } = first.now
  return price == null ? null : { at: clock, price, said, candles: cut(cs, tf), prices }
}
