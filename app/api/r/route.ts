import { NextResponse } from 'next/server'
import { publicAgents } from '@/lib/agent/public'

export const dynamic = 'force-dynamic'

/** The newest public agents, for anyone, signed in or not. */
export async function GET() {
  return NextResponse.json({ agents: publicAgents(20) }, { headers: { 'cache-control': 'public, max-age=15, stale-while-revalidate=60' } })
}
