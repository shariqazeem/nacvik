import { labRoute, signedTx } from '@/lib/phoenix/guard'
import { sendRegister } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** The signed registration, sent through Phoenix's API, which adds its onboarder's signature. */
export const POST = labRoute((wallet, body) => sendRegister(wallet, signedTx(body)))
