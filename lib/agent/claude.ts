import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { deadline } from '@/lib/deadline'
import { zoneName, type Around } from './around'
import { askHourly, spend, triedDaily, triedHourly, wordsHourly, type ClaudeKind, type Purse } from './budget'
import { asSentence, minus } from './plain'
import { OWN_IS, OWN_OF, OWN_TF } from './own'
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
function claude(kind: ClaudeKind, o: { hourCap?: number; dayCap?: number; purse?: Purse } = {}): Anthropic {
  if (!claudeOn()) throw new Error('Your agent’s AI isn’t set up on this server yet.')
  const spent = spend(kind, o)
  if (spent !== 'ok') throw new ClaudeBudgetError(spent)
  return (client ??= new Anthropic({ timeout: 90_000, maxRetries: 2 }))
}

/** Who the agent is and how it talks. Fixed text, so it caches across every request. */
const VOICE = `You are a trading agent on Nacvik, a perps app on Solana. You work for one person. They trade real USDC here, and you learn their trading strategy from their own trades: their trading history first, then every trade they make here. You learn how they trade, then practise their strategy with practice money (trades on live prices, closed like real ones, sized like your real trades). When your practice beats luck (luck alone would take it that far at most 1 time in 20, which takes a long record), you tell them you're ready, and only they can unlock you to trade their real USDC, on your own or asking them first, always inside their limits and yours. Before that, only they can start a live test: up to 10 real trades, each the smallest order its market takes, one at a time, over when another could take it past −$2. Your size is earned: $25 a trade at 3× to start, and one size bigger for every 5 of your real trades that close even or better together, fees in, up to their own size; 5 that close down step it back.

How you think:
- Their record is the evidence. Every claim you make comes from the trades and numbers you are given; never invent a number, a trade or a market fact.
- What a record this short shows well is how they trade: which way, on which pairs, how big, at what leverage, how they go in, where the stop and the take profit sit. That comes back in their next trades, so keep to it.
- Whether it makes money hardly shows in a few dozen trades, so one good or bad stretch teaches little. A loss is a reason for a rule only when it's more than luck, or a danger by itself: a liquidation, no stop, high leverage, a stop moved further away.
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
    .describe('Three to six rules, the ones that keep a danger away first.'),
  markets: z.array(z.string()).describe('Up to three market ids from their record, the ones they trade most first: where you look first. Not a limit: you practise the same rules on any pair.'),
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
        content: `Here is my trading record as JSON: my closed trades (newest first) with the market read when I opened each one, the reason I gave, what I changed before opening, and how it ended; what my record already shows as my best moves and my mistakes, in dollars, each with how often luck alone would do it (not there where luck can't be asked, as with a liquidation); a baseline strategy worked out from it; the setups you proposed that I skipped and the corrections I gave you (keep my corrections); my yes or no on your recent trades ("would you have taken it?"); and the limits any strategy must stay inside.\n\nWrite my strategy: how I trade, taken from all my trades and not only the ones that won, minus the dangers. A mistake that could be luck is no reason for a rule, so never write one from it, and never call it a habit of mine. The same goes for a best move: say what it made if it matters, never that it works. The pairs in my record are where you learned how I trade, not a limit: you practise my strategy on any pair. So write rules that hold on any pair, and don't write one that keeps you to certain pairs unless one of my corrections says so. wentForMe and wentAgainstMe are how far price went my way and against me while a trade was open, as fractions of its entry. Never name a trade by its n in what I read: say which one it was, like "your SOL long on 20 Dec".\n\n${JSON.stringify(record)}`,
      },
    ],
  }, { signal }))
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('Your agent couldn’t write a strategy this time.')
  const s = r.parsed_output
  return { ...s, headline: asSentence(s.headline), rules: s.rules.map(q => ({ ...q, text: asSentence(q.text), why: asSentence(q.why) })) }
}

// ---- 1b. Reading a strategy you give it in your own words ------------------------------------------

/** The numbers a strategy can give, each as people say it: percents as percents (1.5 for 1.5%). */
export const SAID = ['stopPct', 'takeProfitPct', 'takeProfitR', 'leastR', 'leverage', 'marginPct', 'waitMinutes', 'tradesADay', 'rsi', 'hours', 'fastMovePct', 'closeAfterMinutes', 'closeAtHour'] as const
// No field here is optional or "or null": each of those roughly doubles what the format costs to compile.
/** One value a condition reads (lib/agent/own.ts). */
const Reads = z.object({
  of: z.enum([...OWN_OF, 'nothing']),
  candles: z.enum(OWN_TF),
  length: z.number().describe('How many candles, 0 for the usual. For number, the number itself, below zero for a fall. For a stretch of the day, how many minutes it lasts.'),
  factor: z.number().describe('The deviations of a Bollinger band, the multiplier of Supertrend, or the hour of UTC a stretch of the day begins at. 0 for the usual, and for everything else.'),
  ago: z.number().describe('0 for the last closed candle, 1 for the one before it, and so on.'),
})
export const WordsDraft = z.object({
  ok: z.boolean().describe('true when my words say when to go in. false when they don\'t describe a way to trade.'),
  ask: z.string().describe('When ok is false: one short sentence telling me what to add, under 110 characters. Empty when ok is true.'),
  headline: z.string().describe('My strategy in one plain sentence, under 100 characters, as I said it. No numbers I didn\'t give, and nothing that is in leftOut.'),
  chart: z.enum(['named', 'not named']).describe('not named: `conditions` and `lines` stand on the chart I have open, because my words name none for any of them. named: they do for at least one, or there are none of either.'),
  entry: z.enum([...WAYS, 'own']).describe(`What finds the setups. ${WAYS_TOLD} Pick one of these four, all on 15-minute candles, only when my words mean just that. own: my words name anything else, so \`conditions\` is the way in.`),
  entryIs: z.enum(['what I said', 'the closest']).describe('the closest: my words name a way in that neither the four nor `conditions` can say (a pattern that takes an eye, the order book), so entry is only the nearest to it. Say what it does instead in leftOut.'),
  conditions: z
    .array(
      z.object({
        for: z.enum(['going in', 'leaving']).describe('going in: it has to be true to open the trade. leaving: it closes one that is open, like "sell when RSI is over 70" after a buy.'),
        side: z.enum(['long', 'short']).describe('The side of the trade, which for leaving is the trade it closes: after a buy, "sell when" is for the long.'),
        either: z.number().describe('1. When I gave another way in, or another way out, for the same side, joined by "or": 2 for the conditions of that one, then 3.'),
        said: z.string().describe('The words of mine it comes from, 2 to 8 of them.'),
        a: Reads.describe('What it looks at.'),
        is: z.enum(OWN_IS).describe('crosses-above and crosses-below: only on the candle where it passes. above and below: for as long as it is. rising and falling: against the candle before. near: within some percent of a price.'),
        b: Reads.describe('What it is held against. nothing for rising and falling.'),
        times: z.number().describe('b times this: 2 for twice its average, 1.03 for 3% above it, 0.97 for 3% below it. 1 when I said nothing like that.'),
        within: z.number().describe('For near, how many percent apart. 0 when I didn\'t say, and for everything else.'),
        run: z.number().describe('For rising and falling, how many candles in a row. 1 when I didn\'t say, and for everything else.'),
        when: z.enum(['now', 'lately', 'first']).describe('now: it has to be so on the candle the trade goes in on. lately: it only has to have been so on one of the last candles, that one too ("RSI was oversold in the last 5 candles"). first: it came before the rest, on an earlier candle ("a golden cross, then a pullback": the cross is first, the pullback is now).'),
        back: z.number().describe('For lately and first, how many candles back at most: 5 for "in the last 5 candles". 0 when I didn\'t say, and for now.'),
        event: z.number().describe('For lately and first: 1 for what happened first, 2 for the next thing. Conditions that have to be so on one and the same candle share a number. 0 for now.'),
      }),
    )
    .describe('Everything my words say must be true to go in, one by one, all of them together, and what they say closes the trade again. With own the ones for going in are the way in: it goes in once, on the candle where the last of them becomes true. With one of the four, only what must be true beside it. Empty when there is nothing.'),
  lines: z
    .array(
      z.object({
        what: z.enum(['stop', 'take profit']),
        side: z.enum(['long', 'short']).describe('The side of the trade it closes.'),
        said: z.string().describe('The words of mine it comes from, 2 to 8 of them.'),
        at: Reads.describe('The place on the chart, or atr for so many ATR away. nothing for a support or a resistance: for a stop the one it goes in at, for a take profit the next one on the way.'),
        times: z.number().describe('For atr, how many: 1.5 for "1.5 ATR". 1 for everything else.'),
        beyond: z.number().describe('How far from that place, when I say it: 0.5 for "half a percent under the low" and for "half an ATR under it". A stop stands that far past it, a take profit that far before it. 0 when I don\'t.'),
        beyondIs: z.enum(['percent', 'atr', 'just', 'not said']).describe('just: a little past it, or a little before it ("just under resistance"), without a number.'),
      }),
    )
    .describe('My stop and my take profit where my words put them on the chart ("under the last low", "at the 21 EMA", "1.5 ATR", "sell at resistance", "target yesterday\'s high"), one for each side they give it for. Empty when they are only a percent or so many times the stop, or I gave none.'),
  hours: z.array(z.number()).describe('The hours it may go in, from and to, in UTC: [8, 16], or [13.5, 20] from 13:30. Over midnight is fine. Two stretches, one after the other: [8, 11, 13, 16]. For one moment of the day ("buy at 13:30"), that quarter of an hour: [13.5, 13.75]. Empty when I named none.'),
  days: z.array(z.number()).describe('The days it may go in, 0 for Sunday to 6 for Saturday. Empty when I named none.'),
  sides: z.array(z.enum(['long', 'short'])).describe('The sides my words give: buy is long, sell short or fade a rally is short. Both when I gave both, or neither.'),
  pairs: z.array(z.string()).describe('The pairs I want it kept to, as they are spelled in the list. Empty when I named none, or said any pair.'),
  trend: z.enum(['with', 'either', 'not said']).describe('with: go only with the trend, when I say no more about it: it is then the 1-hour one. either: I said the trend doesn\'t matter, or to go against it. not said: my words don\'t mention a trend, or say what they mean by it, which is then in conditions.'),
  numbers: z
    .array(z.object({ field: z.enum(SAID), value: z.number() }))
    .describe(
      'Only the numbers my words give, each once. stopPct and takeProfitPct: percent from the entry, 1.5 for 1.5%. With one of them in `lines`, its percent here is only the furthest I let it be ("under the low, 3% at most"). takeProfitR: the take profit as a multiple of the stop, 3 for 3R, for 1:3 and for three times the stop. leastR: with a take profit in `lines`, the least it has to be as a multiple of the stop, or I skip the trade: 2 for "only if that\'s 2R or more". leverage: 3 for 3×. marginPct: percent of the balance a trade. waitMinutes: the wait after a losing trade. tradesADay: the most trades a day. rsi: with reversal, the RSI it turns from. hours: with breakout, how far back it looks, 24 for a day. fastMovePct: skip a pair that moved more than this percent in the last hour. closeAfterMinutes: the longest it holds a trade, 240 for 4 hours, 1440 for a day. closeAtHour: the time of day it closes what is open, in UTC, 20 for 20:00 and 13.5 for 13:30; 24 for the end of the day.',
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
type Drafted = z.infer<typeof WordsDraft>
type Late = 'when' | 'back' | 'event'
/** One read before it was asked which chart they were on has no `chart`, one from before it could look back says nothing of when, and one from before the chart could set a stop or a take profit has no `lines`. */
export type WordsDraft = Omit<Drafted, 'chart' | 'conditions' | 'lines'> & { chart?: 'named' | 'not named'; lines?: Drafted['lines']; conditions: (Omit<Drafted['conditions'][number], Late> & Partial<Pick<Drafted['conditions'][number], Late>>)[] }

/** What a condition can read, and how my words become one: as ./ownread.ts works each of them out. */
const READS_TOLD = `What you can read when you trade it: every pair on the list below, and the closed candles of its own 15-minute, 1-hour, 4-hour and daily charts.
- Prices of a candle: close (that is "price"), open, high, low.
- Averages of closes: ema, sma, of any length from 2 to 200. A moving average I don't name is an sma.
- bollinger-upper, bollinger-middle, bollinger-lower (20 candles, 2 deviations). supertrend (10, 3): price above its line is its uptrend, and it flips up when the close crosses above it. Ichimoku 9, 26, 52: cloud-top, cloud-bottom, conversion-line, base-line.
- highest and lowest: the highest high and lowest low of so many candles before this one. A 20-day high is 20 daily candles; a 4-hour high is 16 candles of 15 minutes. middle: halfway between those two, the middle of a range.
- vwap, today-open, today-high, today-low, yesterday-high, yesterday-low, yesterday-close: of the UTC day.
- stretch-high and stretch-low: the high and low of a stretch of the UTC day once it's over, like the Asian range or the first hour. Its length is in minutes, and its factor is the hour it begins, 13.5 for 13:30. Without hours of mine the Asian session is 00:00 to 08:00 UTC, London's 08:00 to 16:00 and New York's 13:00 to 21:00. An opening range is the first hour when I don't say how long: the UTC day's, from 00:00, or New York's when I say so, which begins when US stocks open, at 14:30 UTC, and at 13:30 from mid-March to the start of November.
- From 0 to 100: rsi (14), stochastic (14, smoothed over 3) and stochastic-signal, stoch-rsi (14) and stoch-rsi-signal, mfi (14), adx (14).
- macd, macd-signal, macd-histogram: 12, 26, 9 only. They are held against each other, or against 0.
- change: how far price has moved over so many candles, in percent: up 5% in 4 hours is change over 4 candles of 1 hour, above 5; down 10% in a day is change over 24 candles of 1 hour, below -10. A daily candle is a whole day of UTC, so use the daily chart for a change only when I say daily candle, daily close or yesterday.
- atr (14): a usual candle's range, in percent of the price. volume: a candle's own. volume-average: of so many candles before it (20). Volume is only held against its average.
- number.
What you can't: other pairs, charts of other lengths (5 minutes, weekly), the order book, trades one by one, funding, open interest, news, how a coin is talked about, or a pattern that takes an eye (a flag, a head and shoulders, a trend line). A pattern that open, high, low and close say exactly is conditions: a candle that closed up is close above open; an engulfing candle is that, and the candle before closed down, and close above the open of the candle before.
A trade has one entry, one stop and one take profit. Each of the two is a percent of the price or a place on the chart, and the take profit can be so many times the stop. What closes it before those is conditions for leaving, and the two times in numbers. Never read a way out as a way in: "sell when RSI is over 70" after a buy closes the long, and is no short. When I say it as a trade of its own ("and short when it crosses back down"), it is one. A line I name as the target that moves on with every candle (the middle band, an average, VWAP) is a way out as well: for a long, price goes above it. A place that stays where it is (resistance, the last high, yesterday's high, a price) is the take profit. What you can't do goes in leftOut: moving a stop, trailing it, closing part of a trade, and adding to one.

How words become conditions:
- The chart I name holds for all of them, price too, until I name another. When I name none, they're on the chart I have open. For "on the 1-hour chart, price above the 200 EMA", both the close and the ema are on 1h.
- What starts a trade is a crossing when I say it crosses, breaks, reclaims, loses, flips, or goes over or under. What only has to be so (is above, while, as long as, with) is above or below.
- "Drops under 30 and comes back" is crosses-above 30. "Oversold" is under 30 and "overbought" over 70 on an index, when I give no number. For "high volume" with no number, volume above its average.
- What came before the candle it goes in on says so in \`when\`. "RSI was oversold in the last 5 candles" is lately, 5 back. "A golden cross, then a pullback to the 50", "after a sweep of the low", "once it has broken out, buy the retest": what happened first is first, what comes last is now. A wick under a low and a close back above it on the same candle are one event. When nothing says that one came before the other, both are now.
- "And the other way round for shorts" is every condition turned over: above and below, 30 and 70, high and low. When I name one side only, there are conditions for that side only.
- For leaving it is the same: it closes on the candle where the last of them becomes true. "When RSI goes over 70" is a crossing, "while" and "once it is" are above or below. Whatever undoes the way in ("until it crosses back") is the opposite crossing, for leaving.
- A stop on the chart goes in \`lines\`, never in conditions. "Under the last low", "the swing low", "the recent low", "the sweep" is lowest, of as many candles as I say. "Under the candle", "under its wick" is low: the candle it goes in on, or the one before with ago 1. "The other side of the range" is lowest or highest of as many candles as the range has. An average, a band, Supertrend, the cloud, VWAP, yesterday's low or a price in dollars is that value. "Under support", "below the level I buy at" is nothing. For a short it's all turned over: the high, the band above, the resistance. "Out when it closes under the 21 EMA" waits for a close: that's a condition for leaving.
- A take profit on the chart goes in \`lines\` too, by the same words the other way up: "at resistance", "the next level" is nothing, "the last high", "the top of the range" is highest, "the middle of the range" is middle, "3 ATR" is atr. A stop or a take profit at a place that takes an eye (a trend line, a gap) goes in leftOut, and so does room I want to a place that isn't my take profit ("I check the room to the take profit only.").
- Give only what I said, and each condition once for every side and every \`either\` it holds for: a filter I don't tie to one side is there for long and for short, and one that holds whichever signal comes is in each of them.`

/** Whose clock a time of day is on. A part of the day has hours only on a clock somebody knows. */
const dayTold = (ahead: number | undefined) =>
  ahead == null
    ? 'A time of day I give is in UTC, unless I name another place.'
    : `My clock is ${zoneName(ahead)}. A time of day I give is on it, unless I say UTC or name another place, and you turn it into UTC. Without hours of my own, a morning is 06:00 to 12:00 on my clock, an afternoon 12:00 to 18:00, an evening 18:00 to 23:00 and a night 23:00 to 06:00.`

/** Your words, read into the fields a strategy has. Nothing is filled in or improved here: what you didn't say isn't in it. `visitor`: whoever wrote them has no wallet here, and those have an hour and a day of their own. */
export async function readWords(words: string, pairs: string[], { visitor = false, chart = '15m', ahead }: Around & { visitor?: boolean } = {}): Promise<WordsDraft> {
  const r = await deadline(PATIENCE, signal => (visitor ? claude('tried', { hourCap: triedHourly(), dayCap: triedDaily() }) : claude('words', { hourCap: wordsHourly() })).beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 8000,
    ...FALLBACK,
    system: cached,
    output_config: { effort: 'low', format: betaZodOutputFormat(WordsDraft) },
    messages: [
      {
        role: 'user',
        content: `I'm giving you a strategy in my own words, for you to trade exactly as I said it. Read it into the fields. Don't improve it and don't choose for me: a number I didn't give is never yours to pick, so leave it out. The app fills in the numbers I didn't give from its basics (a take profit at twice the stop, RSI 30) and shows me which ones, so say nothing about those.\n\n${READS_TOLD}\n\nWhere my words ask for something you can't do, keep the rest and say it in leftOut. Say it to me plainly ("I can't see the order book."). ok is false only when nothing in my words says when to go in.\n\nToday is ${new Date().toISOString().slice(0, 10)}. ${dayTold(ahead)}\n\nThe chart I have open: ${chart}.\n\nPairs: ${pairs.join(', ')}\n\nMy words: ${JSON.stringify(words)}`,
      },
    ],
  }, { signal }))
  if (r.stop_reason === 'refusal' || !r.parsed_output) throw new Error('Your agent couldn’t read that this time. Try again, or say it another way.')
  return r.parsed_output
}

// ---- 2. Taking a setup or passing ----------------------------------------------------------------

/** For a strategy you gave it in words: they come first, and what it told you it can't check never stops a trade. */
const IN_MY_WORDS = `I gave you this strategy in my own words (inMyWords), and they come before my record and before your own view of what works. The strategy's rules beside them are what you trade now: where a rule differs from my words, I changed it after I gave them to you, so the rule wins. Take every setup that fits. Pass only when the read goes against those rules, my words where no rule replaced them, one of my corrections, or my recent answers. Anything in cantCheck you told me you can't read: never pass because of it. myConditions, when it's there, is what this setup was found by: each condition I gave you, with the values it was worked out from on candles that have closed. They hold now, so never pass because another number in the read, worked out another way, seems to say something else. How it closes, when I said so, is one of the rules and is watched for you: never pass because of it, or because the take profit is far away. Your reason can show on my public page, so give it from the setup and the rules, and never quote my words. `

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
