import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { completeBind, liveView, prepareBind, setLimits, setLive } from '@/lib/live/live'
import { isGuest } from '@/lib/session'

export const dynamic = 'force-dynamic'

/** Your live setup: the Pacifica account, your agent's key, your limits and its live orders. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (isGuest(wallet)) return fail('Connect your Solana wallet to go live. Your practice comes with you.', 403)
  return json(await liveView(wallet))
}

type Body = { action?: string; signature?: string; timestamp?: number; expiryWindow?: number; maxLeverage?: number; maxPositionUsd?: number; dailyLossUsd?: number }

export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (isGuest(wallet)) return fail('Connect your Solana wallet to go live. Your practice comes with you.', 403)
  const b = (await req.json().catch(() => ({}))) as Body
  try {
    switch (b.action) {
      case 'prepare-bind':
        return json(prepareBind(wallet))
      case 'bind':
        if (!b.signature || !b.timestamp || !b.expiryWindow) return fail('Missing the signature.')
        await completeBind(wallet, b.signature, b.timestamp, b.expiryWindow)
        return json({ ok: true })
      case 'limits':
        setLimits(wallet, { maxLeverage: b.maxLeverage, maxPositionUsd: b.maxPositionUsd, dailyLossUsd: b.dailyLossUsd })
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
    return fail(e instanceof Error ? e.message : 'That didn’t work.')
  }
}
