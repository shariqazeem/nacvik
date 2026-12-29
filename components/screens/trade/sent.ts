'use client'

import { useLayoutEffect, useSyncExternalStore } from 'react'
import { heardOf, setHeard } from '@/components/app/ended'
import { news } from '@/components/ui/tell'
import type { RealAtPrice } from '@/lib/client/real'
import { rowOf, toldOf, type Reading, type Waits } from './fate'

/**
 * What you've sent and what became of it, kept by the thing it was for: an order or a yes by its market, a close or a moved
 * line by its trade. It's kept here and not by the page, because an answer can take seconds, and by then you may be looking
 * at something else. An answer changes its own and nothing else. What went wrong with one that isn't in front of you is said
 * in passing as well: nothing you sent fails in silence, nothing is said about the wrong trade, and two of them never talk
 * over each other.
 */

/** One of them. `X`: what else is kept of it. */
export type Sent<X extends object = object> = X & {
  /** Which one it is: a newer one can take its place. */
  n: number
  /** What the page is about when this is on it. */
  of: string
  symbol: string
  /** When it went, and when its call ended, in milliseconds. null while the call is out. */
  at: number
  ended: number | null
  /** The exchange said it has it. */
  taken: boolean
  /** On its way; the same, but you've put it away; there; or it didn't go, and why. */
  is: 'going' | 'left' | 'done' | 'not'
  words: string | null
  /** When it was known that it didn't go. */
  known: number
}

/** Nobody reads why something didn't go in less than this (ms). */
const GLANCE = 1_500

export function createSent<X extends object = object>(say: typeof news = news) {
  let all: Readonly<Record<string, Sent<X>>> = {}
  let here: string | null = null
  let covered = false
  let count = 0
  const subs = new Set<() => void>()
  const set = (key: string, to: Sent<X> | null) => {
    const { [key]: was, ...rest } = all
    if (!to && !was) return
    all = to ? { ...rest, [key]: to } : rest
    for (const fn of [...subs]) fn()
  }
  // The name is joined to what's said about it, so on a phone it never has a line to itself.
  const passing = (symbol: string, words: string) => say(`${symbol}:\u2060 ${words}`, 'error')
  const inFront = (s: Sent<X>) => s.of === here && !covered

  /** What can be heard about one of them. It never reaches another one, whatever has taken its place by then. */
  const about = (key: string, { n, symbol }: { n: number; symbol: string }) => ({
    taken(more?: Partial<X>) {
      const s = all[key]
      // One that was given up on is on its way after all.
      if (s?.n === n) set(key, { ...s, ...more, ended: Date.now(), taken: true, is: s.is === 'not' ? 'going' : s.is, words: null })
    },
    /** Its call ended without an answer: nobody knows yet, and only your account can say. `words`: what can be said until then. */
    unsure(words: string) {
      const s = all[key]
      if (s?.n !== n) return
      set(key, { ...s, ended: Date.now(), words })
      if (s.is === 'going' && !inFront(s)) passing(symbol, words)
    },
    refused(words: string, more?: Partial<X>) {
      const s = all[key]
      // What becomes of the newer one is what counts now.
      if (s && s.n !== n) return
      const kept = s?.is === 'going' || s?.is === 'not'
      if (s && kept) set(key, { ...s, ...more, is: 'not', ended: s.ended ?? Date.now(), words, known: Date.now() })
      else if (s?.is === 'left') set(key, null)
      if (!s || !kept || !inFront(s)) passing(symbol, words)
    },
    /** Your account shows it. `words`: for when you're looking at something else, and only asked for then. */
    done(words?: () => string) {
      const s = all[key]
      if (s?.n !== n) return
      set(key, { ...s, is: 'done', ended: s.ended ?? Date.now(), words: null })
      const says = s.of !== here && words?.()
      if (says) say(says, 'ok')
    },
  })

  return {
    all: () => all,
    on(fn: () => void) {
      subs.add(fn)
      return () => void subs.delete(fn)
    },
    about,
    /** It goes out now. Whatever its call comes to is said to what this gives back. */
    send(key: string, it: X & { of: string; symbol: string }) {
      const s: Sent<X> = { ...it, n: ++count, at: Date.now(), ended: null, taken: false, is: 'going', words: null, known: 0 }
      set(key, s)
      return about(key, s)
    },
    /** Put away while it's still on its way: it's off the page, and what becomes of it is said in passing. */
    leave(key: string) {
      const s = all[key]
      if (s) set(key, { ...s, is: 'left' })
    },
    forget: (key: string) => set(key, null),
    /** You go on from it: why it didn't go is over, unless that has only just come up. */
    read(key: string) {
      const s = all[key]
      if (s?.is === 'not' && Date.now() - s.known >= GLANCE) set(key, null)
    },
    /** The page is about this from here on. Once it isn't any more, what's settled there is over. */
    visit(of: string) {
      here = of
      return () => {
        if (here === of) here = null
        // In a moment: a page that only starts over, as React's strict mode makes it do, hasn't left.
        queueMicrotask(() => {
          if (here === of) return
          for (const [key, s] of Object.entries(all)) {
            if (s.of !== of || (s.is !== 'not' && s.is !== 'done')) continue
            if (s.is === 'not' && s.words && Date.now() - s.known < GLANCE) passing(s.symbol, s.words)
            set(key, null)
          }
        })
      }
    },
    /** Something lies over the page: a list, or a step. */
    cover(on: boolean) {
      covered = on
    },
  }
}
export type SentBook<X extends object = object> = ReturnType<typeof createSent<X>>

