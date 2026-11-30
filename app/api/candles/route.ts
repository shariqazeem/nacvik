import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { candlesFor } from '@/lib/markets/universe'
import { TFS, type Tf } from '@/lib/markets/types'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const tf = (req.nextUrl.searchParams.get('tf') ?? '1h') as Tf
  if (!TFS.includes(tf)) return fail('Unknown timeframe.')
  const all = req.nextUrl.searchParams.get('all') === '1'
  try {
    return json({ candles: await candlesFor(id, tf, all ? 500 : 200) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'No candles right now.', 502)
  }
}
