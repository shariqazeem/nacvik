import { labRoute, signedTx } from '@/lib/phoenix/guard'
import { broadcast } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** A transaction the wallet signed (its own fee payer), sent to Solana through our RPC. */
export const POST = labRoute((wallet, body) => broadcast(wallet, signedTx(body)))
