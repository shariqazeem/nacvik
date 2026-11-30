import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { listPerps, searchMarkets, trendingTokens } from '@/lib/markets/universe'

export const dynamic = 'force-dynamic'

/** With `q`: perps and Solana tokens matching it. Without: every perp and what's trending on Solana. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 64)
  try {
    if (q.trim()) return json({ results: await searchMarkets(q) })
    const [perps, trending] = await Promise.all([listPerps(), trendingTokens()])
    return json({ perps, trending })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Markets are unavailable right now.', 502)
  }
}
