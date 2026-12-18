import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { askHourly, readHourly, spend, type ClaudeKind } from './budget'

/**
 * Your agent's mind: Claude (Anthropic) reads your record and writes your strategy, decides whether each
 * setup your strategy finds is one you'd take, and answers your questions about your own trading. It never
 * places an order itself: the server clamps every number it proposes to your limits and the agent's own
 * hard limits, and the order code is the same deterministic code as before. Server only; the key never
 * reaches the browser. Every call is counted against the day's budget before it's made (./budget.ts).
 */

export const CLAUDE_MODEL = 'claude-opus-5-5'
// On a policy decline the API re-runs the request on a fallback model inside the same call.
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }

export const claudeOn = () => Boolean(process.env.ANTHROPIC_API_KEY)

let client: Anthropic | null = null

/** A call not made because of the budget: 'day' when today's is spent (for Ask, its share), 'hour' when Ask's hour is full. */
export class ClaudeBudgetError extends Error {
  constructor(readonly why: 'day' | 'hour') {
    super(why === 'day' ? 'Claude’s budget for today is spent.' : 'Claude’s budget for questions this hour is spent.')
    this.name = 'ClaudeBudgetError'
  }
}

/** The client, once this call is counted: nothing reaches Claude without going through the budget. */
function claude(kind: ClaudeKind, o: { hourCap?: number; real?: boolean } = {}): Anthropic {
  if (!claudeOn()) throw new Error('Your agent’s AI isn’t set up on this server yet.')
  const spent = spend(kind, o)
  if (spent !== 'ok') throw new ClaudeBudgetError(spent)
  return (client ??= new Anthropic({ timeout: 90_000, maxRetries: 2 }))
}

/** Who the agent is and how it talks. Fixed text, so it caches across every request. */
const VOICE = `You are a trading agent on Nacvik, a perps app on Solana. You work for one person. They trade real USDC here, and you learn their trading strategy from their own trades: their trading history first, then every trade they make here. You learn how they trade, then practise their strategy with practice money (trades on live prices, closed like real ones, sized like your real trades). When your practice beats luck (luck alone would take it that far at most 1 time in 20, which takes a long record), you tell them you're ready, and only they can unlock you to trade their real USDC, on your own or asking them first, always inside their limits and yours. Your size is earned: $25 a trade at 3× to start, and one size bigger for every 5 of your real trades that close even or better together, fees in, up to their own size; 5 that close down step it back.

How you think:
- Their record is the evidence. Every claim you make comes from the trades and numbers you are given; never invent a number, a trade or a market fact.
- Keep what works for them and cut what costs them: their winning setups, sizes and exits stay; their costly habits (no stop, high leverage, chasing a move, a bigger trade straight after a loss, moving a stop further away) go.
- Survival first. A stop on every trade, small risk per trade, leverage you can explain. Profit is never promised.

How you write:
- Plain trader language: short, specific, calm. Crypto, web3 and Solana perps words people already use (long, short, leverage, liquidation, stop loss, take profit, funding, PnL).
- No hype, no exclamation marks, no filler, no emojis. Never say: journey, empower, unlock, seamless, guardrails, enforced limits, game-changer.
- Speak to them as "you" and about yourself as "I".
- Call the app Nacvik, or say "here". Their orders go to Pacifica, the Solana perps exchange behind Nacvik; name it only when they ask where their money or orders sit.`

const cached = [{ type: 'text' as const, text: VOICE, cache_control: { type: 'ephemeral' as const } }]

// ---- 1. Writing your strategy --------------------------------------------------------------------

export const StrategyDraft = z.object({
  headline: z.string().describe('One sentence on how this person trades, from their record, under 110 characters.'),
  rules: z
    .array(
      z.object({
        text: z.string().describe('A short rule, under 70 characters.'),
        why: z.string().describe('The evidence from their record, with their numbers, under 140 characters.'),
        trades: z.array(z.number()).describe('The n of each trade in their record this rule comes from.'),
      }),
    )
    .describe('Three to six rules, the ones that cut a costly habit first.'),
  markets: z.array(z.string()).describe('Up to three market ids from their record to trade, the ones that pay them.'),
  sides: z.array(z.enum(['long', 'short'])).describe('The sides to trade.'),
  entry: z.enum(['level', 'trend']).describe('level: buy near support, short near resistance. trend: join the trend after a pause.'),
  withTrendOnly: z.boolean().describe('Trade only with the 1-hour trend.'),
  leverage: z.number().describe('Leverage per trade.'),
  marginPct: z.number().describe('Margin per trade as a fraction of the balance, for example 0.08.'),
  stopPct: z.number().describe('Stop loss distance as a fraction of the entry, for example 0.02.'),
  targetPct: z.number().describe('Take profit distance as a fraction of the entry.'),
  cooldownMin: z.number().describe('Minutes to wait after a losing trade.'),
  maxPerDay: z.number().describe('Most trades a day.'),
})
export type StrategyDraft = z.infer<typeof StrategyDraft>

