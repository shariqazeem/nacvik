import { cash } from '@/lib/course/debrief'

/**
 * Its calls are your practice. Shadow mode is "It calls. You judge.": a call's card shows its side, entry,
 * stop and reason with the result hidden, and asks one question, "Would you have taken it?". After your answer
 * the card shows the result. A call counts toward asking you first once it has closed and you have judged it.
 *
 * Calls that closed before judging began (JUDGED_FROM) count as they always did, so no mark already inked
 * comes off a rail. Plain arithmetic on the call rows, so the server's gate, the ready line and the handover
 * page read the same numbers. Your answer is kept on the call (lib/agent/would.ts).
 */

/** When judging began on production, Unix seconds: 8 December 2026, 10:20 UTC. */
export const JUDGED_FROM = 1796725200

export type Verdict = 'yes' | 'no'

/** Enough of a call (a practice position or its view) to judge and count it. `context` is the row's JSON or the parsed object. */
export type JudgeCall = { status: string; closed_at: number | null; pnl: number | null; context: unknown }

/** Your answer on a call, from its context ("review"), or null when it isn't judged. */
export function verdictOf(context: unknown): Verdict | null {
  let c = context
  if (typeof c === 'string') {
    try {
      c = JSON.parse(c)
    } catch {
      return null
    }
  }
  const v = (c as { review?: { verdict?: unknown } } | null)?.review?.verdict
  return v === 'yes' || v === 'no' ? v : null
}

const closed = (p: JudgeCall) => p.status === 'closed' && p.closed_at != null

/** It inks a ring: closed, and judged (or closed before judging began). */
export function counts(p: JudgeCall, from = JUDGED_FROM): boolean {
  return closed(p) && ((p.closed_at as number) < from || verdictOf(p.context) != null)
}

/** Waiting for your judgement: open, or closed since judging began, and not judged yet. */
export function awaiting(p: JudgeCall, from = JUDGED_FROM): boolean {
  if (verdictOf(p.context) != null) return false
  return p.status === 'open' || (closed(p) && (p.closed_at as number) >= from)
}

const outcome = (sum: number) => (Math.abs(sum) < 0.0005 ? 'came out even' : `${sum > 0 ? 'made' : 'lost'} ${cash(sum)}`)

/**
 * Your judgement as evidence, over the closed calls you judged: "You judged all 5. The 2 you would have taken
 * made $2.25. The 3 you would have skipped lost $3.75." Null before the first judged call closes.
 */
export function judgedLine(calls: JudgeCall[]): string | null {
  const done = calls.filter(closed)
  const judged = done.filter(p => verdictOf(p.context) != null)
  if (!judged.length) return null
  const n = judged.length
  const head = n === done.length ? (n === 1 ? 'You judged its call.' : `You judged all ${n}.`) : `You judged ${n} of ${done.length}.`
  const part = (v: Verdict, verb: string) => {
    const ps = judged.filter(p => verdictOf(p.context) === v)
    if (!ps.length) return null
    const sum = ps.reduce((s, p) => s + (p.pnl ?? 0), 0)
    return `${ps.length === 1 ? 'The one' : `The ${ps.length}`} you would have ${verb} ${outcome(sum)}.`
  }
  return [head, part('yes', 'taken'), part('no', 'skipped')].filter(Boolean).join(' ')
}
