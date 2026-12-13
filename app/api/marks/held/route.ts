import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { heldFor } from '@/lib/agent/marks'

export const dynamic = 'force-dynamic'

/**
 * GET: whether your marks hold after you draw them (lib/agent/marks.ts, heldFor): how many times price came to the
 * levels, zones and lines on your charts since you drew them, and how often it turned or went through.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (wallet.startsWith('guest_')) return json({ held: null })
  try {
    return json({ held: await heldFor(wallet) })
  } catch (e) {
    console.error('marks held', e instanceof Error ? e.message : e)
    return json({ held: null })
  }
}
