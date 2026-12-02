import { labRoute } from '@/lib/phoenix/guard'
import { mustFail } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** Simulated only: what the agent must not be able to do (or, after the revoke, anything at all). */
export const POST = labRoute((wallet, body) => mustFail(wallet, body.phase === 'revoked' ? 'revoked' : 'delegated'))
