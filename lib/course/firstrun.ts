import { FRAME_MS, type Candle, type Tf } from '@/lib/markets/types'
import type { PastTrade } from '@/lib/agent/backtest'
import { answersFrom, closeFirst, FIRST_ACCOUNT, gainAt, moveFirst, openFirst, playback, practiseAfter, runFirst, type FirstOrder, type FirstTrade, type Playback } from './first'
import { FIRST_KEPT } from './kept'

/**
 * A visitor's first minute, as one thing the page holds: the last day of real prices, a clock that runs through it while
 * a trade is open, and the trades made on it (the arithmetic is ./first.ts). It starts a day before now, always, so
 * nobody picked the moment. While you decide, the clock stands still. One clock for every market: another chart shows
 * the same moment of the same day.
 *
 * Whoever draws the page calls `step` once a frame. `now` is always the whole picture; `subscribe` tells you when it
 * changed, about ten times a second while the clock runs, and at once when something happens.
 *
 * Pure: no network, no browser, no clock of its own. lib/client/first.ts connects it to the page.
 */

/** How fast the day goes at its slowest: a quarter of an hour of real prices each second. */
export const FIRST_SPEED = 900
const DAY_MS = 24 * 3_600_000
/** With less of the day than this left there's no time for another trade. */
const LEAST_MS = 45 * 60_000
const TELL_MS = 100

/**
 * How fast the day goes while a trade is open: four times as fast when nothing is near, back to its slowest as price
 * comes to the stop or the take profit, so you see it happen. It starts slow, and after twelve seconds of watching it
 * hurries. How it ends never depends on this: every price in between is checked, whatever the speed.
 */
export function paceOf(t: Pick<FirstTrade, 'entry' | 'stop' | 'target'>, price: number, watchedMs: number): number {
  const left = (line: number) => (line === t.entry ? 1 : Math.abs(price - line) / Math.abs(t.entry - line))
  const near = Math.max(0, Math.min(1, (Math.min(left(t.stop), t.target == null ? 1 : left(t.target)) - 0.1) / 0.5))
  const calm = near * near * (3 - 2 * near)
  return FIRST_SPEED * (1 + 3 * calm * Math.min(1, watchedMs / 1_500)) * Math.max(1, Math.min(2.5, watchedMs / 12_000))
}

export type FirstMarket = { id: string; symbol: string; maxLeverage: number }
/** The exchange's candles, oldest first. The fine ones are the prices; the others are what your agent reads. */
export type FirstCandles = { m5: Candle[]; m15: Candle[]; h1: Candle[] }
type Day = FirstCandles & { market: FirstMarket; play: Playback }

export type FirstNow = {
  /** The market on screen, once its prices are here: a trade can open. */
  market: FirstMarket | null
  /** The moment on every chart (ms), and the price of the market on screen at it. */
  clock: number
  price: number | null
  /** The trade that's open, the price of its own market, and what it makes if it closed now, after both fees. */
  trade: FirstTrade | null
  mark: number | null
  pnl: number | null
  /** Your closed trades, oldest first, and the practice money they leave you with. */
  trades: FirstTrade[]
  balance: number
  /** The day has run out: `again` starts it over. */
  over: boolean
  /** What your agent did your way on the rest of that day, oldest first, as far as the clock has come. */
  its: PastTrade[]
}

export const FIRST_EMPTY: FirstNow = { market: null, clock: 0, price: null, trade: null, mark: null, pnl: null, trades: [], balance: FIRST_ACCOUNT, over: false, its: [] }

export class FirstRun {
  now: FirstNow = FIRST_EMPTY
  private days = new Map<string, Day>()
  private want: string | null = null
  private begin = 0
  private end = 0
  private on = false
  /** Its trades on the rest of the day, worked out when one of yours closes: they don't depend on what comes after them. */
  private rest: PastTrade[] = []
  private subs = new Set<() => void>()
  private told = 0
  /** How long the open trade has been watched, in real time (ms). */
  private watched = 0
  /** Where the day stands while the page looks at another moment of it (`stand`); null when that's what is on screen. */
  private place: number | null = null

