import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { marketsServed, searchServed } from '@/lib/markets/served'

export const dynamic = 'force-dynamic'

/**
 * With `q`: perps and Solana tokens matching it. Without: every perp and what's trending on Solana. When
 * Pacifica is slow the last good answer is served (`stale`, with `asOf` in Unix seconds) while a fresh one
 * loads; with none yet, a failed load gets one more quick try, and only then a 503.
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 64).trim()
  try {
    if (q) {
      const r = await searchServed(q)
      return json({ results: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
    }
    const r = await marketsServed()
    return json({ ...r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('Markets are slow to load right now. Try again in a moment.', 503)
  }
}
