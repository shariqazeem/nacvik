import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import { fillPrice, liquidationPrice, PERP_SLIPPAGE, TAKER_FEE } from '@/lib/practice/math'
import { levels as findLevels } from '@/lib/ta/structure'
import type { PositionView } from '@/lib/views'

/**
 * One trade that's over, and what one change would have made of it, on its own candles. Pure arithmetic.
 *
 * It starts from what happened. With nothing changed it ends where it did, to the cent. A line that wasn't moved was
 * never hit before the real close, whatever a wick says, because it wasn't. What a candle can't tell (what came before the
 * entry in the entry's own candle, or before the close in the last one) comes from the highest and the lowest price the
 * trade itself saw. When one candle reaches both lines, the stop counts.
 */

export type Side = 'long' | 'short'
export type Ran = {
  side: Side
  margin: number
  lev: number
  /** The most leverage its market has. */
  most: number
  entry: number
  exit: number
  stop: number | null
  target: number | null
  liq: number | null
  /** When it went in and came out, in milliseconds. */
  from: number
  to: number
  /** What it made, to the cent. */
  pnl: number
  /** What it paid beyond its two fees: funding, and whatever else its record holds. */
  rest: number
  reason: PositionView['reason']
  /** The highest and the lowest price while it was open, as its record has them. Its exit can lie past them. */
  hi: number
  lo: number
}
/** What's different. `skip`: no trade at all. */
export type Changed = { entry?: number; stop?: number; target?: number; lev?: number; skip?: boolean }
export type Would = {
  pnl: number
  /** `closed`: when it really was. `open`: nothing has hit it since. `never`: price didn't get to its entry. `skip`: no trade. */
  how: 'stop' | 'target' | 'liquidated' | 'closed' | 'open' | 'never' | 'skip'
  /** Where and when it goes in, and where and when it ends. */
  entry: number
  from: number
  price: number
  at: number
}

const cents = (x: number) => Math.round(x * 100) / 100

const grossOf = (side: Side, size: number, from: number, to: number) => (size * (side === 'long' ? to - from : from - to)) / from
const feesOf = (size: number, from: number, to: number) => size * TAKER_FEE * (1 + to / from)

/** A closed trade as its record has it. Null for one that's open. */
export function ranOf(p: PositionView): Ran | null {
  if (p.closed_at == null || p.exit == null) return null
  const pnl = p.pnl ?? 0
  const size = p.margin * p.leverage
  // A liquidation takes everything, so it says nothing of what it paid. Under half a cent is only a record kept to the cent.
  const rest = p.reason === 'liquidated' ? 0 : grossOf(p.side, size, p.entry, p.exit) - feesOf(size, p.entry, p.exit) - pnl
  return {
    side: p.side,
    margin: p.margin,
    lev: p.leverage,
    most: Math.max(p.leverage, p.max_leverage || p.leverage),
    entry: p.entry,
    exit: p.exit,
    stop: p.stop,
    target: p.target,
    liq: p.liq || null,
    from: p.opened_at * 1000,
    to: Math.max(p.closed_at, p.opened_at + 1) * 1000,
    pnl: cents(pnl),
    rest: Math.abs(rest) < 0.0051 ? 0 : rest,
    reason: p.reason,
    hi: Math.max(p.hi || p.entry, p.entry),
    lo: Math.min(p.lo || p.entry, p.entry),
  }
}

/** What coming out at a price makes, after its two fees and its funding. Its own exit makes what it made. */
export function worthAt(t: Ran, price: number, c: Changed = {}, paid = 1): number {
  const times = (c.lev ?? t.lev) / t.lev
  if (price === t.exit && c.entry == null && paid === 1) return times * t.pnl
  const entry = c.entry ?? t.entry
  const size = t.margin * t.lev
  return Math.max(gone(t, c), times * (grossOf(t.side, size, entry, price) - (feesOf(size, entry, price) + t.rest) * paid))
}
/** All it can lose: what was put in, and the fee for going in. Or what it did lose, when that was more. */
const gone = (t: Ran, c: Changed) => Math.min(-t.margin * (1 + (c.lev ?? t.lev) * TAKER_FEE), t.pnl * ((c.lev ?? t.lev) / t.lev))

const near = (a: number, b: number | null) => b != null && Math.abs(a / b - 1) < 1e-7
/** What its stop or its target makes at a price. An order fills a little past its line, as in practice; the line that really ended it filled where it did. */
export function lineWorth(t: Ran, line: number, c: Changed = {}): number {
  const ended = (t.reason === 'stop' && near(line, t.stop)) || (t.reason === 'target' && near(line, t.target))
  return worthAt(t, ended ? t.exit : fillPrice(line, t.side, PERP_SLIPPAGE, false), c)
}

/** A stretch of the market, seen from the trade: how far it went against it, how far its way, and where it ended. */
type Part = { from: number; to: number; worst: number; best: number; end: number; after: boolean }

