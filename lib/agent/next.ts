import { BASICS, BASIC_NAME, COURSE_N } from '@/lib/course/debrief'

/**
 * The one next step, for Today. Pure: what is waiting comes first (its question, your open trade, its own
 * trade), then what the money needs, then the way there: the five lessons, its five calls, three yeses.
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
  /** Its calls waiting for your verdict. */
  judge: number
  /** 0 watches, 1 calls (Shadow mode), 2 asks first, 3 trades on its own. */
  step: 0 | 1 | 2 | 3
  /** Its calls on the line, 0–5, and your yeses, 0–3. */
  calls: number
  yes: number
}

export type NextTo = 'trade' | 'deposit' | 'connect' | 'agent'
export type Next = {
  key: 'connect' | 'answer' | 'open' | 'its-open' | 'coming' | 'fund' | 'lesson' | 'judge' | 'calls' | 'asks' | 'own'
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
const words = (n: number) => ['no', 'one', 'two', 'three', 'four', 'five'][n] ?? String(n)

export function nextStep(s: NextIn): Next {
  if (!s.wallet)
    return { key: 'connect', eyebrow: `Lesson 1 of ${COURSE_N} · The stop`, title: LESSON_TITLE.stop, sub: 'A minute on the live chart. Nothing is placed.', cta: 'Try lesson one', to: 'trade', lesson: 1 }
  if (s.ask)
    return { key: 'answer', eyebrow: 'It asks', title: `${cap(s.ask.side)} ${s.ask.symbol}. Yes or no?`, sub: 'Nothing opens without your yes.', cta: 'Answer it', to: 'trade' }
  if (s.open)
    return { key: 'open', eyebrow: `Your trade · ${s.open.side} ${s.open.symbol}`, title: `Open, ${money(s.open.pnl)} now.`, sub: 'Your stop is set. It closes there if price gets that far.', cta: 'Watch it', to: 'trade' }
  if (s.its)
    return { key: 'its-open', eyebrow: `Its trade · ${s.its.side} ${s.its.symbol}`, title: `Open, ${money(s.its.pnl)} now.`, sub: 'One tap takes it back.', cta: 'Watch it', to: 'trade' }
  if (s.coming) return { key: 'coming', eyebrow: 'Your USDC', title: 'On its way.', sub: 'Confirmed on Solana. Your account shows it within a minute.', cta: 'Open the chart', to: 'trade' }
  if (!s.funded) return { key: 'fund', eyebrow: 'Before lesson 1', title: 'Add USDC to start the course.', sub: 'From your wallet to your trading account. From $10.', cta: 'Add USDC', to: 'deposit' }
  if (s.closed < COURSE_N) {
    const n = s.closed + 1
    const b = BASICS[s.closed]
    return { key: 'lesson', eyebrow: `Next · Lesson ${n} of ${COURSE_N} · ${BASIC_NAME[b].replace(/^The /, '')}`, title: LESSON_TITLE[b], sub: 'Your next real trade. Your stop sets the most it can lose.', cta: `Start lesson ${n}`, to: 'trade', lesson: n }
  }
  if (s.step === 0) return { key: 'calls', eyebrow: 'Your strategy', title: 'Five lessons in. It writes your strategy next.', sub: 'From your five trades. Then it calls trades on it, with no money.', cta: 'See your agent', to: 'agent' }
  if (s.step >= 3) return { key: 'own', eyebrow: 'On its own', title: 'It trades. You watch.', sub: 'Inside your limits. One tap takes it back.', cta: 'See what it’s doing', to: 'agent' }
  if (s.step === 2) return { key: 'asks', eyebrow: `Supervised · ${s.yes} of 3 yeses`, title: 'It asks before every trade.', sub: `${words(3 - s.yes)} more ${3 - s.yes === 1 ? 'yes' : 'yeses'} on real trades, then it can trade on its own.`.replace(/^./, c => c.toUpperCase()), cta: 'See what it’s watching', to: 'trade' }
  if (s.judge > 0)
    return { key: 'judge', eyebrow: `Shadow mode · ${s.calls} of 5 calls`, title: 'Judge its call before you see how it went.', sub: 'No money. Your verdict counts toward its next step.', cta: s.judge === 1 ? 'Judge it' : `Judge ${s.judge} calls`, to: 'agent' }
  return { key: 'calls', eyebrow: `Shadow mode · ${s.calls} of 5 calls`, title: 'It’s watching for its next call.', sub: 'It calls on your strategy, with no money. You judge each one.', cta: 'See its strategy', to: 'agent' }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
