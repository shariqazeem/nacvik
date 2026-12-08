import type { Gates } from './gates'

/**
 * How ready your agent is, as one object: thirteen marks in three groups and the mode it is in. Pure on purpose
 * (no database, no network), so every screen and the tests read the same arithmetic.
 *
 * - 5 ink dots: your closed trades (your history counts), toward the strategy it writes from them.
 * - 5 magenta rings: its calls, no money, each closed and judged by you, toward asking you first.
 * - 3 dot-in-ring pairs: closed real trades you said yes to, toward trading on its own.
 *
 * The mode words are the ones people in AI and robotics use for earned autonomy: watching, shadow mode,
 * supervised, on its own. Every mark is something that closed: no percentage, timer or score, and thirteen is
 * the fastest path, never a promise, because two of the steps are your decisions. The marks stay when it steps
 * down.
 */

export type StepN = 0 | 1 | 2 | 3

export const MODES = ['Watching', 'Shadow mode', 'Supervised', 'On its own'] as const
/** Both halves of each mode, in the order they read: yours in ink, its in magenta (a half that starts "It"). */
export const MODE_LINES = [
  ['You trade.', 'It watches.'],
  ['It calls.', 'You judge.'],
  ['It asks.', 'You decide.'],
  ['It trades.', 'You watch.'],
] as const
export const MODE_VERB = ['It learns from your trades.', 'It makes calls. No\u00a0money.', 'It asks first. You say yes.', 'It trades inside its limits and\u00a0yours.'] as const

export type Ready = {
  /** Your closed trades on the line, 0–5. */
  you: number
  /** Its calls on the line (closed, and judged by you), 0–5. */
  calls: number
  /** Closed real trades you said yes to on the line, 0–3. */
  yes: number
  step: StepN
  mode: (typeof MODES)[number]
  verb: (typeof MODE_VERB)[number]
  /** Where it is, in words: "3 of 5 calls judged · no money". */
  count: string
  /** What's next, in words: "2 more calls, then it can ask you first", or "Ready to ask you first" when the gate is open. */
  next: string
  /** The next step, short, for a line that also carries the off switch. */
  short: string
  /** Where it is and what's next, short enough to share one line on a phone: "0 of 5 calls · no money", "5 more, then it asks first". */
  countBrief: string
  nextBrief: string
  /** The step it has earned and you haven't taken yet. */
  open: null | 'ask' | 'auto'
}

export type ReadyIn = {
  gates: Pick<Gates, 'need' | 'calls' | 'approved' | 'canAsk' | 'canAuto'> | null
  /** It has written your strategy. */
  strategy: boolean
  /** Trades it still needs, when the gates haven't answered yet. */
  needed?: number | null
  /** The step it is on now: 0 watching, 1 calls, 2 asks first, 3 trades on its own. */
  step: StepN
  /** Signed out: nothing is anyone's yet. */
  stranger: boolean
  /** A labelled example rather than a real account. */
  example?: boolean
}

const more = (n: number, one: string, many: string) => `${n} more ${n === 1 ? one : many}`

export function readyOf({ gates: g, strategy, needed, step, stranger, example = false }: ReadyIn): Ready {
  const you = stranger ? 0 : strategy || step >= 1 ? 5 : Math.max(0, Math.min(4, 5 - Math.max(1, g?.need ?? needed ?? 5)))
  // A step is only reached through the marks before it: asking first means five calls closed, trading on its own
  // means three yeses too. So the line never shows fewer marks than the step it stands on.
  const calls = stranger ? 0 : step >= 2 ? 5 : Math.min(5, Math.max(0, g?.calls ?? 0))
  // An example that hasn't been let ask yet has said yes to nothing; a real account keeps its yeses when it steps down.
  const yes = stranger || (example && step < 2) ? 0 : step === 3 ? 3 : Math.min(3, Math.max(0, g?.approved ?? 0))
  const open: Ready['open'] = step === 1 && g?.canAsk ? 'ask' : step === 2 && g?.canAuto ? 'auto' : null
  const count = step === 0 ? `${you} of 5 trades closed` : step === 1 ? `${calls} of 5 calls judged · no money` : step === 2 ? `${yes} of 3 yeses closed` : 'Inside its limits and yours'
  const next =
    step === 0
      ? stranger
        ? 'Connect, and it reads your history first'
        : `${more(5 - you, 'trade', 'trades')}, then it writes your strategy`
      : step === 1
        ? open
          ? 'Ready to ask you first'
          : `${more(Math.max(1, 5 - calls), 'call', 'calls')}, then it can ask you first`
        : step === 2
          ? open
            ? 'Ready to trade on its own'
            : `${more(Math.max(1, 3 - yes), 'yes', 'yeses')}, then it can trade on its own`
          : 'One tap takes it back'
  const short = step === 2 ? (open ? 'Ready to trade on its own' : `${Math.max(1, 3 - yes)} more, then on its own`) : step === 3 ? '' : next
  const countBrief = step === 0 ? `${you} of 5 trades` : step === 1 ? `${calls} of 5 calls · no money` : step === 2 ? `${yes} of 3 yeses` : 'Inside its limits and yours'
  const nextBrief =
    step === 0
      ? stranger
        ? 'Connect: it reads your history'
        : `${5 - you} more, then your strategy`
      : step === 1
        ? open
          ? 'Ready to ask you first'
          : `${Math.max(1, 5 - calls)} more, then it asks first`
        : step === 2
          ? open
            ? 'Ready to trade on its own'
            : `${Math.max(1, 3 - yes)} more, then on its own`
          : 'One tap takes it back'
  return { you, calls, yes, step, mode: MODES[step], verb: MODE_VERB[step], count, next, short, countBrief, nextBrief, open }
}
