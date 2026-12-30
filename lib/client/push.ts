'use client'

import { useCallback, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { post, reach, refused, useSession } from './hooks'
import { ADDRESS, stopHere, subscriptionOf } from './leave'
import { marksHere } from './marks'

/**
 * "Tell me when it asks": web push for your agent's asks, the trades it opens on its own, a stop or take
 * profit filling on one of its trades, and real trading stopping for the day; and, for whoever wants them,
 * its practice trades (`useToldOfPractice`). Notifications belong to this
 * browser and the wallet signed in on it (a sign-in with another wallet moves them, and signing out stops them).
 *
 * - `state`: 'on' (this browser gets them), 'off', 'denied' (blocked in the browser's settings; only the
 *   person can undo that there), or 'unsupported' (this browser can't, or the server can't send). It reads
 *   'unsupported' until it knows, on the server and on the first render too.
 * - `known`: it has found out. Until then a screen that has a switch for it keeps the switch's place.
 * - `needsHomeScreen`: on iPhone and iPad, Safari only gives notifications to Nacvik opened from the Home Screen.
 * - `enable()`: call it straight from a tap (browsers only ask for permission after one). Errors are plain
 *   sentences to show as they are.
 * - `disable()`: this browser stops getting them.
 */

export type PushState = 'unsupported' | 'off' | 'on' | 'denied'
type Read = { state: PushState; needsHomeScreen: boolean }

const UNKNOWN: Read = { state: 'unsupported', needsHomeScreen: false }

const supported = () => typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Safari on iPhone or iPad, in a tab rather than opened from the Home Screen. */
function iosTab(): boolean {
  if (typeof window === 'undefined') return false
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches
  return ios && !standalone
}

/** Whether this browser could show a notice, going by what it is: an app's own browser often can't. On an iPhone it can once Nacvik is on the Home Screen ('iphone'). */
export const canShow = (): boolean | 'iphone' => (supported() ? Notification.permission !== 'denied' : iosTab() && 'iphone')

let keyOnce: Promise<string | null> | null = null
/** This server's public push key, once per page; null when it can't send. */
function serverKey(): Promise<string | null> {
  keyOnce ??= reach('/api/push', { cache: 'no-store' }, 15_000)
    .then(r => (r.ok ? (r.json() as Promise<{ publicKey?: unknown }>) : null))
    .then(b => (typeof b?.publicKey === 'string' && b.publicKey ? b.publicKey : null))
    .catch(() => {
      keyOnce = null
      return null
    })
  return keyOnce
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** A subscription made with another server key can't receive from this one. Unknown counts as the same. */
function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

// The server hears about this browser once per page and wallet, so a sign-in with another wallet moves it,
// and a subscription the server dropped comes back.
// Whoever asks while it's on its way waits for the same answer, true once the account has this browser and its alerts.
const told = new Map<string, Promise<boolean>>()
function tell(wallet: string, sub: PushSubscription): Promise<boolean> {
  const k = `${wallet}|${sub.endpoint}`
  const same = told.get(k)
  if (same) return same
  const had = address()
  // What this browser asked for without a wallet goes along: by its address, also when that has changed since, and only what still stands on a line of yours.
  const mine = post('/api/push', { action: 'subscribe', subscription: sub.toJSON(), lines: marksHere(), ...(had && had !== sub.endpoint ? { replaces: had } : {}) }).then(
    () => (knows(sub.endpoint), true),
    () => (told.delete(k), false),
  )
  told.set(k, mine)
  return mine
}

/** The server has this address for this browser now; null: none. */
export function knows(address: string | null) {
  try {
    if (address) localStorage.setItem(ADDRESS, address)
    else localStorage.removeItem(ADDRESS)
  } catch {
    // A private window that keeps nothing.
  }
}
function address(): string | null {
  try {
    return localStorage.getItem(ADDRESS)
  } catch {
    return null
  }
}
/**
 * Blocked here, or let go of by the browser, since the server last heard: it's told, so it no longer counts on this browser
 * and nothing says that it would ring here.
 */
export async function settleHere(): Promise<void> {
  const had = address()
  if (!had) return
  const sub = supported() && Notification.permission === 'granted' ? await subscriptionOf() : null
  if (sub?.endpoint === had) return
  told.clear()
  // Renewed by the browser itself, and its service worker may not have got the word out: what was asked for here goes along.
  // Not heard, the old address stays noted, and is said again: without the new one the server would let go of all of it.
  if (sub)
    await post('/api/push', { action: 'subscribe', subscription: sub.toJSON(), replaces: had }).catch(e => {
      if (!refused(e)) throw e
    })
  await post('/api/push', { action: 'unsubscribe', endpoint: had })
  knows(sub?.endpoint ?? null)
}

/** A browser that gets notifications already says so for the wallet connected now: what it asked for without one goes along (app/api/push). False when the server couldn't be told. */
export async function tellHere(wallet: string): Promise<boolean> {
  if (!supported() || Notification.permission !== 'granted') return true
  const sub = await subscriptionOf().catch(() => null)
  return !sub || tell(wallet, sub)
}

/** The promise, or an error once `ms` pass (a service worker that never starts). */
const within = <T,>(ms: number, p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timed out')), ms))])

async function read(wallet: string | null): Promise<Read> {
  if (!supported()) return { state: 'unsupported', needsHomeScreen: iosTab() }
  await settleHere().catch(() => null)
  const key = await serverKey()
  if (!key) return UNKNOWN
  if (Notification.permission === 'denied') return { state: 'denied', needsHomeScreen: false }
  const sub = await subscriptionOf()
  if (!sub || Notification.permission !== 'granted') return { state: 'off', needsHomeScreen: false }
  if (!sameKey(sub.options?.applicationServerKey, keyBytes(key))) {
    await sub.unsubscribe().catch(() => false)
    return { state: 'off', needsHomeScreen: false }
  }
  if (wallet) await tell(wallet, sub)
  return { state: 'on', needsHomeScreen: false }
}

/**
 * This browser's notifications, turned on if they aren't yet. Call it straight from a tap: the permission prompt comes
 * first. Errors are plain sentences to show as they are; `iphone` is the one for Safari in a tab.
 */
export async function turnOnHere(iphone: string): Promise<PushSubscription> {
  if (!supported()) throw new Error(iosTab() ? iphone : 'This browser can’t show notifications from Nacvik.')
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Notifications are blocked for Nacvik. Allow them in your browser’s site settings, then try again.' : 'Allow notifications for Nacvik in your browser, then tap it again.')
  const publicKey = await serverKey()
  if (!publicKey) throw new Error('Notifications aren’t set up on this server yet.')
  const want = keyBytes(publicKey)
  try {
    if (!(await navigator.serviceWorker.getRegistration('/'))) await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    const reg = await within(10_000, navigator.serviceWorker.ready)
    let had = await reg.pushManager.getSubscription()
    if (had && !sameKey(had.options?.applicationServerKey, want)) {
      await had.unsubscribe().catch(() => false)
      had = null
    }
    return had ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want }))
  } catch {
    throw new Error('Your browser didn’t turn notifications on. Try again in a moment.')
  }
}