export function would(t: Ran, cs: Candle[], tf: Frame, c: Changed): Would {
  if (c.skip) return { pnl: 0, how: 'skip', entry: t.entry, from: t.from, price: t.entry, at: t.to }
  const ms = FRAME_MS[tf]
  const d = t.side === 'long' ? 1 : -1
  /** Larger is better for the trade. */
  const u = (price: number) => d * price
  const eps = t.entry * 1e-7
  const lev = c.lev ?? t.lev
  const entry = c.entry ?? t.entry
  const stop = c.stop ?? t.stop
  const target = c.target ?? t.target
  const liq = c.lev != null || c.entry != null ? liquidationPrice(entry, t.side, lev, t.most) : (t.liq ?? liquidationPrice(entry, t.side, lev, t.most))

  // Under it, whichever comes sooner: its stop, or the price where leverage closes it out. Over it, its target.
  const under = Math.max(stop == null ? -Infinity : u(stop), u(liq))
  const underWas = Math.max(t.stop == null ? -Infinity : u(t.stop), t.liq == null ? -Infinity : u(t.liq))
  const over = target == null ? Infinity : u(target)
  const overWas = t.target == null ? Infinity : u(t.target)
  const byStop = stop != null && u(stop) >= u(liq)

  const low = u(d > 0 ? t.lo : t.hi)
  const high = u(d > 0 ? t.hi : t.lo)
  const exit = u(t.exit)
  const parts: Part[] = []
  for (const q of cs) {
    const end = q.ts + ms
    if (end <= t.from) continue
    const worst = u(d > 0 ? q.l : q.h)
    const best = u(d > 0 ? q.h : q.l)
    const has = (at: number) => at >= q.ts && at < end
    const opens = has(t.from)
    const closes = has(t.to) && t.to > q.ts
    if (q.ts >= t.to) parts.push({ from: q.ts, to: end, worst, best, end: u(q.c), after: true })
    else {
      // A candle it went in or came out in: only what the trade itself saw of it, and where it came out.
      const cut = opens || closes
      const seen = { worst: cut ? Math.max(worst, low) : worst, best: cut ? Math.min(best, high) : best }
      parts.push({ from: Math.max(q.ts, t.from), to: Math.min(end, t.to), worst: closes ? Math.min(seen.worst, exit) : seen.worst, best: closes ? Math.max(seen.best, exit) : seen.best, end: closes ? exit : u(q.c), after: false })
      // The rest of its last candle: past where it closed, price went there after. Unless it opened in that candle too.
      if (closes && end > t.to) parts.push({ from: t.to, to: end, worst: opens ? u(q.c) : worst, best: opens ? u(q.c) : best, end: u(q.c), after: true })
    }
  }
  // It closed moments ago, and its last candle isn't there yet.
  const there = parts[parts.length - 1]?.to ?? t.from
  if (there < t.to) parts.push({ from: there, to: t.to, worst: Math.min(low, exit), best: Math.max(high, exit), end: exit, after: false })

  let from = t.from
  let waits = c.entry != null && Math.abs(c.entry - t.entry) > eps
  const until = Math.max(t.to, t.from + 3_600_000)
  const out = (how: Would['how'], price: number, at: number, pnl: number): Would => ({ pnl: cents(pnl), how, entry, from, price, at })
  const hitUnder = (at: number) => (byStop ? out('stop', stop!, at, lineWorth(t, stop!, c)) : out('liquidated', liq, at, gone(t, c)))
  const hitOver = (at: number) => out('target', target!, at, lineWorth(t, target!, c))

  for (const p of parts) {
    let q = p
    if (waits) {
      if (p.from >= until) break
      if (u(entry) < p.worst - eps || u(entry) > p.best + eps) continue
      waits = false
      from = (p.from + p.to) / 2
      // What it did in the same candle before that says nothing: only where the candle ended does.
      q = { ...p, from, worst: p.end, best: p.end }
    }
    const mid = (q.from + q.to) / 2
    // Before the real close only a line that came nearer can have been hit.
    if ((q.after || under > underWas + eps) && q.worst <= under + eps) return hitUnder(mid)
    if ((q.after || over < overWas - eps) && q.best >= over - eps) return hitOver(mid)
    if (q.after || p.to < t.to) continue
    // Here it really closed. It still does, unless the line that closed it has moved away.
    if (t.reason === 'stop' || t.reason === 'liquidated') {
      if (Math.abs(under - underWas) <= eps) return out(byStop ? 'stop' : 'liquidated', t.exit, t.to, worthAt(t, t.exit, c))
      if (under > underWas) return hitUnder(t.to)
    } else if (t.reason === 'target') {
      if (Math.abs(over - overWas) <= eps) return out('target', t.exit, t.to, worthAt(t, t.exit, c))
      if (over < overWas) return hitOver(t.to)
    } else return out('closed', t.exit, t.to, worthAt(t, t.exit, c))
  }
  if (waits) return out('never', entry, until, 0)
  const last = parts[parts.length - 1]
  return out('open', d * last.end, last.to, worthAt(t, d * last.end, c))
}

