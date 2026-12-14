import { BASICS, BASIC_NAME, COURSE_N } from '@/lib/course/debrief'
import { START_N } from '@/lib/course/start'

/**
 * The one next step, for the Desk. Pure: what is waiting comes first (its question, your open trade, its own
 * trade), then what the money needs, then the way there: Start here before any money, the five lessons, then where
 * your agent is (Learning, Ready, Trading).
 */

export type Side = 'long' | 'short'
export type NextIn = {
  /** Signed in with a wallet (not a guest). */
  wallet: boolean
  funded: boolean
  /** A deposit confirmed on Solana that the account doesn't show yet. */
  coming: boolean
  /** Your closed real trades. */
  closed: number
  /** Your open trade, if any. */
  open: { symbol: string; side: Side; pnl: number } | null
  /** Its question waiting for you. */
  ask: { symbol: string; side: Side } | null
  /** Its own trade, open. */
  its: { symbol: string; side: Side; pnl: number } | null
  /** Where your agent is, where that stands, and what it says comes next (lib/agent/ready.ts). */
  state: 'learning' | 'ready' | 'trading'
  count: string
  says: string
  /** Start here (lib/course/start.ts): the step you're on, 0 before you begin; null once done or skipped. */
  start?: number | null
}

export type NextTo = 'trade' | 'deposit' | 'connect' | 'agent' | 'start'
export type Next = {
  key: 'start' | 'connect' | 'answer' | 'open' | 'its-open' | 'coming' | 'fund' | 'lesson' | 'learning' | 'ready' | 'own'
  /** "Next · Lesson 3 of 5 · Cost" */
  eyebrow: string
  title: string
  sub: string
  cta: string
  to: NextTo
  /** The lesson's number, 1–5, for the dots. */
  lesson?: number
}

/** Each lesson in one line: what it is about, before you open. */
export const LESSON_TITLE: Record<(typeof BASICS)[number], string> = {
  stop: 'Choose where you’re wrong, before you open.',
  leverage: 'How far a normal day moves your money.',
  cost: 'What a trade costs before it moves.',
  level: 'Go in where price has turned before.',
  exit: 'Know where you’ll take profit, before you open.',
}

const money = (n: number) => `${n < -0.004 ? '−' : n > 0.004 ? '+' : ''}$${Math.abs(n).toFixed(2)}`

/** Start here, while you have no trades and no USDC yet: seven steps on the live chart with example money. */
function startHere(s: NextIn): Next | null {
  if (s.start == null || s.closed > 0) return null
  const begun = s.start > 0
  return {
    key: 'start',
    eyebrow: begun ? `Start here · step ${Math.min(s.start + 1, START_N)} of ${START_N}` : `Start here · ${START_N} steps`,
    title: 'Learn perps on the live chart, before any money.',
    sub: 'Long and short, leverage, the stop, size and costs, with example money. Your agent learns from your choices.',
    cta: begun ? 'Continue' : 'Start here',
    to: 'start',
  }
}

export function nextStep(s: NextIn): Next {
  if (!s.wallet && startHere(s)) return startHere(s)!
  if (!s.wallet)
    return { key: 'connect', eyebrow: `Lesson 1 of ${COURSE_N} · The stop`, title: LESSON_TITLE.stop, sub: 'A minute on the live chart. Nothing is placed.', cta: 'Try lesson one', to: 'trade', lesson: 1 }
  if (s.ask)
    return { key: 'answer', eyebrow: 'It asks', title: `${cap(s.ask.side)} ${s.ask.symbol}. Yes or no?`, sub: 'Nothing opens without your yes.', cta: 'Answer it', to: 'trade' }
  if (s.open)
    return { key: 'open', eyebrow: `Your trade · ${s.open.side} ${s.open.symbol}`, title: `Open, ${money(s.open.pnl)} now.`, sub: 'Your stop is set. It closes there if price gets that far.', cta: 'Watch it', to: 'trade' }
  if (s.its)
    return { key: 'its-open', eyebrow: `Its trade · ${s.its.side} ${s.its.symbol}`, title: `Open, ${money(s.its.pnl)} now.`, sub: 'One tap takes it back.', cta: 'Watch it', to: 'trade' }
  if (s.coming) return { key: 'coming', eyebrow: 'Your USDC', title: 'On its way.', sub: 'Confirmed on Solana. Your account shows it within a minute.', cta: 'Open the chart', to: 'trade' }
  if (!s.funded && startHere(s)) return startHere(s)!
  // A trader whose history was read on connecting isn't before lesson 1: their account needs USDC, that's all.
  if (!s.funded && s.closed > 0) return { key: 'fund', eyebrow: 'Your account', title: 'Add USDC to trade here.', sub: 'Your agent learns from your trades, and practises while you’re away. From $10.', cta: 'Add USDC', to: 'deposit' }
  if (!s.funded) return { key: 'fund', eyebrow: 'Before lesson 1', title: 'Add USDC to start the course.', sub: 'From your wallet to your trading account. From $10.', cta: 'Add USDC', to: 'deposit' }
  if (s.closed < COURSE_N) {
    const n = s.closed + 1
    const b = BASICS[s.closed]
    return { key: 'lesson', eyebrow: `Next · Lesson ${n} of ${COURSE_N} · ${BASIC_NAME[b].replace(/^The /, '')}`, title: LESSON_TITLE[b], sub: 'Your next real trade. Your stop sets the most it can lose. Your agent learns from it too.', cta: `Start lesson ${n}`, to: 'trade', lesson: n }
  }
  if (s.state === 'trading') return { key: 'own', eyebrow: 'Trading', title: 'It trades. You watch.', sub: 'Inside your limits. One tap takes it back.', cta: 'See what it’s doing', to: 'agent' }
  if (s.state === 'ready') return { key: 'ready', eyebrow: 'Ready', title: 'Your agent says it’s ready.', sub: 'See what it learned and how its practice went, then unlock it.', cta: 'See why', to: 'agent' }
  return { key: 'learning', eyebrow: `Learning · ${s.count}`, title: s.says, sub: 'It practises with practice money, on live prices.', cta: 'See its practice', to: 'agent' }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
