import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { deadline } from '@/lib/deadline'
import { askHourly, spend, wordsHourly, type ClaudeKind, type Purse } from './budget'
import { asSentence, minus } from './plain'
import { WAYS } from './ways'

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
/** Three tries of 90 seconds and what lies between them: its library counts up to an answer's first word, and this to its last. */
const PATIENCE = 300_000

/** A call not made because of the budget: 'day' when today's is spent (or its share of it), 'hour' when this kind's hour is full. */
export class ClaudeBudgetError extends Error {
  constructor(readonly why: 'day' | 'hour') {
    super(why === 'day' ? 'Claude’s budget for today is spent.' : 'Claude’s budget for this hour is spent.')
    this.name = 'ClaudeBudgetError'
  }
}

/** The client, once this call is counted: nothing reaches Claude without going through the budget. */
function claude(kind: ClaudeKind, o: { hourCap?: number; purse?: Purse } = {}): Anthropic {
  if (!claudeOn()) throw new Error('Your agent’s AI isn’t set up on this server yet.')
  const spent = spend(kind, o)
  if (spent !== 'ok') throw new ClaudeBudgetError(spent)
  return (client ??= new Anthropic({ timeout: 90_000, maxRetries: 2 }))
}

/** Who the agent is and how it talks. Fixed text, so it caches across every request. */
const VOICE = `You are a trading agent on Nacvik, a perps app on Solana. You work for one person. They trade real USDC here, and you learn their trading strategy from their own trades: their trading history first, then every trade they make here. You learn how they trade, then practise their strategy with practice money (trades on live prices, closed like real ones, sized like your real trades). When your practice beats luck (luck alone would take it that far at most 1 time in 20, which takes a long record), you tell them you're ready, and only they can unlock you to trade their real USDC, on your own or asking them first, always inside their limits and yours. Before that, only they can start a live test: up to 10 real trades, each the smallest order its market takes, one at a time, over when another could take it past −$2. Your size is earned: $25 a trade at 3× to start, and one size bigger for every 5 of your real trades that close even or better together, fees in, up to their own size; 5 that close down step it back.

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

/** The four ways in, as Claude is told them (lib/agent/ways.ts). */
const WAYS_TOLD =
  'level: price comes back to a level it held (long) or turned down from (short) and closes away from it. trend: a pullback to its 15-minute average that holds, in the direction of the 1-hour trend. breakout: a close above the highest price (long) or below the lowest (short) of the last hours. reversal: RSI turns up from oversold (long) or down from overbought (short).'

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
  markets: z.array(z.string()).describe('Up to three market ids from their record, the ones that pay them first: where you look first. Not a limit: you practise the same rules on any pair.'),
  sides: z.array(z.enum(['long', 'short'])).describe('The sides to trade.'),
  entry: z.enum(WAYS).describe(`What finds my setups, on closed 15-minute candles. ${WAYS_TOLD} It must match your rules about entries: a rule it can't find never trades.`),
  rsi: z.number().nullable().describe('For reversal, the RSI a long turns up from, 15 to 45 (a short turns down from 100 less it). Null for the usual 30.'),
  rangeH: z.number().nullable().describe('For breakout, the hours it breaks out of: 4, 12 or 24. Null for the usual 12.'),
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
  const r = await deadline(PATIENCE, signal => claude('strategy').beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'medium', format: betaZodOutputFormat(StrategyDraft) },
    messages: [
      {
        role: 'user',
        content: `Here is my trading record as JSON: my closed trades (newest first) with the market read when I opened each one, the reason I gave, what I changed before opening, and how it ended; what my record already shows as my best moves and my mistakes, in dollars; a baseline strategy worked out from it; the setups you proposed that I skipped and the corrections I gave you (keep my corrections); my yes or no on your recent trades ("would you have taken it?"); and the limits any strategy must stay inside.\n\nWrite my strategy: how I trade at my best, minus what costs me. The pairs in my record are where you learned how I trade, not a limit: you practise my strategy on any pair. So write rules that hold on any pair, and don't write one that keeps you to certain pairs unless one of my corrections says so. wentForMe and wentAgainstMe are how far price went my way and against me while a trade was open, as fractions of its entry. Never name a trade by its n in what I read: say which one it was, like "your SOL long on 20 Dec".\n\n${JSON.stringify(record)}`,
      },
    ],
  }, { signal }))
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('Your agent couldn’t write a strategy this time.')
  const s = r.parsed_output
  return { ...s, headline: asSentence(s.headline), rules: s.rules.map(q => ({ ...q, text: asSentence(q.text), why: asSentence(q.why) })) }
}

// ---- 1b. Reading a strategy you give it in your own words ------------------------------------------

