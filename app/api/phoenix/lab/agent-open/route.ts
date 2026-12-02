import { labRoute } from '@/lib/phoenix/guard'
import { agentOpenWithStop } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** The agent buys 0.10 SOL at market with a stop 5% below on Phoenix, signed by the agent key alone. */
export const POST = labRoute(wallet => agentOpenWithStop(wallet))
