import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { pushCount, pushKey, subscribe, unsubscribe, walletOfEndpoint, type PushSubscriptionInput } from '@/lib/push/notify'

export const dynamic = 'force-dynamic'

/** This server's public push key (null when it can't send), and how many of your browsers get notifications. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  return json({ publicKey: pushKey(), browsers: wallet ? pushCount(wallet) : 0 })
}

/**
 * Notifications on for this browser ({ action: 'subscribe', subscription }) or off ({ action: 'unsubscribe',
 * endpoint }). A service worker that swaps its subscription sends { action: 'subscribe', subscription,
 * replaces }, and is known by the one it replaces when there's no session.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; subscription?: PushSubscriptionInput; endpoint?: unknown; replaces?: unknown }
  if (b.action === 'unsubscribe') {
    if (typeof b.endpoint !== 'string' || !b.endpoint) return fail('Say which browser to turn off.')
    unsubscribe(b.endpoint)
    return json({ ok: true })
  }
  if (b.action !== 'subscribe') return fail('Turn notifications on or off.')
  const replaces = typeof b.replaces === 'string' && b.replaces ? b.replaces : null
  const wallet = signedIn(req) ?? walletOfEndpoint(replaces)
  if (!wallet) return fail('Sign in first.', 401)
  if (!pushKey()) return fail('Notifications aren’t set up on this server yet.', 503)
  try {
    return json({ ok: true, ...subscribe(wallet, b.subscription, replaces) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Notifications didn’t turn on. Try again in a moment.')
  }
}
