import { db } from '@/lib/db'
import { relearn } from '@/lib/agent/trader'
import { withPriority } from '@/lib/markets/pacbudget'
import { syncHistory, syncState, syncedWallets, type SyncState } from './history'
import { readEntries, realTrades } from './realtrades'
import { ensure as liveTables } from './store'

/**
 * How your agent keeps up with your real trading. A first import reads your Pacifica history (up to 2,000
 * fills) and the chart at your recent entries, then relearns. After that, the engine's history round, every
 * two minutes, reads what's new for every wallet that has real money or history here (every ten minutes for an
 * account with no trades yet). A round that finds a
 * new trade reads its entry and relearns. Rounds never overlap, and one wallet failing never stops the rest.
 */

const ROUND_MS = Number(process.env.HISTORY_ROUND_MS ?? 120_000)
/** An account with no trades on Pacifica is looked at every ten minutes, not every round: each look costs the same as a busy account's. */
const QUIET_MS = 10 * 60_000
const g = globalThis as unknown as { __historyRound?: { running: boolean; last: number }; __imports?: Map<string, Promise<void>> }
// The first round waits a full interval: after a deploy the web app warms its market caches first.
const round = (g.__historyRound ??= { running: false, last: Date.now() })
const imports = (g.__imports ??= new Map())

const isGuest = (w: string) => w.startsWith('guest_')

function liveWallets(): string[] {
  liveTables()
  return (db().prepare('SELECT wallet FROM live_accounts').all() as { wallet: string }[]).map(r => r.wallet)
}

/** One round for every wallet: what's new, the entries not yet read, and a relearn when either changed. */
export async function historyRound(force = false): Promise<{ wallets: number; added: number }> {
  if (round.running || (!force && Date.now() - round.last < ROUND_MS)) return { wallets: 0, added: 0 }
  round.running = true
  round.last = Date.now()
  let added = 0
  const wallets = [...new Set([...syncedWallets(), ...liveWallets()])].filter(w => !isGuest(w))
  try {
    for (const w of wallets) {
      try {
        const s = syncState(w)
        if (!force && s.fills === 0 && s.syncedAt != null && Date.now() - s.syncedAt < QUIET_MS) continue
        // Background: it waits for room in Pacifica's window, so it never takes what your next tap needs.
        const r = await withPriority('background', () => syncHistory(w))
        if (r.skipped) continue
        const reads = await readEntries(w, 10)
        if (r.added > 0 || reads > 0) relearn(w)
        added += r.added
      } catch {
        // Kept on the wallet's sync row; the next round tries again.
      }
    }
  } finally {
    round.running = false
  }
  return { wallets: wallets.length, added }
}

/** How far your agent has read your Pacifica history: fills kept, your closed trades, those with the chart read at entry. */
export type HistoryState = SyncState & { importing: boolean; trades: number; elsewhere: number; read: number; first: number | null; markets: number }

export function historyState(wallet: string): HistoryState {
  const s = syncState(wallet)
  const yours = (s.fills ? realTrades(wallet) : []).filter(t => t.closedAt != null && !t.truncated && t.who === 'you')
  return {
    ...s,
    importing: imports.has(wallet),
    trades: yours.length,
    elsewhere: yours.filter(t => t.source === 'pacifica').length,
    read: yours.filter(t => t.read != null).length,
    first: yours.length ? Math.min(...yours.map(t => t.openedAt)) : null,
    markets: new Set(yours.map(t => t.symbol)).size,
  }
}

/**
 * Your first read: the whole history Pacifica gives, the chart at your last 60 entries, then a relearn. It
 * runs on after the request that asked for it has answered; asking again while it runs joins it.
 */
export function importHistory(wallet: string): Promise<void> {
  if (isGuest(wallet)) return Promise.resolve()
  const running = imports.get(wallet)
  if (running) return running
  const p = (async () => {
    try {
      // Background too: on your first sign-in this read is long, and approving trading must never wait behind it.
      await withPriority('background', () => syncHistory(wallet))
      relearn(wallet)
      // The chart at each entry makes the agent's read of your entries possible; it relearns as they land.
      for (let left = 60; left > 0; left -= 15) {
        const n = await readEntries(wallet, 15)
        if (n) relearn(wallet)
        if (n < 15) break
      }
    } catch {
      // The sync row keeps what went wrong, and the history round tries again.
    } finally {
      imports.delete(wallet)
    }
  })()
  imports.set(wallet, p)
  return p
}
