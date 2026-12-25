'use client'

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useVenue, type Money, type Pos } from '@/components/venue/store'
import { fateOf } from './fate'
import { createSent, useSent } from './sent'

/** Now, in seconds, looked at every few seconds while something on the screen counts on it. */
export function useClock(on: boolean, every = 5_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!on) return
    const look = () => setNow(Math.floor(Date.now() / 1000))
    look()
    const id = setInterval(look, every)
    return () => clearInterval(id)
  }, [on, every])
  return now
}

/** True once something has been so for a while: what's over in a moment isn't worth a word. */
export function useLasting(on: boolean, ms = 800): boolean {
  const [is, setIs] = useState(false)
  useEffect(() => {
    if (!on) return setIs(false)
    const t = setTimeout(() => setIs(true), ms)
    return () => clearTimeout(t)
  }, [on, ms])
  return is && on
}

/** How long a button says it's opening or closing before it says that it's still finding out. */
export const LONG = 12_000
/** True once it's been so long since `at` (ms). null: nothing to wait for. */
export function usePast(at: number | null, ms: number): boolean {
  const [past, setPast] = useState<number | null>(null)
  useEffect(() => {
    if (at == null) return
    const t = setTimeout(() => setPast(at), Math.max(0, at + ms - Date.now()))
    return () => clearTimeout(t)
  }, [at, ms])
  return at != null && past === at
}

/** "Last read 40 s ago", once what's on screen is that old. null while it's fresh. `at` in milliseconds, 0 before the first. */
export function useOld(at: number, after = 25_000): string | null {
  const [now, setNow] = useState(0)
  useEffect(() => {
    const look = () => setNow(Date.now())
    look()
    const id = setInterval(look, 5_000)
    return () => clearInterval(id)
  }, [at])
  const old = now - at
  if (!at || old < after) return null
  return old < 90_000 ? `Last read ${Math.round(old / 5000) * 5} s ago` : `Last read ${Math.round(old / 60_000)} min ago`
}

/** A trade, whichever reading it comes from: an account has one at most on a market. When it opened can differ from reading to reading. */
export const keyOf = (p: Pick<Pos, 'symbol' | 'side'>) => `${p.symbol}:${p.side}`

/** Your closes on their way, each by its own trade. */
const closes = createSent()
/** It's still there this long after the exchange took it, or after the press (ms). */
const STAYS = 24_000
const STILL = 'Your account still shows it open. Look again in a moment.'

/**
 * Closing a trade: from the press until it has left the account. When nobody can say whether it closed, it says that it's
 * checking, and the account decides; it's never sent twice by itself. `open`: everything open where it is, when that isn't
 * your account. `covered`: something lies over the page.
 */
export function useClose(p: Pos | null, close: Money['close'], o: { open?: Pos[]; covered?: boolean } = {}) {
  const { positions } = useVenue()
  const open = useMemo(() => o.open ?? positions(), [o.open, positions])
  const of = p ? keyOf(p) : null
  const all = useSent(closes, of, o.covered)
  const it = of ? all[of] : undefined
  const slow = usePast(it?.is === 'going' ? it.at : null, LONG)

  // Your account decides, also about one you're not looking at: it's gone, or it's still there after a while.
  const latest = useRef(open)
  useLayoutEffect(() => {
    latest.current = open
  })
  const [turn, look] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let next = Infinity
    for (const [key, s] of Object.entries(all)) {
      if (!open.some(x => keyOf(x) === key)) closes.forget(key)
      else if (s.is === 'going') {
        const due = s.ended == null || s.taken ? (s.ended ?? s.at) + STAYS : s.ended + LONG
        if (Date.now() < due) next = Math.min(next, due)
        else closes.about(key, s).refused(s.words ?? STILL)
      }
    }
    if (next === Infinity) return
    const t = setTimeout(look, next - Date.now())
    return () => clearTimeout(t)
  }, [all, open, turn])

  return {
    going: it?.is !== 'going' ? null : slow || (it.ended != null && !it.taken) ? ('checking' as const) : ('closing' as const),
    no: it?.is === 'not' ? it.words : null,
    run: async () => {
      if (!p || !of || closes.all()[of]?.is === 'going') return
      const mine = closes.send(of, { of, symbol: p.symbol })
      try {
        await close(p.symbol)
        mine.taken()
      } catch (e) {
        // It has left the account meanwhile: that's what you asked for, whatever this says.
        if (!closes.all()[of] && !latest.current.some(x => keyOf(x) === of)) return
        const words = e instanceof Error && e.message ? e.message : 'It didn’t close. Try again.'
        // "There's no open position any more" is an answer too: the next reading takes it away.
        if (fateOf(words) === 'unknown' || /^There’s no open/.test(words)) mine.unsure(words)
        else mine.refused(words)
      }
    },
  }
}
