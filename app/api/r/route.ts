import { NextResponse } from 'next/server'
import { publicAgents } from '@/lib/agent/public'

export const dynamic = 'force-dynamic'

/** Everyone gets the same list, so it's worked out once and kept for as long as a browser may keep it. */
let kept: { at: number; agents: ReturnType<typeof publicAgents> } | null = null

/** The newest public agents, for anyone, signed in or not. */
export async function GET() {
  if (!kept || Date.now() - kept.at > 15_000) kept = { at: Date.now(), agents: publicAgents(20) }
  return NextResponse.json({ agents: kept.agents }, { headers: { 'cache-control': 'public, max-age=15, stale-while-revalidate=60' } })
}