/** Everything of a kind that you've sent. The page is about `of`; `covered` while something lies over it. */
export function useSent<X extends object>(sent: SentBook<X>, of: string | null, covered = false) {
  useLayoutEffect(() => (of == null ? undefined : sent.visit(of)), [sent, of])
  useLayoutEffect(() => {
    sent.cover(covered)
    return () => sent.cover(false)
  }, [sent, covered])
  return useSyncExternalStore(sent.on, sent.all, sent.all)
}

/** What's kept of an order, yours or its. `whose`: the account it went to. `after`: the newest line of its log when it went. `waits`: it waits at a price, and is in a list of its own. */
export type Going = { whose: string; after: number; waits?: Waits | null }

/**
 * What the account says about every order on its way, each time it's read: also one on a market you're not looking at.
 * `opened`: what's said of one that's open now, for someone who's looking at something else. `row`: one at a price as it stands.
 */
export function hear<X extends Going>(sent: SentBook<X>, who: 'you' | 'agent', whose: string, a: Reading, opened: (s: Sent<X>, row?: RealAtPrice) => string): void {
  for (const [key, s] of Object.entries(sent.all())) {
    if ((s.is !== 'going' && s.is !== 'left') || s.whose !== whose) continue
    const row = s.waits ? rowOf({ waits: s.waits, symbol: s.symbol }, a.waits) : undefined
    // How it ended has been said: you cancelled it.
    if (row && heardOf(row.id)) {
      sent.forget(key)
      continue
    }
    const told = toldOf({ ...s, who }, a)
    if (told.is === 'waiting') continue
    if (told.is === 'open') sent.about(key, s).done(() => opened(s, row))
    else sent.about(key, s).refused(told.words)
    if (row?.endedAt != null) setHeard(row.id, row.is, row.words)
  }
}
/** Whether this order at a price is one of these, still on its way: then the page that sent it says what becomes of it (`hear`). Or one that was refused, and has been told: a reading had caught it as it went out. */
export const isSent = <X extends Going>(sent: SentBook<X>, o: RealAtPrice) => Object.values(sent.all()).some(s => s.waits != null && (s.is === 'going' || s.is === 'left' || (s.is === 'not' && o.is === 'failed')) && rowOf({ waits: s.waits, symbol: s.symbol }, [o]) != null)
