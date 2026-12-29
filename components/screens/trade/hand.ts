'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import type { Side } from '@/lib/practice/math'

/**
 * What's in your hand right now: the dot, pulled into a trade, or one line of a trade. It changes with every frame of a
 * drag, so only the words that count from it listen here, and nothing else on the page renders while it moves.
 */
export type Held = {
  /** `entry`: an order that waits for its price, with its stop and target along with it. */
  what: 'pull' | 'stop' | 'target' | 'entry'
  side: Side
  /** The price it waits for, when it does. */
  at?: number | null
  /** Where its lines are at this moment. */
  stop: number | null
  target: number | null
}

export function createHand() {
  let now: Held | null = null
  const subs = new Set<() => void>()
  return {
    get: () => now,
    set(next: Held | null) {
      if (next === now) return
      now = next
      for (const fn of [...subs]) fn()
    },
    on(fn: () => void) {
      subs.add(fn)
      return () => void subs.delete(fn)
    },
  }
}
export type Hand = ReturnType<typeof createHand>

export const useHand = (): Hand => useState(createHand)[0]
/** Renders with every move. */
export const useHeld = (hand: Hand): Held | null => useSyncExternalStore(hand.on, hand.get, () => null)
/** What it was before a hand took hold, for as long as the hand is on it: nothing on the page moves meanwhile. `first`: for what a hand brings. */
export function useBefore<T>(held: boolean, value: T, first = value): T {
  const kept = useRef(held ? first : value)
  if (!held) kept.current = value
  return kept.current
}
/** Renders only when what's held changes, not where it is. */
export const useHolding = (hand: Hand): Held['what'] | null => useSyncExternalStore(hand.on, () => hand.get()?.what ?? null, () => null)