export function usePush(): { state: PushState; known: boolean; needsHomeScreen: boolean; enable(practice?: boolean): Promise<void>; disable(): Promise<void> } {
  const qc = useQueryClient()
  const wallet = useSession().data?.wallet ?? null
  // A browser that has push but won't run a service worker here (private windows, some settings) reads as unsupported.
  const q = useQuery({ queryKey: ['push', wallet], queryFn: () => read(wallet).catch(() => UNKNOWN), staleTime: 30_000 })
  const state = q.data?.state ?? 'unsupported'

  // The service worker goes in ahead of the tap, so turning notifications on doesn't wait for it.
  useEffect(() => {
    if (!wallet || (state !== 'off' && state !== 'on')) return
    navigator.serviceWorker
      .getRegistration('/')
      .then(r => r ?? navigator.serviceWorker.register('/sw.js', { scope: '/' }))
      .catch(() => null)
  }, [wallet, state])

  const enable = useCallback(async (practice = false) => {
    if (supported() && !wallet) throw new Error('Sign in first.')
    const sub = await turnOnHere('On iPhone, add Nacvik to your Home Screen first (Share, then Add to Home Screen) and turn notifications on from there.').catch(e => {
      if (supported() && Notification.permission !== 'granted') qc.setQueryData<Read>(['push', wallet], { state: Notification.permission === 'denied' ? 'denied' : 'off', needsHomeScreen: false })
      throw e
    })
    await post('/api/push', { action: 'subscribe', subscription: sub.toJSON(), lines: marksHere(), ...(practice ? { practice } : {}) })
    told.set(`${wallet}|${sub.endpoint}`, Promise.resolve(true))
    knows(sub.endpoint)
    qc.setQueryData<Read>(['push', wallet], { state: 'on', needsHomeScreen: false })
    void qc.invalidateQueries({ queryKey: ['alerts'] })
  }, [qc, wallet])

  const disable = useCallback(async () => {
    if (!supported()) return
    await stopHere()
    qc.setQueryData<Read>(['push', wallet], { state: Notification.permission === 'denied' ? 'denied' : 'off', needsHomeScreen: false })
    // Without a browser that gets notices none of them can ring, and no bell says so.
    void qc.invalidateQueries({ queryKey: ['alerts'] })
  }, [qc, wallet])

  return { state, known: !q.isPending, needsHomeScreen: q.data?.needsHomeScreen ?? false, enable, disable }
}

/**
 * "Tell me when it trades": its practice trades too, each one your setup coming up. No money moves in them, so it's a
 * choice of its own, kept with your account and the same on all your browsers. `can`: this browser could say so, or could
 * once Nacvik is on the Home Screen. Call `turn` straight from a tap: the first time, the browser asks you.
 */
export function useToldOfPractice(): { on: boolean; can: boolean; known: boolean; turn(on: boolean): Promise<void> } {
  const qc = useQueryClient()
  const wallet = useSession().data?.wallet ?? null
  const { state, known, needsHomeScreen, enable } = usePush()
  const q = useQuery({
    queryKey: ['push-practice', wallet],
    queryFn: () => fetch('/api/push', { cache: 'no-store' }).then(async r => r.ok && ((await r.json()) as { practice?: unknown }).practice === true),
    enabled: Boolean(wallet),
    staleTime: 30_000,
  })
  const turn = useCallback(
    async (on: boolean) => {
      if (on && state !== 'on') await enable(true)
      else await post('/api/push', { action: 'practice', on })
      qc.setQueryData(['push-practice', wallet], on)
    },
    [qc, wallet, state, enable],
  )
  return { on: state === 'on' && q.data === true, can: state === 'on' || state === 'off' || needsHomeScreen, known: known && !q.isPending, turn }
}
