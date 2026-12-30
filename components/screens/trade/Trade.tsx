'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useColumn } from '@/components/app/column'
import { heardOf } from '@/components/app/ended'
import { Turning } from '@/components/app/Leaving'
import { Safe } from '@/components/ui/Safe'
import { useHx } from '@/components/app/state'
import { stage, useRing, useStage, type At } from '@/components/stage'
import { carried, useAllCandles, type ChartEvent, type Handle, type OnChart, type Part, type Said, type StudyKind } from '@/components/stage/chart'
import { Btn, cash, Do, Main, Page } from '@/components/ui/kit'
import { news as inPassing, tell } from '@/components/ui/tell'
import { agentRead, useStrangersTry } from '@/components/venue/lib'
import type { Money, Pos } from '@/components/venue/store'
import { useOwnNow, type Answer, type AnswerResult, type Proposal } from '@/lib/client/agent'
import { onlyIts, signalBy } from '@/lib/agent/chartsetup'
import { touchTol } from '@/lib/agent/held'
import { edgesOf, readCandles } from '@/lib/agent/market-read'
import { RANGE_H } from '@/lib/agent/ways'
import { waitHere } from '@/lib/agent/nearest'
import { zoneHalfOf } from '@/lib/agent/style'
import { useCandles } from '@/lib/client/candles'
import { onWords, useAlerts, type SetupOn } from '@/lib/client/alerts'
import { typedKey, typedTf, type TypedKey } from '@/lib/alertplace'
import { useLive } from '@/lib/client/live'
import { px, usd } from '@/lib/client/format'
import { useNews } from '@/lib/client/news'
import { feeRate, useReal } from '@/lib/client/real'
import { FRAME_MS, type Tf } from '@/lib/markets/types'
import { liquidationPrice, TAKER_FEE, type Side } from '@/lib/practice/math'
import { After } from '../after/After'
import { AlertList } from './Alerts'
import { useThen } from '../after/again'
import { doneIn, doneOf, justEnded, learnedFrom, pastOf, windowOf, type Done } from '../after/done'
import { useMonth } from '../after/useMonth'
import { useWound } from '../after/useWound'
import { useReading } from '../money/reading'
import { within } from '../past/words'
import { Asks } from './Asks'
import { takeable } from './brought'
import { Draft } from './Draft'
import { Drawing } from './Drawing'
import { Failed } from './Failed'
import { Fan } from './fan'
import { besideWords, freedBy, ONCE, type Reading } from './fate'
import { Foot } from './Foot'
import { Indicators } from './Indicators'
import { gateOf, thenOf, type Gate } from './gate'
import { useHolding } from './hand'
import { Head } from './Head'
import { Its, type Act } from './Its'
import { aboutAsk, aboutCame, aboutElsewhere, aboutIts, aboutNow, aboutOpen, aboutOrder, agoWords, askWaits, type Line } from './line'
import { Kept, Markets } from './Markets'
import { markPrices, yoursNow, type Drawn } from './marks'
import { atStop, makesAt } from './open'
import { DAY, onTick, START, START_PRACTICE, type Draft as DraftOf, type Purse } from './order'
import { keyOf, useClock, useClose, useLasting, useOld } from './press'
import { Rest, type Next } from './Rest'
import { Running } from './Running'
import { setLevelsShown, setListKept, setPulled, setSizeKept, useLevelsShown, useListKept, usePulled, useSizeKept, useWide } from './shown'
import { aimAt, atMark, caught, reach, startAt, waitReach } from './start'
import { steady, useStays } from './steady'
import { useAsk } from './useAsk'
import { useDay } from './useDay'
import { useExampleClose } from './useExampleClose'
import { useLines } from './useLines'
import { useDrawKeys } from './useDrawKeys'
import { useMarking } from './useMarking'
import { useOrder } from './useOrder'
import { usePastDays } from './usePastDays'
import { useRemember } from './useRemember'
import { useWaiting } from './useWaiting'
import { Waiting } from './Waiting'
import { aboutStudy, asIn, heardWords, offered, ringWords, setupFrom, without } from './studies'
import { useNamed } from './useNamed'
import { setStudies, useStudies } from './useStudies'
import './trade.css'

/** What the page does with money and markets. The lab puts others in their place, to see what happens when one goes wrong. */
export type Desk = Pick<Money, 'place' | 'placeAt' | 'cancelAt' | 'close' | 'move'> & { pick: (id: string) => void; readAt: number; askedAt: number; placing: string[]; respond: (p: Proposal, a: Answer) => Promise<AnswerResult> }

/** How long the figures wait for your account before the page goes on without it. */
const WAIT = 2_500
/** Something has been so for that long. */
function useLate(on: boolean): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) return setLate(false)
    const t = setTimeout(() => setLate(true), WAIT)
    return () => clearTimeout(t)
  }, [on])
  return on && late
}
const H = 3600

/** The candles a trade is seen best in, by how long it has been open. */
function sizeFor(p: Pos | null, now: number): Tf {
  if (!p?.openedAt) return p ? '1h' : '15m'
  const age = now / 1000 - p.openedAt
  return age < 12 * H ? '15m' : age < 60 * H ? '1h' : age < 12 * 24 * H ? '4h' : '1d'
}

/** The candles a trade that's over is seen in: at least a handful of them. */
function sizeOver(d: Done): Tf {
  const h = d.openedAt == null ? 1 : (d.closedAt - d.openedAt) / 3_600_000
  return h < 14 ? '15m' : h < 60 ? '1h' : h < 12 * 24 ? '4h' : '1d'
}

/**
 * The size of the candles: yours, until a trade opens. A trade has its own, by its age, and yours comes back when it's over.
 * One chosen while your account was still being read (`reading`), by you or by the notice that brought you here, holds for
 * the trade that turns up with it.
 */
function useSize(p: Pos | null, now: number, over: Done | null, reading: boolean) {
  const [rest, setRest] = [useSizeKept(), setSizeKept]
  const of = p && keyOf(p)
  const age = p?.openedAt ?? null
  // `own`: the one you chose for this trade. It stays, also when it turns out that the trade is older than it seemed.
  const [open, setOpen] = useState<{ of: string | null; age: number | null; tf: Tf; own: boolean }>({ of: null, age: null, tf: '15m', own: false })
  const same = open.of === of && (open.own || open.age === age)
  const before = useRef<Tf | null>(null)
  const tf = same ? open.tf : (before.current ?? sizeFor(p, now))
  if (!same) setOpen({ of, age, tf, own: before.current != null })
  useEffect(() => {
    if (!reading) before.current = null
  }, [reading])
  const set = useCallback(
    (to: Tf) => {
      if (of) return setOpen({ of, age, tf: to, own: true })
      if (reading) before.current = to
      setRest(to)
    },
    [of, age, reading, setRest],
  )
  return [of ? tf : over ? sizeOver(over) : rest, set] as const
}

