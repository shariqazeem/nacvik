'use client'

import { useEffect, useRef } from 'react'
import { hush, news } from '@/components/ui/tell'
import { andList } from '@/lib/client/format'
import { serverNow } from '@/lib/client/readings'
import type { RealAtPrice, RealView } from '@/lib/client/real'
import { priceWords } from '@/lib/live/limits'

/**
 * What became of your orders that waited at a price, and whether you've heard it. The button that cancels one says it, the
 * page that has just placed one says it, and a line at the top says it of all the others: each of them once.
 */

/** What you've heard became of one, and when, by the server's clock (ms). */
export type Heard = { is: RealAtPrice['is']; words: string; at: number }
const heard = new Map<number, Heard>()
export const heardOf = (id: number) => heard.get(id)
export const setHeard = (id: number, is: Heard['is'], words: string, at = serverNow()) => void heard.set(id, { is, words, at })

export const named = (o: Pick<RealAtPrice, 'symbol' | 'price'>) => `Your ${o.symbol} order at ${priceWords(o.price)}`

/** What the server says of one, where nothing else says which it is: some of its sentences don't name it. */
export const withName = (symbol: string, words: string) => (words.includes(symbol) ? words : `${symbol}:\u2060 ${words}`)

/** Who on the page sees to one of them: the button that was pressed for it, or the page that has just sent it. Then nothing is said at the top. */
const claims = new Set<(o: RealAtPrice) => boolean>()
/** `f`: whether this one is theirs. Gives back what ends it. */
export function claim(f: (o: RealAtPrice) => boolean): () => void {
  claims.add(f)
  return () => void claims.delete(f)
}

/**
 * What you sent and nobody answered for is settled by your account, and you can be on another page by then. Trade's own
 * files ask to hear every reading here (useOrder.ts, useWaiting.ts), so no page carries more for it.
 */
const readers = new Set<(r: RealView, whose: string) => void>()
export function onReading(f: (r: RealView, whose: string) => void): () => void {
  readers.add(f)
  return () => void readers.delete(f)
}
export const hasRead = (r: RealView, whose: string) => readers.forEach(f => f(r, whose))

/**
 * The ones that were waiting when your account was read before, and are over now. `gone`: over for so long that it doesn't
 * list them any more, as when this page has slept. `was` keeps the ones that still wait.
 */
export function endedNow(was: Map<number, RealAtPrice>, list: RealAtPrice[]): { over: RealAtPrice[]; gone: RealAtPrice[] } {
  const over: RealAtPrice[] = []
  for (const o of list) {
    if (o.endedAt == null) was.set(o.id, o)
    else if (was.delete(o.id) && !heard.has(o.id)) over.push(o)
  }
  const gone = [...was.values()].filter(o => !list.some(x => x.id === o.id))
  for (const o of gone) was.delete(o.id)
  return { over, gone: gone.filter(o => !heard.has(o.id)) }
}

const BECAME = [
  ['filled', 'filled', 'filled'],
  ['part', 'filled in part', 'filled in part'],
  ['cancelled', 'was cancelled', 'were cancelled'],
  ['expired', 'ran out', 'ran out'],
  ['failed', 'never got to the exchange', 'never got to the exchange'],
] as const
/** What's said of orders that are over: of one or two in your account's own words, of more in one sentence. */
export function overWords(over: RealAtPrice[]): string {
  if (over.length < 3) return over.map(o => withName(o.symbol, o.words)).join(' ')
  const each = BECAME.map(([is, one, more]) => {
    const its = over.filter(o => o.is === is).map(o => o.symbol)
    return its.length ? `your ${andList(its)} ${its.length > 1 ? `orders ${more}` : `order ${one}`}` : null
  }).filter(x => x != null)
  const all = each.length > 1 ? `${each.slice(0, -1).join(', ')}, and ${each[each.length - 1]}` : each[0]
  return `${all[0].toUpperCase()}${all.slice(1)}.`
}
export function goneWords(gone: RealAtPrice[]): string {
  if (gone.length === 1) return `${named(gone[0])} isn’t waiting any more. Your trades show whether it filled.`
  return `Your ${andList(gone.map(o => o.symbol))} orders aren’t waiting any more. Your trades show whether they filled.`
}

/** For someone who's looking at something else once an order of theirs has got there: that it waits, or what has become of it since. */
export const whereIs = (o: RealAtPrice | undefined): string => (!o ? '' : o.is === 'waiting' ? `Your ${o.symbol} order waits at ${priceWords(o.price)}` : withName(o.symbol, o.words))

/** Everything that has ended since the last reading of an account goes to whoever waits for it, or is said at the top. */
export function tellEnded(was: Map<number, RealAtPrice>, list: RealAtPrice[], say = news) {
  const { over, gone } = endedNow(was, list)
  const rest = over.filter(o => ![...claims].map(f => f(o)).includes(true))
  for (const o of rest) setHeard(o.id, o.is, o.words)
  if (rest.length) say(overWords(rest), rest.some(o => o.is === 'filled' || o.is === 'part') ? 'ok' : 'plain')
  if (gone.length) say(goneWords(gone), 'plain')
}

/**
 * An order of yours that waited at a price is over while you're somewhere in the app: it filled, ran out or was taken back.
 * One line at the top says so, once, in the server's words. While you're away a notice does (lib/push/notify.ts).
 * `real`: null as long as the account hasn't said anything.
 */
export function useEnded(real: RealView | null, whose: string | null) {
  const was = useRef(new Map<number, RealAtPrice>())
  const of = useRef(whose)
  useEffect(() => {
    if (of.current !== whose) {
      of.current = whose
      was.current.clear()
      hush()
    }
    if (!real) return
    tellEnded(was.current, real.atPrice)
    if (whose) hasRead(real, whose)
  }, [real, whose])
}