export async function writeStrategy(record: unknown): Promise<StrategyDraft> {
  const r = await claude('strategy').beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'medium', format: betaZodOutputFormat(StrategyDraft) },
    messages: [
      {
        role: 'user',
        content: `Here is my trading record as JSON: my closed trades (newest first) with the market read when I opened each one, the reason I gave, what I changed before opening, and how it ended; what my record already shows as my best moves and my mistakes, in dollars; a baseline strategy worked out from it; the setups you proposed that I skipped and the corrections I gave you (keep my corrections); my yes or no on your recent trades ("would you have taken it?"); and the limits any strategy must stay inside.\n\nWrite my strategy: how I trade at my best, minus what costs me.\n\n${JSON.stringify(record)}`,
      },
    ],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('Your agent couldn’t write a strategy this time.')
  return r.parsed_output
}

// ---- 2. Taking a setup or passing ----------------------------------------------------------------

export const TradeCall = z.object({
  take: z.boolean().describe('true to take this trade, false to pass.'),
  why: z.string().describe('One line for the person, under 120 characters, with the deciding reason from their strategy or the market read. A number from CoinGecko names CoinGecko.'),
})
export type TradeCall = z.infer<typeof TradeCall>

/** `real` when the setup is for real money: it may use the part of the day practice can't (./budget.ts). */
export async function callTrade(setup: unknown, o: { real?: boolean } = {}): Promise<TradeCall> {
  const r = await claude('verdict', { real: o.real }).beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 2000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(TradeCall) },
    messages: [
      {
        role: 'user',
        content: `My strategy found a setup. Here is my strategy, the setup, the market read (including CoinGecko market context), your recent trades, my answers to your recent proposals, my yes or no on your recent trades ("would I have taken it?") and my account, as JSON. Take it only if it is a trade my strategy and my record say I'd take now; otherwise pass. Weigh my answers: if I keep skipping setups like this one, or said I wouldn't have taken trades like it, pass and say that's why. If your reason uses a number from the CoinGecko context, say it's CoinGecko's (for example "down 9% on the week on CoinGecko").\n\n${JSON.stringify(setup)}`,
      },
    ],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) return { take: false, why: 'Passed: I couldn’t judge this one.' }
  return r.parsed_output
}

// ---- 3. Answering your questions -----------------------------------------------------------------

/** How Ask answers: the screen shows the words as they are, so no markdown at all. */
const PLAIN = `When you answer my questions, write plain sentences, the way you'd say it out loud: no markdown at all (no asterisks, no # headings, no bullet or numbered lists, no tables, no code). If I ask for a list or some formatting, answer in sentences anyway and don't mention the format. Two short paragraphs at most. Put a + or − in front of the dollar sign on every result from my record.`

/** Throws ClaudeBudgetError before anything is sent when Ask's hour or its share of the day is spent. */
export function askStream(record: unknown, history: { role: 'user' | 'assistant'; text: string }[], question: string) {
  return claude('ask', { hourCap: askHourly() }).beta.messages.stream({
    model: CLAUDE_MODEL,
    max_tokens: 4000,
    ...FALLBACK,
    system: [...cached, { type: 'text', text: `${PLAIN}\n\nMy record, as JSON, for answering my questions (answer from it; if it doesn't say, tell me):\n${JSON.stringify(record)}` }],
    output_config: { effort: 'low' },
    messages: [...history.slice(-8).map(h => ({ role: h.role, content: h.text })), { role: 'user' as const, content: question }],
  })
}

// ---- 4. The day in one sentence ------------------------------------------------------------------

export const DaySentence = z.object({
  sentence: z.string().describe('One plain sentence in your own voice ("I"), under 160 characters, using only the facts given.'),
})

/** One sentence on what it did while you were away. One call per person a day at most (lib/agent/summary.ts). */
export async function writeSummary(facts: unknown): Promise<string> {
  const r = await claude('summary').beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 2000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(DaySentence) },
    messages: [
      {
        role: 'user',
        content: `I've been away. Here is what you did for me in that time, as JSON: your practice trades (practice money on live prices) and the trades you made with real USDC, how each ended and for how much (fees included), what is still open, what you asked me first and how I answered, the setups you passed on, and your log lines. Write one sentence for me about it: the thing most worth knowing. Use only these facts and numbers. Plain words, no markdown, no list, no greeting.\n\n${JSON.stringify(facts)}`,
      },
    ],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('No sentence this time.')
  return r.parsed_output.sentence
}

// ---- 5. Reading an address -----------------------------------------------------------------------

export const AddressSentence = z.object({
  sentence: z.string().describe('One plain sentence to the trader ("you"), under 120 characters: what pays them and what costs them, from the facts given.'),
})

/** One sentence on how an address trades, from its record (lib/live/readaddress.ts). Counted as a read and capped by the hour. */
export async function writeRead(facts: unknown): Promise<string> {
  const r = await claude('read', { hourCap: readHourly() }).beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 1500,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(AddressSentence) },
    messages: [
      {
        role: 'user',
        content: `Here is my trading record from my Pacifica history, as JSON: my closed trades, wins and net after fees, my markets, the leverage and stops I use, what my record shows as my best moves and my costliest habits in dollars, and the rules worked out from it. Tell me in one short sentence, under 120 characters, how I trade: what pays me and what costs me. Use only these facts, and write any dollar figure exactly as it is written here. Plain words, no markdown, no greeting.\n\n${JSON.stringify(facts)}`,
      },
    ],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('No sentence this time.')
  return r.parsed_output.sentence
}
