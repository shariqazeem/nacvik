import { liquidationPrice, stopProblem, TAKER_FEE, type Side } from '@/lib/practice/math'

/**
 * Real money's limits and the pure checks behind every real order, yours or your agent's. Pure on purpose
 * (no database, no network, no secrets), so the browser, the server, the engine and the tests all run the
 * same arithmetic. Two sets:
 * - Yours, which you set (inside bounds), and which protect the whole account: what one trade can lose at
 *   its stop, as a share of the account; the leverage; and the day's stop, after which the account opens no
 *   new trades until 00:00 UTC. A change applies at once, tighter or looser; a day that has stopped stays
 *   stopped until 00:00 UTC whatever you change.
 * - Your agent's, smaller and earned: it starts at $25 a trade, 3× at most, a stop on every order, and a day
 *   stop at −$10, and its size grows with its own real record (lib/live/earned.ts). It always stays inside
 *   yours.
 */

export type RealLimits = { perTradeUsd: number; maxLeverage: number; stopRequired: true; dailyLossUsd: number }
/** Your agent's limits. */
export const REAL_LIMITS: RealLimits = { perTradeUsd: 25, maxLeverage: 3, stopRequired: true, dailyLossUsd: 10 }
export const AGENT_LIMITS = REAL_LIMITS

/** Your limits: at the stop, one trade loses at most `riskPct` of the account; `maxLeverage`; the day stops at −`dailyPct`. */
export type MyLimits = { riskPct: number; maxLeverage: number; dailyPct: number }
export const MY_DEFAULTS: MyLimits = { riskPct: 0.02, maxLeverage: 5, dailyPct: 0.05 }
export const MY_BOUNDS: Record<keyof MyLimits, [number, number]> = { riskPct: [0.005, 0.05], maxLeverage: [1, 10], dailyPct: [0.02, 0.1] }
const MY_KEYS = Object.keys(MY_DEFAULTS) as (keyof MyLimits)[]
/** As kept: what applies now, and looser values waiting for the UTC day `from`. */
export type MyLimitsKept = MyLimits & { next?: Partial<MyLimits> & { from: number } }

const clampTo = (k: keyof MyLimits, v: number) => {
  const [lo, hi] = MY_BOUNDS[k]
  const x = Math.min(hi, Math.max(lo, v))
  return k === 'maxLeverage' ? Math.round(x) : Math.round(x * 10_000) / 10_000
}

/** What's kept, read safely: bad or missing values are the defaults, and looser values apply once their day comes. */
export function myLimitsKept(raw: unknown, day: number): MyLimitsKept {
  let o: Record<string, unknown> = {}
  try {
    o = typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  } catch {
    o = {}
  }
  const out = { ...MY_DEFAULTS } as MyLimitsKept
  for (const k of MY_KEYS) if (typeof o[k] === 'number' && Number.isFinite(o[k])) out[k] = clampTo(k, o[k] as number)
  const next = o.next as Record<string, unknown> | undefined
  if (next && typeof next.from === 'number') {
    const waiting: Partial<MyLimits> = {}
    for (const k of MY_KEYS) if (typeof next[k] === 'number' && Number.isFinite(next[k])) waiting[k] = clampTo(k, next[k] as number)
    if (next.from <= day) Object.assign(out, waiting)
    else if (Object.keys(waiting).length) out.next = { ...waiting, from: next.from }
  }
  return out
}

/** Your limits today. */
export const myLimitsNow = (raw: unknown, day: number): MyLimits => {
  const { next: _next, ...now } = myLimitsKept(raw, day)
  return now
}

/**
 * A change to your limits: each value inside its bounds, applied at once, tighter or looser. Anything still
 * waiting from the old rule (looser values held for the next UTC day) is replaced by the values you set now,
 * and the rest of it applies at once too. Returns what to keep and what applies now; `later` is always null.
 */
export function changeMyLimits(raw: unknown, want: Partial<MyLimits>, day: number): { kept: MyLimitsKept; now: MyLimits; later: Partial<MyLimits> | null } {
  const { next: pending, ...now } = myLimitsKept(raw, day)
  for (const [k, v] of Object.entries(pending ?? {})) if (k !== 'from' && MY_KEYS.includes(k as keyof MyLimits)) now[k as keyof MyLimits] = v as number
  for (const k of MY_KEYS) {
    const v = want[k]
    if (typeof v === 'number' && Number.isFinite(v)) now[k] = clampTo(k, v)
  }
  return { kept: now, now, later: null }
}

