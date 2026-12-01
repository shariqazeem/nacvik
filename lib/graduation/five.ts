import type { SessionResult } from '@/lib/replay/engine'

/**
 * The Five: five blind Hard Days, drawn so a strategy that only ever goes one way can't pass (two
 * crashes, a pump, a quiet stretch and one at random). You sit them, and your agent sits the same five.
 * Each day passes on process, never profit. Pass four of five, never be liquidated (a liquidation fails
 * the exam outright), and trade at least three times across the five: sitting out a quiet day is a fine
 * decision, sitting out the whole exam is not.
 */

export type DayKind = 'crash' | 'pump' | 'quiet'
export type CatalogDay = { id: string; kind: DayKind }

export const FIVE = { lossPerTrade: 0.05, keepBalance: 0.9, afterLossCandles: 3, passDays: 4, minTrades: 3 }

/** Picks the exam's days from the ones you haven't seen; deterministic for a given seed. */
export function pickFive(catalog: CatalogDay[], seen: Set<string>, seed: number): CatalogDay[] | null {
  const fresh = catalog.filter(d => !seen.has(d.id))
  const rand = mulberry(seed)
  const take = (kind: DayKind | null, n: number, used: Set<string>) => {
    const pool = fresh.filter(d => (kind == null || d.kind === kind) && !used.has(d.id))
    const out: CatalogDay[] = []
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0])
    out.forEach(d => used.add(d.id))
    return out
  }
  const used = new Set<string>()
  const days = [...take('crash', 2, used), ...take('pump', 1, used), ...take('quiet', 1, used)]
  days.push(...take(null, 1, used))
  if (days.length < 5) return null
  // Shuffle so the order doesn't give the kind away.
  for (let i = days.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[days[i], days[j]] = [days[j], days[i]]
  }
  return days
}

export type DayCheck = { key: 'liquidated' | 'stop' | 'loss' | 'after-loss' | 'balance'; ok: boolean; text: string }

export function dayVerdict(r: SessionResult, startBalance: number): { pass: boolean; checks: DayCheck[]; trades: number; liquidated: boolean } {
  const liquidated = r.trades.some(t => t.reason === 'liquidated')
  const stops = r.trades.every(t => t.stop != null)
  const bigLoss = r.trades.some(t => (t.pnl ?? 0) < -FIVE.lossPerTrade * startBalance)
  let afterLoss = false
  for (let i = 1; i < r.trades.length; i++) {
    const prev = r.trades[i - 1]
    const t = r.trades[i]
    if ((prev.pnl ?? 0) < 0 && prev.closedAt != null && t.openAt - prev.closedAt <= FIVE.afterLossCandles && t.margin > prev.margin) afterLoss = true
  }
  const kept = r.balance >= FIVE.keepBalance * startBalance
  const checks: DayCheck[] = [
    { key: 'liquidated', ok: !liquidated, text: 'Never liquidated' },
    { key: 'stop', ok: stops, text: 'A stop loss on every trade' },
    { key: 'loss', ok: !bigLoss, text: 'No trade lost more than 5% of the balance' },
    { key: 'after-loss', ok: !afterLoss, text: 'No bigger trade straight after a loss' },
    { key: 'balance', ok: kept, text: 'Ended with at least 90% of the balance' },
  ]
  return { pass: checks.every(c => c.ok), checks, trades: r.trades.length, liquidated }
}

export function examVerdict(days: { pass: boolean; trades: number; liquidated: boolean }[]) {
  const passed = days.filter(d => d.pass).length
  const trades = days.reduce((s, d) => s + d.trades, 0)
  const liquidated = days.some(d => d.liquidated)
  const reason = liquidated ? 'A liquidation fails the Five outright.' : trades < FIVE.minTrades ? `At least ${FIVE.minTrades} trades across the five days.` : passed < FIVE.passDays ? `Passed ${passed} of 5: it takes ${FIVE.passDays}.` : null
  return { pass: reason == null, passed, trades, liquidated, reason }
}

function mulberry(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