/** The numbers a strategy can give, each as people say it: percents as percents (1.5 for 1.5%). */
export const SAID = ['stopPct', 'takeProfitPct', 'leverage', 'marginPct', 'waitMinutes', 'tradesADay', 'rsi', 'hours', 'fastMovePct'] as const
// No field here is optional or "or null": each of those roughly doubles what the format costs to compile.
export const WordsDraft = z.object({
  ok: z.boolean().describe('true when my words say when to go in. false when they don\'t describe a way to trade.'),
  ask: z.string().describe('When ok is false: one short sentence telling me what to add, under 110 characters. Empty when ok is true.'),
  headline: z.string().describe('My strategy in one plain sentence, under 100 characters, as I said it. No numbers I didn\'t give.'),
  entry: z.enum(WAYS).describe(`What finds the setups, on closed 15-minute candles. ${WAYS_TOLD} The one that means what I said, or the closest.`),
  entryIs: z.enum(['what I said', 'the closest']).describe('the closest: my words name a way in you can\'t read (another indicator, another timeframe, a pattern), so entry is only the nearest to it. Say what it does instead in leftOut.'),
  sides: z.array(z.enum(['long', 'short'])).describe('The sides my words give: buy is long, sell short or fade a rally is short. Both when I gave both, or neither.'),
  pairs: z.array(z.string()).describe('The pairs I want it kept to, as they are spelled in the list. Empty when I named none, or said any pair.'),
  trend: z.enum(['with', 'either', 'not said']).describe('with: go only with the 1-hour trend. either: I said the trend doesn\'t matter, or to go against it. not said: my words don\'t mention a trend.'),
  numbers: z
    .array(z.object({ field: z.enum(SAID), value: z.number() }))
    .describe(
      'Only the numbers my words give, each once. stopPct and takeProfitPct: percent from the entry, 1.5 for 1.5% (for a ratio such as 2 to 1, work the take profit out from my stop, and leave it out when I gave no stop). leverage: 3 for 3×. marginPct: percent of the balance a trade. waitMinutes: the wait after a losing trade. tradesADay: the most trades a day. rsi: the RSI it turns from. hours: how far back a breakout looks, 24 for a day. fastMovePct: skip a pair that moved more than this percent in the last hour.',
    ),
  leftOut: z
    .array(
      z.object({
        what: z.string().describe('The part of my words it leaves out, in 2 to 6 words.'),
        why: z.string().describe('Why, or what it does instead, in one short sentence under 90 characters.'),
      }),
    )
    .describe('Only what my words ask for that the fields above can\'t hold, including a way in that is only the closest. Never something I didn\'t say: numbers I left out are filled in later, and I see them. Empty when they hold everything I asked.'),
})
export type WordsDraft = z.infer<typeof WordsDraft>

/** Your words, read into the fields a strategy has. Nothing is filled in or improved here: what you didn't say isn't in it. */
export async function readWords(words: string, pairs: string[]): Promise<WordsDraft> {
  const r = await deadline(PATIENCE, signal => claude('words', { hourCap: wordsHourly() }).beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 4000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(WordsDraft) },
    messages: [
      {
        role: 'user',
        content: `I'm giving you a strategy in my own words, for you to trade as I said it. Read it into the fields. Don't improve it and don't choose for me: a number I didn't give is never yours to pick, so leave it out. The app fills in the numbers I didn't give from its basics (a take profit at twice the stop, RSI 30) and shows me which ones, so say nothing about those.\n\nWhat you can read when you trade it: every pair on the list below, closed 15-minute candles, the 1-hour trend, levels price held or turned from on the 1-hour chart, RSI 14 on the 15-minute candles, and how far a pair moved in the last hour. What you can't: other timeframes, other indicators, volume, the order book, news, or moving a stop or closing part of a trade once it's open. Every trade has one entry, one stop and one take profit.\n\nWhere my words ask for something you can't do, keep the rest and say it in leftOut. Say it to me plainly ("I read 15-minute candles, not the 4-hour chart."). ok is false only when nothing in my words says when to go in.\n\nPairs: ${pairs.join(', ')}\n\nMy words: ${JSON.stringify(words)}`,
      },
    ],
  }, { signal }))
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('Your agent couldn’t read that this time. Try again, or say it another way.')
  return r.parsed_output
}

// ---- 2. Taking a setup or passing ----------------------------------------------------------------

/** For a strategy you gave it in words: they come first, and what it told you it can't check never stops a trade. */
const IN_MY_WORDS = `I gave you this strategy in my own words (inMyWords), and they come before my record and before your own view of what works. The strategy's rules beside them are what you trade now: where a rule differs from my words, I changed it after I gave them to you, so the rule wins. Take every setup that fits. Pass only when the read goes against those rules, my words where no rule replaced them, one of my corrections, or my recent answers. Anything in cantCheck you told me you can't read: never pass because of it. Your reason can show on my public page, so give it from the setup and the rules, and never quote my words. `

export const TradeCall = z.object({
  take: z.boolean().describe('true to take this trade, false to pass.'),
  why: z.string().describe('One line for the person, under 120 characters, with the deciding reason from their strategy or the market read. A number from CoinGecko names CoinGecko.'),
})
export type TradeCall = z.infer<typeof TradeCall>

/** `purse` is who the setup is for: real money may use the part of the day practice can't (./budget.ts). */
export async function callTrade(setup: unknown, o: { purse?: Purse; words?: boolean } = {}): Promise<TradeCall> {
  const r = await deadline(100_000, signal => claude('verdict', { purse: o.purse }).beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 2000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(TradeCall) },
    messages: [
      {
        role: 'user',
        content: `My strategy found a setup. Here is my strategy, the setup, the market read (including CoinGecko market context), your recent trades, my answers to your recent proposals, my yes or no on your recent trades ("would I have taken it?") and my account, as JSON. Take it only if it is a trade my strategy and my record say I'd take now; otherwise pass. My strategy trades any pair: the pairs I've traded are only where you learned it, so a pair that's new to me, or a rule that names another pair, is never by itself a reason to pass. Judge the setup. ${o.words ? IN_MY_WORDS : ''}Weigh my answers: if I keep skipping setups like this one, or said I wouldn't have taken trades like it, pass and say that's why. If your reason uses a number from the CoinGecko context, say it's CoinGecko's (for example "down 9% on the week on CoinGecko").\n\n${JSON.stringify(setup)}`,
      },
    ],
    // The price moves on while it waits: well under the client's own patience.
  }, { timeout: 40_000, maxRetries: 1, signal }))
  if (r.stop_reason === 'refusal' || !r.parsed_output) return { take: false, why: 'Passed: I couldn’t judge this one.' }
  return { ...r.parsed_output, why: minus(r.parsed_output.why) }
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
