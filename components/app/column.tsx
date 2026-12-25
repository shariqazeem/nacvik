'use client'

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { useHx } from './state'
import { tell } from '@/components/ui/kit'
import type { SheetName } from '@/components/venue/store'
import { useSignIn } from '@/components/wallet/Wallet'
import { useSoon } from '@/components/screens/money/counted'
import { useAsking, useReading } from '@/components/screens/money/reading'
import { bring } from '@/lib/client/late'
import { useAccount } from './account'

/**
 * One thing to do, in the column on the right, over any page: connect a wallet, add USDC, let Nacvik place your orders,
 * change a limit. The page stays where it is, and gets its own words back when you're done. On a phone it takes the place
 * of the page's words, under the stage.
 *
 * Whoever wants one asks as before, with v.connect() or v.open('deposit'); what only Account has (money in and out, the
 * fees, your wallet) is opened with useColumn().show(). Its drawings are in components/screens/money, and come when they're needed.
 */
export type StepName = 'connect' | 'read' | 'deposit' | 'withdraw' | 'approve' | 'key' | 'limits' | Own
/** What only Account has: the store has no name for these. */
type Own = 'moves' | 'fees' | 'wallet'
type Column = {
  /** What stands in the column now; null when it's the page's own. The stage gives its ring the small place meanwhile. */
  at: StepName | null
  show: (s: StepName) => void
  shut: () => void
}

/** The store's names for them (components/venue/store.tsx). */
const OF: Partial<Record<Exclude<SheetName, null>, StepName>> = { onboard: 'read', deposit: 'deposit', withdraw: 'withdraw', approve: 'approve', key: 'key', limits: 'limits' }
const SHEET: Partial<Record<StepName, Exclude<SheetName, null>>> = { read: 'onboard', deposit: 'deposit', withdraw: 'withdraw', approve: 'approve', key: 'key', limits: 'limits' }

export const Column = createContext<Column>({ at: null, show: () => {}, shut: () => {} })
export const useColumn = () => useContext(Column)

export type StepsProps = { at: Exclude<StepName, 'connect'> }

/** Signed in, and nobody knows yet whether there's anything to read: after so many milliseconds it says that it's reading. */
const PATIENCE = 2600

export function useColumnState(path: string) {
  const { v } = useHx()
  const signIn = useSignIn()
  const account = useAccount()
  const [own, setOwn] = useState<Own | null>(null)
  const sheet = (v.sheet && OF[v.sheet]) || null
  const asked: StepName | null = signIn.asking ? 'connect' : (sheet ?? own)

  const { open, close, connect } = v
  const leave = signIn.shut
  const show = useCallback(
    (s: StepName) => {
      if (s === 'connect') return connect()
      const name = SHEET[s]
      setOwn(name ? null : (s as Own))
      if (name) open(name)
      else close()
    },
    [connect, open, close],
  )
  const shut = useCallback(() => {
    leave()
    close()
    setOwn(null)
  }, [leave, close])
  useEffect(() => {
    if (sheet) setOwn(null)
  }, [sheet])

  // Everything but the wallet needs an account: without one, that comes before it.
  const stranger = asked != null && asked !== 'connect' && v.known && !account
  useEffect(() => {
    if (!stranger) return
    setOwn(null)
    close()
    connect()
  }, [stranger]) // eslint-disable-line react-hooks/exhaustive-deps

  // Another page: whatever was half done here is put away.
  const here = useRef(path)
  useEffect(() => {
    if (here.current === path) return
    here.current = path
    shut()
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps

  // The drawings come once you have an account, or your wallet is being asked for one: before you reach for them. Until
  // they're here the page keeps its words.
  const [Steps, setSteps] = useState<ComponentType<StepsProps> | null>(null)
  const wanted = asked != null && asked !== 'connect'
  const coming = signIn.asks != null
  useEffect(() => {
    if (Steps || !(wanted || account || coming)) return
    let on = true
    const load = () => import('@/components/screens/money/steps')
    const get = () =>
      (wanted ? bring(load) : load()).then(
        m => on && setSteps(() => m.default),
        () => {
          if (!on || !wanted) return
          tell('That didn’t load. Check your connection and try again.', 'error')
          shut()
        },
      )
    const t = setTimeout(get, wanted || coming ? 0 : 1200)
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [Steps, wanted, account, coming]) // eslint-disable-line react-hooks/exhaustive-deps

  // You've just signed in: the way in stays where it is until what comes next is here, and until it's known whether you
  // have trades to read. Someone who has none never sees that step.
  const first = asked === 'read'
  const { unsure } = useReading()
  useAsking(first && unsure)
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!first) return setLate(false)
    const t = setTimeout(() => setLate(true), PATIENCE)
    return () => clearTimeout(t)
  }, [first])
  const was = useRef<StepName | null>(null)
  // (The list of wallets is wanted until the page knows who you are, and the store asks for what comes next in that same
  // moment: components/wallet/Core.tsx. So nothing else ever stands here in between.)
  const signed = first && was.current === 'connect' && (!Steps || (unsure && !late))
  const at: StepName | null = stranger ? null : signed ? 'connect' : asked === 'connect' || Steps ? asked : null
  useEffect(() => void (was.current = at), [at])
  useSoon(asked === 'read' || signIn.asks === 'in')

  const column = useMemo<Column>(() => ({ at, show, shut }), [at, show, shut])
  return { column, Steps, signed }
}

/** Where you were: the button you pressed gets its focus back, and on a phone the page its place. Goes after useBack: the page's entry has to remember how far down you were. */
export function useStand(at: StepName | null) {
  const open = at != null
  const from = useRef<HTMLElement | null>(null)
  const y = useRef<number | null>(null)
  const was = useRef(false)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    if (open) {
      from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (!window.matchMedia('(max-width: 759px)').matches) return
      y.current = window.scrollY
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    if (y.current != null) window.scrollTo({ top: y.current, behavior: 'instant' })
    y.current = null
    const el = from.current
    from.current = null
    // Unless you've moved on by yourself: a press somewhere else has its own focus.
    if (el?.isConnected && (document.activeElement === document.body || !document.activeElement)) el.focus({ preventScroll: true })
  }, [open])
}
