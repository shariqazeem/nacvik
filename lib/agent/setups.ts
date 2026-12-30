import type { PastRun, PastTrade } from './backtest'
import { chartBy, chartOf, chartSetup, type ChartKey, type ChartSetup } from './chartsetup'

/**
 * The setups your agent comes with: a name, one short line, and all of it in words, the way you'd type one yourself.
 * They're there to be seen on past prices and changed into your own, never advice on what to trade: their order was fixed
 * before any of them was tried, and doesn't follow how they did. Small enough for any page; the strategies themselves are
 * in ./readymade.ts, and a test holds each against its words. One from an indicator on your chart is a setup like these,
 * with a key and words of its own (./chartsetup.ts).
 */
export const SETUPS = [
  { key: 'breakout', name: 'Breakout', says: 'Buys new 24-hour highs, shorts new lows.', words: 'Buy when price closes above the last 24 hours’ high, and short when it closes below the low. Stop 1.5%, take profit 4%. Any pair.' },
  { key: 'dip', name: 'Dip in a trend', says: 'With the trend: buys dips, shorts bounces.', words: 'Buy a dip while the 1-hour trend is up, and short a bounce while it’s down. Stop 1.5%, take profit 3%. After a loss, wait an hour.' },
  { key: 'turn', name: 'RSI turn', says: 'Buys when RSI turns up from under 30.', words: 'Buy when RSI falls under 30 and turns back up. Long only. Stop 2%, take profit 4%, at most two trades a day.' },
  { key: 'averages', name: 'Two averages', says: 'Buys a 9/21 EMA cross above the 200 EMA.', words: 'Buy when the 9 EMA crosses above the 21 EMA on the 1-hour chart, while price is above the 200 EMA. Stop 1.5%, take profit 3%.' },
  { key: 'level', name: 'Level', says: 'Buys a level that held, with the trend.', words: 'Buy at a level price has held before, only while the 1-hour trend is up. 2×, stop 1%, take profit 3%.' },
] as const
/** One of those. */
export type ReadyKey = (typeof SETUPS)[number]['key']
export type SetupKey = ReadyKey | ChartKey
/** `plus`: on one from your chart, what has to agree with it. */
export type Setup = { key: SetupKey; name: string; plus?: string; says: string; words: string }

const from = (s: ChartSetup | null): Setup | null => s && chartSetup(s)
export const setupBy = (key: unknown): Setup | null => SETUPS.find(s => s.key === key) ?? from(chartBy(key))
/** Its whole name, where there's room for it. */
export const wholeName = (s: Pick<Setup, 'name' | 'plus'>): string => (s.plus ? `${s.name} + ${s.plus}` : s.name)
/** The one these words are, as long as nobody has changed them. */
export const setupOf = (words: string | null | undefined): Setup | null => SETUPS.find(s => s.words === words) ?? from(chartOf(words))

// ---- what one did on the last 30 days, as it travels ----

const HOWS = ['stop', 'target', 'rule'] as const
/** One closed trade: which market (its place in `markets`), short or not, when and where it went in, its stop and its target, when and where it closed, by what, and what it made. */
export type Thin = [market: number, short: 0 | 1, at: number, entry: number, stop: number, target: number, exitAt: number, exit: number, how: number, pnl: number]
/** What it did, all in: `list` is its closed trades, newest first. `held`: when there are none, what held it back. */
export type SetupRun = Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'worstDay' | 'days' | 'markets' | 'from' | 'to' | 'marginUsd' | 'leverage' | 'held'> & { list: Thin[] }
/** What the page gets of each: null while it's being tried, for the first time or because it couldn't be. */
export type SetupView = { key: SetupKey; run: SetupRun | null; /** When it was tried, Unix seconds. */ at: number | null }

/** As exact as a price is on a chart, and no longer. */
const short = (p: number) => Number(p.toPrecision(7))

export function thinOf(r: PastRun): SetupRun {
  const { trades, wins, pnl, worstDay, days, markets, from, to, marginUsd, leverage, held } = r
  const at = new Map(markets.map((m, i) => [m, i]))
  const list = r.list.flatMap((t): Thin[] =>
    t.exitAt == null || t.exit == null || t.pnl == null || !at.has(t.symbol) ? [] : [[at.get(t.symbol)!, t.side === 'short' ? 1 : 0, t.at, short(t.entry), short(t.stop), short(t.target), t.exitAt, short(t.exit), HOWS.indexOf(t.how ?? 'stop'), t.pnl]],
  )
  return { trades, wins, pnl, worstDay, days, markets, from, to, marginUsd, leverage, ...(held && { held }), list }
}

/** Its trades as every other run on past prices has them, newest first. */
export type SetupTrade = Pick<PastTrade, 'symbol' | 'side' | 'at' | 'entry' | 'stop' | 'target' | 'exitAt' | 'exit' | 'how' | 'pnl'>
export const tradesOf = (r: Pick<SetupRun, 'markets' | 'list'>): SetupTrade[] =>
  r.list.map(([m, s, at, entry, stop, target, exitAt, exit, how, pnl]) => ({ symbol: r.markets[m], side: s ? 'short' : 'long', at, entry, stop, target, exitAt, exit, how: HOWS[how] ?? null, pnl }))
