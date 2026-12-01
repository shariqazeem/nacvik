import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { isGuest, sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const wallet = sessionWallet(req)
  return json({ wallet, guest: isGuest(wallet) })
}
