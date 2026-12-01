import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'
import { stepPlay, type Act } from '@/lib/days/days'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

/** Your move at the candle you're on (if any), then the next candles. The day's result comes with the last one. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Start practising first.', 401)
  const b = (await req.json().catch(() => ({}))) as { id?: number; act?: Act | null; n?: number }
  const id = Number(b.id)
  if (!Number.isInteger(id) || id <= 0) return fail('Which day?')
  const act = b.act && typeof b.act === 'object' && ['open', 'close', 'wait'].includes((b.act as { kind?: string }).kind ?? '') ? b.act : null
  return answer(() => stepPlay(wallet, id, act, b.n == null ? 1 : Number(b.n)))
}