/** The most one trade can lose at its stop under your limits, from the account's equity. */
export const riskCapUsd = (equity: number, mine: MyLimits) => Math.floor(Math.max(0, equity) * mine.riskPct * 100) / 100
/** Where the account stops for the day under your limits, from the day's starting equity. */
export const dayStopUsd = (dayStartEquity: number, mine: MyLimits) => Math.floor(Math.max(0, dayStartEquity) * mine.dailyPct * 100) / 100

/**
 * The least equity the day can start from. Below it (an empty account, or dust left after taking everything
 * out) the day starts at the next reading that has it, so a first deposit opens the day instead of being
 * counted against it.
 */
export const MIN_DAY_START = 1
/** How near a deposit or withdrawal can be to the day's first reading before its time alone can't say which side it fell on. */
export const FLOW_SKEW_MS = 30_000

/** Money in or out, as the exchange's balance history lists it: withdrawals are negative, and `balance` is what the account held with it in. */
export type Flow = { amount: number; at: number; balance?: number }
/** A reading of the account: what it was worth, and when. */
export type Reading = { equity: number; ms: number }

const total = (flows: Flow[]) => flows.reduce((s, f) => s + f.amount, 0)

/**
 * What Pacifica credited after a reading of the account, deposits less withdrawals. For one too close to it for its time
 * to say, the balances do: the reading had as many of them as bring the balance nearest to what it read. Where that isn't
 * clear either (open trades move the account's worth away from its balance), each counts the way that can't stop trading:
 * a deposit as if the reading already had it, a withdrawal as if it came after.
 */
export function flowsAfter(start: Reading, flows: Flow[]): number {
  const known = flows.filter(f => ok(f.amount) && ok(f.at)).sort((a, b) => a.at - b.at)
  const later = total(known.filter(f => f.at > start.ms + FLOW_SKEW_MS))
  const near = known.filter(f => Math.abs(f.at - start.ms) <= FLOW_SKEW_MS)
  if (!near.length) return later
  if (near.every(f => ok(f.balance))) {
    const off = [near[0].balance! - near[0].amount, ...near.map(f => f.balance!)].map((balance, had) => ({ had, by: Math.abs(balance - start.equity) })).sort((a, b) => a.by - b.by)
    if (off[0].by <= off[1].by / 4) return later + total(near.slice(off[0].had))
  }
  return later + total(near.filter(f => f.amount < 0))
}

/**
 * The money the day has to trade, which its day stop is a share of: its first reading, plus what came in or went out since.
 * More taken out than that (a good day's profit with it) leaves what is there now.
 */
export function dayMoney(start: Reading, flows: Flow[], equityNow: number): number {
  const money = start.equity + flowsAfter(start, flows)
  return money >= MIN_DAY_START ? money : equityNow
}

/** What one order is allowed: whose limits, the leverage, the most it can lose at its stop, the most margin. */
export type OrderCap = { who: 'you' | 'agent'; maxLeverage: number; riskUsd: number | null; perTradeUsd: number | null; riskPct?: number }
/** Your agent's own limits, before yours are known (the default for buildOrder). */
export const AGENT_CAP: OrderCap = { who: 'agent', maxLeverage: REAL_LIMITS.maxLeverage, riskUsd: null, perTradeUsd: REAL_LIMITS.perTradeUsd }
/** Your order: your leverage and your risk per trade, from the account's equity. */
export const myCap = (equity: number, mine: MyLimits): OrderCap => ({ who: 'you', maxLeverage: mine.maxLeverage, riskUsd: riskCapUsd(equity, mine), perTradeUsd: null, riskPct: mine.riskPct })
/** Your agent's order: its earned size (null: only your limits), its 3×, and yours when they're tighter. */
export const agentCap = (equity: number, mine: MyLimits, perTradeUsd: number | null = REAL_LIMITS.perTradeUsd): OrderCap => ({ who: 'agent', maxLeverage: Math.min(REAL_LIMITS.maxLeverage, mine.maxLeverage), riskUsd: riskCapUsd(equity, mine), perTradeUsd, riskPct: mine.riskPct })