  subscribe = (f: () => void) => {
    this.subs.add(f)
    return () => void this.subs.delete(f)
  }
  private tell(next: Partial<FirstNow>) {
    this.now = { ...this.now, ...next }
    this.told = 0
    for (const f of this.subs) f()
  }
  private day = (symbol: string | undefined) => (symbol ? this.days.get(symbol) : undefined)
  private sum = (trades: FirstTrade[]) => Math.round((FIRST_ACCOUNT + trades.reduce((s, t) => s + (t.pnl ?? 0), 0)) * 100) / 100
  /** The prices at a moment. */
  private at(clock: number, market = this.now.market, trade = this.now.trade) {
    const mark = trade ? (this.day(trade.symbol)?.play.priceAt(clock) ?? null) : null
    return { clock, price: this.day(market?.symbol)?.play.priceAt(clock) ?? null, mark, pnl: trade && mark != null ? gainAt(trade, mark) : null, over: !trade && (this.place ?? clock) >= this.end - LEAST_MS }
  }

  /** The day's first moment and its last (ms), once a market's prices are here. */
  get span(): { from: number; to: number } | null {
    return this.days.size ? { from: this.begin, to: this.end } : null
  }

  /**
   * A market's prices, once they're here, and (the first time) the trades made earlier in this browser. Newer candles
   * don't move a day that has begun: it plays to its end on the prices it started with. False when there are too few.
   */
  load(market: FirstMarket, candles: FirstCandles, earlier: FirstTrade[] = []): boolean {
    if (this.days.has(market.symbol)) return true
    const play = playback(candles.m5, '5m')
    if (!play) return false
    const first = !this.days.size
    this.days.set(market.symbol, { ...candles, market, play })
    if (first) {
      this.end = play.to
      this.begin = Math.max(play.from, play.to - DAY_MS)
      const trades = earlier.filter(t => t.how != null).slice(-FIRST_KEPT)
      // Back on the page within the day: it goes on from where your last trade closed.
      const last = trades[trades.length - 1]?.closedAt ?? 0
      const clock = last > this.begin && last < this.end ? last : this.begin
      this.now = { ...this.now, trades, balance: this.sum(trades), clock }
    }
    if (first || this.want === market.symbol) this.show(market.symbol)
    return true
  }

  /** The market on screen. One whose prices aren't here yet shows as soon as they are. */
  show(symbol: string) {
    this.want = symbol
    const d = this.day(symbol)
    if (d && this.now.market?.symbol !== symbol) this.tell({ market: d.market, ...this.at(this.now.clock, d.market) })
  }

  /**
   * Looks at another moment of the day, for the picture only: the day running back in front of you. `now`, `chart` and
   * `hours` answer for that moment, on every call. The day itself hasn't moved, so nobody picks when to trade: `stand(null)`
   * goes back to it, and so does opening a trade. Nothing happens while one is open.
   */
  stand(ms: number | null) {
    if (!this.days.size || this.now.trade || (ms == null && this.place == null)) return
    const from = this.now.clock
    this.place ??= from
    const clock = ms == null ? this.place : Math.max(this.begin, Math.min(this.end, ms))
    const next = this.at(clock)
    if (ms == null) this.place = null
    // Whoever draws reads `now` every frame; the words are told once an hour of the day, and when it's over.
    if (ms == null || Math.floor(clock / FRAME_MS['1h']) !== Math.floor(from / FRAME_MS['1h'])) this.tell(next)
    else Object.assign(this.now, next)
  }

  /** Whether the clock runs with no trade open, to watch what your agent does next. */
  run(on: boolean) {
    this.on = on
  }

