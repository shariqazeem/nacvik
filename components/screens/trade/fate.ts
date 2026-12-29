import type { Heard } from '@/components/app/ended'
import { priceExact } from '@/components/stage/chart'
import type { Pos } from '@/components/venue/store'
import { isLanding, LANDS } from '@/lib/client/readings'
import type { RealAtPrice, RealOrder, RealView } from '@/lib/client/real'

/**
 * What became of an order that didn't simply go through. Three things can be true, and they're never mixed up: nothing was
 * sent, part of it happened, or nobody knows yet. The last one never offers a second try: it could buy twice. Pure.
 */
export type Fate = 'not' | 'part' | 'unknown'

/**
 * What a sentence of the server's, or a call nobody answered, means. "Request failed (504)" is something before our server
 * giving up on it, and "You already placed this one" a yes that's on its way from somewhere else: neither is a no.
 */
export function fateOf(words: string): Fate {
  if (/^Only part /.test(words)) return 'part'
  if (/may or may not|may still be going|already on its way|^Nacvik didn’t answer|^Request failed \(50[234]\)|^The exchange took |^You already (placed|answered) /.test(words)) return 'unknown'
  return 'not'
}

/** What a sentence asks for: some reasons have a way on that isn't trying again. */
export function wayOn(words: string): { words: string; next: 'approve' | 'add' | 'connect' | 'limits' } | null {
  if (/Approve trading/i.test(words)) return { words: 'Let Nacvik place your orders', next: 'approve' }
  if (/^Add USDC|Not enough free USDC/.test(words)) return { words: 'Add USDC', next: 'add' }
  if (/^Connect your/.test(words)) return { words: 'Connect wallet', next: 'connect' }
  // "Make it smaller or move the stop closer": that's done in the order itself.
  if (/Make it smaller/.test(words)) return null
  if (/day stop|opens again at 00:00/i.test(words)) return { words: 'See your limits', next: 'limits' }
  return null
}

/** About its question: a yes would only be refused again, and the sentence says so. */
export const onlySkip = (words: string) => /Skip this one/.test(words)

/** One reading of the account. */
export type Reading = {
  /** Everything that's open on it, yours and your agent's. */
  open: Pick<Pos, 'symbol' | 'by'>[]
  /** Its log, and the markets the server is working on an order for right now, which may have no line in it yet. */
  orders: RealOrder[]
  placing: string[]
  /** Your orders that wait at a price, and the ones that were over in the last ten minutes. */
  waits: RealAtPrice[]
  /** When it was asked for (ms). It can come back ten seconds later, and says nothing about what went out in between. */
  askedAt: number
  /** The exchange gave its positions this time: otherwise they're the ones from before. */
  whole: boolean
}

/** Your account as it was read, on whatever page you are. */
export const readingOf = (r: Pick<RealView, 'positions' | 'orders' | 'placing' | 'atPrice' | 'askedAt' | 'stale'>): Reading => ({
  open: r.positions.map(p => ({ symbol: p.symbol, by: p.who === 'agent' ? 'agent' : 'you' })),
  orders: r.orders,
  placing: r.placing ?? [],
  waits: r.atPrice,
  askedAt: r.askedAt ?? 0,
  whole: !r.stale?.positions,
})

/** The newest line of the log: whatever is sent now comes after it. Its number, because the server's clock isn't yours. */
export const lastLine = (orders: { id: number }[]) => orders.reduce((n, r) => Math.max(n, r.id), 0)

/** An order at a price that's on its way: its number in that list, once the server has said it, and the newest one there when it went. */
export type Waits = { id: number | null; after: number }

/** What the account says about an order. `words`: why it isn't there. */
export type Told = { is: 'open' } | { is: 'waiting' } | { is: 'not' | 'gone'; words: string }

export const GONE = 'The exchange took it, but it isn’t open on your account. It has closed already, or it never filled: your trades will show which.'
/** It would have reached the server by then (ms). */
const THERE = 8_000
const NONE = 'It didn’t reach the exchange. Nothing was bought.'
const NOT_THERE = 'It didn’t reach the exchange, so nothing waits there.'
/** Orders at a price that are over are listed for ten minutes, less the time a reading may take (ms): one that's missing later than that can have been there. */
const LISTED = 9.5 * 60_000
const UNKNOWN = 'Nobody could say whether it got there. Your trades show whether it filled.'
const OVER = 'It isn’t waiting there any more. Your trades show whether it filled.'
/** Said of an order that may well have opened: it isn't open now, and nobody says that it never was. */
export const ONCE = new Set([GONE, UNKNOWN, OVER])

type Out = { who: 'you' | 'agent'; symbol: string; at: number; after: number; ended: number | null; taken: boolean; waits?: Waits | null }

/** Its own row among the orders that wait, once the account has it. */
export const rowOf = ({ waits, symbol }: { waits: Waits; symbol: string }, list: RealAtPrice[]) => list.find(o => (waits.id != null ? o.id === waits.id : o.symbol === symbol && o.id > waits.after))

