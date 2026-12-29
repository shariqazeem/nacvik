'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { claim, onReading, whereIs } from '@/components/app/ended'
import { carried, type ChartEvent } from '@/components/stage/chart'
import { tell } from '@/components/ui/tell'
import type { Money, Pos } from '@/components/venue/store'
import type { RealAtPrice } from '@/lib/client/real'
import { riskCapUsd } from '@/lib/live/limits'
import type { Market } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'
import { broughtAt, type Brought } from './brought'
import { fateOf, lastLine, readingOf, type Reading, type Waits } from './fate'
import { useHand, type Held } from './hand'
import { away, cameDown, DAY, fitted, keeps, leastLoses, onTick, specOf, type Draft, type Kept, type Lines, type Order, type Purse } from './order'
import { LONG, usePast } from './press'
import { createSent, hear, isSent, useSent, type Going } from './sent'
import { SAME, startAt, waitAt } from './start'

/**
 * The order you're setting up: where its lines are, how much goes in, and what happens once you press the button. Its
 * lines are prices and stay where you put them; the price it opens at is always the newest. Every change of yours is kept
 * and goes with the order, because your agent learns from what you change your mind about.
 */

type Word = 'side' | 'amount' | 'lev' | 'stop' | 'target'
type Edit = { word: Word; from: string | number | null; to: string | number | null }

/** Your orders on their way, each on its own market, as they were when they went. */
const orders = createSent<Going & {
  draft: Kept
  price: number
  /** How far its price was from CoinGecko's, as a share. */
  gap: number | null
}>()
/** What's said of one that got there, for someone who's looking at something else. */
const opens = (s: { symbol: string; waits?: Waits | null; draft: Kept }, row?: RealAtPrice) => (s.waits ? whereIs(row) : `Your ${s.symbol} ${s.draft.side} is open`)
onReading((r, whose) => hear(orders, 'you', whose, readingOf(r), opens))
/** For someone who isn't looking at it, while nobody knows. */
const UNSURE = 'The exchange hasn’t answered yet. Your account will show whether your order opened.'
const UNSURE_THERE = 'The exchange hasn’t answered yet. Your account will show whether your order waits there.'

/** A line as the share it's away from the price: how your agent compares one trade with another. */
const share = (p: number, to: number | null) => (to == null ? null : Math.round(away(p, to) * 1e4) / 1e4)