  /** One frame: the clock goes on by this much real time (ms), if it's running. The speed is its own unless you set one. */
  step(ms: number, speed?: number) {
    const { now } = this
    if (!this.days.size || this.place != null || (!now.trade && !this.on) || now.clock >= this.end) return
    // A page left in the background for a while goes on from where it was, never through an hour at once.
    ms = Math.min(ms, 100)
    speed ??= now.trade && now.mark != null ? paceOf(now.trade, now.mark, this.watched) : FIRST_SPEED * 4
    this.watched += ms
    const clock = Math.min(this.end, now.clock + ms * speed)
    const day = this.day(now.trade?.symbol)
    const trade = now.trade && day ? runFirst(now.trade, day.play, now.clock, clock) : null
    if (trade?.how) return this.finish(trade)
    if (trade && clock >= this.end) return this.finish(closeFirst(trade, 'now', day!.play.priceAt(clock), clock))
    // Every frame sees the newest numbers; the words are told less often.
    Object.assign(now, { trade, ...this.at(clock, now.market, trade) })
    this.told += ms
    if (this.told >= TELL_MS || clock >= this.end) this.tell({ its: this.reached(clock) })
  }

  /** What its practice looks like at a moment: a trade that closes later is still open. */
  private reached = (clock: number): PastTrade[] =>
    this.rest.filter(t => t.at * 1000 <= clock).map(t => (t.exitAt != null && t.exitAt * 1000 > clock ? { ...t, exitAt: null, exit: null, how: null, pnl: null } : t))

  private finish(t: FirstTrade) {
    const clock = t.closedAt ?? this.now.clock
    const trades = [...this.now.trades, t].slice(-FIRST_KEPT)
    const d = this.day(t.symbol)
    this.on = false
    this.rest = d ? practiseAfter({ answers: answersFrom(trades), market: d.market, m15: d.m15, h1: d.h1, from: clock, to: this.end }) : []
    this.tell({ trade: null, ...this.at(clock, this.now.market, null), trades, balance: this.sum(trades), its: [] })
  }

  /** Opens a trade on the market on screen, at the price on its chart. Says what's wrong with it, or null when it's open. */
  open(o: Pick<FirstOrder, 'side' | 'margin' | 'lev' | 'stop' | 'target'> & { level?: FirstOrder['level'] }): string | null {
    if (this.place != null) this.stand(null)
    const { market, price, trade, over, balance, clock } = this.now
    if (!market || price == null) return 'The prices are still loading.'
    if (trade) return 'One trade at a time. Close this one first.'
    if (over) return 'That was the whole day. Start it again to trade it another way.'
    if (o.margin > balance) return `You have $${balance.toFixed(2)} of practice money.`
    const r = openFirst({ ...o, symbol: market.symbol, maxLeverage: market.maxLeverage, price, at: clock })
    if ('problem' in r) return r.problem
    this.rest = []
    this.watched = 0
    this.tell({ trade: r.trade, ...this.at(clock, market, r.trade), its: [] })
    return null
  }

  /** Moves the open trade's stop or take profit. */
  move(which: 'stop' | 'target', price: number) {
    const { trade, mark } = this.now
    if (trade && mark != null) this.tell({ trade: moveFirst(trade, which, price, mark) })
  }

  /** Closes it at the price now. */
  close() {
    const { trade, mark, clock } = this.now
    if (trade && mark != null) this.finish(closeFirst(trade, 'hand', mark, clock))
  }

  /** The same day from its start. Your trades, and what your agent took from them, stay. */
  again() {
    if (!this.days.size || this.now.trade) return
    this.on = false
    this.place = null
    this.rest = []
    this.tell({ ...this.at(this.begin), its: [] })
  }

  /** The chart on screen as it stood at the clock: how many of these candles had closed, and the one still forming. */
  chart(candles: Candle[], tf: Tf): { closed: number; forming: Candle | null } {
    return this.day(this.now.market?.symbol)?.play.asOf(candles, tf, this.now.clock) ?? { closed: candles.length, forming: null }
  }

  /** The hours that had closed by then, for the levels your agent sees. */
  hours(): Candle[] {
    const h1 = this.day(this.now.market?.symbol)?.h1 ?? []
    let n = 0
    while (n < h1.length && h1[n].ts + FRAME_MS['1h'] <= this.now.clock) n++
    return h1.slice(0, n)
  }
}
