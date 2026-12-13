import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { inheritedOf } from '@/lib/agent/inherit'
import { isCode, makePass, passesOf, revokePass } from '@/lib/agent/pass'

export const dynamic = 'force-dynamic'

const makes = perHour(20)

/** Your links that pass your agent on, and where your own agent's skill came from if it was passed on to you. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  return json({ passes: passesOf(wallet), inherited: inheritedOf(wallet) })
}

/** `{ name? }` makes a link for one person; `{ revoke: code }` takes an unused one back. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { name?: unknown; revoke?: unknown }
  try {
    if (b.revoke != null) {
      if (!isCode(b.revoke)) return fail('That link isn’t right.')
      if (!revokePass(wallet, b.revoke)) return fail('That link was already used or taken back.')
      return json({ passes: passesOf(wallet) })
    }
    if (b.name != null && typeof b.name !== 'string') return fail('A name is 3 to 24 letters, numbers or dashes.')
    if (!makes(wallet)) return fail('That’s a lot of links for one hour. Try again in a while.', 429)
    const pass = makePass(wallet, (b.name as string | undefined) ?? undefined)
    return json({ pass, passes: passesOf(wallet) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That link didn’t make. Try again.')
  }
}