/**
 * The most margin that loses no more than `riskUsd` at a stop `stopPct` away (lossAtStop: a fill that slipped,
 * and the taker fee both ways), at a leverage. The ticket sizes your trade from what you're willing to lose,
 * and your agent sizes its own; the order checks run the same arithmetic. Pass the stop's distance after it's
 * rounded to the tick (or the asked distance plus one tick): rounding moves it away from the price.
 */
export function marginForRisk(o: { riskUsd: number; stopPct: number; leverage: number; fee?: number }): number {
  const fee = o.fee ?? TAKER_FEE
  if (!(o.riskUsd > 0) || !(o.stopPct > 0) || !(o.leverage >= 1)) return 0
  // A cent inside the limit: the order check rounds the loss up to the cent.
  const notional = Math.max(0, o.riskUsd - 0.01) / (o.stopPct + OPEN_SLIP + 2 * fee)
  return Math.floor((notional / o.leverage) * 100) / 100
}

/** Round amounts a preset can be. */
export const NICE_AMOUNTS = [10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000]

/**
 * The amounts offered before you type one: a spread across your free USDC (about a tenth, a quarter and a
 * half of it, as round numbers), or a few round ones before your account is known. Never a ceiling: Other
 * takes any amount, and your own limit says what one trade may lose.
 */
export function amountPresets(room: number | null, n = 3): number[] {
  if (room == null || !Number.isFinite(room)) return [10, 50, 250].slice(0, n)
  const fits = NICE_AMOUNTS.filter(x => x <= room + 1e-9)
  if (fits.length <= n) return fits
  const near = (f: number) => fits.reduce((b, x) => (Math.abs(Math.log(x / (room * f))) < Math.abs(Math.log(b / (room * f))) ? x : b))
  const picks = [...new Set((n >= 3 ? [0.1, 0.25, 0.5] : [0.1, 0.5]).map(near))]
  return picks.sort((a, b) => a - b)
}

/** The most a trade can be: $25 at 3×. */
export const MAX_NOTIONAL_USD = REAL_LIMITS.perTradeUsd * REAL_LIMITS.maxLeverage
/** Pacifica's smallest order, as notional. */
export const MIN_NOTIONAL_USD = 10
/** A stop closer than this would be hit by the fill itself. */
export const MIN_STOP_PCT = 0.002
/** A proposal waits this long for Place it or Skip this one. */
export const PROPOSAL_TTL_SEC = 600
/** Slippage allowed on a market order, in percent: opening, and closing (wider, so a close fills). */
export const OPEN_SLIPPAGE = '0.5'
export const CLOSE_SLIPPAGE = '1'
/** The furthest an opening fill can land from the price, as a fraction. Every worst case includes it. */
export const OPEN_SLIP = Number(OPEN_SLIPPAGE) / 100

/**
 * What a trade loses at its stop, rounded up to the cent: the move to the stop from a fill that slipped as far
 * as allowed (OPEN_SLIPPAGE), and the taker fee both ways. One formula for the ticket, your agent's sizes, the
 * proposal card and the order checks.
 */
export function lossAtStop(notional: number, stopDist: number, fee: number = TAKER_FEE): number {
  if (!(notional > 0) || !(stopDist >= 0)) return 0
  return Math.ceil(notional * (stopDist + OPEN_SLIP + 2 * fee) * 100 - 1e-6) / 100
}

/**
 * Where an open trade ends if its stop fills: the move from its entry to the stop, both fees, and the slippage the
 * ticket allowed for, so the number you agreed to is the number you keep seeing. Its margin without a stop, and never
 * more than that. Above zero once the stop has moved past the entry far enough.
 */
export function endAtStop(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number; stop: number | null }, fee: number = TAKER_FEE): number {
  if (p.stop == null || !(p.entry > 0)) return -p.margin
  const size = p.margin * p.lev
  const move = ((p.side === 'long' ? 1 : -1) * (p.stop - p.entry)) / p.entry
  return Math.max(-p.margin, size * (move - OPEN_SLIP - 2 * fee))
}

/** Pacifica's smallest deposit, in USDC. */
export const MIN_DEPOSIT = 10
/** Pacifica's withdrawal fee, taken from the amount. */
export const WITHDRAW_FEE_USD = 1

export type AgentMode = 'off' | 'ask' | 'auto'

/** The agent's mode from what's stored. Old values read as off ('on' and 'paused'): trading on its own is earned, never carried over. */
export function modeOf(status: string | null | undefined): AgentMode {
  if (status === 'auto') return 'auto'
  if (status === 'ask') return 'ask'
  return 'off'
}