/** A way through the candles: where it goes in, every close until it ends, and where it ends. */
export type Way = [at: number, price: number][]
export function wayOf(from: number, entry: number, to: number, exit: number, cs: Candle[], tf: Frame): Way {
  const ms = FRAME_MS[tf]
  const way: Way = [[from, entry]]
  for (const q of cs) if (q.ts + ms > from && q.ts + ms < to) way.push([q.ts + ms, q.c])
  way.push([to, exit])
  return way
}
/**
 * A trade's own line, for when there are no candles behind it: what its record kept of its way (lib/agent/path.ts), as moments
 * and prices again. Ten times its risk is as far as that record goes, so what lay past it is left out; both ends are exact.
 * Two points are all there is of one whose way was never read: where it went in, and where it came out.
 */
export function lineOf(t: Pick<Ran, 'side' | 'entry' | 'exit' | 'stop' | 'from' | 'to'>, path: number[]): Way {
  const risk = (t.stop != null && Math.abs(t.entry - t.stop)) || t.entry * 0.01
  const d = t.side === 'long' ? 1 : -1
  const n = path.length - 1
  const way: Way = [[t.from, t.entry]]
  for (let i = 1; i < n; i++) if (Math.abs(path[i]) < 9.99) way.push([t.from + ((t.to - t.from) * i) / n, t.entry + d * path[i] * risk])
  way.push([t.to, t.exit])
  return way
}
/**
 * What the chart needs to draw that line on: the prices it runs between, with room for what's written beside them, and candles
 * that only say when. Those stand far over the top of it, where a chart draws none.
 */
export function bare(prices: number[], from: number, to: number, tf: Frame): { prices: [number, number]; candles: Candle[] } {
  const ms = FRAME_MS[tf]
  const [lo, hi] = [Math.min(...prices), Math.max(...prices)]
  const room = Math.max((hi - lo) * 0.08, hi * 0.001)
  const p = hi + room * 1000
  const candles: Candle[] = []
  for (let ts = (Math.floor(from / ms) - 1) * ms; ts <= to + ms; ts += ms) candles.push({ ts, o: p, h: p, l: p, c: p, v: 0 })
  return { prices: [Math.max(lo - room, lo / 2), hi + room], candles }
}
/** The price on it at a moment. */
export function priceOn(way: Way, at: number): number {
  if (at <= way[0][0]) return way[0][1]
  for (let i = 1; i < way.length; i++) {
    const [b, q] = way[i]
    if (at > b) continue
    const [a, p] = way[i - 1]
    return b > a ? p + ((q - p) * (at - a)) / (b - a) : q
  }
  return way[way.length - 1][1]
}
/**
 * What it had made by then, for the number that runs: nothing before it went in, `end` from the moment it ends. It pays
 * for going in at the start, and for coming out on the way.
 */
export function worthThen(t: Ran, way: Way, at: number, end: number, c: Changed = {}): number {
  const [from, to] = [way[0][0], way[way.length - 1][0]]
  if (at >= to) return end
  return at < from ? 0 : worthAt(t, priceOn(way, at), c, 0.5 + (0.5 * (at - from)) / (to - from))
}

export type Stood = { price: number; at: number[]; role: 'support' | 'resistance'; touches: number }

/**
 * The levels as they stood when it went in, nothing later: the one under the price and the one over it. What its record
 * says comes first, with the candles that touched it; else what these candles show.
 */
export function levelsThen(t: Ran, cs: Candle[], tf: Frame, known: { support?: number | null; resistance?: number | null } = {}): Stood[] {
  const ms = FRAME_MS[tf]
  const before = cs.filter(q => q.ts + ms <= t.from)
  if (before.length < 12) return []
  const near = findLevels(before).filter(l => l.touches >= 2 && Math.abs(l.price - t.entry) / t.entry < 0.03)
  const of = (role: Stood['role'], told: number | null | undefined): Stood | null => {
    const under = role === 'support'
    if (told != null && told > 0 && under === told <= t.entry) {
      const at: number[] = []
      before.forEach((q, i) => {
        if (Math.abs((under ? q.l : q.h) / told - 1) < 0.0035 && (!at.length || i - at[at.length - 1] >= 4)) at.push(i)
      })
      if (at.length) return { price: told, at: at.map(i => before[i].ts), role, touches: at.length }
    }
    const l = near.filter(l => under === l.price <= t.entry).sort((a, b) => Math.abs(a.price - t.entry) - Math.abs(b.price - t.entry))[0]
    return l ? { price: l.price, at: l.points.map(p => before[p.i].ts), role, touches: l.touches } : null
  }
  return [of('support', known.support), of('resistance', known.resistance)].filter(l => l != null)
}

/** Just past a level, where a touch of it doesn't reach. */
export const justPast = (side: Side, level: number) => level * (1 - (side === 'long' ? 1 : -1) * 0.004)

/** "40 min", "4 h 7 min", "1 day 6 h", "3 days". */
export function forHow(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 1) return 'a minute'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  const days = Math.floor(h / 24)
  return `${days} ${days === 1 ? 'day' : 'days'}${h % 24 && days < 4 ? ` ${h % 24} h` : ''}`
}
