import { post } from './hooks'

/**
 * Signing out, as far as this browser goes: whoever sits down here next begins with nothing of yours. Not what you
 * answered, practised or drew, which went to your account as you connected and would go to theirs too; not what you were
 * typing; and your agent's notifications don't come to this screen any more.
 *
 * What belongs to the browser stays: night, the candles' colour, the indicators, the wallet used last, prices. So does what's kept under
 * your own address, for when you come back.
 */
export const YOURS = {
  localStorage: ['nacvik.start.v1', 'nacvik.first.v1', 'nacvik:marks'],
  sessionStorage: ['nv-words'],
} as const

export function forgetYou() {
  for (const at of ['localStorage', 'sessionStorage'] as const)
    try {
      YOURS[at].forEach(key => window[at].removeItem(key))
    } catch {
      // A private window that keeps nothing.
    }
}

/** What this browser gets notifications by, when it does. */
export const subscriptionOf = async (): Promise<PushSubscription | null> => {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

/** No more notifications here. The server hears of it, and the browser lets go of them by itself, whatever the server says. */
export async function stopHere(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const sub = await subscriptionOf().catch(() => null)
  if (sub) await Promise.all([post('/api/push', { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => null), sub.unsubscribe().catch(() => false)])
}
