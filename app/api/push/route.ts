import type { NextRequest } from 'next/server'
import { takeAlerts } from '@/lib/alerts'
import { fail, json, signedIn } from '@/lib/api'
import { db } from '@/lib/db'
import { spotsOf } from '@/lib/spots'
import { pushCount, pushKey, subscribe, tellPractice, tellsPractice, unsubscribe, walletOfEndpoint, type PushSubscriptionInput } from '@/lib/push/notify'

export const dynamic = 'force-dynamic'

/** This server's public push key (null when it can't send), how many of your browsers get notifications, and whether you hear of its practice trades. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  return json({ publicKey: pushKey(), browsers: wallet ? pushCount(wallet) : 0, practice: wallet ? tellsPractice(wallet) : false })
}

/**
 * Notifications on for this browser ({ action: 'subscribe', subscription }) or off ({ action: 'unsubscribe',
 * endpoint }). A service worker that swaps its subscription sends { action: 'subscribe', subscription,
 * replaces }, and is known by the one it replaces when there's no session. { action: 'practice', on } is for all your
 * browsers: whether they hear of its practice trades too. A subscription can say so with it, { practice: true }. `lines`:
 * what's drawn in this browser, for the alerts it asked for before a wallet connected (lib/alerts.ts, takeAlerts).
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; subscription?: PushSubscriptionInput; endpoint?: unknown; replaces?: unknown; lines?: unknown; on?: unknown; practice?: unknown }
  if (b.action === 'practice') {
    const me = signedIn(req)
    if (!me) return fail('Sign in first.', 401)
    if (typeof b.on !== 'boolean') return fail('Turn it on or off.')
    tellPractice(me, b.on)
    return json({ ok: true, practice: b.on })
  }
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
  // Said before the first notice goes out: it names what you'll hear of.
  const too = b.practice === true && signedIn(req) != null && !tellsPractice(wallet)
  if (too) tellPractice(wallet, true)
  try {
    // Price alerts this browser asked for before a wallet connected here go along, in the same step: one that's met meanwhile still finds its browser.
    const on = db()
      .transaction(() => {
        const had = [typeof b.subscription?.endpoint === 'string' ? b.subscription.endpoint : null, replaces].map(walletOfEndpoint)
        const on = subscribe(wallet, b.subscription, replaces)
        had.forEach(from => from && takeAlerts(from, wallet, spotsOf(b.lines)))
        return on
      })
      .immediate()
    return json({ ok: true, ...on })
  } catch (e) {
    if (too) tellPractice(wallet, false)
    return fail(e instanceof Error ? e.message : 'Notifications didn’t turn on. Try again in a moment.')
  }
}