export function Trade({ desk }: { desk?: Partial<Desk> }) {
  const h = useHx()
  const { v } = h
  const { real, marketId, market } = v
  const symbol = market?.symbol ?? marketId.replace(/^pac-/, '')
  const column = useColumn()
  const { news, read: seen } = useNews()
  const canTry = useStrangersTry()
  const reading = useReal()
  const readAt = desk?.readAt ?? reading.dataUpdatedAt
  const past = useReading()

  // ---- whose page it is ----
  const connected = (v.signedIn && !v.guest) || Boolean(v.preview)
  /**
   * Your account has said what's in it. A wallet that never put any USDC in has no account yet, and that's an answer too:
   * nothing. What it said stands until it says something else, so a moment without an answer changes nothing here.
   */
  const told = useRef<string | null>(null)
  if (reading.data?.state === 'open' && !reading.data.stale?.account) told.current = reading.data.wallet
  const heard = !connected || real.account != null || (v.wallet != null && told.current === v.wallet)
  const waiting = v.loading || !heard
  const late = useLate(waiting)
  const all = useMemo(() => (h.example ? [] : steady(v.positions())), [h.example, v.positions]) // eslint-disable-line react-hooks/exhaustive-deps
  const here = all.filter(p => p.marketId === marketId)
  const base = gateOf({ symbol, perp: !market || market.kind === 'perp', connected, read: heard, late, funded: v.funded, approved: v.approved, stopped: real.today.mineStopped ? (real.today.stopUsd ?? 0) : null })
  /** No money of yours here: practice money, on the last day of real prices. */
  const none = base.is === 'connect' || base.is === 'add' ? base.is : null
  const day = useDay({ can: canTry && v.known && !h.example && market?.kind === 'perp', empty: none != null, market })
  const trying = day.wanted && !day.failed
  const price = day.on ? day.price : v.price
  const doing = { ...v.money, pick: v.pick, respond: h.respond, ...desk, ...(trying && { place: day.place, close: day.close, move: day.move }) }
  const gate: Gate = !trying ? base : day.elsewhere ? { is: 'shut', words: `One trade at a time. Your ${day.elsewhere} trade is still open.`, back: { id: `pac-${day.elsewhere}`, words: `Back to ${day.elsewhere}` } } : { is: 'open' }
  const yourOwn = useStays(day.on ? null : (here.find(p => p.by !== 'agent') ?? null), marketId)
  const mine = day.on ? day.mine : yourOwn
  const example = useMemo(() => (h.example && h.agentPos && market && symbol === 'SOL' ? exampleOf(h.agentPos, market) : null), [h.example, h.agentPos, market?.id, symbol]) // eslint-disable-line react-hooks/exhaustive-deps
  const its = here.find(p => p.by === 'agent') ?? example
  // By the second in a question's last minute: it goes when its time is over, and not a moment later.
  const ending = h.proposals.some(p => p.expiresAt * 1000 > Date.now() && p.expiresAt * 1000 < Date.now() + 66_000)
  const clock = useClock(h.proposals.length > 0 || its != null, ending ? 1_000 : 5_000)

  // ---- what you've sent ----
  /** The list of every market: over the page, or kept beside the chart. */
  const [list, setList] = useState(false)
  const covered = list || column.at != null
  const whose = trying ? DAY : (v.wallet ?? '')
  /** Everything that's open where your money is, on any market. */
  const everything = useMemo(() => (day.on ? (day.mine ? [day.mine] : []) : example ? [example] : all), [day.on, day.mine, example, all])
  /** What the account said last. What became of an order is read from it, also of one on a market you're not looking at. */
  const [placing, askedAt] = [desk?.placing ?? real.placing, desk?.askedAt ?? real.askedAt]
  const account: Reading = useMemo(() => ({ open: everything, askedAt: askedAt ?? 0, whole: !real.stale?.positions, ...(trying ? { orders: NONE, placing: NONE, waits: NONE } : { orders: real.orders, placing: placing ?? NONE, waits: real.atPrice }) }), [trying, everything, real.orders, real.atPrice, real.stale, placing, askedAt])
  const ask = useAsk({ marketId, whose, asked: h.proposals.find(p => p.marketId === marketId && p.expiresAt > clock) ?? null, account, covered, respond: doing.respond })
  const asked = ask.p?.marketId === marketId ? ask.p : null
  /** What it asks about other markets. */
  const elsewhere = h.proposals.filter(p => p.marketId !== marketId && p.expiresAt > clock)
  const refused = ask.failed?.p.marketId === marketId ? ask.failed : null
  const money = h.example ? 'Example money' : trying ? 'Practice money' : 'Real USDC'
  const fee = trying ? TAKER_FEE : feeRate(real)
  /** An order can wait at a price of yours: on the exchange, with your money. A practice day has no exchange, and an example nobody's money. */
  const canWait = !trying && !h.example
  const freed = canWait ? freedBy(real.atPrice, heardOf) : 0
  const own: Purse = useMemo(
    () => (real.account && v.funded ? { equity: real.account.equity, free: real.account.available + freed, fee, mine: real.mine.now } : { equity: 0, free: Infinity, fee, mine: null }),
    [real.account, real.mine.now, v.funded, fee, freed],
  )
  const purse = trying ? day.purse : own
  const start = trying ? START_PRACTICE : START
  const maxLev = trying ? day.maxLev : Math.max(1, Math.min(real.mine.now.maxLeverage, market?.maxLeverage ?? 1))
  const yours = v.me?.you.closed ?? NONE
  /** Your money can be here before your trades are. Until they've been read, nothing is said about how many there are. */
  const unread = !h.example && (!v.known || (connected && !v.preview && !v.me))
  /** What there is to say about you comes in two answers, your account and your trades. Between the one and the other nothing is said. */
  const between = connected && !v.preview && !h.example && (waiting || !v.me)
  const tired = useLate(between)
  /** Nobody who has traded is told what long means, also not on a practice day because their account is empty. */
  const newcomer = !h.example && !unread && !yours.length && !all.length && (trying ? day.fresh : !waiting)

  const { ring: wound } = useRing()
  // A trade that has just closed: yours, the practice day's, or the example's.
  const [shut, setShut] = useState(false)
  const ex = useExampleClose({ on: h.demo === 'closed' && !shut && market != null, marketId, symbol, feeRate: fee, funding: v.prices?.[marketId]?.funding ?? null })
  const closed = ex?.closed ?? (!h.example && !day.on && v.closed?.marketId === marketId ? v.closed : null)
  const lesson = ex?.lesson ?? (closed && v.lessonOf(closed))
  const over: Done | null = useMemo(() => (closed ? doneOf(closed, lesson, fee) : day.on && day.closed ? doneIn(day.closed) : null), [closed, lesson, fee, day.on, day.closed])

  // ---- the chart ----
  const [tf, setTf] = useSize(mine ?? (over ? null : its), day.on ? day.clock : Date.now(), over, waiting)
  useLive(marketId, tf)
  const candles = useAllCandles(marketId, tf)
  const { cut, run } = day
  const shownCandles = useMemo(() => (day.on ? cut(candles.candles, tf) : candles.candles), [day.on, day.clock, cut, candles.candles, tf])
  const h1 = useCandles(marketId, '1h', 30_000, true).data
  const m15 = useCandles(marketId, '15m', 30_000, true).data
  const [now, setNow] = useState(true)
  // The candles you asked for aren't there yet: the chart keeps the ones before, and the foot says why.
  const slow = useLasting(candles.candles == null)
  const silent = useLasting(candles.silent, 1_500)
  const [drawn, setDrawn] = useState<string | null>(null)
  if (candles.candles && drawn !== marketId) setDrawn(marketId)
  const levelsOn = useLevelsShown()
  const keptList = useListKept()
  const wide = useWide()
  const shutList = useCallback(() => setList(false), [])
  const keepList = () => {
    setList(false)
    setListKept(true)
  }
  const pick = useCallback((id: string) => id !== marketId && doing.pick(id), [marketId, doing.pick]) // eslint-disable-line react-hooks/exhaustive-deps
  const strategy = h.learned?.strategy ?? null
  // Drawn like yours: as wide as your zones, when zones are how you analyse.
  const half = h.example ? null : zoneHalfOf(v.me?.agent.style)
  // The levels it reads there: where price has turned on the hourly chart. (On a tick they stay where they are.)
  const levels1h = useMemo(() => agentRead(h1, v.price), [h1, v.price == null, marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const sees = day.on ? day.read : levels1h
  const levels = useMemo(() => [sees?.support, sees?.resistance].filter(l => l != null).map(l => ({ price: l.price, at: l.at, role: l.role, touches: l.touches, half: half ?? undefined })), [sees, half])
  /** On a breakout it trades by the high and the low of its own hours: then those are the lines you see. */
  const goesHere = strategy != null && (!strategy.only || strategy.markets.some(x => x.id === marketId))
  const hours = !day.on && goesHere && strategy.entry === 'breakout' ? (strategy.rangeH ?? RANGE_H) : null
  const edges = useMemo(() => {
    const e = hours && m15 ? edgesOf(m15, hours) : null
    if (!e) return NONE
    return [
      ...(strategy!.sides.includes('long') ? [{ price: e.hi, at: [e.hiAt], role: 'resistance' as const, name: `Its ${hours}-hour high` }] : []),
      ...(strategy!.sides.includes('short') ? [{ price: e.lo, at: [e.loAt], role: 'support' as const, name: `Its ${hours}-hour low` }] : []),
    ]
  }, [marketId, hours, strategy, m15?.length, m15?.[m15.length - 2]?.ts]) // eslint-disable-line react-hooks/exhaustive-deps
  const at = useRef<At | null>(null)
  useEffect(() => stage.follow(a => void (at.current = a)), [])

  // ---- what you draw ----
  /** The moment the chart stands at, by the minute, in seconds: a line of yours is somewhere else every hour. */
  const minute = Math.floor((day.on ? day.clock : Date.now()) / 60_000) * 60
  const tol = useMemo(() => (h1 ? touchTol(h1) : 0.006), [h1])
  const seenHours = useMemo(() => (h1 && (day.on ? cut(h1, '1h') : h1)) ?? NONE, [h1, day.on, Math.floor(day.clock / 3_600_000), cut]) // eslint-disable-line react-hooks/exhaustive-deps
  const alerts = useAlerts(symbol, !h.example, price, tell)
  /** What a notice brought you here for: a line of yours by its price, or an indicator's signal. */
  const named = useNamed()
  const [asking, setAsking] = useState(false)
  const marking = useMarking({ symbol, alerts, want: named.line, onBrought: named.seen, whose: h.example ? 'screen' : connected ? 'account' : 'browser', price, its: useMemo(() => levels.map(l => l.price), [levels]), hourly: seenHours, tol, now: minute, made: h.example ? null : ([...(h.learned?.best ?? []), ...(h.learned?.mistakes ?? [])].find(f => f.key === 'own-levels')?.impact ?? null) })
  /** Every price that can hold a stop or a target: the ones it sees, and the ones you drew. */
  const holds = useMemo(() => [...levels.map(l => l.price), ...markPrices(marking.all, minute)], [levels, marking.all, minute])

  // ---- your order, and your trade once it's open ----
  const { setClosed } = v
  const takeBack = useRef<(d: DraftOf, was: string) => boolean>(() => false)
  const atPrice = useWaiting({ list: canWait ? real.atPrice : NONE, symbol, whose, open: mine != null || over != null, closed: yours, askedAt: askedAt ?? 0, covered, cancel: doing.cancelAt, onChange: (d, was) => takeBack.current(d, was) })
  const resting = atPrice.it
  const order = useOrder({ market, whose, price, maxLev, purse, levels: holds, start, mine, waiting: resting != null, account, covered, place: doing.place, placeAt: doing.placeAt, onOpen: useCallback(() => setClosed(null), [setClosed]) })
  takeBack.current = order.take
  const { hand, draft } = order
  const lines = useLines({ mine, open: everything, price, tick: market?.tick ?? null, equity: purse.equity, limits: purse.mine, fee, move: doing.move, covered })
  const closing = useClose(mine ?? its, doing.close, { open: everything, covered })
  // You pressed Close and went on to another market: what it made is said in passing. (One that closed by itself is news.)
  const gone = !h.example && v.closed?.how === 'you' && v.closed.marketId !== marketId ? v.lessonOf(v.closed) : null
  useEffect(() => {
    if (!gone) return
    inPassing(`Your ${gone.symbol} ${gone.side} closed, ${usd(gone.pnl ?? 0, { sign: true })}`)
    setClosed(null)
  }, [gone?.id, setClosed]) // eslint-disable-line react-hooks/exhaustive-deps
  const held = useHolding(hand)
  const old = useOld(connected && !v.preview && !trying ? readAt : 0)
  const [tapped, setTapped] = useState<Part | null>(null)

  /** What stands in the column. Your own order comes before what your agent asks; an open trade before everything. */
  const what = mine ? 'mine' : order.failed ? 'failed' : draft ? 'draft' : resting ? (atPrice.lands ? 'lands' : 'waits') : over ? 'over' : its ? 'its' : refused ? 'refused' : asked ? 'asked' : 'rest'
  /** No order in your hand: you can draw, and look at more, also while a trade is open. Whatever comes up puts it away. */
  const free = what === 'rest' || what === 'mine' || what === 'waits' || what === 'lands' || what === 'its' || what === 'asked'
  const drawing = free && marking.tool != null
  useDrawKeys(marking, { on: !covered, free })
  const { pick: pickTool } = marking
  /** The column holds your indicators, and which of them you're at, or the list of everything that tells you. */
  const [study, setStudy] = useState<{ on: 'indicators' | 'alerts' | null; kind: StudyKind | null }>({ on: null, kind: null })
  const studying = free && !drawing && study.on === 'indicators'
  const listing = free && !drawing && study.on === 'alerts'
  const toStudy = useCallback((on: boolean | 'alerts', kind: StudyKind | null = null) => {
    if (on) pickTool(null)
    setStudy({ on: on === true ? 'indicators' : on || null, kind })
  }, [pickTool])
  const putAway = useCallback(() => toStudy(false), [toStudy])
  useEffect(() => {
    if (free) return
    pickTool(null)
    putAway()
  }, [free, pickTool, putAway])
  const studies = useStudies()
  const atOne = studies.some(s => s.kind === study.kind)
  /** The one you're at with the others on the chart, as a setup your agent can trade. In an example there's nobody's agent to give it to. */
  const handed = studying && !h.demo ? setupFrom(studies, study.kind, tf, symbol) : null
  /** That one alone, which is what you can be told of. */
  const rings = handed && setupFrom(studies, study.kind, tf, symbol, true)
  /** What it could trade while you're at none of them. */
  const offers = useMemo(() => (h.demo ? null : offered(studies, tf, symbol)), [h.demo, studies, tf, symbol])
  /** On its signal you can be told: your phone says so every time, and the trade stays yours. */
  const awaited = rings && !h.example ? (alerts.all.setups.find((a): a is SetupOn => a.key === rings) ?? null) : null
  // A notice brought you here: its indicator is on the chart as it was asked for, on its candles, and you're at it.
  const { study: signal, seen: noticed } = named
  const s = useMemo(() => (h.demo ? null : signalBy(signal)), [signal, h.demo])
  useEffect(() => {
    if (!s || !free || s.on !== symbol) return
    setTf(s.tf)
    setStudies(l => asIn(l, s))
    toStudy(true, s.kind)
    noticed()
  }, [s, free, symbol, setTf, toStudy, noticed])

  // The same for a strategy you typed: the market it came up on, at its candles, and what came up beside the ring.
  const [rung, setRung] = useState<TypedKey | null>(null)
  const typedHere = typedKey(named.typed)
  useEffect(() => {
    if (!typedHere || !free) return
    setTf(typedTf(typedHere))
    setRung(typedHere)
    noticed()
  }, [typedHere, free, setTf, noticed])
  const cameUp = rung && !h.example ? onWords(alerts.all, rung) : null

  // ---- the last thirty days, drawn into your trade ----
  /** While you set an order up, and while your hand is on a line of the trade you have. */
  const weighing = !day.on && price != null && drawn === marketId && (what === 'draft' ? !order.going : what === 'mine' && held != null)
  const pastDays = usePastDays(marketId, weighing)
  const fan = useMemo(() => (pastDays ? new Fan(marketId, pastDays, () => stage.at) : null), [marketId, pastDays])
  /** The trade they're drawn for, as it stands. A hand is ahead of the page. */
  const inHand = () => {
    const t = hand.get() ?? (mine ? null : draft)
    if (!t || !price) return null
    const at = mine ? null : (t.at ?? null)
    // Where leverage closes it out goes along with the price it counts from.
    const liq = mine ? mine.liq : order.order && at != null && order.order.at != null ? carried(order.order.liq, order.order.at, at) : order.order?.liq
    return { side: t.side, price, entry: at, stop: t.stop, target: t.target, liq: liq ?? null }
  }
  useLayoutEffect(() => {
    if (fan) fan.asks = inHand
  })
  const weighed = weighing && fan ? inHand() : null

  // Long or Short, from a button or from the address: it waits for the price and for your account, a moment at most.
  const [want, setWant] = useState<Side | null>(null)
  useEffect(() => {
    const read = () => {
      const s = window.location.hash === '#long' ? 'long' : window.location.hash === '#short' ? 'short' : null
      if (!s) return
      setWant(s)
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const ready = price != null && market != null && v.known && (trying ? day.ready : !waiting || late)
  const { begin, bring, drop } = order
  useEffect(() => {
    if (!want || !ready) return
    setWant(null)
    if (what === 'rest' || what === 'asked' || what === 'over') begin(want)
  }, [want, ready, what, begin])

  const onNext = (n: Next) => (n === 'connect' ? v.connect() : n === 'add' ? column.show('deposit') : n === 'approve' ? column.show('approve') : n === 'limits' ? column.show('limits') : setList(true))

  // ---- the words by the ring ----
  const m = market && draft && order.order && price ? { side: draft.side, lev: draft.lev, margin: draft.amount, size: order.order.size, price: order.order.entry, stop: order.order.stop, stopUsd: order.order.loses, target: order.order.target, fee: order.order.fees / 2, liq: order.order.liq, symbol } : null
  const remember = useRemember({ on: what === 'draft' && connected && !h.example && !trying, marketId, draft: m, levels, closed: yours, rules: h.rules, fmt: p => px(p).replace('$', '') })
  // Conditions of your own read further back than the chart does: the server says how they stand.
  /** With nothing in your hand it says what it waits for here. Conditions of your own are only looked up where it goes. */
  const watching = what === 'rest' && goesHere && connected && !trying && !h.example && (!strategy.own || strategy.markets.some(x => x.id === marketId))
  const stands = useOwnNow(!day.on && (what === 'draft' || watching) && strategy?.own && !h.example ? marketId : null)
  const read = useMemo(() => {
    if ((what === 'draft' || watching) && strategy?.own && !stands) return null
    if (day.on || !((what === 'draft' && strategy) || watching || what === 'asked') || !price || !m15 || !h1 || m15.length < 20 || h1.length < 20) return null
    try {
      return { ...readCandles(m15.slice(-200), h1.slice(-200), price, 15, yoursNow(marking.all, price, minute), half), ...(stands ? { own: stands } : {}) }
    } catch {
      return null
    }
  }, [what, watching, strategy, price, m15, h1, marking.all, half, day.on, minute, stands])
  const waits = useMemo(() => (watching && read ? (waitHere(strategy!, read, symbol)?.here ?? null) : null), [watching, strategy, read, symbol])
  const unsaid = useLate(watching && !read)
  const last = remember.history[remember.history.length - 1]?.t.pnl ?? null
  const practice = (v.me?.agent.open ?? NONE).find(p => p.market_id === marketId && !h.example && !trying) ?? null
  const makes = practice && price ? makesAt({ side: practice.side, entry: practice.entry, amount: (practice.margin * practice.leverage) / practice.entry }, price, fee) : null
  const line =
    draft && what === 'draft'
      ? aboutOrder({ side: draft.side, symbol, check: remember.check, lastLoss: last != null && last < 0 ? -last : null, strategy, read, practice: practice && makes != null ? { side: practice.side, pnl: makes } : null, address: id => `/agent/trades/y${id}` })
      : mine
        ? aboutOpen(makes != null ? { pnl: makes, real: false } : null)
        : its
          ? aboutIts({ side: its.side, symbol, entry: its.entry, ago: its.openedAt ? agoWords(its.openedAt, clock) : null, why: real.orders.find(r => r.who === 'agent' && r.symbol === symbol && r.kind !== 'close' && !r.error && !h.example)?.why ?? null, asks: elsewhere[0] })
          : asked
            ? aboutAsk(asked, clock, { said: ask.said, going: ask.going != null, others: elsewhere.map(p => p.symbol), rules: h.rules })
            : elsewhere.length
              ? aboutElsewhere(elsewhere[0], clock, elsewhere.slice(1).map(p => p.symbol))
              : aboutCame(cameUp, symbol, clock) ??
                aboutNow({ ready: h.ready, readiness: h.readiness, news, said: ask.said, stranger: trying || (v.known && !connected && !h.example), wait: !h.example && (!v.known || (between && !tired)), unread, reading: past.first && !h.example, ended: real.today.stopped && !h.example, empty: base.is === 'add' && !h.example, practice: practice && makes != null ? { side: practice.side, symbol, pnl: makes } : null, waits, soon: watching && !read && !unsaid, offers: offers && `/agent?setup=${onlyIts(offers, true)}`, address: t => `/agent/trades/${t.by === 'you' ? 'y' : 'r'}${t.id}` })

  // ---- what's on the chart ----
  const tick = market?.tick || undefined
  const shown: OnChart | null = mine
    ? { kind: 'open', by: 'you', real: true, id: keyOf(mine), side: mine.side, entry: mine.entry, stop: lines.trade?.stop ?? null, target: lines.trade?.target ?? null, liq: mine.liq, openedAt: mine.openedAt ? mine.openedAt * 1000 : undefined, moves: drawing ? NONE : lines.moves, moving: lines.moving, tick, bounds: lines.bounds ? { stop: lines.bounds.stop, target: lines.bounds.target } : undefined }
    : draft && order.order && price && what === 'draft'
      ? {
          ...(order.order.at == null ? { kind: 'draft', entry: price } : { kind: 'order', entry: order.order.at }),
          by: 'you',
          id: 'draft',
          side: draft.side,
          stop: draft.stop,
          target: draft.target,
          liq: order.order.liq,
          moves: order.going ? [] : LINES.filter(k => (k === 'entry' ? order.order!.at != null : k === 'stop' || draft.target != null)),
          tick,
          bounds: { ...reach(draft.side, order.order.entry, order.order.liq), entry: waitReach(draft.side, price) },
        }
      : resting && (what === 'waits' || what === 'lands')
        ? { kind: 'order', by: 'you', id: `at${resting.id}`, side: resting.side, entry: resting.price, stop: resting.stop, target: resting.target, moves: [] }
      : its
        ? { kind: 'open', by: 'agent', real: true, id: keyOf(its), side: its.side, entry: its.entry, stop: its.stop, target: its.target, liq: its.liq, openedAt: its.openedAt ? its.openedAt * 1000 : undefined, moves: [] }
        : asked && price && what === 'asked'
          ? { kind: 'draft', by: 'agent', id: `ask${asked.id}`, side: asked.side, entry: price, stop: asked.stop, target: asked.target, moves: [] }
          : null
  const others: OnChart[] = practice && (mine || what === 'rest' || what === 'draft' || what === 'waits' || what === 'lands') ? [{ kind: 'open', by: 'agent', id: `p${practice.id}`, side: practice.side, entry: practice.entry, stop: null, target: null, openedAt: practice.opened_at * 1000 }] : []

  /** Its practice trade, as an order of yours: the same stop and target, your own amount. The button is still yours to press. */
  const take = practice && strategy && line.made != null && what === 'rest' && ready && gate.is !== 'shut' && price && takeable(practice, price) ? () => bring({ side: practice.side, stop: practice.stop!, target: practice.target ?? undefined }) : null

  /** How many of the last days would have ended at this line: beside it, and read out with it. */
  const counted = (part: Part) => {
    const c = weighing ? fan?.counts : null
    if (!c) return { more: null, aloud: '' }
    // On a very low chart a second row of words would stand on the page's own.
    const { y0, y1 } = stage.at.chart
    return { more: (room: number) => (y1 - y0 < 110 ? '' : `${c[part]} of ${room < 124 ? '' : 'the last '}${c.n} days`), aloud: part === 'entry' ? `, the price came there on ${c.entry} of the last ${c.n} days` : `, ${c[part]} of the last ${c.n} days would have ended there` }
  }
  const say = (k: Handle): Said => {
    const p = px(k.price)
    if (k.key === 'dot') return { name: pull ? 'Your next trade. Down for long, up for short' : `${symbol} now`, value: p }
    if (k.mark) return { name: `Your ${k.mark.kind === 'trend' ? 'line' : k.mark.kind === 'fib' ? 'Fib' : k.mark.kind}`, value: p, words: k.held ? p : undefined }
    const t = k.trade
    if (!t) return { name: k.key, value: p }
    const { more, aloud } = counted(k.key === 'target' || k.key === 'entry' ? k.key : 'stop')
    if (mine) {
      const sums = { side: mine.side, entry: mine.entry, amount: mine.real.amount }
      if (k.key === 'target') return { name: 'Target', value: `${p}, makes ${usd(makesAt(sums, k.price, fee))}${aloud}`, words: `Make ${usd(makesAt(sums, k.price, fee))}`, good: true, more }
      const s = atStop(sums, k.price, fee, trying)
      if ('keeps' in s) return { name: 'Stop', value: `${p}, keeps ${usd(s.keeps)}${aloud}`, words: `Keep ${usd(s.keeps)}`, good: true, more }
      const far = lines.bounds?.limited ? lines.bounds.stop[mine.side === 'long' ? 0 : 1] : null
      const limit = k.held && far != null && Math.abs(k.price - far) < Math.max(far * 1e-4, (tick ?? 0) * 1.01)
      return { name: 'Stop', value: `${p}, loses ${usd(s.loses)}${aloud}`, words: `Lose ${usd(s.loses)}${limit ? ', your limit a trade' : ''}`, more }
    }
    // The line in your hand is where it is at this moment; the other one is where the order has it.
    if (k.key === 'entry') return { name: 'Where it opens', value: `${p}${aloud}`, words: 'Opens here', more }
    // One that's moved whole counts from where it is now, with all three of its lines.
    const q = hand.get()
    const at = q?.what === 'entry' ? q : { at: t.kind === 'order' ? t.entry : null, stop: t.stop, target: t.target, [k.key]: k.price }
    const o = at.stop == null ? null : order.at({ side: t.side, at: at.at, stop: at.stop, target: at.target })?.order
    if (!o) return { name: k.key === 'stop' ? 'Stop' : 'Target', value: p }
    if (k.key === 'stop') return { name: 'Stop', value: `${p}, loses ${usd(o.loses)}${aloud}`, words: `Lose ${usd(o.loses)}`, more }
    return { name: 'Target', value: `${p}, makes ${usd(o.makes ?? 0)}${aloud}`, words: `Make ${usd(o.makes ?? 0)}`, good: true, more }
  }

  const { put, forgive } = lines
  /** What a hand took its line from: your order, or your trade. */
  const grip = useRef<string | null>(null)
  const on = (e: ChartEvent) => {
    if (e.what === 'drawn') return month.heard(e)
    if (e.what === 'study') return void (free && toStudy(true, studies.find(s => s.id === e.id)?.kind ?? null))
    if (marking.onChart(e)) return
    if (e.what === 'line') {
      const of = mine ? keyOf(mine) : 'order'
      // A key says no start.
      if (e.phase === 'start' || grip.current == null) grip.current = of
      const from = grip.current
      if (e.phase === 'end' || e.phase === 'cancel') grip.current = null
      // Your order became a trade under your hand, or the trade closed: what was meant for the one never moves the other.
      if (from !== of) return hand.set(null)
    }
    if (order.onChart(e)) {
      if (e.what === 'pull' && e.side && !pulled) setPulled(true)
      return void setTapped(null)
    }
    if (e.what === 'line' && mine && e.part !== 'entry') {
      const both = { stop: lines.trade?.stop ?? null, target: lines.trade?.target ?? null, [e.part]: e.price }
      hand.set(e.phase === 'end' || e.phase === 'cancel' ? null : { what: e.part, side: mine.side, ...both })
      if (e.phase === 'start') forgive()
      if (e.phase === 'end') void put(e.part, e.price)
    } else if (e.what === 'read') document.querySelector('.nv')?.classList.toggle('reads', e.candle != null)
    else if (e.what === 'now') setNow(e.here)
    else if (e.what === 'older') candles.ask(e.from, e.to)
    else if (e.what === 'tap') setTapped(was => (was === e.part ? null : e.part))
  }

  const pull = price != null && drawn === marketId && market?.kind === 'perp' && gate.is !== 'shut' && (!trying || (day.ready && !day.out)) && !mine && !resting && !its && !order.going && !order.failed && !h.example && !drawing
  // Until you've pulled the dot once it shows what it does: it dips and springs back, three times, and then it's quiet.
  const pulled = usePulled()
  const shows = pull && what === 'rest' && !pulled && !list && !column.at
  const dips = useRef(3)
  useEffect(() => {
    if (!shows || !dips.current) return
    const t = setTimeout(() => {
      stage.nudge(dips.current)
      dips.current = 0
    }, 1400)
    return () => {
      clearTimeout(t)
      stage.nudge(0)
    }
  }, [shows])
  const lev = draft?.lev ?? Math.min(start.lev, maxLev)
  // Someone whose agent has nothing to go by yet has a ring too: their practice trades of today. It stays as they connect.
  // Without a wallet that's the only one, empty until they've made one: the shared ring is the example's then.
  const left = what === 'over' ? over : null
  const then = left && trying ? thenOf(base.is, v.funded) : null
  const month = useMonth({ of: then ? left!.key : null, past: day.past, market: marketId })
  const stood = useThen(left?.key ?? null, holds)
  const moment = day.on ? day.clock : Date.now()
  const isNew = useMemo(() => left != null && justEnded(left, moment, FRAME_MS[tf]), [left?.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const { ring, tie } = useWound((v.known && !connected && !h.example) || (trying && !wound?.loops.length) ? day.ring : wound, left, shownCandles, FRAME_MS[tf])
  useStage({
    market: { id: marketId, symbol },
    ...(month.scene
      ? // Then all of the last 30 days, up to now, with every trade that way would have taken.
        { ...month.scene, price: v.price }
      : left
        ? { place: 'after', tf, candles: shownCandles, price, at: day.on ? day.clock : null, trade: pastOf(left), window: windowOf(left, isNew ? moment : null, FRAME_MS[tf]) }
        : { place: 'trade', tf, candles: shownCandles, price, at: day.on ? day.clock : null, run: day.on ? run(candles.candles, tf) : undefined, trade: shown, others, thing: weighing ? fan : null, reach: weighed && weighed.target == null ? fan!.reach(weighed) : null, rows: weighing, levels: levelsOn && strategy ? (edges.length ? edges : levels) : NONE, marks: marking.marks, chosen: marking.chosen, tool: drawing ? marking.tool : null }),
    tol,
    studies: month.scene ? undefined : studies,
    quarters: m15,
    onRemove: m => typeof m.id === 'number' && void marking.remove(m.id),
    pull,
    aim: (side, stop, p) => {
      const to = aimAt(side, stop, p, liquidationPrice(p, side, lev, market?.maxLeverage ?? lev), holds)
      return tick ? onTick(side, to, tick) : to
    },
    catch: (part, p) => caught(part, (mine ?? draft)?.side ?? 'long', p, edges.length ? [...holds, ...edges.map(e => e.price)] : holds, (a, b) => (at.current ? Math.abs(at.current.y(a) - at.current.y(b)) : Infinity)),
    older: candles.older,
    empty: silent && drawn !== marketId ? `${symbol}’s candles didn’t load. Trying again.` : null,
    say,
    on,
    ring,
    tie: month.on ? null : tie,
    to: { href: line.href && !line.news && !line.market ? line.href : '/agent', words: 'Your agent' },
  })

  // A hand on the chart: on the dot, the pointer closes. On a phone the words beside the ring stand over the chart, and make
  // room for a line that's held up there, and for the numbers of a candle you read (trade.css).
  useEffect(() => () => document.querySelector('.nv')?.classList.remove('reads'), [])
  useLayoutEffect(() => {
    const root = document.querySelector('.nv')
    if (!root || !held) return
    root.classList.toggle('pulling', held === 'pull')
    const off = stage.follow(a => {
      const q = hand.get()
      const y = a.y((q?.what === 'target' ? q.target : q?.what === 'entry' ? q.at : q?.stop) ?? NaN)
      root.classList.toggle('high', y < (root.classList.contains('high') ? 204 : 190))
    })
    return () => {
      off()
      root.classList.remove('pulling', 'high')
    }
  }, [held, hand])
  // What you pressed is gone: what came in its place has the focus, for the keyboard and a screen reader. Brought here by a
  // notice you haven't pressed anything yet.
  const first = useRef(true)
  const standing = listing ? alerts.all.alerts.length + alerts.all.setups.length : 0
  useEffect(() => {
    if (first.current) return void (first.current = false)
    const a = document.activeElement
    if ((a && a !== document.body) || navigator.userActivation?.hasBeenActive === false) return
    document.querySelector<HTMLElement>('.page [data-land], .page .do > .main button')?.focus({ preventScroll: true })
  }, [what, drawing, studying, standing])
  useEffect(() => {
    if (what !== 'draft' && what !== 'failed') return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !column.at && drop()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [what, column.at, drop])
  useEffect(() => {
    if (what === 'over') seen()
  }, [what, seen])

  const open = mine ?? its
  const usual = open && price ? startAt(open.side, price, holds) : null
  /** An order at the level, zone or line you've chosen: under the price it's a long, over it a short. */
  const fromMark = canWait && price && gate.is !== 'shut' && ready && marking.one && (what === 'rest' || what === 'asked') ? atMark(edgesNow(marking.one, minute), price, holds) : null
  // ---- what there is to press by the ring ----
  /** Being told when price gets to the line you chose, or when an indicator gives its signal. Not in a day that's run again: its prices are over. */
  const bell = (b: { on: boolean; tap: () => Promise<unknown> } | null, words = 'Alert me'): Act[] => (b && !day.on ? [{ id: 'bell', words: asking ? 'One moment' : b.on ? 'Cancel alert' : words, onPress: () => asking || (setAsking(true), void b.tap().finally(() => setAsking(false))) }] : [])
  const signalled = rings && !h.example ? { on: awaited != null, tap: () => (awaited ? alerts.unhear(rings) : alerts.hear(rings)).catch(e => tell(e instanceof Error && e.message ? e.message : awaited ? 'It’s still on. Try again.' : 'That alert didn’t save. Try again.', 'error')) } : null
  const acts = (): Act[] | undefined => {
    if (listing) return undefined
    if (studying) {
      if (!studies.length) return undefined
      return atOne ? [...bell(signalled, rings ? ringWords(rings) : undefined), { words: 'Remove', onPress: () => (setStudies(l => without(l, study.kind!)), toStudy(true)) }] : [{ words: 'Remove all', onPress: () => (setStudies(() => []), toStudy(true)) }]
    }
    if (marking.one) {
      const from = fromMark ? [{ words: fromMark.side === 'long' ? 'Long from here' : 'Short from here', onPress: () => begin(fromMark.side, fromMark.lines, fromMark.at) }] : []
      return [...from, ...bell(marking.alert), { words: 'Remove', onPress: () => void marking.remove(marking.one!.id) }]
    }
    if (marking.line) return undefined
    if (line.wait) return [{ words: 'Wait', onPress: () => (h.waited(line.wait!, { kind: remember.check?.kind, market: symbol }), drop()) }]
    return take ? [{ words: 'Take it too', onPress: take }] : undefined
  }
  const beside: Line = listing ? { title: 'Your alerts', why: 'Tap one to open it', still: true, room: true } : studying ? aboutStudy(studies, study.kind, awaited ? heardWords(awaited, tf, minute) : undefined) : marking.line && !(asked && drawing && !marking.one) ? marking.line : line

  const leave = () => (ex ? setShut(true) : day.on ? day.forget() : setClosed(null))
  const coming = real.activity.find(a => a.kind === 'deposit' && a.status === 'pending')?.amount ?? null
  return (
    <>
      <Turning is={left?.key ?? ''} />
      {left ? (
        // Whatever goes wrong with what's said about a trade that's over, the next one is a press away.
        <Safe
          key="after"
          reset={left.key}
          fallback={
            <Page data-page="after">
              <Do>
                <Main>
                  <Btn onPress={leave}>Trade again</Btn>
                </Main>
              </Do>
            </Page>
          }
        >
          <Page data-page="after">
            <After key={left.key} done={left} lesson={lesson} learned={learnedFrom(left, stood)} money={money} then={then} month={month} asks={asked || elsewhere.length ? askWaits(asked ?? elsewhere[0], clock) : null} onAgain={leave} onNext={onNext} />
          </Page>
        </Safe>
      ) : (
        <Page key="trade" data-page="trade">
          <Head symbol={symbol} price={price} change={day.on ? day.change : v.change} when={day.when} onMarket={() => onNext('markets')} />
          {/* A part that fails goes by itself: it never stands between you and your trade. */}
          <Safe reset={`${marketId} ${what}`}>
            <Its line={beside} acts={acts()} onSeen={seen} />
          </Safe>
          <Foot tf={tf} onTf={setTf} wait={silent ? (drawn === marketId ? 'Didn’t load. Trying again' : null) : slow ? 'Loading' : null} now={now ? null : () => stage.fit()} tool={drawing ? marking.tool : null} onTool={marking.pick} studying={studying} onStudy={() => toStudy(!studying)} told={listing || alerts.all.alerts.length + alerts.all.setups.length > 0 ? { on: listing, onPress: () => toStudy(listing ? false : 'alerts') } : null} tools={free && !(trying && newcomer) ? { levels: strategy ? levelsOn : null, onLevels: () => setLevelsShown(!levelsOn) } : null} />
          {drawing ? (
            <Drawing marking={marking} />
          ) : studying ? (
            <Indicators kind={study.kind} setup={handed} onKind={kind => toStudy(true, kind)} onDone={putAway} />
          ) : listing ? (
            <AlertList alerts={alerts} symbol={symbol} now={minute} onDone={putAway} />
          ) : what === 'failed' ? (
            <Failed title={`Your ${draft?.side ?? 'order'} ${didnt(order.failed!)} open`} words={order.failed!} back="Back to the order" onAgain={order.again} onLeave={drop} onNext={onNext} />
          ) : open && price ? (
            <Running
              trade={{ ...open, stop: lines.trade && mine ? lines.trade.stop : open.stop, target: lines.trade && mine ? lines.trade.target : open.target }}
              money={money}
              prices={trying ? `${day.prices}, sped up` : null}
              example={h.example}
              can={v.approved}
              price={price}
              fee={fee}
              closing={closing}
              say={lines.no}
              held={held != null}
              old={old}
              gap={mine ? order.gap : null}
              rest={mine && resting ? besideWords(resting, mine.side) : null}
              stopAt={lines.can && usual && lines.bounds ? Math.min(lines.bounds.stop[1], Math.max(lines.bounds.stop[0], usual.stop)) : null}
              targetAt={lines.can && usual ? (usual.target ?? price + 2 * (price - usual.stop)) : null}
              onLine={(part, to) => void put(part, to)}
              onNext={onNext}
            />
          ) : what === 'draft' && price ? (
            <Draft
              order={order}
              symbol={symbol}
              money={money}
              waits={canWait}
              gate={gate}
              newcomer={newcomer}
              maxLev={maxLev}
              price={price}
              past={weighed && fan!.count(weighed)}
              funding={v.prices?.[marketId]?.funding ?? market?.funding ?? null}
              levels={holds}
              tapped={tapped}
              onAdd={() => draft && order.change({ target: order.linesFor(draft.side, draft.lev, draft.at).target ?? (draft.at ?? price) + 2 * ((draft.at ?? price) - draft.stop) })}
              onTap={setTapped}
              onNext={onNext}
            />
          ) : what === 'waits' || what === 'lands' ? (
            // Each has buttons of its own: one that's still at work for the last order isn't this one's.
            <Waiting key={resting!.id} order={resting!} waiting={atPrice} money={money} old={old} price={price} fee={fee} onNext={onNext} />
          ) : what === 'refused' ? (
            <Failed title={`Its ${refused!.p.side} ${didnt(refused!.words)} open`} words={refused!.words} back={asked ? 'Back to its question' : null} onAgain={ask.forget} onSkip={asked ? () => void ask.answer('skip') : undefined} onNext={onNext} />
          ) : what === 'asked' ? (
            <Asks ask={ask} p={asked!} fee={fee} trend={read != null && !strategy?.withTrendOnly && read.trend !== (asked!.side === 'long' ? 'up' : 'down')} money={asked!.account === 'real' || h.example ? money : 'Practice money'} />
          ) : (
            <Rest
              symbol={symbol}
              gate={gate}
              money={trying ? `Practice money, ${cash(day.balance)}, on ${within(day.prices)}` : h.example ? money : gate.is === 'connect' ? 'Real USDC, live prices' : gate.is === 'reading' ? '' : gate.is === 'add' ? 'No USDC here yet' : money}
              add={base.is !== 'add' || h.example ? null : trying ? 'Add USDC' : 'Add some'}
              newcomer={newcomer}
              example={h.example}
              hint={pull && !pulled}
              coming={coming}
              out={day.out}
              onSide={setWant}
              onNext={onNext}
              onPick={doing.pick}
              onAgain={day.again}
            />
          )}
        </Page>
      )}
      {keptList && wide && (
        <Safe>
          <Kept onPick={pick} onAway={() => setListKept(false)} />
        </Safe>
      )}
      <Safe reset={list}>
        <Markets open={list} onShut={shutList} onPick={pick} onKeep={wide && !keptList ? keepList : null} />
      </Safe>
    </>
  )
}
const NONE: never[] = []
const LINES: Part[] = ['entry', 'stop', 'target']
/** What you drew that an order can wait at, as prices now. A Fib has seven lines, and a note none. */
const edgesNow = (m: Drawn, sec: number) => (m.kind === 'level' || m.kind === 'zone' || m.kind === 'trend' ? markPrices([m], sec) : NONE)
/** The exchange took it, and it isn't there: that's not the same as never having opened. */
const didnt = (words: string) => (ONCE.has(words) ? 'isn’t' : 'didn’t')

/** The example's own open trade, in the shape of an account's. */
function exampleOf(t: { side: Side; entry: number; stop: number; target: number; margin: number; lev: number; openedAt: number }, m: { id: string; symbol: string; maxLeverage: number }): Pos {
  const { side, entry, stop, target, margin, lev, openedAt } = t
  const liquidation = liquidationPrice(entry, side, lev, m.maxLeverage)
  const amount = (margin * lev) / entry
  return { key: 'example', by: 'agent', marketId: m.id, symbol: m.symbol, side, lev, margin, entry, liq: liquidation, stop, target, openedAt, real: { symbol: m.symbol, side, amount, entry, mark: entry, liquidation, upnl: 0, marginUsd: margin, leverage: lev, stop, target, who: 'agent', openedAt } }
}
