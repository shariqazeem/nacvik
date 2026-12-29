'use client'

import { useMemo } from 'react'
import { useResult } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import type { Pos } from '@/components/venue/store'
import type { PassTrade } from '@/lib/agent/inherit'
import { awaiting } from '@/lib/agent/judge'
import { EARN_TRADES } from '@/lib/agent/pairrecord'
import { lineTo } from '@/lib/agent/path'
import { failed } from '@/lib/client/failed'
import type { Me } from '@/lib/client/hooks'
import { usd } from '@/lib/client/format'
import { useLessons } from '@/lib/client/pass'
import type { RealAtPrice, RealOrder } from '@/lib/client/real'
import type { PositionView } from '@/lib/views'
import { useMine, type Mine } from '../agent/mine'
import type { By } from './Strand'
import { viewOf } from './view'
import { BECAUSE, sentence } from './words'

/**
 * Every trade there is, in one shape: yours, its practice, and its real ones, newest first, each with its strand; and
 * where somebody passed their agent to you, theirs. The ids say whose: y12 is yours, p34 its practice, r56 its real one,
 * t78 theirs (their numbers overlap).
 */

export type Trade = {
  id: string
  by: By
  symbol: string
  marketId: string
  side: 'long' | 'short'
  /** Unix seconds. */
  at: number
  closedAt: number | null
  /** What it made after fees; while it's open, what it would leave if it closed now, both fees in. */
  pnl: number
  reason: PositionView['reason']
  /** Its result over time in units of what it risked, 0 where it opened. */
  path: number[]
  open: boolean
  /** Its newest practice trade, until you've said whether you'd have taken it: its result waits for your answer. */
  asks: boolean
  /** The whole record, for playing it back. None for one that's open on the exchange. */
  view: PositionView | null
  /** Its strand in the ring, where that goes by another name. */
  loop?: string
}
export type Sum = { n: number; won: number; lost: number; pnl: number; win: number; loss: number }
export type Pair = Sum & { symbol: string; note: string | null }

/** The most of each kind the account sends. */
const MOST = 100
const cents = (x: number) => Math.round(x * 100) / 100

/** Won or lost. One that still waits for your answer says neither. */
export const hasWon = (t: Trade) => !t.asks && t.pnl > 0
export const hasLost = (t: Trade) => !t.asks && t.pnl <= 0

/**
 * What they came to. Every closed one counts, its newest too while it waits for your answer: the climb and the odds on the
 * agent's page have it in them, so the count, won and lost say the same there. Only in the list, where that one stands and
 * asks, it's neither won nor lost yet (`asking`).
 */
export function sumOf(ts: Trade[], asking = false): Sum {
  const won = ts.filter(t => t.pnl > 0 && !(asking && t.asks))
  const lost = ts.filter(t => t.pnl <= 0 && !(asking && t.asks))
  const add = (l: Trade[]) => l.reduce((s, t) => s + t.pnl, 0)
  return { n: ts.length, won: won.length, lost: lost.length, pnl: cents(add(ts)), win: won.length ? cents(add(won) / won.length) : 0, loss: lost.length ? cents(-add(lost) / lost.length) : 0 }
}

/** Only some of them: `won`, `lost`, or a pair. */
export const only = (ts: Trade[], what: string | null) => (what === 'won' ? ts.filter(hasWon) : what === 'lost' ? ts.filter(hasLost) : what ? ts.filter(t => t.symbol === what) : ts)

const LETTER: Record<By, string> = { you: 'y', practice: 'p', real: 'r', giver: 't' }
/** Its number in the address: y12, p34, r56, t78. */
export const idOf = (by: By, id: number) => `${LETTER[by]}${id}`
/** Whose it is, as its address says it. */
export const byOf = (id: string): By => (Object.keys(LETTER) as By[]).find(by => id.startsWith(LETTER[by])) ?? 'practice'

const closedOf = (by: By, list: PositionView[], paths: Record<string, number[]> | undefined): Trade[] =>
  list
    .filter(p => p.closed_at != null && p.exit != null)
    .map(p => ({
      id: idOf(by, p.id),
      by,
      symbol: p.symbol,
      marketId: p.market_id,
      side: p.side,
      at: p.opened_at,
      closedAt: p.closed_at,
      pnl: cents(p.pnl ?? 0),
      reason: p.reason,
      path: paths?.[p.id] ?? lineTo({ side: p.side, entry: p.entry, exit: p.exit!, stop: p.stop }),
      open: false,
      asks: false,
      view: p,
    }))
    .sort((a, b) => b.closedAt! - a.closedAt! || b.at - a.at)

/** One that's open: a straight line to where the price is now. */
export const now = (side: 'long' | 'short', entry: number, stop: number | null, mark: number | null) => (mark == null ? [0, 0] : lineTo({ side, entry, exit: mark, stop }))

