import { db, now } from '@/lib/db'
import { pacMarkets, pacPrices } from '@/lib/markets/pacifica'
import { TAKER_FEE } from '@/lib/practice/math'
import { agentSize, agentSizeWhy, myLimitsNow, utcDay } from './limits'
import { pacAccount, type PacAccount } from './pacifica'
import { earnedFor } from './earnedof'
import { feeWith } from './builder'
import { builderOf } from './builderof'
import { ensure as liveTables } from './store'

/** Your Pacifica account, read at most every 30 seconds for calls. A read that fails is never kept. */
const reads = new Map<string, { at: number; p: Promise<PacAccount | null> }>()
function accountOf(wallet: string): Promise<PacAccount | null> {
  const hit = reads.get(wallet)
  if (hit && Date.now() - hit.at < 30_000) return hit.p
  const p = pacAccount(wallet)
  reads.set(wallet, { at: Date.now(), p })
  p.catch(() => {
    if (reads.get(wallet)?.p === p) reads.delete(wallet)
  })
  if (reads.size > 5_000) reads.clear()
  return p
}

export const NO_USDC_FOR_CALLS = 'Your account has no USDC right now. My calls are the size my real trades would be, so they start again when you add some.'

/**
 * The size of one of your agent's calls: the real trade it would place on your Pacifica account right now.
 * It counts what its real trades count (agentSize): your equity and free USDC, your risk and leverage limits,
 * its earned size ($25 to start) and 3×, the strategy's stop and Pacifica's smallest order. A call sized this way makes or
 * loses what that real trade would have, so its line and yours compare in dollars. When the real trade
 * couldn't be placed, there's no call either, and `why` says so in the agent's words. Null when Pacifica
 * didn't answer: it looks again next time.
 */
export async function callSize(
  wallet: string,
  o: { symbol: string; marginPct: number; leverage: number; stopPct: number; maxMarginUsd?: number | null },
): Promise<{ marginUsd: number; leverage: number } | { why: string } | null> {
  let read: [Awaited<ReturnType<typeof pacMarkets>>, Awaited<ReturnType<typeof pacPrices>>, PacAccount | null]
  try {
    read = await Promise.all([pacMarkets(), pacPrices(3_000), accountOf(wallet)])
  } catch {
    return null
  }
  const [markets, prices, account] = read
  const market = markets.find(m => m.symbol === o.symbol)
  const mark = prices.get(o.symbol)?.mark
  if (!market || !mark || !(mark > 0)) return null
  const equity = Number(account?.account_equity)
  if (!account || !(equity > 0)) return { why: NO_USDC_FOR_CALLS }
  liveTables()
  const row = db().prepare('SELECT mine FROM live_accounts WHERE wallet = ?').get(wallet) as { mine: string | null } | undefined
  // Pacifica's taker fee, and Nacvik's when the account approved it: calls are sized like real orders.
  const fee = feeWith(Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builderOf(wallet))
  const sizing = { equity, available: Number(account.available_to_spend), marginPct: o.marginPct, leverage: o.leverage, market, mark, maxMarginUsd: o.maxMarginUsd, mine: myLimitsNow(row?.mine ?? null, utcDay(now())), stopPct: o.stopPct, fee, perTradeUsd: earnedFor(wallet).perTradeUsd }
  const size = agentSize(sizing)
  if (size) return size
  const why = agentSizeWhy(sizing)
  return why ? { why } : null
}

/** Forget the account reads (tests, and after a deposit you just made). */
export function forgetCallReads(wallet?: string) {
  if (wallet) reads.delete(wallet)
  else reads.clear()
}
