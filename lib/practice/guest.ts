import { db } from '@/lib/db'
import { isGuest } from '@/lib/session'

/**
 * When a guest signs in with a wallet, everything they did comes with them: balances, every trade, the
 * Hard Days they played and the Five, what the agent learned and its history. Only into a wallet with no
 * record of its own yet, so signing in on a new device never overwrites a real record.
 */
export function adoptGuest(guest: string | null, wallet: string): boolean {
  if (!guest || !isGuest(guest) || guest === wallet || isGuest(wallet)) return false
  const d = db()
  const activity = (w: string) =>
    (d.prepare('SELECT COUNT(*) AS n FROM positions WHERE wallet = ?').get(w) as { n: number }).n + (d.prepare('SELECT COUNT(*) AS n FROM day_runs WHERE wallet = ?').get(w) as { n: number }).n
  if (activity(guest) === 0 || activity(wallet) > 0) return false
  d.transaction(() => {
    d.prepare('UPDATE day_runs SET wallet = ? WHERE wallet = ?').run(wallet, guest)
    d.prepare('UPDATE exams SET wallet = ? WHERE wallet = ?').run(wallet, guest)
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
    d.prepare('DELETE FROM users WHERE wallet = ?').run(guest)
  })()
  return true
}
