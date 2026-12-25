'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useHx } from '@/components/app/state'
import { tell, wrong } from '@/components/ui/tell'
import { useSignIn } from '@/components/wallet/Wallet'

/**
 * What a money step has asked for. It's kept outside the step: put away and opened again, it's still at it, so nothing is
 * asked for twice, and one that ends while you're looking at something else says so at the top of the screen. How it ended
 * is always known by then (lib/client/real.ts): while nobody has answered, it's still out.
 */
type Name = 'approve' | 'fees' | 'key' | 'limits' | 'withdraw'
/** Still out, or why it didn't go through. `of`: how many messages your wallet signs for it. */
type One = { going: boolean; words: string | null; of: number }

const all = new Map<Name, One>()
const subs = new Set<() => void>()
const put = (name: Name, one: One | null) => {
  if (one) all.set(name, one)
  else all.delete(name)
  subs.forEach(f => f())
}
const sub = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}
/** The steps on the screen, and what each does when its own has ended. */
const up = new Map<Name, (got: never) => void>()

export const askedNow = (name: Name) => all.get(name) ?? null
/** A step is on the screen from here on, until it calls what this gives back. */
export function standing<T>(name: Name, end: (got: T) => void) {
  const mine = end as (got: never) => void
  up.set(name, mine)
  return () => {
    if (up.get(name) === mine) up.delete(name)
    // Why it didn't go through was there to read.
    if (!all.get(name)?.going) put(name, null)
  }
}

/** Runs it, unless it's still out. `end` hears what came of it when its step isn't there any more. */
export async function begin<T>(name: Name, f: (here: () => boolean) => Promise<T>, end: (got: T) => void, of = 1): Promise<void> {
  if (all.get(name)?.going) return
  put(name, { going: true, words: null, of })
  let got: T
  try {
    got = await f(() => up.has(name))
  } catch (e) {
    const words = wrong(e)
    put(name, up.has(name) ? { going: false, words, of } : null)
    // What you said no to yourself is no news.
    if (!up.has(name) && !/^You declined /.test(words)) tell(words, 'error')
    return
  }
  put(name, null)
  ;((up.get(name) as ((got: T) => void) | undefined) ?? end)(got)
}

/**
 * For a step: `ask` does it, `going` while it's out, and `wrong` for the line over its button. `end` runs once it went
 * through: `here` says whether the step is still on the screen.
 */
export function useAsk<T = void>(name: Name, end: (got: T, here: boolean) => void) {
  const { v } = useHx()
  const { ready } = useSignIn()
  const one = useSyncExternalStore(sub, () => askedNow(name), () => null)
  const latest = useRef(end)
  useLayoutEffect(() => {
    latest.current = end
  })
  useEffect(() => standing<T>(name, got => latest.current(got, true)), [name])
  const setWrong = useCallback((words: string | null) => void (all.get(name)?.going || put(name, words ? { going: false, words, of: 1 } : null)), [name])
  const { example } = v.money
  /** `wallet`: it needs yours, so it's connected again if it isn't. `f` can ask whether the step is still there. */
  const ask = useCallback(
    (f: (here: () => boolean) => Promise<T>, { wallet = true, of = 1 }: { wallet?: boolean; of?: number } = {}) =>
      begin<T>(
        name,
        async here => {
          if (wallet && !example) await ready()
          return f(here)
        },
        got => latest.current(got, false),
        of,
      ),
    [name, example, ready],
  )
  return { ask, going: one?.going ?? false, of: one?.of ?? 1, wrong: one?.words ?? null, setWrong }
}

/** The button's words while nobody has answered, and what the step says then. */
export const CHECKING = 'Checking if it went through'
export const nobodyYet = (who: 'The exchange' | 'Nacvik') => `${who} hasn’t answered yet. Your account will show if it went through.`
