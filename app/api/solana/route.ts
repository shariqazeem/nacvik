import type { NextRequest } from 'next/server'
import { deadline } from '@/lib/deadline'
import { clientIp, fail, perHour } from '@/lib/api'
import { justLooking, LOOKING } from '@/lib/open'

export const dynamic = 'force-dynamic'

/**
 * A narrow Solana RPC for the browser: only the calls a deposit needs, sent on to the server's RPC, so
 * the page never hits a public endpoint's rate limit and no RPC key is exposed.
 *
 * Counted per address: a deposit makes at most about 170 calls (its status, checked every 1.5 s for two
 * minutes at worst), so the hourly limit only stops someone using the server's RPC as their own.
 */

const RPC = process.env.SOLANA_RPC ?? 'https://api.mainnet-beta.solana.com'
const ALLOWED = new Set([
  'getLatestBlockhash',
  'sendTransaction',
  'simulateTransaction',
  'getSignatureStatuses',
  'getBlockHeight',
  'getBalance',
  'getAccountInfo',
  'getTokenAccountBalance',
  'getTokenAccountsByOwner',
  'getFeeForMessage',
  'getMinimumBalanceForRentExemption',
  'isBlockhashValid',
  'getSlot',
  'getEpochInfo',
  'getGenesisHash',
])
const MAX_BATCH = 20
const perAddress = perHour(1_200)

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const calls = Array.isArray(body) ? body : [body]
  if (!calls.length || calls.length > MAX_BATCH || calls.some(c => !c || typeof c.method !== 'string' || !ALLOWED.has(c.method))) return fail('Not an allowed RPC call.', 403)
  if (justLooking() && calls.some(c => c.method === 'sendTransaction')) return fail(LOOKING, 403)
  const ip = clientIp(req)
  for (let i = 0; i < calls.length; i++) if (!perAddress(ip)) return fail('Too many requests from here. Try again in a few minutes.', 429)
  const [status, text] = await deadline(20_000, async signal => {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    return [r.status, await r.text()] as const
  })
  return new Response(text, { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}
