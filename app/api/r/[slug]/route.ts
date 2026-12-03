import { NextResponse, type NextRequest } from 'next/server'
import { publicAgent } from '@/lib/agent/public'

export const dynamic = 'force-dynamic'

/**
 * A public agent's page, for anyone: its record beside its trader's, its Playbook, its steps and its real
 * orders. No such agent, or one switched off, is a 200 with null, so the page's "no such agent" stays quiet.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  const agent = publicAgent(slug)
  return NextResponse.json(agent, { headers: { 'cache-control': agent ? 'public, max-age=15, stale-while-revalidate=60' : 'no-store' } })
}
