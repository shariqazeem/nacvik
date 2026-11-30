import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  return json({ wallet: sessionWallet(req) })
}
