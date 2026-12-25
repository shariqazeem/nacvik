'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { WalletContextState } from '@solana/wallet-adapter-react'
import type { Connection } from '@solana/web3.js'
import { onlineManager } from '@tanstack/react-query'
import { reach, useSession } from '@/lib/client/hooks'
import { bring } from '@/lib/client/late'
import { forgetYou, stopHere } from '@/lib/client/leave'
import { onSeen, seen } from './seen'

/**
 * Sign in with a Solana wallet: connect, sign one message (no transaction, no fee), done. The session
 * lives in a cookie, so coming back doesn't need the wallet until you take your agent live.
 *
 * This is the light half, on every page. The wallet code itself (Core.tsx) is a third of everything a first
 * visit used to download, so it's fetched when it's needed: you reach for Connect, or you're signed in and
 * the page has gone quiet.
 */

/** Your wallet as it is now, and the connection its transactions go through. */
export type WalletBox = { wallet: WalletContextState; connection: Connection }
/** A wallet this browser has. */
export type Found = { name: string; icon: string }
/** What's going on with the one you picked: it's being opened, it asks you to connect, then to sign; then you're being signed in. */
export type Asks = null | 'open' | 'connect' | 'sign' | 'in'
/** What the wallet code says as it goes: the wallets it found, the one you picked, and what that one is asking you for. */
export type Saying = { found: Found[]; picked: string | null; asks: Asks; wrong: string | null }
export type CoreHandle = {
  box: () => WalletBox
  /** The same, connected: the wallet you used last is connected again if it isn't. */
  ready: () => Promise<WalletBox>
  /** Connects one of `found`, then asks it to sign the sign-in message, unless you're signed in with it already. */
  pick: (name: string) => void
  /** You left the list: a wallet that answers later signs nothing. */
  drop: () => void
}
export type CoreProps = {
  arrive: (c: CoreHandle | null) => void
  say: (s: Partial<Saying>) => void
  /** The list of wallets is wanted. */
  asking: boolean
  /** Signed in, or closed. */
  done: () => void
}
type SignIn = {
  /** Opens the list of wallets, or signs in with the one that's connected. */
  open: () => void
  /** Ends in a page loaded afresh. When the session didn't end, nothing did, and it throws why. */
  signOut: () => Promise<void>
  busy: boolean
  /** Fetches the wallet code ahead of time: on hover, or before a money sheet needs it. */
  warm: () => void
  /** The wallet, once its code is here. */
  wallet: () => Promise<WalletBox>
  /** The same, connected again if it's one you've used: call it from the press that needs a signature. */
  ready: () => Promise<WalletBox>

  /** The list of wallets is wanted. The column draws it (components/app/Connect.tsx). */
  asking: boolean
  /** Leaves it. */
  shut: () => void
  /** The wallets in this browser, the one you used last at the front. */
  found: Found[]
  picked: string | null
  asks: Asks
  /** Why it didn't go through, in a sentence. */
  wrong: string | null
  pick: (name: string) => void
}
const none: SignIn = { open: () => {}, signOut: async () => {}, busy: false, warm: () => {}, wallet: () => Promise.reject(new Error('No wallet here.')), ready: () => Promise.reject(new Error('No wallet here.')), asking: false, shut: () => {}, found: [], picked: null, asks: null, wrong: null, pick: () => {} }
const Ctx = createContext<SignIn>(none)
export const useSignIn = () => useContext(Ctx)
const NOTHING: Saying = { found: [], picked: null, asks: null, wrong: null }

