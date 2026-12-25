import type { NextRequest } from 'next/server'
import { clientIp, fail, json, mayReadNow, signedIn } from '@/lib/api'
import { historyState, importHistory } from '@/lib/live/learnreal'

export const dynamic = 'force-dynamic'

/**
 * Your Pacifica history, as your agent reads it. GET says how far the read has got; POST starts your first
 * read (it runs on after this answers, and asking again joins it). Reading is by your wallet's address and
 * needs no signature; an old practice session has no Pacifica account to read.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  if (wallet.startsWith('guest_')) return json({ guest: true })
  return json(historyState(wallet))
}

export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  if (wallet.startsWith('guest_')) return fail('Connect your Solana wallet: your agent reads the trading history of that address.', 400)
  if (!mayReadNow(clientIp(req))) return json(historyState(wallet))
  void importHistory(wallet)
  return json({ ...historyState(wallet), importing: true })
}