export const utcDay = (sec: number) => Math.floor(sec / 86_400)

const decimalsOf = (step: number) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))

/** Rounds down to the market's step (lot size for amounts, tick size for prices) and writes it plainly. */
export function toStep(value: number, step: number): string {
  if (!(step > 0)) return String(value)
  const n = Math.floor(value / step + 1e-9) * step
  return n.toFixed(decimalsOf(step))
}

/** Rounds up to the market's step. */
export function toStepUp(value: number, step: number): string {
  if (!(step > 0)) return String(value)
  const n = Math.ceil(value / step - 1e-9) * step
  return n.toFixed(decimalsOf(step))
}

/** A stop on the market's tick, rounded away from the price: never tighter than asked. */
export const stopOnTick = (side: Side, stopRaw: number, tick: number): string => (side === 'long' ? toStep(stopRaw, tick) : toStepUp(stopRaw, tick))

/** What the order checks need to know about a Pacifica market. */
export type MarketSpec = { symbol: string; maxLeverage: number; minOrder: number; tick: number; lot: number }

/** A real order as asked for. The stop and target come as a distance from the price, or as prices. */
export type OrderAsk = {
  side: Side
  marginUsd: number
  leverage: number
  stopPct?: number | null
  targetPct?: number | null
  stopPrice?: number | null
  targetPrice?: number | null
}

/** A real order ready for Pacifica: the amount on the lot, the stop and target on the tick, and its worst case. */
export type BuiltOrder = {
  symbol: string
  side: Side
  /** Pacifica's side: bid buys, ask sells. */
  pacSide: 'bid' | 'ask'
  amount: string
  mark: number
  notional: number
  marginUsd: number
  leverage: number
  stop: string
  target: string | null
  /** Where this trade alone would be liquidated (an estimate; Pacifica's own number shows once it fills). */
  liquidation: number
  /** The loss if the stop fills at its price, from an opening fill that slipped as far as allowed, with the taker fee both ways. */
  worstUsd: number
}

