import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { completeBind, liveView, prepareBind, setLive } from '@/lib/live/live'
import { pathOf } from '@/lib/live/real'
import { isGuest } from '@/lib/session'

export const dynamic = 'force-dynamic'

/**
 * The first version's live setup, kept working on top of real money (lib/live/real.ts); the app itself
 * uses /api/real. Limits are one set now, so 'limits' changes nothing.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (isGuest(wallet)) return fail('Connect your Solana wallet for real money. Your practice comes with you.', 403)
  return json(await liveView(wallet))
}

type Body = { action?: string; signature?: string; timestamp?: number; expiryWindow?: number; declared?: unknown }

export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (isGuest(wallet)) return fail('Connect your Solana wallet for real money. Your practice comes with you.', 403)
  const b = (await req.json().catch(() => ({}))) as Body
  try {
    switch (b.action) {
      case 'prepare-bind':
      case 'bind': {
        const p = pathOf(wallet)
        if (!p.ready) return fail(`Real money opens after ${p.needed} clean practice trades. You have ${p.clean}.`)
        if (b.action === 'prepare-bind') return json(prepareBind(wallet, { declared: b.declared === true }))
        if (!b.signature || !b.timestamp || !b.expiryWindow) return fail('Missing the signature.')
        await completeBind(wallet, b.signature, b.timestamp, b.expiryWindow, { declared: b.declared === true })
        return json({ ok: true })
      }
      case 'limits':
        return json({ ok: true })
      case 'start':
        setLive(wallet, 'on')
        return json({ ok: true })
      case 'pause':
        setLive(wallet, 'paused')
        return json({ ok: true })
      default:
        return fail('Unknown action.')
    }
  } catch (e) {
    return fail(e instanceof Error && e.constructor === Error ? e.message : 'That didn’t work.')
  }
}
