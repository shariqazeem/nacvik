import { db } from '@/lib/db'
import { isGuest } from '@/lib/session'

/**
 * When a guest signs in with a wallet, everything they did comes with them: balances, every trade, what
 * the agent learned and its history. Only into a wallet with no record of its own yet, so signing in on a
 * new device never overwrites a real record.
 */
export function adoptGuest(guest: string | null, wallet: string): boolean {
  if (!guest || !isGuest(guest) || guest === wallet || isGuest(wallet)) return false
  const d = db()
  const activity = (w: string) => (d.prepare('SELECT COUNT(*) AS n FROM positions WHERE wallet = ?').get(w) as { n: number }).n
  if (activity(guest) === 0 || activity(wallet) > 0) return false
  d.transaction(() => {
    for (const who of ['you', 'agent'] as const) {
      const row = d.prepare('SELECT balance FROM accounts WHERE id = ?').get(`${who}:${guest}`) as { balance: number } | undefined
      if (row) d.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(row.balance, `${who}:${wallet}`)
    }
    d.prepare('DELETE FROM accounts WHERE wallet = ?').run(guest)
    d.prepare('UPDATE positions SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    d.prepare('UPDATE events SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    if (d.prepare('SELECT 1 FROM agents WHERE wallet = ?').get(guest)) {
      d.prepare('DELETE FROM agents WHERE wallet = ?').run(wallet)
      d.prepare('UPDATE agents SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    }
    // The agent's log, your corrections, what it asked you, and the browsers that get its notifications.
    const has = (table: string) => Boolean(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
    if (has('agent_steps')) {
      d.prepare('UPDATE OR IGNORE agent_steps SET wallet = ? WHERE wallet = ?').run(wallet, guest)
      d.prepare('DELETE FROM agent_steps WHERE wallet = ?').run(guest)
      d.prepare('DELETE FROM agent_steps_filled WHERE wallet IN (?, ?)').run(guest, wallet)
    }
    if (has('coach_rules')) {
      d.prepare('UPDATE OR IGNORE coach_rules SET wallet = ? WHERE wallet = ?').run(wallet, guest)
      d.prepare('DELETE FROM coach_rules WHERE wallet = ?').run(guest)
    }
    if (has('agent_proposals')) d.prepare('UPDATE agent_proposals SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    // Claude's verdicts are only a cache: the next look asks again.
    if (has('agent_verdicts')) d.prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(guest)
    if (has('push_subs')) d.prepare('UPDATE push_subs SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    if (has('push_outbox')) {
      d.prepare('UPDATE OR IGNORE push_outbox SET wallet = ? WHERE wallet = ?').run(wallet, guest)
      d.prepare('DELETE FROM push_outbox WHERE wallet = ?').run(guest)
    }
    d.prepare('DELETE FROM users WHERE wallet = ?').run(guest)
  })()
  return true
}