/** Why they went in: what they said, and what stood on the chart. */
const saidOf = (t: PassTrade) =>
  sentence([
    ...(t.because ? [BECAUSE[t.because]] : []),
    ...(t.atLevel && t.because !== 'level' ? ['at a level'] : []),
    ...(t.withTrend == null || (t.withTrend && t.because === 'trend') ? [] : [`${t.withTrend ? 'with' : 'against'} the 1-hour trend`]),
    ...(t.chased && t.because !== 'pump' ? ['after a run'] : []),
  ])

/** Whoever passed their agent to you: their closed trades, the ones that came with it and the ones they've closed since. */
export type Given = {
  name: string
  state: Mine['state']
  /** Newest first. */
  trades: Trade[]
  /** They made more before these. */
  cut: boolean
  /** They share the ones they close from now on. */
  follows: boolean
  /** When you took it, Unix seconds. */
  since: number
}

/** Null where nobody passed you one. `mine`: your agent, where the page has read it already. */
export function useGiven(mine: Mine): Given | null {
  const from = mine.example ? null : (mine.me?.agent.learned?.inherited ?? null)
  const q = useLessons(from != null)
  const d = q.data
  const trades = useMemo(() => {
    const ids = new Set<string>()
    return [...(d?.later ?? []), ...(d?.lessons ?? [])]
      .sort((a, b) => b.closed_at - a.closed_at || b.opened_at - a.opened_at)
      .map((t): Trade => {
        // When it went in is its number, so its address holds however many come after.
        let id = idOf('giver', t.opened_at)
        while (ids.has(id)) id += '-2'
        ids.add(id)
        const told = { who: 'you' as const, symbol: t.symbol, side: t.side, entry: t.entry, exit: t.exit, stop: t.stop, target: t.target, at: t.opened_at, closedAt: t.closed_at, pnl: t.pnl, reason: t.reason as Trade['reason'], why: saidOf(t) }
        // Older links carry no sizes, and without them there's nothing to change in it.
        const view = t.margin && t.leverage ? viewOf({ ...told, margin: t.margin, leverage: t.leverage }) : null
        return { id, by: 'giver', symbol: t.symbol, marketId: `pac-${t.symbol}`, side: t.side, at: t.opened_at, closedAt: t.closed_at, pnl: cents(t.pnl), reason: told.reason, path: t.path ?? lineTo(t), open: false, asks: false, view }
      })
  }, [d])
  return from && { name: from.name, state: d ? 'here' : failed(q) ? 'failed' : 'loading', trades, cut: d != null && from.trades > d.lessons.length, follows: d?.follows ?? false, since: from.since }
}

export type Trades = Pick<Mine, 'state' | 'example' | 'name' | 'its'> & {
  /** Somebody else's agent, to look at and not to change. `you` is then its trader. */
  theirs: boolean
  /** A practice day's, kept in this browser (./day.ts): to play back, with no list of their own. */
  day?: boolean
  /** Where its pages are: /agent, or /r/sol-trend. */
  base: string
  you: Trade[]
  practice: Trade[]
  real: Trade[]
  /** Those of whoever passed their agent to you, and who that was. */
  giver: Trade[]
  given: Given | null
  /** Its practice before the rules it has now, whether that was all the basics it starts with, and whether there was more. */
  before: Trade[]
  basics: boolean
  cut: boolean
  open: Record<By, Trade[]>
  /** Whether there are older ones the account didn't send. */
  more: Record<By, boolean>
  /** Its record on each pair it chose to practise on, not the ones its rules came from. */
  pairs: Me['agent']['pairs']
  /** Whether your money can go to a pair it practises on, and why. */
  pairLine: (symbol: string) => string | null
  /** Your orders that wait at a price, newest first. Nobody else's page has any. */
  waits?: RealAtPrice[]
  /** Your orders that didn't simply go through, newest first. */
  not: RealOrder[]
  /** The rules it has from your trades, if it has any yet. */
  rules: NonNullable<Me['agent']['learned']>['strategy']
}

