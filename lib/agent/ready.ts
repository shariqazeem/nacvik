import type { Readiness } from './readiness'

/**
 * Where your agent is, as one object every screen reads: three states, one word each.
 *
 *   Learning  it learns from what you do and practises your strategy with practice money, all the time;
 *   Ready     it says so, with its evidence (lib/agent/readiness.ts), and offers Unlock;
 *   Trading   you unlocked it: it trades your balance, on its own or asking you first, and keeps learning.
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

export function readyOf({ readiness, mode, stranger }: ReadyIn): Ready {
  const state: AgentState = stranger ? 'learning' : mode !== 'off' ? 'trading' : readiness?.ready ? 'ready' : 'learning'
  return { state, mode: STATE_OF[state], asks: state === 'trading' && mode === 'ask' }
}
