import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { syncState } from '@/lib/live/history'
import { importHistory } from '@/lib/live/learnreal'
import { realTrades } from '@/lib/live/realtrades'

export const dynamic = 'force-dynamic'

/**
 * Your Pacifica history, as your agent reads it. GET says how far the read has got; POST starts your first
 * read (it runs on after this answers, and asking again joins it). Reading is by your wallet's address and
 * needs no signature; guests have no Pacifica account to read.
 */
function stateOf(wallet: string) {
  const s = syncState(wallet)
  const trades = s.fills ? realTrades(wallet) : []
  const closed = trades.filter(t => t.closedAt != null && !t.truncated)
  const yours = closed.filter(t => t.who === 'you')
  return {
    ...s,
    trades: yours.length,
    elsewhere: yours.filter(t => t.source === 'pacifica').length,
    read: yours.filter(t => t.read != null).length,
    first: yours.length ? Math.min(...yours.map(t => t.openedAt)) : null,
    markets: [...new Set(yours.map(t => t.symbol))].length,
  }
}

export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (wallet.startsWith('guest_')) return json({ guest: true })
  return json(stateOf(wallet))
}

export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (wallet.startsWith('guest_')) return fail('Connect your Solana wallet: your agent reads the Pacifica history of that address.', 400)
  void importHistory(wallet)
  return json({ ...stateOf(wallet), running: true })
}