export function useTrades(): Trades {
  const { v, agentPos } = useHx()
  const mine = useMine()
  const { me, paths: p, example } = mine
  const given = useGiven(mine)

  const closed = useMemo(() => {
    if (!me) return null
    const steps = p?.climb ? new Set(p.climb.steps.map(s => s.id)) : null
    const basics = (t: Trade) => Boolean(t.view?.context?.basics || t.view?.context?.lessons)
    const its = closedOf('practice', me.agent.closed, p?.agent)
    const practice = its.filter(t => (steps ? steps.has(t.view!.id) : !basics(t)))
    const before = its.filter(t => !practice.includes(t))
    const last = practice[0] ?? before[0]
    if (last && !example && awaiting(last.view!)) last.asks = true
    const real = me.agent.real.closed ?? []
    const cut = its.length >= MOST
    return {
      you: closedOf('you', me.you.closed, p?.you),
      real: closedOf('real', real, p?.real),
      practice,
      before,
      basics: before.every(basics),
      cut: cut && before.length > 0,
      // The oldest ones are what's cut: with older ones than its rules in the list, all since them are here.
      more: { you: me.you.closed.length >= MOST, practice: cut && !before.length, real: real.length >= MOST },
    }
  }, [me, p, example])

  const marks = v.prices
  const positions = v.positions
  const { now: makes, result } = useResult()
  const open = useMemo(() => {
    const live = (o: Pos): Trade => {
      const m = marks?.[o.marketId]?.price ?? o.real.mark ?? null
      return { id: o.key, by: o.by === 'you' ? 'you' : 'real', symbol: o.symbol, marketId: o.marketId, side: o.side, at: o.openedAt ?? 0, closedAt: null, pnl: cents(makes(o)), reason: null, path: now(o.side, o.entry, o.stop, m), open: true, asks: false, view: null }
    }
    // An example has its own open trade, made at the price right now, and never yours beside it.
    const m = marks?.['pac-SOL']?.price ?? null
    const held = !example ? positions().map(live) : agentPos ? [{ id: 'r-open', by: 'real' as const, symbol: 'SOL', marketId: 'pac-SOL', side: agentPos.side, at: agentPos.openedAt, closedAt: null, pnl: cents(result(agentPos, m)), reason: null, path: now(agentPos.side, agentPos.entry, agentPos.stop, m), open: true, asks: false, view: null }] : []
    const its = (me?.agent.open ?? []).map((o): Trade => {
      const m = marks?.[o.market_id]?.price ?? o.mark
      return { id: idOf('practice', o.id), by: 'practice', symbol: o.symbol, marketId: o.market_id, side: o.side, at: o.opened_at, closedAt: null, pnl: cents(result({ side: o.side, entry: o.entry, margin: o.margin, lev: o.leverage }, m, o.upnl ?? 0)), reason: null, path: now(o.side, o.entry, o.stop, m), open: true, asks: false, view: o }
    })
    return { you: held.filter(t => t.by === 'you'), real: held.filter(t => t.by === 'real'), practice: its, giver: [] }
  }, [me, marks, positions, example, agentPos]) // eslint-disable-line react-hooks/exhaustive-deps

  const { orders, atPrice } = v.real
  const waits = useMemo(() => (example ? [] : atPrice.filter(o => o.endedAt == null)), [atPrice, example])
  const not = useMemo(() => (example ? [] : orders).filter(o => o.who === 'you' && o.error).sort((a, b) => b.at - a.at), [orders, example])

  const { pairs: recs, learned } = me?.agent ?? {}
  // The pairs its rules came from never rest, and are where your money goes; any other it has to earn, in practice.
  const own = useMemo(() => new Set(learned?.strategy?.markets.map(m => m.symbol)), [learned])
  const pairLine = (symbol: string) => {
    const r = recs?.find(x => x.symbol === symbol)
    const there = mine.its === 'Trading' ? '' : ' once you unlock it'
    if (r?.unpriced) return `It only practises here. Before a real order it checks the price against CoinGecko’s, and there’s none for ${symbol}.`
    if (own.has(symbol)) return `It learned from your trades here, so your money can go here${there}.`
    if (!r || !learned?.strategy) return null
    if (rests(r.until)) return `Its last ${r.recentTrades} trades here lost ${usd(-r.recent)}, so it leaves ${symbol} alone until ${day(r.until!)}.`
    if (r.earned) return `Its ${r.trades} trades here made money, so yours can go here${there}.`
    return r.trades < EARN_TRADES ? `Your money can go here after ${EARN_TRADES} trades, if they make money.` : `Its ${r.trades} trades here lost money, so yours stays out.`
  }

  return {
    state: mine.state,
    example,
    name: mine.name,
    its: mine.its,
    theirs: false,
    base: '/agent',
    you: closed?.you ?? [],
    practice: closed?.practice ?? [],
    real: closed?.real ?? [],
    giver: given?.trades ?? [],
    given,
    before: closed?.before ?? [],
    basics: closed?.basics ?? true,
    cut: closed?.cut ?? false,
    more: { ...(closed?.more ?? { you: false, practice: false, real: false }), giver: given?.cut ?? false },
    open,
    pairs: recs?.filter(r => !own.has(r.symbol)),
    pairLine,
    waits,
    not,
    rules: learned?.strategy ?? null,
  }
}

const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
/** It still leaves it alone: that day hasn't come. */
const rests = (until: number | null | undefined) => until != null && until * 1000 > Date.now()

/** Their totals by pair, the busiest first. A pair it left alone after a loss says until when. */
export function pairsOf(ts: Trade[], recs?: Trades['pairs']): Pair[] {
  const by = new Map<string, Trade[]>()
  for (const t of ts) by.set(t.symbol, [...(by.get(t.symbol) ?? []), t])
  return [...by]
    .map(([symbol, l]) => {
      const until = recs?.find(r => r.symbol === symbol)?.until
      return { symbol, ...sumOf(l, true), note: rests(until) ? `leaves it alone until ${day(until!)}` : null }
    })
    .sort((a, b) => b.n - a.n || b.pnl - a.pnl)
}
