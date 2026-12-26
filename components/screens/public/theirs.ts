import type { ClimbIn, LoopIn, RingIn } from '@/components/stage'
import { onRing } from '@/lib/agent/path'
import type { PublicAgent, PublicOrder, PublicStrategy, Strand, Strands } from '@/lib/client/agent'
import type { PositionView } from '@/lib/views'
import type { Mine } from '../agent/mine'
import type { By } from '../past/Strand'
import { idOf, now, type Trade, type Trades } from '../past/trades'
import { viewOf } from '../past/view'
import { BECAUSE, sentence } from '../past/words'
import { ofThem } from '../rules/rules'

/**
 * Somebody else's agent, in the shapes your own has, so the pages that show yours show theirs: its ring, its climb, every
 * trade as its strand, and its rules as the same sentences. It's only to look at. Pure.
 */

export type Theirs = {
  /** What it's called: "sol-trend", or "Sam’s agent" on a link. */
  name: string
  /** Where its pages are: /r/sol-trend, /pass/x7Yk. */
  base: string
  its: Mine['its']
  you: Trade[]
  practice: Trade[]
  before: Trade[]
  real: Trade[]
  /** Its orders that are still in, its trader's and its own. */
  held: PublicOrder[]
  ring: RingIn
  climb: ClimbIn
  strategy: PublicStrategy | null
}

const reasonOf = (how: string | null): Trade['reason'] => (how === 'stop' || how === 'target' || how === 'rule' || how === 'liquidated' ? how : how == null ? null : 'manual')

/** What was written to its trader, for anyone else. "From your trades" only says again where it's from. */
export function toAnyone(why: string | null | undefined): string | null {
  const w = (why ?? '').trim()
  return !w || /^From your\b/i.test(w) ? null : BECAUSE[w] ? sentence([BECAUSE[w]]) : ofThem(w)
}

/** An order that's over, as the record one trade is played back from. */
function recordOf(o: PublicOrder, by: By): PositionView {
  const said = toAnyone(o.why)
  return viewOf({ who: by === 'you' ? 'you' : 'agent', symbol: o.symbol, side: o.side, leverage: o.leverage, margin: o.marginUsd, entry: o.fill!, exit: o.exit!, stop: o.stop, target: o.target, at: o.at, closedAt: o.closedAt ?? o.at, pnl: o.pnl!, reason: reasonOf(o.how), why: o.test ? [said, 'In its live test.'].filter(Boolean).join(' ') : said })
}

const isOver = (o: PublicOrder) => o.fill != null && o.exit != null && o.pnl != null

/** Each strand with the order it's from, where it has one: they come one for one. Oldest first, as they come. */
function tradesOf(by: By, strands: Strand[], orders: PublicOrder[]): Trade[] {
  const ids = new Set<string>()
  return strands.map((s, i) => {
    const o = orders.length === strands.length ? orders[i] : null
    // When it went in is its number, so a link to it holds however many come after. Two in one second are told apart.
    let id = idOf(by, o ? o.at : i + 1)
    while (ids.has(id)) id += '-2'
    ids.add(id)
    return { id, by, symbol: s.symbol, marketId: `pac-${s.symbol}`, side: s.side, at: o?.at ?? s.at, closedAt: o?.closedAt ?? s.at, pnl: s.pnl, reason: o ? reasonOf(o.how) : null, path: s.path, open: false, asks: false, view: o ? recordOf(o, by) : null }
  })
}

const loop = (t: Trade): LoopIn => ({ id: t.id, by: t.by === 'you' ? 'you' : 'agent', path: t.path, ...(t.view ? { opened: t.at * 1000 } : {}), closed: t.closedAt! * 1000 })
const byClose = (a: LoopIn, b: LoopIn) => a.closed! - b.closed!

export function theirsOf(o: { name: string; base: string; its: Mine['its']; ring: Strands; climb: { steps: number[]; pot: number } | null; orders: PublicOrder[]; practice: PublicOrder[]; strategy: PublicStrategy | null }): Theirs {
  const over = o.orders.filter(isOver).reverse()
  // They come as they went in, and every list stands as they ended.
  const byEnd = (x: Trade, y: Trade) => x.closedAt! - y.closedAt! || x.at - y.at
  const you = tradesOf('you', o.ring.you, over.filter(x => x.who === 'you')).sort(byEnd)
  const real = tradesOf('real', o.ring.real, over.filter(x => x.who === 'agent')).sort(byEnd)
  const all = tradesOf('practice', o.ring.agent, o.practice)
  // The newest of its practice are the ones that count now: as many as there are steps.
  const steps = o.climb?.steps ?? []
  const from = Math.max(0, all.length - steps.length)
  const counts = all.length ? steps.slice(-all.length) : steps
  const newest = (l: Trade[]) => [...l].reverse()
  return {
    name: o.name,
    base: o.base,
    its: o.its,
    you: newest(you),
    practice: newest(all.slice(from)),
    before: newest(all.slice(0, from)),
    real: newest(real),
    held: o.orders.filter(x => x.fill != null && x.exit == null && x.closedAt == null),
    ring: { key: o.base, loops: [...you, ...onRing(all, steps.length, o.strategy != null), ...real].map(loop).sort(byClose), pot: o.climb?.pot ?? 1, trading: o.its === 'Trading' },
    climb: { yours: you.map(t => t.id), steps: counts.map((pot, i) => ({ id: all[from + i]?.id ?? null, pot })) },
    strategy: o.strategy,
  }
}

/** Where a public agent stands: it trades real money, it's ready to, or it's learning. */
export const itsOf = (a: { agent: Pick<PublicAgent['agent'], 'mode' | 'ready'> }): Mine['its'] => (a.agent.mode !== 'off' ? 'Trading' : a.agent.ready ? 'Ready' : 'Learning')

export const publicOf = (a: PublicAgent, base = `/r/${a.name}`): Theirs =>
  theirsOf({ name: a.name, base, its: itsOf(a), ring: a.ring, climb: a.climb, orders: a.orders, practice: a.practice, strategy: a.strategy })

type Makes = (t: { side: 'long' | 'short'; entry: number; margin: number; lev: number }, at: number | null) => number
/** The same as your own trades come, with what's open at the price it is now. */
export function asTrades(t: Theirs, price: (marketId: string) => number | null, makes: Makes): Trades {
  const open = t.held.map((o): Trade => {
    const marketId = `pac-${o.symbol}`
    const at = price(marketId)
    const by: By = o.who === 'you' ? 'you' : 'real'
    return { id: idOf(by, o.at), by, symbol: o.symbol, marketId, side: o.side, at: o.at, closedAt: null, pnl: Math.round(makes({ side: o.side, entry: o.fill!, margin: o.marginUsd, lev: o.leverage }, at) * 100) / 100, reason: null, path: now(o.side, o.fill!, o.stop, at), open: true, asks: false, view: null }
  })
  return {
    state: 'here',
    example: false,
    theirs: true,
    base: t.base,
    name: t.name,
    its: t.its,
    you: t.you,
    practice: t.practice,
    real: t.real,
    giver: [],
    given: null,
    before: t.before,
    basics: false,
    cut: false,
    more: { you: false, practice: t.before.length + t.practice.length >= 100, real: false, giver: false },
    open: { you: open.filter(x => x.by === 'you'), practice: [], real: open.filter(x => x.by === 'real'), giver: [] },
    pairs: undefined,
    pairLine: () => null,
    not: [],
    rules: null,
  }
}