/** One that waits at a price: there from the moment the exchange has it, or while the server finds out whether it does. */
function toldThere({ waits, symbol, at, ended, taken }: Out & { waits: Waits }, a: Reading): Told {
  const it = rowOf({ waits, symbol }, a.waits)
  // One nobody has confirmed isn't there yet for anybody.
  if (it) return it.is === 'sending' || it.is === 'unsure' ? { is: 'waiting' } : it.is === 'cancelled' || it.is === 'expired' || it.is === 'failed' ? { is: 'not', words: it.words } : { is: 'open' }
  if (ended == null || a.placing.includes(symbol) || a.askedAt < Math.max(at + THERE, ended)) return { is: 'waiting' }
  if (a.askedAt - at < LISTED) return taken ? { is: 'open' } : { is: 'not', words: NOT_THERE }
  // A phone that slept: it can have waited, filled and closed since, or be the trade that's open there.
  if (a.open.some(p => p.symbol === symbol && p.by === 'you')) return { is: 'open' }
  return a.whole ? { is: 'gone', words: taken ? OVER : UNKNOWN } : { is: 'waiting' }
}

/**
 * Your order on a market, as its page shows it: the one that waits there, or for a moment the one that has just filled, whose
 * trade your account doesn't show yet (`lands`). `heard`: what you've heard became of one, which can be ahead of the account.
 * `landed`: whether its trade has been there, or has closed already. `open`: a trade of yours is, or has just closed.
 */
export function atMarket(list: RealAtPrice[], symbol: string, o: { heard: (id: number) => Heard | undefined; landed: (o: RealAtPrice) => boolean; open: boolean; now: number }): { it: RealAtPrice | null; lands: boolean } {
  const here = list.filter(x => x.symbol === symbol)
  const waits = here.find(x => x.endedAt == null && !o.heard(x.id))
  if (waits || o.open) return { it: waits ?? null, lands: false }
  const over = here.map(x => {
    const h = o.heard(x.id)
    return x.endedAt == null && h ? { ...x, is: h.is, words: h.words, endedAt: h.at / 1000 } : x
  })
  const [last] = over.filter(x => isLanding(x, o.now) && !o.landed(x)).sort((a, b) => b.endedAt! - a.endedAt!)
  return { it: last ?? null, lands: last != null }
}

/** What you've just cancelled holds nothing back any more, also before your account says so (USDC). */
export const freedBy = (list: RealAtPrice[], heard: (id: number) => Heard | undefined) => list.reduce((s, x) => s + (x.endedAt == null && heard(x.id)?.is === 'cancelled' ? x.marginUsd : 0), 0)

/**
 * What's said of an order at a price beside a trade of the side `side` that's open there: what has filled of it is that
 * trade. null when there's nothing to say, also while nothing says that it filled: the trade can be there a moment sooner,
 * and "it still waits" would read as if it could buy again.
 */
export function besideWords(o: RealAtPrice, side: RealAtPrice['side']): string | null {
  if (o.filled > 0) return o.words
  if (o.is === 'waiting' && side === o.side) return null
  const its = `Your order at ${priceExact(o.price)}`
  if (o.is === 'waiting' && /^It waits until /.test(o.words)) return `${its} still waits.`
  return o.is === 'waiting' || o.is === 'leaving' ? o.words.replace(/^It(’s)? /, (_, is) => `${its} ${is ? 'is ' : ''}`) : null
}

/**
 * `after`: the log's newest line when it was sent. `ended`: when its call ended, and `taken`: with a yes. While the call is
 * out, or the server is still at it, nobody can say that it didn't go: it may only be slow.
 */
export function toldOf(s: Out, a: Reading): Told {
  if (s.waits) return toldThere({ ...s, waits: s.waits }, a)
  if (a.open.some(p => p.symbol === s.symbol && (p.by === 'agent') === (s.who === 'agent'))) return { is: 'open' }
  if (s.ended == null || a.placing.includes(s.symbol)) return { is: 'waiting' }
  const its = a.orders.filter(r => r.who === s.who && r.symbol === s.symbol && r.kind !== 'close')
  // Also one from before that nobody has settled: it could still be bought.
  if (its.some(r => r.unsure || r.sending)) return { is: 'waiting' }
  const row = its.filter(r => r.id > s.after).sort((x, y) => y.id - x.id)[0]
  if (row?.error) return { is: 'not', words: row.error }
  if (row || s.taken) return row?.closed || (a.whole && a.askedAt >= s.ended + LANDS) ? { is: 'gone', words: GONE } : { is: 'waiting' }
  // Not in the log, on a reading asked for well after it was sent and after its call was over: it never got there.
  return a.askedAt >= Math.max(s.at + THERE, s.ended) ? { is: 'not', words: NONE } : { is: 'waiting' }
}
