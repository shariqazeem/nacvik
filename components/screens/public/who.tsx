'use client'

import { useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useResult } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { usePublicAgent, type PublicAgent } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { usePass, type PassGone, type PassInfo } from '@/lib/client/pass'
import type { Trades } from '../past/trades'
import { asTrades, publicOf, theirsOf, type Theirs } from './theirs'

/** Whose pages these are. The layout of /r/<name> says it once, and each page under it asks. `alone`: no other is in public. */
type One = Theirs & { a: PublicAgent | null; alone?: boolean }
const Whose = createContext<One | null>(null)

export function useTheirs(): One {
  const t = useContext(Whose)
  if (!t) throw new Error('Not inside somebody’s pages.')
  return t
}

/**
 * A public agent. The server has read it already, so its page arrives whole; from then on it's read again every half
 * minute. `base` and `made`: a made-up one in the lab, at its own address, with nothing to read again.
 */
export function PublicOne({ first, base, made, alone, children }: { first: PublicAgent; base?: string; made?: boolean; alone?: boolean; children: ReactNode }) {
  const qc = useQueryClient()
  useState(() => qc.getQueryData(['public', 'agent', first.name]) ?? qc.setQueryData(['public', 'agent', first.name], first))
  // Taken off while you look: what you have stays.
  const a = usePublicAgent(made ? null : first.name).data ?? first
  const one = useMemo((): One => ({ ...publicOf(a, base), a, alone }), [a, base, alone])
  return <Whose.Provider value={one}>{children}</Whose.Provider>
}

/** What somebody made a link from, and where that stands. `state`: it's being read, it didn't load, there's no such link, they took it back (`from`), or it's here. */
type Passed = { code: string; state: 'loading' | 'failed' | 'none' | 'back' | 'here'; info: PassInfo | null; from: string | null }
const Link = createContext<Passed | null>(null)
export function usePassed(): Passed {
  const p = useContext(Link)
  if (!p) throw new Error('Not inside a link’s pages.')
  return p
}

/**
 * One that's passed on with a link, as it was that day. The server has read it, so its page arrives whole; `first` is
 * undefined where it hasn't. `base`: at another address, in the lab. While there's none to show, every page under it
 * says why (`none`).
 */
export function PassedOne({ code, first, base = `/pass/${code}`, none, children }: { code: string; first?: PassInfo | PassGone | null; base?: string; none: ReactNode; children: ReactNode }) {
  const q = usePass(code, first)
  const back = q.data?.status === 'revoked' ? q.data.name : null
  const info = q.data && q.data.status !== 'revoked' ? q.data : null
  const state: Passed['state'] = info ? 'here' : back != null ? 'back' : q.data === null ? 'none' : failed(q) ? 'failed' : 'loading'
  const one = useMemo((): One | null => {
    if (!info) return null
    const { name, ring, climb, strategy } = info
    return { ...theirsOf({ name: `${name}’s agent`, base, its: climb && climb.pot >= climb.need ? 'Ready' : 'Learning', ring, climb: climb ?? null, orders: [], practice: [], strategy }), a: null }
  }, [info, base])
  const link = useMemo(() => ({ code, state, info, from: back }), [code, state, info, back])
  return <Link.Provider value={link}>{one ? <Whose.Provider value={one}>{children}</Whose.Provider> : none}</Link.Provider>
}

/** What a link is to you: one you made, one you've taken, one that's gone, or one to take. Null: these aren't a link's pages. */
export function useLinkIs(): 'yours' | 'taken' | 'gone' | 'open' | null {
  const p = useContext(Link)?.info
  const { v } = useHx()
  if (!p) return null
  const me = v.signedIn && !v.guest ? v.me : null
  const has = me?.agent.learned?.inherited
  if (has && has.name === p.name && has.at === p.at) return 'taken'
  if (me?.public?.name === p.name) return 'yours'
  return p.status === 'open' ? 'open' : 'gone'
}

/** Its trades, as your own pages read them. */
export function useTheirTrades(): Trades {
  const t = useTheirs()
  const { v } = useHx()
  const { prices } = v
  const { priceOf, result } = useResult()
  return useMemo(() => asTrades(t, priceOf, result), [t, t.held.length ? prices : null]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The way on from somebody else's: to your own, or to making one. */
export function useOnward(): { href: string; words: string } {
  const { v } = useHx()
  return v.signedIn && !v.guest ? { href: '/agent', words: 'Your agent' } : { href: '/trade', words: 'Train your own' }
}
/** The same from its trades and its rules: one that's there to take, you take on its own page, which says what that ends. */
export function useInner(): { href: string; words: string } {
  const { base } = useTheirs()
  const on = useOnward()
  return useLinkIs() === 'open' ? { href: base, words: 'Take it' } : on
}
