import { LUCK_ODDS } from '@/lib/agent/readiness'
import { REAL_LIMITS } from '@/lib/live/limits'

/**
 * How it works, in five steps: the big words are the whole story read one after another, and the line under each says what
 * you do there. Pure: what stands behind each is ./How.tsx's.
 */
export type StepKey = 'chart' | 'learn' | 'setup' | 'practice' | 'unlock'
export type HowStep = {
  key: StepKey
  /** Its name in the row of all five. */
  word: string
  title: [string, string]
  says: string
  /** A quiet way from it into the real thing. */
  see?: { href: string; words: string }
}

/** The indicators there are (components/stage/chart/kinds.ts); a test counts them. */
const INDICATORS = 16

export const HOW: HowStep[] = [
  {
    key: 'chart',
    word: 'Chart',
    title: ['Chart and trade', 'perps on Solana.'],
    says: `For traders who can’t watch the chart all day. ${INDICATORS} indicators, drawing tools and alerts on your phone, free and without a wallet.`,
    see: { href: '/trade', words: 'Open the chart' },
  },
  {
    key: 'learn',
    word: 'Learn',
    title: ['Your agent learns', 'from your trades.'],
    says: 'An AI agent of your own reads every trade you close and every level you draw. It makes a rule against what loses, once that’s more than luck.',
    see: { href: '/agent/rules?demo=ready', words: 'See the rules it made' },
  },
  {
    key: 'setup',
    word: 'Setup',
    title: ['Or give it', 'your own setup.'],
    says: 'Tap “Trade this for me” on your chart, or type a strategy in your own words. You see its last 30 days first.',
    see: { href: '/agent/words', words: 'Type one now, no wallet needed' },
  },
  {
    key: 'practice',
    word: 'Practice',
    title: ['It practises until', 'it beats luck.'],
    says: `It trades live prices with practice money, often for weeks. Ready means at most 1 agent in ${LUCK_ODDS} gets that far by flipping coins.`,
    see: { href: '/agent/trades?demo=ready', words: 'See its practice trades' },
  },
  {
    key: 'unlock',
    word: 'Unlock',
    title: ['Unlock it, and it', 'trades for you.'],
    says: `It starts with $${REAL_LIMITS.perTradeUsd} a trade or less, and gets more only while its real trades hold up. One tap takes it back.`,
  },
]

/** The one an address asks for, or the first. */
export const howBy = (key: string | null | undefined): HowStep => HOW.find(s => s.key === key) ?? HOW[0]
/** The one after it. Null at the end. */
export const afterHow = (key: StepKey): HowStep | null => HOW[HOW.findIndex(s => s.key === key) + 1] ?? null
export const howAt = (key: StepKey) => `/how?step=${key}`