export function WalletProviders({ children }: { children: ReactNode }) {
  const session = useSession()
  const [Core, setCore] = useState<ComponentType<CoreProps> | null>(null)
  const [here, setHere] = useState(false)
  const [asking, setAsking] = useState(false)
  const [said, setSaid] = useState(NOTHING)
  // Until the wallet code has its own list: who answered in this browser.
  const [early, setEarly] = useState<Found[]>([])
  const picks = useRef(0)
  const core = useRef<CoreHandle | null>(null)
  const coming = useRef<Promise<void> | null>(null)
  const waiting = useRef<((c: CoreHandle) => void)[]>([])

  const arrive = useCallback((c: CoreHandle | null) => {
    core.current = c
    setHere(c != null)
    if (c) waiting.current.splice(0).forEach(f => f(c))
  }, [])
  const say = useCallback((s: Partial<Saying>) => setSaid(x => ((Object.keys(s) as (keyof Saying)[]).every(k => s[k] === x[k]) ? x : { ...x, ...s })), [])
  const fetchCore = useCallback(() => {
    coming.current ??= import('./Core').then(
      m => setCore(() => m.default),
      e => {
        coming.current = null
        throw e
      },
    )
    return coming.current
  }, [])
  const get = useCallback(async () => {
    if (core.current) return core.current
    await bring(fetchCore).catch(() => {
      throw new Error('The wallet code didn’t load. Check your connection and try again.')
    })
    return core.current ?? new Promise<CoreHandle>(r => waiting.current.push(r))
  }, [fetchCore])

  const warm = useCallback(() => void fetchCore().catch(() => {}), [fetchCore])
  const wallet = useCallback(async () => (await get()).box(), [get])
  const ready = useCallback(async () => (await get()).ready(), [get])
  // The list is wanted from the first press; its wallets follow as soon as the code is here.
  const open = useCallback(() => {
    setSaid(x => ({ ...x, wrong: null }))
    setEarly(seen())
    setAsking(true)
    get().catch((e: Error) => say({ wrong: e.message }))
  }, [get, say])
  useEffect(() => (asking ? onSeen(() => setEarly(seen())) : undefined), [asking])
  const done = useCallback(() => setAsking(false), [])
  const shut = useCallback(() => {
    picks.current++
    core.current?.drop()
    say({ picked: null, asks: null, wrong: null })
    setAsking(false)
  }, [say])
  // Said at once; the wallet itself is asked as soon as its code is here, unless you've left by then.
  const pick = useCallback(
    (name: string) => {
      const mine = ++picks.current
      say({ picked: name, asks: core.current ? 'connect' : 'open', wrong: null })
      get().then(
        c => mine === picks.current && c.pick(name),
        (e: Error) => mine === picks.current && say({ picked: null, asks: null, wrong: e.message }),
      )
    },
    [get, say],
  )
  // Your session first: while that stands, everything does. Then this browser lets go of what's yours, and the page is
  // loaded afresh, so nothing of you is left in it either.
  const signOut = useCallback(async () => {
    const r = await reach('/api/auth/logout', { method: 'POST' }, 15_000).catch(() => null)
    if (!r?.ok) throw new Error('You’re still signed in: Nacvik didn’t answer. Try again in a moment.')
    onlineManager.setOnline(false) // this page is going: it asks for nothing any more
    const all = Promise.allSettled([stopHere(), core.current?.box().wallet.disconnect()])
    await Promise.race([all, new Promise(r => setTimeout(r, 2_000))])
    forgetYou()
    window.location.reload()
    await new Promise(() => {}) // and the button waits until it's gone
  }, [])

  // Signed in: money is a tap away, so the code comes once the page has settled.
  const mine = !!session.data?.wallet && !session.data.guest
  useEffect(() => {
    if (!mine) return
    const id = setTimeout(warm, 4_000)
    return () => clearTimeout(id)
  }, [mine, warm])

  // An old link into a wallet's browser may still carry ?carry= from the practice days: drop it from the
  // address, and open the wallet sheet, since you came here to sign in.
  useEffect(() => {
    const u = new URL(window.location.href)
    if (!u.searchParams.has('carry')) return
    u.searchParams.delete('carry')
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash)
    open()
  }, [open])

  const value = useMemo<SignIn>(
    () => ({ open, signOut, busy: said.asks != null, warm, wallet, ready, asking, shut, found: here ? said.found : early, picked: said.picked, asks: said.asks, wrong: said.wrong, pick }),
    [open, signOut, warm, wallet, ready, asking, shut, here, early, said, pick],
  )
  return (
    <Ctx.Provider value={value}>
      {children}
      {Core && <Core arrive={arrive} say={say} asking={asking} done={done} />}
    </Ctx.Provider>
  )
}
