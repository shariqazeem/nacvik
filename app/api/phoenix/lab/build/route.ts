import { labRoute } from '@/lib/phoenix/guard'
import { buildStep, isStep } from '@/lib/phoenix/lab'

export const dynamic = 'force-dynamic'

/** An unsigned transaction for the wallet to sign: fund, register, deposit, delegate, revoke, close or withdraw. */
export const POST = labRoute(async (wallet, body) => {
  if (!isStep(body.step)) throw new Error('Unknown step.')
  const amount = body.amount == null ? undefined : Number(body.amount)
  if (amount != null && !Number.isFinite(amount)) throw new Error('The amount must be a number.')
  return buildStep(wallet, body.step, { amount })
})
