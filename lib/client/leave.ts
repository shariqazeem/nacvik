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
  localStorage: ['nacvik.start.v1', 'nacvik.first.v1', 'nacvik:marks', 'nacvik:marks:at'],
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

/** Under which key the browser keeps the address that the server has for its notifications (lib/client/push.ts). */
export const ADDRESS = 'nacvik:push'

/** What this browser gets notifications by, when it does. */
export const subscriptionOf = async (): Promise<PushSubscription | null> => {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

/** No more notifications here. The server hears of it, and the browser lets go of them by itself, whatever the server says. */
export async function stopHere(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const sub = await subscriptionOf().catch(() => null)
  // Kept when the server couldn't be told: the next visit says it (settleHere).
  const told = async () => {
    await post('/api/push', { action: 'unsubscribe', endpoint: sub!.endpoint })
    localStorage.removeItem(ADDRESS)
  }
  if (sub) await Promise.all([told().catch(() => null), sub.unsubscribe().catch(() => false)])
}
