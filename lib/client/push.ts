'use client'

import { useCallback, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { post, useSession } from './hooks'

/**
 * "Tell me when it asks": web push for your agent's asks, the trades it opens on its own, a stop or take
 * profit filling on one of its trades, and real trading stopping for the day. Notifications belong to this
 * browser and the wallet signed in on it (a sign-in with another wallet moves them).
 *
 * - `state`: 'on' (this browser gets them), 'off', 'denied' (blocked in the browser's settings; only the
 *   person can undo that there), or 'unsupported' (this browser can't, or the server can't send). It reads
 *   'unsupported' until it knows, on the server and on the first render too.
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

let keyOnce: Promise<string | null> | null = null
/** This server's public push key, once per page; null when it can't send. */
function serverKey(): Promise<string | null> {
  keyOnce ??= fetch('/api/push', { cache: 'no-store' })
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
const told = new Set<string>()
async function tell(wallet: string, sub: PushSubscription) {
  const k = `${wallet}|${sub.endpoint}`
  if (told.has(k)) return
  told.add(k)
  await post('/api/push', { action: 'subscribe', subscription: sub.toJSON() }).catch(() => told.delete(k))
}

/** The promise, or an error once `ms` pass (a service worker that never starts). */
const within = <T,>(ms: number, p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timed out')), ms))])

const subscriptionOf = async (): Promise<PushSubscription | null> => {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

async function read(wallet: string | null): Promise<Read> {
  if (!supported()) return { state: 'unsupported', needsHomeScreen: iosTab() }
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

export function usePush(): { state: PushState; needsHomeScreen: boolean; enable(): Promise<void>; disable(): Promise<void> } {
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

  const enable = useCallback(async () => {
    if (!supported()) {
      throw new Error(iosTab() ? 'On iPhone, add Nacvik to your Home Screen first (Share, then Add to Home Screen) and turn notifications on from there.' : 'This browser can’t show notifications from Nacvik.')
    }
    if (!wallet) throw new Error('Sign in first.')
    // The permission prompt comes first, straight from the tap.
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    if (permission !== 'granted') {
      qc.setQueryData<Read>(['push', wallet], { state: permission === 'denied' ? 'denied' : 'off', needsHomeScreen: false })
      throw new Error(permission === 'denied' ? 'Notifications are blocked for Nacvik. Allow them in your browser’s site settings, then try again.' : 'Notifications stay off.')
    }
    const publicKey = await serverKey()
    if (!publicKey) throw new Error('Notifications aren’t set up on this server yet.')
    const want = keyBytes(publicKey)
    let sub: PushSubscription
    try {
      if (!(await navigator.serviceWorker.getRegistration('/'))) await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      const reg = await within(10_000, navigator.serviceWorker.ready)
      let had = await reg.pushManager.getSubscription()
      if (had && !sameKey(had.options?.applicationServerKey, want)) {
        await had.unsubscribe().catch(() => false)
        had = null
      }
      sub = had ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want }))
    } catch {
      throw new Error('Your browser didn’t turn notifications on. Try again in a moment.')
    }
    await post('/api/push', { action: 'subscribe', subscription: sub.toJSON() })
    told.add(`${wallet}|${sub.endpoint}`)
    qc.setQueryData<Read>(['push', wallet], { state: 'on', needsHomeScreen: false })
  }, [qc, wallet])

  const disable = useCallback(async () => {
    if (!supported()) return
    const sub = await subscriptionOf().catch(() => null)
    if (sub) {
      await post('/api/push', { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => null)
      await sub.unsubscribe().catch(() => false)
    }
    qc.setQueryData<Read>(['push', wallet], { state: Notification.permission === 'denied' ? 'denied' : 'off', needsHomeScreen: false })
  }, [qc, wallet])

  return { state, needsHomeScreen: q.data?.needsHomeScreen ?? false, enable, disable }
}
