import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { publicOf, setPublic } from '@/lib/agent/public'

export const dynamic = 'force-dynamic'

/** Your agent's public setting: on or off, its name and page, and whether your wallet shows. Null until you choose. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  return json({ public: publicOf(wallet) })
}

/** Makes your agent public or private again: `{ on, name?, showWallet? }`. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { on?: unknown; name?: unknown; showWallet?: unknown }
  if (typeof b.on !== 'boolean') return fail('Say on or off.')
  if (b.name != null && typeof b.name !== 'string') return fail('A name is 3 to 24 letters, numbers or dashes.')
  if (b.showWallet != null && typeof b.showWallet !== 'boolean') return fail('Say whether your wallet shows.')
  try {
    return json({ public: setPublic(wallet, { on: b.on, name: b.name ?? undefined, showWallet: b.showWallet ?? undefined }) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That didn’t change. Try again.')
  }
}
