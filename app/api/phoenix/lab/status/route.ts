import { labRoute } from '@/lib/phoenix/guard'
import { labStatus } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** Is the lab on, who's signed in, their agent (if made) and Phoenix's exchange status. */
export const POST = labRoute(wallet => labStatus(wallet))
