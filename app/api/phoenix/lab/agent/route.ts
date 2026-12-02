import { labRoute } from '@/lib/phoenix/guard'
import { phoenixAgent } from '@/lib/phoenix/agent'

export const dynamic = 'force-dynamic'

/** The wallet's Phoenix agent, made on first use. Returns its address only, never its key. */
export const POST = labRoute(async wallet => {
  const a = phoenixAgent(wallet)
  return { address: a.address, created: a.created }
})