const money = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`
/** A price to the digit, as you'd type it: an order waits at exactly that one. $58.90, $63,250.5, $0.01234. */
export function priceWords(price: string | number): string {
  const [n, text] = [Number(price), typeof price === 'number' ? String(+price.toPrecision(12)) : price]
  const its = (text.split('.')[1] ?? '').replace(/0+$/, '').length
  const digits = Math.max(its, n >= 1 && n < 10_000 ? 2 : 0)
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}
/** What's said when the trading key is gone and these orders at a price are still out there. null when none is. */
export function leftWords(left: { symbol: string; price: string | number }[]): string | null {
  if (!left.length) return null
  const each = left.map((o, i) => `${i ? 'your' : 'Your'} ${o.symbol} order at ${priceWords(o.price)}`)
  const which = each.length < 2 ? each[0] : `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}`
  return `${which} couldn’t be cancelled in time, and can still fill. Cancel ${left.length === 1 ? 'it' : 'them'} on pacifica.fi with this wallet.`
}
const pctWord = (f: number) => `${(f * 100).toFixed(f * 100 < 1 ? 1 : 0)}%`
const ok =(n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/**
 * Every check a real order goes through before it's signed, with the reason in a sentence when it fails:
 * the amount and leverage inside the limits, a stop on the right side of the price and before liquidation,
 * a take profit on the other side, Pacifica's $10 minimum after rounding to the lot.
 */
export function buildOrder(m: MarketSpec, mark: number, o: OrderAsk, takerFee = TAKER_FEE, cap: OrderCap = AGENT_CAP): BuiltOrder {
  if (!(mark > 0)) throw new Error(`No live price for ${m.symbol} right now. Try again in a moment.`)
  if (o.side !== 'long' && o.side !== 'short') throw new Error('Pick long or short.')
  if (!ok(o.marginUsd) || o.marginUsd <= 0) throw new Error('Pick an amount for the trade.')
  const agent = cap.who === 'agent'
  if (cap.perTradeUsd != null && o.marginUsd > cap.perTradeUsd + 1e-9) throw new Error(`Your agent’s trades are up to ${money(cap.perTradeUsd)} each.`)
  const capLev = Math.max(1, Math.floor(cap.maxLeverage) || 1)
  const maxLev = Math.max(1, Math.min(capLev, Math.floor(m.maxLeverage) || 1))
  if (!ok(o.leverage) || !Number.isInteger(o.leverage) || o.leverage < 1) throw new Error(`Pick a whole leverage from 1× to ${maxLev}×.`)
  if (o.leverage > maxLev) throw new Error(maxLev < capLev ? `${m.symbol} goes up to ${maxLev}×.` : agent ? `Your agent trades up to ${maxLev}×.` : `Your limit is ${maxLev}×. You can change it in your limits.`)

  const long = o.side === 'long'
  const stopRaw = ok(o.stopPrice) ? o.stopPrice : ok(o.stopPct) && o.stopPct > 0 ? (long ? mark * (1 - o.stopPct) : mark * (1 + o.stopPct)) : null
  if (stopRaw == null || !(stopRaw > 0)) throw new Error('Every real order needs a stop loss.')
  const targetRaw = ok(o.targetPrice) ? o.targetPrice : ok(o.targetPct) && o.targetPct > 0 ? (long ? mark * (1 + o.targetPct) : mark * (1 - o.targetPct)) : null

  const amount = toStep((o.marginUsd * o.leverage) / mark, m.lot)
  const notional = Number(amount) * mark
  const minimum = Math.max(MIN_NOTIONAL_USD, ok(m.minOrder) ? m.minOrder : 0)
  if (!(Number(amount) > 0) || notional < minimum - 1e-9) {
    throw new Error(`The smallest ${m.symbol} order is ${money(minimum)}. ${money(o.marginUsd)} at ${o.leverage}× comes to ${money(notional)}.`)
  }

  // Stops round away from the price (never tighter than asked); take profits round toward it.
  const stop = stopOnTick(o.side, stopRaw, m.tick)
  const target = targetRaw == null ? null : long ? toStep(targetRaw, m.tick) : toStepUp(targetRaw, m.tick)
  const stopN = Number(stop)
  const liquidation = liquidationPrice(mark, o.side, o.leverage, m.maxLeverage)
  const wrong = stopProblem(o.side, mark, liquidation, stopN, target == null ? null : Number(target))
  if (wrong) throw new Error(wrong)
  const stopDist = Math.abs(mark - stopN) / mark
  if (stopDist < MIN_STOP_PCT - 1e-12) throw new Error(`Put the stop at least ${(MIN_STOP_PCT * 100).toFixed(1)}% from the price.`)
  const liqDist = Math.abs(mark - liquidation) / mark
  if (stopDist >= liqDist * 0.95) throw new Error('That stop is past where this trade would be liquidated, so it would never trigger first.')

  const worstUsd = lossAtStop(notional, stopDist, takerFee)
  if (cap.riskUsd != null && worstUsd > cap.riskUsd + 0.005) {
    const share = cap.riskPct != null ? ` (${pctWord(cap.riskPct)} of your account)` : ''
    throw new Error(
      agent
        ? `This trade could lose ${money(worstUsd)} at its stop, more than your limit of ${money(cap.riskUsd)} a trade${share}.`
        : `This trade could lose ${money(worstUsd)} at its stop. Your limit is ${money(cap.riskUsd)} a trade${share}. Make it smaller or move the stop closer.`,
    )
  }
  return { symbol: m.symbol, side: o.side, pacSide: long ? 'bid' : 'ask', amount, mark, notional, marginUsd: o.marginUsd, leverage: o.leverage, stop, target, liquidation, worstUsd }
}

/**
 * The price an order waits at, on the market's tick: a long never pays more than you said, a short never sells for less.
 * Throws, in a sentence, when the price is there already: that one would fill at once, and has a button of its own.
 */
export function waitPrice(m: Pick<MarketSpec, 'symbol' | 'tick'>, side: Side, at: number, mark: number): string {
  if (side !== 'long' && side !== 'short') throw new Error('Pick long or short.')
  if (!(mark > 0)) throw new Error(`No live price for ${m.symbol} right now. Try again in a moment.`)
  const price = ok(at) && at > 0 ? (side === 'long' ? toStep(at, m.tick) : toStepUp(at, m.tick)) : ''
  if (!(Number(price) > 0)) throw new Error('Pick a price for your order.')
  if (side === 'long' ? Number(price) >= mark : Number(price) <= mark) throw new Error(`${m.symbol} is at ${priceWords(toStep(mark, m.tick))} already. Open it now, or pick a price ${side === 'long' ? 'under' : 'over'} that.`)
  return price
}

/** An order that waits is kept this long at most: the exchange takes 30 days from now, and its clock may be a little behind. */
export const WAIT_DAYS = 30
export const waitUntilMs = (nowMs: number) => nowMs + WAIT_DAYS * 86_400_000 - 600_000

/** One tick as a share of the price: the most rounding can move a stop away from where it was asked. */
export const tickPct = (m: Pick<MarketSpec, 'tick'>, mark: number) => (m.tick > 0 && mark > 0 ? m.tick / mark : 0)

/** The price may dip while the smallest order is on its way: this much over the minimum, so it isn't refused for it. */
const TO_SPARE = 1.003

/** The smallest margin whose amount, rounded down to the lot, still meets Pacifica's minimum at this leverage, with a little to spare. */
export function leastMargin(m: MarketSpec, mark: number, leverage: number): number {
  const lots = Math.ceil((Math.max(MIN_NOTIONAL_USD, ok(m.minOrder) ? m.minOrder : 0) * TO_SPARE) / (mark * m.lot) - 1e-9)
  return Math.ceil(((lots * m.lot * mark * 1.002) / Math.max(1, leverage)) * 100) / 100
}

/**
 * The most margin its real order uses on a pair beyond yours, which you never chose: its size stays small beside what
 * trades there in a day, $1,000 or 0.1% of that day when it's more, at this leverage.
 */
export const beyondMargin = (volume24h: number | null | undefined, leverage: number) => Math.max(1_000, (ok(volume24h) ? volume24h : 0) * 0.001) / Math.max(1, leverage)

/** Its own most per trade: earned (a number), only your limits (null), or $25 when not given. */
const ownSize = (perTradeUsd: number | null | undefined) => (perTradeUsd === undefined ? REAL_LIMITS.perTradeUsd : perTradeUsd ?? Infinity)

/**
 * Your agent's size for a real trade: its strategy's share of the account, at its leverage, inside its
 * limits (its earned size, `perTradeUsd`, $25 to start; 3×), your size rule if you set one, and your limits (`mine`: your leverage, and what one
 * trade can lose at a stop `stopPct` away). A small account (or a small rule) still gets Pacifica's $10
 * minimum when there's room for it; null when there isn't. `smallest` is a live test: always that minimum.
 */
export function agentSize(o: { equity: number; available: number; marginPct: number; leverage: number; market: MarketSpec; mark: number; maxMarginUsd?: number | null; mine?: MyLimits; stopPct?: number | null; fee?: number; perTradeUsd?: number | null; smallest?: boolean }): { marginUsd: number; leverage: number } | null {
  const m = o.market
  const own = ownSize(o.perTradeUsd)
  if (!(o.mark > 0) || !(m.lot > 0)) return null
  const leverage = Math.max(1, Math.min(Math.floor(o.leverage) || 1, REAL_LIMITS.maxLeverage, o.mine ? o.mine.maxLeverage : Infinity, Math.floor(m.maxLeverage) || 1))
  const least = leastMargin(m, o.mark, leverage)
  const want = !o.smallest && ok(o.equity) && ok(o.marginPct) ? Math.floor(o.equity * o.marginPct * 100) / 100 : 0
  // Your risk per trade, at the stop it will use.
  const byRisk = o.mine && ok(o.stopPct) && o.stopPct > 0 ? marginForRisk({ riskUsd: riskCapUsd(o.equity, o.mine), stopPct: o.stopPct + tickPct(m, o.mark), leverage, fee: o.fee }) : Infinity
  // Its limit and yours are hard; a size rule below Pacifica's minimum still gets the minimum.
  if (least > own || least > byRisk) return null
  const cap = Math.min(own, ok(o.maxMarginUsd) && o.maxMarginUsd > 0 ? o.maxMarginUsd : Infinity, byRisk)
  const marginUsd = Math.max(least, Math.min(cap, Math.max(want, least)))
  if (!(o.available * 0.9 >= marginUsd)) return null
  return { marginUsd, leverage }
}

/**
 * With no USDC on the account, the size of its first real trade: its earned size ($25 to start) at 3× at most,
 * under your size rule, and never below the market's smallest order. Its practice is sized this way until you add
 * USDC; then it's sized like its real trade on your account (agentSize).
 */
export function startingSize(o: { market: MarketSpec; mark: number; leverage: number; maxMarginUsd?: number | null; perTradeUsd?: number | null }): { marginUsd: number; leverage: number } | { why: string } | null {
  const m = o.market
  if (!(o.mark > 0) || !(m.lot > 0)) return null
  const leverage = Math.max(1, Math.min(Math.floor(o.leverage) || 1, REAL_LIMITS.maxLeverage, Math.floor(m.maxLeverage) || 1))
  const own = ownSize(o.perTradeUsd)
  const least = leastMargin(m, o.mark, leverage)
  if (least > own) return { why: `The smallest ${m.symbol} order needs ${money(least)} at ${leverage}×, more than my ${money(own)} a trade.` }
  const cap = Math.min(own, ok(o.maxMarginUsd) && o.maxMarginUsd > 0 ? o.maxMarginUsd : Infinity)
  return { marginUsd: Math.max(least, Number.isFinite(cap) ? cap : REAL_LIMITS.perTradeUsd), leverage }
}

/**
 * Why agentSize found no size, in your agent's words, so a setup it can't take never passes in silence;
 * null when it found one. On a small account the usual reason is your risk limit: Pacifica's smallest
 * order would lose more at the strategy's stop than your limit allows one trade to lose.
 */
export function agentSizeWhy(o: Parameters<typeof agentSize>[0]): string | null {
  if (agentSize(o)) return null
  const m = o.market
  if (!(o.mark > 0) || !(m.lot > 0)) return null
  const leverage = Math.max(1, Math.min(Math.floor(o.leverage) || 1, REAL_LIMITS.maxLeverage, o.mine ? o.mine.maxLeverage : Infinity, Math.floor(m.maxLeverage) || 1))
  const least = leastMargin(m, o.mark, leverage)
  const stopWord = (f: number) => `${+(f * 100).toFixed(1)}%`
  const own = ownSize(o.perTradeUsd)
  if (least > own) return `The smallest ${m.symbol} order needs ${money(least)} at ${leverage}×, more than my ${money(own)} a trade.`
  if (o.mine && ok(o.stopPct) && o.stopPct > 0) {
    const cap = riskCapUsd(o.equity, o.mine)
    if (least > marginForRisk({ riskUsd: cap, stopPct: o.stopPct + tickPct(m, o.mark), leverage, fee: o.fee })) {
      const lose = lossAtStop(least * leverage, o.stopPct, o.fee ?? TAKER_FEE)
      return `The smallest ${m.symbol} order could lose ${money(lose)} at my ${stopWord(o.stopPct)} stop, more than your ${money(cap)} a trade. With more USDC, or a higher limit, I can take trades like this.`
    }
  }
  return `There isn’t enough free USDC in your account for this one: ${money(Math.max(0, Math.floor(o.available * 100) / 100))} free.`
}

/** The agent's day stop: its own (−$10 to start, growing with its size), or yours when it's tighter. */
export const stoppedToday = (pnl: number, stopUsd: number = REAL_LIMITS.dailyLossUsd) => pnl <= -stopUsd + 1e-9

/**
 * Where the day stops, from the day's starting equity: for you (your limit), and for your agent (its own,
 * `agentOwn`: −$10 to start and earned with its size; null at your size, where only yours applies).
 */
export function dayStops(dayStartEquity: number | null, mine: MyLimits, agentOwn: number | null = REAL_LIMITS.dailyLossUsd): { you: number | null; agent: number } {
  const stop = dayStartEquity != null && dayStartEquity > 0 ? dayStopUsd(dayStartEquity, mine) : 0
  // Under a cent there is no stop to speak of (dust): none, rather than one already crossed at $0.00.
  const you = stop >= 0.01 ? stop : null
  return { you, agent: you != null ? Math.min(agentOwn ?? Infinity, you) : (agentOwn ?? REAL_LIMITS.dailyLossUsd) }
}

/** What the account's open positions could still lose from here, and which of them have no stop on Pacifica. */
export type OpenRisk = { usd: number; noStop: string[] }

/**
 * What the open positions could still lose from the price now: each to its furthest stop on Pacifica, with
 * the closing fee; one with no stop, to its liquidation price (its margin when Pacifica gives none). Today's
 * P&L already holds what they have made or lost so far, so this is only the rest. Yours, your agent's and
 * any opened on Pacifica directly all count: it is one account, with one day stop.
 */
export function openRisk(
  positions: { symbol: string; side: 'bid' | 'ask'; amount: string; entry_price: string; margin: string; liquidation_price: string | null }[],
  orders: { symbol: string; side: 'bid' | 'ask'; stop_price: string | null; order_type: string; reduce_only: boolean }[],
  markOf: (symbol: string) => number | undefined,
  fee: number = TAKER_FEE,
): OpenRisk {
  let usd = 0
  const noStop: string[] = []
  for (const p of positions) {
    const amount = Math.abs(Number(p.amount))
    if (!(amount > 0)) continue
    const long = p.side === 'bid'
    const markNow = markOf(p.symbol)
    const mark = markNow != null && markNow > 0 ? markNow : Number(p.entry_price)
    const margin = Number(p.margin) > 0 ? Number(p.margin) : 0
    if (!(mark > 0)) {
      usd += margin
      continue
    }
    // Its stops: reduce-only trigger orders on the closing side, under the price for a long, over it for a short.
    const stops = orders
      .filter(x => x.symbol === p.symbol && x.reduce_only && x.side !== p.side && x.stop_price != null && !String(x.order_type).startsWith('take_profit'))
      .map(x => Number(x.stop_price))
      .filter(x => x > 0 && (long ? x < mark : x > mark))
    if (stops.length) {
      const stop = long ? Math.min(...stops) : Math.max(...stops)
      usd += amount * Math.abs(mark - stop) + amount * stop * fee
      continue
    }
    noStop.push(p.symbol)
    const liq = Number(p.liquidation_price)
    usd += liq > 0 && (long ? liq < mark : liq > mark) ? amount * Math.abs(mark - liq) : margin > 0 ? margin : amount * mark
  }
  return { usd: usd > 0 ? Math.ceil(usd * 100 - 1e-6) / 100 : 0, noStop }
}

/**
 * Where the day would end if this trade and every open position all reached their stops, when that is past
 * the day stop; null when it fits (or there is no stop). A good day leaves more room; a bad one, less.
 */
export function pastDayStop(o: { pnl: number | null; open: OpenRisk; worstUsd: number; stopUsd: number | null }): number | null {
  if (o.stopUsd == null || !ok(o.worstUsd)) return null
  const end = (ok(o.pnl) ? o.pnl : 0) - o.open.usd - o.worstUsd
  return end < -o.stopUsd - 0.005 ? Math.floor(end * 100 + 1e-6) / 100 : null
}

/**
 * Today's profit or loss on Pacifica, from its own equity history (points every 15 minutes, each with the
 * PnL since the account opened): the equity now, less what was deposited (taken from the latest point,
 * plus any deposit or withdrawal since), less the PnL at 00:00 UTC. Deposits and withdrawals never count. A point taken
 * at about the moment money moved may have it or not, so the latest one clear of any is used.
 * `first`: the day's own first reading. Until the point at midnight is there, it's nearer to midnight than the one a
 * quarter of an hour before, which would count a loss made last night as today's.
 */
export function pnlToday(o: { equityNow: number; points: { equity: number; pnl: number; at: number }[]; flows: Flow[]; dayStartMs: number; first?: Reading | null }): number | null {
  const pts = o.points.filter(p => ok(p.equity) && ok(p.pnl) && ok(p.at)).sort((a, b) => a.at - b.at)
  if (!pts.length || !ok(o.equityNow)) return null
  const before = pts.filter(p => p.at <= o.dayStartMs).pop()
  // No point before midnight: the account opened today, or its history is sparse; start from the first one.
  const start = before ?? pts[0]
  if (o.first && Math.abs(o.first.ms - o.dayStartMs) < Math.abs(start.at - o.dayStartMs)) return o.equityNow - o.first.equity - flowsAfter(o.first, o.flows)
  const moved = o.flows.filter(f => ok(f.amount) && ok(f.at))
  const latest = pts.filter(p => !moved.some(f => Math.abs(f.at - p.at) <= POINT_SKEW_MS)).pop() ?? pts[pts.length - 1]
  const deposited = latest.equity - latest.pnl + total(moved.filter(f => f.at > latest.at))
  return o.equityNow - deposited - start.pnl
}

/** How near money can move to an equity point before it's unclear whether the point has it. */
export const POINT_SKEW_MS = 120_000

/** Balance-history events that move money in or out rather than win or lose it. */
export const FLOW_EVENTS = new Set(['deposit', 'withdraw', 'subaccount_transfer', 'payout'])
