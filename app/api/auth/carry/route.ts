import { fail } from '@/lib/api'

export const dynamic = 'force-dynamic'

/**
 * Passes that carried a guest's practice to another browser are gone with practice itself: in the other
 * browser, connect your Solana wallet, and your agent and its record are there.
 */
export async function POST() {
  return fail('Connect your Solana wallet in the other browser. Your agent and its record come with your wallet.', 410)
}
