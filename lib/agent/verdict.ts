import { db, now } from '@/lib/db'
import { marketContext } from '@/lib/coingecko'
import type { Side } from '@/lib/practice/math'
import { budgetLeft } from './budget'
import { callTrade, ClaudeBudgetError, claudeOn } from './claude'
import type { Strategy } from './learn'
import type { MarketRead } from './read'
import { step, type Account } from './steps'

/**
 * Claude's yes or no on a setup your strategy found, practice and real, remembered per wallet, account and
 * market so a setup that lasts doesn't ask Claude every minute: a no stands for half an hour and a yes for
 * ten minutes, unless the setup changes (the side, the trend, the moment it acts on, RSI by ten points) or
 * the price moves 1%. No Claude means no trade: the strategy's rules find setups, they never take one
 * alone.
 */

export const NO_FOR_SEC = 1800
export const YES_FOR_SEC = 600
const MOVED = 0.01

export type Verdict = { take: boolean; why: string; by: 'claude'; fresh: boolean }

/** The call to Claude, kept swappable so tests can answer for it without the network. */
export const verdictDeps = { callTrade }

let ready = false
function table() {
  if (ready) return
  db().exec(
    'CREATE TABLE IF NOT EXISTS agent_verdicts (wallet TEXT NOT NULL, account TEXT NOT NULL, market_id TEXT NOT NULL, side TEXT NOT NULL, take INTEGER NOT NULL, why TEXT NOT NULL, sig TEXT NOT NULL, mark REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (wallet, account, market_id))',
  )
  ready = true
}

/** What makes two reads the same setup. */
export function setupSig(side: Side, r: MarketRead): string {
  const moments = [r.bouncedSupport && 'bounce', r.rejectedResistance && 'reject', r.heldPullbackUp && 'held-up', r.heldPullbackDown && 'held-down'].filter(Boolean).join('+')
  return `${side}|${r.trend ?? '-'}|${moments || '-'}|${r.rsi15m == null ? '-' : Math.round(r.rsi15m / 10)}`
}

export type VerdictAsk = {
  wallet: string
  account: Account
  marketId: string
  symbol: string
  side: Side
  /** What the strategy found, in words. */
  found: string
  strategy: Strategy
  /** Your rules in force, in words. */
  rules: string[]
  read: MarketRead
  mark: number
  recentTrades: unknown
  money: unknown
}

/**
 * Take it or pass. Null when Claude can't be asked: none on this server, today's Claude budget spent
 * (./budget.ts), an error or a timeout. Then nothing is traded or proposed, practice or real, and nothing
 * is remembered, so the next look asks again. A spent budget stops a remembered yes too, and says so once
 * a day in the log.
 */
export async function verdictFor(o: VerdictAsk): Promise<Verdict | null> {
  if (!claudeOn()) return null
  if (!budgetLeft()) {
    paused(o.wallet, o.account)
    return null
  }
  table()
  const sig = setupSig(o.side, o.read)
  const t = now()
  const hit = db().prepare('SELECT * FROM agent_verdicts WHERE wallet = ? AND account = ? AND market_id = ?').get(o.wallet, o.account, o.marketId) as
    | { side: string; take: number; why: string; sig: string; mark: number; at: number }
    | undefined
  if (hit && hit.sig === sig && Math.abs(o.mark - hit.mark) / o.mark < MOVED && t - hit.at < (hit.take ? YES_FOR_SEC : NO_FOR_SEC)) {
    return { take: Boolean(hit.take), why: hit.why, by: 'claude', fresh: false }
  }
  const s = o.strategy
  const v = await verdictDeps.callTrade({
    strategy: { headline: s.headline, rules: s.lines?.map(l => l.text) ?? s.rules, sides: s.sides, entry: s.entry, withTrendOnly: s.withTrendOnly, leverage: s.leverage, stopPct: s.stopPct, targetPct: s.targetPct },
    yourCorrections: o.rules,
    setup: { market: o.symbol, side: o.side, found: o.found, account: o.account === 'real' ? 'real USDC on Pacifica' : 'practice USDC' },
    read: o.read,
    coingecko: await marketContext(o.symbol).catch(() => null),
    yourRecentTrades: o.recentTrades,
    account: o.money,
  }).catch(e => {
    if (e instanceof ClaudeBudgetError) paused(o.wallet, o.account)
    else console.error('verdict', o.symbol, e instanceof Error ? e.message : e)
    return null
  })
  if (!v) return null
  const why = v.why.trim().slice(0, 240) || (v.take ? o.found : 'Passed.')
  db()
    .prepare(
      'INSERT INTO agent_verdicts (wallet, account, market_id, side, take, why, sig, mark, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(wallet, account, market_id) DO UPDATE SET side = excluded.side, take = excluded.take, why = excluded.why, sig = excluded.sig, mark = excluded.mark, at = excluded.at',
    )
    .run(o.wallet, o.account, o.marketId, o.side, v.take ? 1 : 0, why, sig, o.mark, t)
  return { take: v.take, why, by: 'claude', fresh: true }
}

/** Once a UTC day per account, why a setup it found went nowhere. */
function paused(wallet: string, account: Account) {
  step(wallet, account, 'manage', 'I’ve hit today’s Claude limit, and I don’t trade without Claude, so no trades or asks from me until 00:00 UTC.', {
    key: `budget:${Math.floor(now() / 86_400)}:${account}`,
    skipped: true,
  })
}
