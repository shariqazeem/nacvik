import type { NextRequest } from 'next/server'
import { fail } from '@/lib/api'

export const dynamic = 'force-dynamic'

/**
 * A narrow Solana RPC for the browser: only the calls a deposit needs, sent on to the server's RPC, so
 * the page never hits a public endpoint's rate limit and no RPC key is exposed.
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

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const calls = Array.isArray(body) ? body : [body]
  if (!calls.length || calls.some(c => !c || typeof c.method !== 'string' || !ALLOWED.has(c.method))) return fail('Not an allowed RPC call.', 403)
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
  return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}
