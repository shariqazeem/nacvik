import { PRACTICE_TO_READY, type Readiness, type ReadyCheck } from './readiness'

/**
 * Where your agent is, as one object every screen reads: three states, one word each.
 *
 *   Learning  it learns from what you do and practises your strategy with practice money, all the time;
 *   Ready     it says so, with its evidence (lib/agent/readiness.ts), and offers Unlock;
 *   Trading   you unlocked it: it trades your balance on its own, inside your limits, and keeps learning.
 *
 * Ready is its own check on evidence, never a timer or a promise; Trading is your decision, and one tap takes it
 * back to Learning. Pure on purpose (no database, no network), so every screen and the tests read the same words.
 */

export type AgentState = 'learning' | 'ready' | 'trading'
export const STATES = ['Learning', 'Ready', 'Trading'] as const
export const STATE_OF: Record<AgentState, (typeof STATES)[number]> = { learning: 'Learning', ready: 'Ready', trading: 'Trading' }

export type Ready = {
  state: AgentState
  /** Its state in one word: Learning, Ready, Trading. */
  mode: (typeof STATES)[number]
  /** What it does now, in one plain line. */
  verb: string
  /** Where it is, short: "3 of 5 trades", "6 of 10 practice trades", "Luck 1 in 6, ready at 1 in 20", "Ready to unlock". */
  count: string
  /** What comes next, in its own words. */
  next: string
  /** Its checks, each with its number (empty for a visitor). */
  checks: ReadyCheck[]
  done: number
  total: number
  /** Trading, and it asks you before each trade. */
  asks: boolean
}

export type ReadyIn = {
  readiness: Readiness | null
  /** The real-money mode you set: off, on its own (auto), or asking you before each trade. */
  mode: 'off' | 'ask' | 'auto'
  /** Signed out: nothing is anyone's yet. */
  stranger: boolean
}

const VERB: Record<AgentState, string> = {
  learning: 'It learns from what you do, and practises with practice money.',
  ready: 'It says it’s ready. Unlock lets it trade your balance.',
  trading: 'It trades your balance on its own, inside your limits.',
}

export function readyOf({ readiness: r, mode, stranger }: ReadyIn): Ready {
  const state: AgentState = stranger ? 'learning' : mode !== 'off' ? 'trading' : r?.ready ? 'ready' : 'learning'
  const asks = state === 'trading' && mode === 'ask'
  const checks = stranger ? [] : (r?.checks ?? [])
  const done = checks.filter(c => c.ok).length
  // While it learns, the count is the first check still open: the one thing it's working on.
  const open = checks.find(c => !c.ok)
  const count =
    state === 'trading'
      ? 'Inside your limits'
      : state === 'ready'
        ? 'Ready to unlock'
        : stranger || !r
          ? '0 of 5 trades'
          : open?.key === 'learned'
            ? `${Math.min(r.yours, 5)} of 5 trades`
            : open?.key === 'practised'
              ? `${Math.min(r.practice.n, PRACTICE_TO_READY)} of ${PRACTICE_TO_READY} practice trades`
              : open?.key === 'holds'
                ? open.v === 'not yet'
                  ? 'Practising: luck not beaten yet'
                  : open.v === 'a liquidation'
                    ? 'Practice: a liquidation'
                    : `Luck ${open.v}, ready at 1 in ${r.luck.odds}`
                : open?.key === 'past'
                  ? `Past prices ${open.v}`
                  : 'Practising'
  const next =
    state === 'trading'
      ? 'One tap takes it back.'
      : state === 'ready'
        ? 'Unlock, and it trades your balance on its own, inside your limits.'
        : stranger
          ? 'Connect, and it reads your trading history first.'
          : (r?.next ?? 'It learns from your trades and the marks you draw.')
  return { state, mode: STATE_OF[state], verb: asks ? 'It asks you before each real trade.' : VERB[state], count, next, checks, done, total: checks.length, asks }
}
