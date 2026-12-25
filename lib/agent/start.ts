import { db, keeps, now } from '@/lib/db'
import { cleanState, hasLessons, lessonsStrategy, type StartState } from '@/lib/course/start'
import { basicsOn } from './basics'
import type { Strategy } from './learn'

/**
 * Start here, kept per wallet: the step you're on and your answers (lib/course/start.ts). Before your trades write
 * your strategy, your agent practises the one your lessons wrote, or the basics before them.
 */

let made = false
function table() {
  if (made) return
  db().exec('CREATE TABLE IF NOT EXISTS start_here (wallet TEXT PRIMARY KEY, state TEXT NOT NULL, at INTEGER NOT NULL)')
  made = keeps()
}

/** Your Start here, or null before you begin it. */
export function startOf(wallet: string): StartState | null {
  table()
  const r = db().prepare('SELECT state FROM start_here WHERE wallet = ?').get(wallet) as { state: string } | undefined
  if (!r) return null
  try {
    return cleanState(JSON.parse(r.state))
  } catch {
    return null
  }
}

/** Keeps your Start here: answers merge with the ones you gave before; the step only moves forward unless you go back. */
export function saveStart(wallet: string, next: StartState): StartState {
  table()
  const cur = startOf(wallet)
  const merged = cleanState({ step: next.step, skipped: next.skipped, answers: { ...(cur?.answers ?? {}), ...next.answers } })
  db().prepare('INSERT INTO start_here (wallet, state, at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET state = excluded.state, at = excluded.at').run(wallet, JSON.stringify(merged), now())
  return merged
}

/** What it practises before your trades write your strategy: your lessons' strategy once you've answered enough, else the basics. */
export function startingFor(wallet: string, markets: Strategy['markets']): { s: Strategy; lessons: boolean } {
  const st = startOf(wallet)
  if (st && !st.skipped && hasLessons(st.answers)) return { s: lessonsStrategy(st.answers, markets), lessons: true }
  return { s: basicsOn(markets), lessons: false }
}
