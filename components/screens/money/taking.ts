import { WITHDRAW_FEE_USD } from '@/lib/client/real'

/** What you're taking out, as it's typed, and what's free to take. */
export type Taking = { text: string; free: number }

/** Your account has been read since you asked, and it's without it already. (What's open moves the rest by cents meanwhile.) */
export const without = (was: number, amount: number, free: number) => free < was - amount / 2

/**
 * What Withdraw goes by. Your account is read every few seconds, and what you've asked for is gone from it before anyone
 * has said that it's on its way: while it's out (`asked`) the step stands as you left it.
 *
 *   empty   there's nothing to take out
 *   lifts   what the picture takes off your account
 */
export function goesBy(now: Taking, asked: Taking | null): Taking & { empty: boolean; lifts: number } {
  const { text, free } = asked ?? now
  const n = Math.min(Number(text), free)
  return { text, free, empty: free <= WITHDRAW_FEE_USD, lifts: asked && without(free, n, now.free) ? 0 : -n }
}
