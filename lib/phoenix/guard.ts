import { NextResponse, type NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { justLooking } from '@/lib/open'
import { isGuest } from '@/lib/session'

/**
 * The Phoenix lab is off unless PHOENIX_LAB=1 on the server: then every lab route answers 404, so it's
 * never open to the public. When on, each route needs a signed-in wallet (not a guest). A copy to look around in
 * (lib/open.ts) never has it: nothing may be sent from there.
 */
export const labOn = () => process.env.PHOENIX_LAB === '1' && !justLooking()

export type LabBody = Record<string, unknown>

export function labRoute(run: (wallet: string, body: LabBody) => Promise<unknown>) {
  return async function POST(req: NextRequest) {
    if (!labOn()) return new NextResponse('Not found', { status: 404 })
    const wallet = signedIn(req)
    if (!wallet) return fail('Sign in with your wallet first.', 401)
    if (isGuest(wallet)) return fail('The lab needs your wallet, not a guest session.', 403)
    // When PHOENIX_LAB_WALLETS is set (comma-separated addresses), only those wallets may use the lab.
    const allowed = (process.env.PHOENIX_LAB_WALLETS ?? '').split(',').map(s => s.trim()).filter(Boolean)
    if (allowed.length && !allowed.includes(wallet)) return fail('This lab is open to the test wallet only.', 403)
    const body = (await req.json().catch(() => ({}))) as LabBody
    try {
      return json(await run(wallet, body ?? {}))
    } catch (e) {
      return fail(e instanceof Error ? e.message.slice(0, 600) : 'That didn’t work.')
    }
  }
}

/** A signed transaction from the browser: base64, and small enough to be one. */
export function signedTx(body: LabBody): string {
  const tx = body.tx
  if (typeof tx !== 'string' || !tx || tx.length > 2400 || !/^[A-Za-z0-9+/=]+$/.test(tx)) throw new Error('Send the signed transaction as base64.')
  return tx
}
