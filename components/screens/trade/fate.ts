import type { Pos } from '@/components/venue/store'
import type { RealOrder } from '@/lib/client/real'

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
  /** When it was asked for (ms). It can come back ten seconds later, and says nothing about what went out in between. */
  askedAt: number
  /** The exchange gave its positions this time: otherwise they're the ones from before. */
  whole: boolean
}

/** The newest line of the log: whatever is sent now comes after it. Its number, because the server's clock isn't yours. */
export const lastLine = (orders: RealOrder[]) => orders.reduce((n, r) => Math.max(n, r.id), 0)

/** What the account says about an order. `words`: why it isn't there. */
export type Told = { is: 'open' } | { is: 'waiting' } | { is: 'not' | 'gone'; words: string }

/** It would have reached the server by then (ms). */
const THERE = 8_000
/** The exchange's list can leave out a position this long after it took the order (ms), as in lib/live/real.ts. */
const LANDS = 45_000
const NONE = 'It didn’t reach the exchange. Nothing was bought.'
export const GONE = 'The exchange took it, but it isn’t open on your account. It has closed already, or it never filled: your trades will show which.'

/**
 * `after`: the log's newest line when it was sent. `ended`: when its call ended, and `taken`: with a yes. While the call is
 * out, or the server is still at it, nobody can say that it didn't go: it may only be slow.
 */
export function toldOf(s: { who: 'you' | 'agent'; symbol: string; at: number; after: number; ended: number | null; taken: boolean }, a: Reading): Told {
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
