import { db } from '@/lib/db'
import { relearn } from '@/lib/agent/trader'
import { withPriority } from '@/lib/markets/pacbudget'
import { soon, syncHistory, syncState, type SyncState } from './history'
import { readEntries, realTrades } from './realtrades'

/**
 * How your agent keeps up with your real trading. A first import reads your Pacifica history (up to 2,000
 * fills) and the chart at your recent entries, then relearns. What you trade after that comes over the live stream. The
 * engine's history round, every two minutes, makes the history itself the record: at once for an account where a trade of
 * your agent's has just closed, in its next round for one where the stream saw a trade, and now and then for the rest, so
 * what was traded elsewhere is found too. A round that finds a new trade reads its entry and relearns. Rounds never
 * overlap, and one wallet failing never stops the rest.
 */

const roundMs = () => Number(process.env.HISTORY_ROUND_MS ?? 120_000)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** An owner is here for this long after the last thing their page asked for. */
const HERE_MS = 10 * MIN
/**
 * How long after one look at an account's history comes the next: every ten minutes while its owner is here, each hour on
 * the day they were, then once a day. An account without a trade waits until they're back. Every look costs the same of
 * Pacifica's window, so a wallet that signed in once must not cost something for good.
 */
const everyMs = (goneMs: number, trades: boolean) => (goneMs < HERE_MS ? 10 * MIN : !trades ? Infinity : goneMs < DAY ? HOUR : DAY)
/** A round that has taken this long takes no more: the next one starts again with whoever comes first by then. */
const LONGEST_MS = 2 * MIN
const g = globalThis as unknown as { __historyRound?: { running: boolean; last: number }; __imports?: Map<string, Promise<void>> }
// The first round waits a full interval: after a deploy the web app warms its market caches first.
const round = (g.__historyRound ??= { running: false, last: Date.now() })
const imports = (g.__imports ??= new Map())

const isGuest = (w: string) => w.startsWith('guest_')

/** When an account's read last failed. With nobody there to wait for it, the next try is ten minutes later. */
const failedAt = new Map<string, number>()

/**
 * The accounts whose turn it is. First the ones where the live stream has seen a trade the history hasn't, then the ones
 * with trades whose owner is here, then those never read, and then the rest, the longest ago first. So however many
 * wallets have ever signed in, the ones people use come before them.
 */
export function dueNow(t = Date.now()): string[] {
  // Its tables, on a fresh database.
  syncState('')
  const news = 'EXISTS (SELECT 1 FROM pac_fills f WHERE f.wallet = u.wallet AND f.id > COALESCE(s.newest_fill, 0))'
  const rows = db()
    .prepare(
      `SELECT u.wallet, u.last_seen * 1000 AS seen, COALESCE(s.synced_at, 0) AS read, COALESCE(s.fills, 0) > 0 AS trades, ${news} AS news
       FROM users u LEFT JOIN pac_sync s ON s.wallet = u.wallet
       WHERE u.last_seen * 1000 > ? OR s.fills > 0 OR ${news}`,
    )
    .all(t - HERE_MS) as { wallet: string; seen: number; read: number; trades: number; news: number }[]
  const rank = (r: (typeof rows)[number]) => (r.news ? 0 : t - r.seen < HERE_MS ? (r.trades ? 1 : 2) : 3)
  return rows
    .filter(r => {
      if (isGuest(r.wallet)) return false
      const gone = t - r.seen
      if (gone >= HERE_MS && t - (failedAt.get(r.wallet) ?? 0) < 10 * MIN) return false
      return Boolean(r.news) || t - r.read >= everyMs(gone, Boolean(r.trades))
    })
    .sort((a, b) => rank(a) - rank(b) || a.read - b.read)
    .map(r => r.wallet)
}

/** One round: what's new for every account whose turn it is, the entries not yet read, and a relearn when either changed. */
export async function historyRound(): Promise<{ wallets: number; added: number }> {
  const began = Date.now()
  const all = began - round.last >= roundMs()
  if (round.running || (!all && !soon.size)) return { wallets: 0, added: 0 }
  round.running = true
  if (all) round.last = began
  let added = 0
  let wallets = 0
  const first = [...soon].filter(w => !isGuest(w))
  soon.clear()
  try {
    for (const w of new Set([...first, ...(all ? dueNow(began) : [])])) {
      if (!first.includes(w) && Date.now() - began > LONGEST_MS) break
      wallets++
      try {
        // Background: it waits for room in Pacifica's window, so it never takes what your next tap needs.
        const r = await withPriority('background', () => syncHistory(w))
        failedAt.delete(w)
        if (r.skipped) continue
        const reads = await readEntries(w, 10)
        if (r.added > 0 || reads > 0) relearn(w)
        added += r.added
      } catch {
        // Kept on the wallet's sync row; a later round tries again.
        failedAt.set(w, Date.now())
      }
    }
  } finally {
    round.running = false
  }
  return { wallets, added }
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
