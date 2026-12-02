import { labRoute } from '@/lib/phoenix/guard'
import { state } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** Read-only: the Phoenix account, its trading key, collateral, positions and stops, and both balances. */
export const POST = labRoute(wallet => state(wallet))