export function useOrder(o: {
  market: Market | undefined
  /** Whose money it is: one account's orders are never shown to another. */
  whose: string
  price: number | null
  /** The highest leverage here: yours or the market's. */
  maxLev: number
  purse: Purse
  /** Prices that can hold a stop or a target. */
  levels: number[]
  start: { amount: number; lev: number }
  /** Your open trade on this market, and what the account says. */
  mine: Pos | null
  /** An order of yours waits here already. The exchange takes no other one beside it. */
  waiting: boolean
  account: Reading
  /** Something lies over the page. */
  covered: boolean
  place: Money['place']
  /** The same, for one that waits at a price. */
  placeAt: Money['placeAt']
  /** It's open: the page forgets the trade before it. */
  onOpen: () => void
}) {
  const { market, price, purse, levels, start, whose, account } = o
  const id = market?.id ?? null
  const key = id && `${whose}:${id}`
  const spec = useMemo(() => specOf(market), [market?.id, market?.tick, market?.lot, market?.maxLeverage, market?.minOrder]) // eslint-disable-line react-hooks/exhaustive-deps
  const hand = useHand()
  /** The one in your hand. Once it's sent it's among `orders`, and it stays there until you've seen what became of it. */
  const [kept, setKept] = useState<Kept | null>(null)
  const all = useSent(orders, key, o.covered)
  const last = key ? all[key] : undefined
  const sent = last?.is === 'going' ? last : null
  const back = last?.is === 'not' ? last : null
  const slow = usePast(sent?.at ?? null, LONG)
  const edits = useRef<Edit[]>([])
  /** Its stop or its target is where you put it, and not where one usually goes. */
  const set = useRef(false)
  /** What stands in the amount's field while you're in it. null when nobody is. */
  const [typed, setTyped] = useState<string | null>(null)
  /** You've emptied it: there's no order then, whatever its amount was before. */
  const empty = typed != null && !(Number(typed) > 0)

  // ---- where it stands ----
  const cap = purse.mine ? riskCapUsd(purse.equity, purse.mine) : null
  /** Where the lines of a new trade go: closer when even the smallest order couldn't carry the usual stop. */
  const linesFor = (side: Side, lev: number, at: number | null = null): Lines => {
    const from = at ?? price!
    return startAt(side, from, levels, dist => cap == null || !spec || leastLoses(spec, from, lev, dist, purse.fee) <= cap + 0.005)
  }
  /** The order with these lines, at this price. What a hand is doing to it is worked out here too, so every number agrees. */
  const fit = (d: Kept, at: number): { draft: Kept; order: Order } | null => (spec ? fitted(d, at, spec, purse, start.amount, linesFor(d.side, d.lev, d.at)) : null)
  const at = sent?.price ?? price
  const draft = sent ? { ...sent.draft, own: true } : (back?.draft ?? (kept && { ...kept, lev: Math.min(kept.lev, o.maxLev) }))
  const now = draft && at ? fit(draft, at) : null
  // An amount that had to change is what it is from here on, so it doesn't go up and down with every tick.
  const amount = now && !sent && !back && now.draft.amount !== kept!.amount ? now.draft.amount : null
  useLayoutEffect(() => {
    if (amount != null) setKept(d => d && { ...d, amount })
  }, [amount])

  // Another market, or other money: nothing of the last one stays in your hand. A deposit that lands never makes a practice
  // order a real one.
  const [of, setOf] = useState({ id, whose })
  const [gone, setGone] = useState(0)
  if (of.id !== id || of.whose !== whose) {
    setOf({ id, whose })
    if (of.id !== id || !keeps(of.whose, whose)) {
      if (kept && of.id === id && of.whose === DAY) setGone(gone + 1)
      setKept(null)
    }
  }
  useEffect(() => {
    if (gone) tell('That was a practice order, so it’s put away.')
  }, [gone])

  // A trade of yours is open here, or an order waits: also one that turned up after all, or that you opened somewhere else.
  const there = o.mine != null || o.waiting
  const latest = useRef({ kept, price, linesFor, levels, there, mine: o.mine != null })
  const before = useRef<Kept | null>(null)
  // What a hand was doing to it is over as well: letting go brings nothing back.
  useLayoutEffect(
    () => () => {
      before.current = null
      hand.set(null)
      const last = key ? orders.all()[key] : undefined
      const was = latest.current.kept?.was ?? (last?.is === 'not' ? last.draft.was : null)
      if (was) tell(was)
    },
    [key, hand],
  )
  useLayoutEffect(() => {
    latest.current = { kept, price, linesFor, levels, there, mine: o.mine != null }
  })
  /** How the last one you sent here stands, asked at the very moment it matters. */
  const stands = useCallback(() => (key ? orders.all()[key] : undefined), [key])
  const forget = useCallback(() => key && stands()?.is === 'not' && orders.forget(key), [key, stands])

  // Nothing of an order is left behind a trade or an order that's there, nor of what a hand was doing to it.
  useEffect(() => {
    if (!there || sent) return
    setKept(null)
    hand.set(null)
    forget()
  }, [there, sent, forget, hand])

  // ---- setting it up ----
  const note = useCallback((word: Word, from: Edit['from'], to: Edit['to']) => {
    if (from !== to) edits.current = [...edits.current, { word, from, to }].slice(-30)
  }, [])

  /** `at`: the price it waits for, when it's to wait for one. */
  const begin = useCallback(
    (side: Side, lines?: Lines, at: number | null = null) => {
      const { price: p, linesFor: usual } = latest.current
      if (!p || stands()?.is === 'going') return
      const lev = Math.max(1, Math.min(start.lev, o.maxLev))
      const own = usual(side, lev, at)
      edits.current = []
      set.current = lines != null
      if (lines) note('stop', share(at ?? p, own.stop), share(at ?? p, lines.stop))
      forget()
      setKept({ side, amount: start.amount, lev, ...(lines ?? own), at, own: false })
    },
    [note, stands, forget, start.amount, start.lev, o.maxLev],
  )
  /** Your agent's trade, as one of yours. Its stop counts as yours, like one you pulled there. */
  const bring = useCallback(
    (c: Brought) => {
      const { price: p, linesFor: usual, levels } = latest.current
      if (!p || !spec || stands()?.is === 'going') return
      const own = usual(c.side, Math.max(1, Math.min(start.lev, o.maxLev)))
      const d = broughtAt(c, { price: p, spec, start: { amount: start.amount, lev: start.lev }, maxLev: o.maxLev, usual: own, levels })
      edits.current = []
      set.current = true
      note('stop', share(p, own.stop), share(p, d.stop))
      forget()
      setKept(d)
    },
    [note, stands, forget, spec, start.amount, start.lev, o.maxLev],
  )
  /** One that waited at a price, back in your hand as it was, to be changed. `was`: what's said if it's put away unsent. Whether it could. */
  const take = useCallback(
    (d: Draft, was: string) => {
      if (stands()?.is === 'going' || latest.current.mine) return false
      edits.current = []
      set.current = true
      forget()
      setKept({ ...d, own: true, was })
      return true
    },
    [stands, forget],
  )
  /** Away with it. One that's on its way can only be left once it takes long, and what becomes of it is still said. */
  const drop = useCallback(() => {
    const s = stands()
    if (key && s?.is === 'going') {
      if (s.ended == null && Date.now() < s.at + LONG) return
      orders.leave(key)
    }
    const was = latest.current.kept?.was ?? (s?.is === 'not' ? s.draft.was : null)
    if (was) tell(was)
    forget()
    setKept(null)
    hand.set(null)
  }, [key, stands, forget, hand])
  const change = useCallback(
    (to: Partial<Draft>, said = true) => {
      const { kept: d, price: p } = latest.current
      if (!d || !p) return
      if (said) for (const k of ['side', 'amount', 'lev'] as const) if (to[k] != null) note(k, d[k], to[k]!)
      if (said) for (const k of ['stop', 'target'] as const) if (to[k] !== undefined) (set.current = true), note(k, share(d.at ?? p, d[k]), share(d.at ?? p, to[k] ?? null))
      // Your own amount stays. One that isn't starts again from the usual one, and fits what changed.
      const own = d.own || (to.amount != null && to.stop === undefined)
      setKept({ ...d, ...(own ? null : { amount: start.amount }), ...to, own })
    },
    [note, start.amount],
  )
  /**
   * Whether it opens now (null), or waits for a price: one you give, or `near`, the nearest level behind the price. Its
   * lines keep their share of the price they count from; ones you never touched are where they'd usually be from there.
   */
  const wait = useCallback(
    (to: number | 'near' | null) => {
      const { kept: d, price: p, linesFor: usual, levels } = latest.current
      if (!d || !p || !spec) return
      const at = to === 'near' ? onTick(d.side, { stop: d.stop, target: null, at: waitAt(d.side, p, levels) }, spec.tick).at! : to
      const [from, is] = [d.at ?? p, at ?? p]
      const lines = !set.current ? usual(d.side, d.lev, at) : away(from, is) < SAME ? null : { stop: carried(d.stop, from, is), target: d.target == null ? null : carried(d.target, from, is) }
      setKept({ ...d, ...(d.own ? null : { amount: start.amount }), ...lines, at })
    },
    [spec, start.amount],
  )
  /** A slider: it changes the order as it goes, and counts as one change when it's let go. */
  const slid = useRef<Partial<Record<'amount' | 'lev', { from: number; to: number }>>>({})
  const slide = useCallback(
    (word: 'amount' | 'lev', to: number) => {
      const d = latest.current.kept
      if (!d) return
      slid.current[word] = { from: slid.current[word]?.from ?? d[word], to }
      change({ [word]: to }, false)
    },
    [change],
  )
  /** A tap on the line changes it and lets go at once, before the page has drawn it: what it's left at is kept here. */
  const slideEnd = useCallback((word: 'amount' | 'lev') => {
    const s = slid.current[word]
    delete slid.current[word]
    if (s) note(word, s.from, s.to)
  }, [note])
  /** What you type is its amount at once. An empty field isn't one. null: you've left it. */
  const type = useCallback((t: string | null) => {
    setTyped(t)
    if (Number(t) > 0) slide('amount', Number(t))
  }, [slide])

  // ---- a hand on the chart ----
  const onChart = useCallback(
    (e: ChartEvent): boolean => {
      const { kept: d, price: p } = latest.current
      if ((e.what !== 'pull' && e.what !== 'line') || stands()?.is === 'going' || !p || latest.current.there) return false
      if (e.what === 'line') {
        if (!d || (e.part === 'entry' && d.at == null)) return false
        const over = e.phase === 'end' || e.phase === 'cancel'
        // An order that waits is moved whole: its stop and its target went along (chart.ts).
        const lines = e.part === 'entry' ? { stop: e.stop ?? d.stop, target: d.target == null ? null : (e.target ?? d.target) } : { stop: d.stop, target: d.target, [e.part]: e.price }
        const at = e.part === 'entry' ? e.price : d.at
        if (e.phase === 'end') e.part === 'entry' ? setKept({ ...d, ...(d.own ? null : { amount: start.amount }), ...lines, at }) : change({ [e.part]: e.price })
        hand.set(over ? null : { what: e.part, side: d.side, at, ...lines })
        return true
      }
      // A key says where it wants to go at once: down is long, up is short.
      const key = e.phase === 'end' && e.side != null && e.stop == null
      if (e.phase === 'start' || key) before.current = d
      if (e.phase === 'cancel' || (e.phase === 'end' && !e.side)) {
        hand.set(null)
        setKept(before.current)
        return true
      }
      if (!e.side) return true
      // By keyboard there's no price either: it starts where it usually does.
      const lines = e.stop == null ? latest.current.linesFor(e.side, d?.lev ?? Math.min(start.lev, o.maxLev)) : { stop: e.stop, target: e.target }
      // A pull is a trade at the price there is now, also when what's in your hand was to wait for another.
      if (!d) begin(e.side, lines)
      else if (e.phase === 'end' || d.side !== e.side) {
        if (e.phase === 'end') {
          const was = before.current
          if (was) note('side', was.side, e.side)
          note('stop', share(p, (was ?? latest.current.linesFor(e.side, d.lev)).stop), share(p, lines.stop))
        }
        set.current = true
        setKept({ ...d, side: e.side, ...lines, at: null, ...(d.own ? null : { amount: start.amount }) })
      }
      hand.set(e.phase === 'end' ? null : { what: 'pull', side: e.side, ...lines })
      return true
    },
    [begin, change, hand, note, stands, o.maxLev, start.amount, start.lev],
  )

  // ---- sending it ----
  const open = async () => {
    // A hand is on one of its lines, so the button says something else than what's kept: what it was doing is over, and nothing goes.
    if (hand.get()) return (hand.set(null), false)
    if (empty || !now || !market || !price || !key || now.order.problem || stands()?.is === 'going') return
    const { side, amount: marginUsd, lev } = now.draft
    const { stop, target, at } = now.order
    const { symbol } = market
    const after = lastLine(account.waits)
    const mine = orders.send(key, { of: key, symbol, whose, after: lastLine(account.orders), waits: at == null ? null : { id: null, after }, draft: { ...now.draft, stop, target, at }, price, gap: null })
    setKept(null)
    const ask = { market: market.id, side, marginUsd, leverage: lev, stopPrice: stop, targetPrice: target, log: { edits: edits.current, nudges: [], because: null } }
    // By the time it's answered you may be on another market, or another page: from here on only `mine` is spoken to.
    try {
      if (at != null) return mine.taken({ waits: { id: (await o.placeAt({ ...ask, price: at })).id, after } })
      const out = await o.place({ ...ask, price })
      const { pacifica: a, coingecko: b } = out.check ?? { pacifica: 0, coingecko: null }
      mine.taken({ gap: a > 0 && b ? Math.abs(a - b) / b : null })
    } catch (e) {
      const words = e instanceof Error && e.message ? e.message : 'The order didn’t go through.'
      if (fateOf(words) === 'unknown') mine.unsure(at == null ? UNSURE : UNSURE_THERE)
      else mine.refused(words)
    }
  }
  // What the account says, each time it's read, about every one that's on its way: here, and on other markets.
  const { onOpen } = o
  useEffect(() => hear(orders, 'you', whose, account, opens), [all, whose, account])
  useEffect(() => claim(row => isSent(orders, row)), [])
  const opened = last?.is === 'done' ? last.n : null
  useEffect(() => {
    if (opened != null) onOpen()
  }, [opened, onOpen])

  return {
    draft: now?.draft ?? null,
    order: now?.order ?? null,
    down: !!now && cameDown(now.draft, now.order, start.amount),
    whose,
    typed,
    empty,
    type,
    spec,
    hand,
    /** What it comes to with the lines a hand has now: also for the first pixels of a pull, before there's an order. Without an amount it's nothing. */
    at: (held: Pick<Held, 'side' | 'stop' | 'target' | 'at'>) => {
      const d = now?.draft ?? { side: held.side, amount: start.amount, lev: Math.max(1, Math.min(start.lev, o.maxLev)), own: false }
      if (!at || held.stop == null || empty) return null
      // Nothing has moved: the chart says what the button says.
      if (now && held.side === now.draft.side && held.stop === now.draft.stop && held.target === now.draft.target && (held.at ?? null) === (now.draft.at ?? null)) return now
      return fit({ ...d, side: held.side, stop: held.stop, target: held.target, at: held.at ?? null, amount: d.own ? d.amount : start.amount }, at)
    },
    linesFor,
    begin,
    bring,
    take,
    wait,
    drop,
    change,
    slide,
    slideEnd,
    onChart,
    open,
    /**
     * `opening` right after the press; `checking` when nobody has said yet whether it went, or it takes long. Then it can be
     * left, and what becomes of it is still said.
     */
    going: sent ? (slow || (sent.ended != null && !sent.taken) ? ('checking' as const) : ('opening' as const)) : null,
    /** The exchange said it has it, and your account doesn't show it yet. */
    taken: !!sent?.taken,
    failed: back?.words ?? null,
    gap: last?.is === 'done' ? last.gap : null,
    /** Back to the order, with the price as it is now. It's never sent again by itself. */
    again: () => {
      if (!back) return
      setKept(back.draft)
      forget()
    },
  }
}
export type OrderState = ReturnType<typeof useOrder>
