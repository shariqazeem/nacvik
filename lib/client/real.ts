'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { WalletContextState } from '@solana/wallet-adapter-react'
import type { Connection } from '@solana/web3.js'
import bs58 from 'bs58'
import { useSession } from './hooks'
import { bring } from './late'
import { limit } from './limit'
import { asksEvery, atServer, clockFrom, serverNow } from './readings'
import { MIN_DEPOSIT, MY_BOUNDS, MY_DEFAULTS, REAL_LIMITS, WITHDRAW_FEE_USD, leastMargin, leftWords, lossAtStop, marginForRisk, stopOnTick, toStep, type MyLimits } from '@/lib/live/limits'
import { sizeOut, type SizeView } from '@/lib/live/earned'
import type { LiveTest, TestPlan } from '@/lib/live/livetest'

/**
 * Real money, for the screens: one query (useReal) and the actions. The money sits in the user's own
 * Pacifica account; Nacvik's trading key only places orders. Times are Unix seconds, like the rest of the
 * app. Every action refreshes useReal (and useMe), and every error is an Error whose message is a plain
 * sentence the screen can show as it is.
 */

/** Your agent's limits. `perTradeUsd` and `dailyLossUsd` are earned ($25 and $10 to start); null at your size, where only your limits apply. */
export type RealLimits = { perTradeUsd: number | null; maxLeverage: number; stopRequired: true; dailyLossUsd: number | null }
export type RealPosition = {
  symbol: string
  side: 'long' | 'short'
  amount: number
  entry: number
  mark: number | null
  liquidation: number | null
  upnl: number | null
  marginUsd: number | null
  leverage: number | null
  /** From Pacifica's open orders: the position's stop loss and take profit as they stand on the exchange. */
  stop: number | null
  target: number | null
  /** Who opened it from Nacvik; null when it was opened somewhere else, and for what's left of one of its own that you had added to, once its part has closed. */
  who: 'you' | 'agent' | null
  openedAt: number | null
  /** Your agent's own, with a way out you gave it: "when RSI is over 70 on the 1-hour chart". `closing`: what of it has come true, while it's being closed. */
  closes?: string
  closing?: string
}
export type RealOrder = {
  id: number
  who: 'you' | 'agent'
  symbol: string
  side: 'long' | 'short'
  notional: number
  leverage: number
  stop: string | null
  target: string | null
  why: string | null
  /** Pacifica's order id; null while it's on its way or when it failed. */
  orderId: number | null
  /** Why it failed, in a sentence; null when it went through. */
  error: string | null
  /** The exchange never confirmed it: `error` says so, and what became of it is being looked up. */
  unsure?: boolean
  /** On its way to the exchange right now, with no answer yet. */
  sending?: boolean
  at: number
  /** 'close' for a Close (a reduce-only market order for the whole position; `side` is the side closed). */
  kind?: 'open' | 'close'
  /** Your agent's trades, once Pacifica shows them closed: when, at what price, the result with fees, and how. */
  closed?: { at: number; exit: number | null; pnl: number | null; how: 'stop' | 'target' | 'rule' | 'liquidated' | 'settled' | 'you' | 'closed' }
}
/** An order of yours that waits at a price, or one that was over in the last ten minutes. */
export type RealAtPrice = {
  id: number
  symbol: string
  side: 'long' | 'short'
  /** Where it fills: a long at this price or lower, a short at this price or higher. */
  price: number
  marginUsd: number
  leverage: number
  notional: number
  stop: number
  target: number | null
  /** The loss if it fills and its stop does, with the fees. It counts in the day for as long as it waits. */
  worstUsd: number
  at: number
  /** It waits until then (Unix seconds), about 30 days. */
  expiresAt: number
  /** How much of it has filled, from 0 to 1. What has filled is a position of yours. */
  filled: number
  /**
   * `sending`: on its way to the exchange. `unsure`: the exchange never confirmed it, and what became of it is being looked
   * up. `waiting`. `filling`: part of it has filled, and the rest waits a minute more. `leaving`: it's being cancelled.
   * Over: `filled`, `part` (the rest was cancelled), `cancelled`, `expired`, `failed` (it never waited there).
   */
  is: 'sending' | 'unsure' | 'waiting' | 'filling' | 'leaving' | 'filled' | 'part' | 'cancelled' | 'expired' | 'failed'
  /** The same in a sentence, with why. */
  words: string
  /** When it was over (Unix seconds); null while it isn't. */
  endedAt: number | null
}
export type RealProposal = {
  id: number
  symbol: string
  side: 'long' | 'short'
  marginUsd: number
  leverage: number
  stop: number
  target: number | null
  /** The loss if the stop fills at its price, taker fees included. */
  worstUsd: number
  why: string
  at: number
  expiresAt: number
}
export type RealActivity = {
  kind: 'deposit' | 'withdraw'
  amount: number
  /** The Solana transaction for a deposit (link it to Solscan); null for a withdrawal. */
  tx: string | null
  at: number
  /** Deposit: pending until Pacifica's history shows it, then done. Withdrawal: pending once Pacifica accepts the request, done once it leaves the account. */
  status: 'pending' | 'done' | 'failed'
  /** A pending withdrawal: Pacifica never answered the request (true), or it took it (false). */
  unsure?: boolean
}
export type RealView = {
  /** This server is only a copy to look around in (lib/open.ts), and this says so. */
  copy?: string
  /** 'guest' is an old practice session: it trades nothing until a wallet connects. */
  state: 'signed-out' | 'guest' | 'open'
  wallet: string | null
  /** Read live from Pacifica; null before the first deposit or when Pacifica didn't answer. */
  /** `takerFee`: Pacifica's taker fee for this account, as a fraction (0.0004 = 0.04%). */
  account: { balance: number; equity: number; available: number; withdrawable: number; takerFee?: number } | null
  key: { bound: boolean; boundAt: number | null; agentWallet: string | null }
  /** When you first said you're 18 or older and don't live where Pacifica isn't available (Unix seconds); null before. */
  declaredAt: number | null
  agentMode: 'off' | 'ask' | 'auto'
  /** The mode is what you've just asked for, and the server hasn't said yes yet (`showMode`). */
  asking?: boolean
  /** Your agent's limits: its earned size a trade ($25 to start), 3×, a stop on every order, its own day stop (and inside yours). */
  limits: RealLimits
  /**
   * Your agent's earned size: $25 a trade to start, then $50, $100, $250, $500, $1,000 and your size, one step
   * for every 5 of its real trades that close even or better together (lib/live/earned.ts). `words` says it.
   */
  size: SizeView
  /**
   * A change to its rules waiting to join its real trades (lib/agent/proven.ts): what changed, what its real trades
   * keep meanwhile, and its practice since. null when its real trades use its rules as they are.
   */
  waiting?: { changes: string[]; kept: string[]; n: number; need: number; pnl: number } | null
  /** Its live test (lib/live/livetest.ts): the one running (`endedAt` null), or the last one. null before the first. */
  test?: LiveTest | null
  /** False while live tests are open to a few wallets only, and this isn't one of them: it isn't offered one. */
  mayTest?: boolean
  /**
   * Nacvik's fee, through Pacifica's builder program: `fee` as a fraction of each order's size (0.0003 = 0.03%),
   * added to Pacifica's own fee once your wallet approves it. null while Nacvik charges nothing.
   */
  builder: { fee: number; words: string; approved: boolean } | null
  /** Your limits now, and looser ones waiting for 00:00 UTC (`from` is the UTC day number). */
  mine: { now: MyLimits; next: (Partial<MyLimits> & { from: number }) | null }
  /**
   * Since 00:00 UTC, deposits and withdrawals left out. `mineStopped`: your day stop was hit (`stopUsd`), so the
   * account opens nothing more today. `stopped`: your agent opens nothing more today (its −$10, `agentStopUsd`, or yours).
   */
  today: { pnl: number | null; stopped: boolean; mineStopped: boolean; stopUsd: number | null; agentStopUsd: number }
  positions: RealPosition[]
  orders: RealOrder[]
  /** Your orders that wait at a price, newest first, then the ones that were over in the last ten minutes. A market has one at most, and takes no other order while it waits. */
  atPrice: RealAtPrice[]
  /** Markets the server is working on an order for right now. It may have no line in `orders` yet, so nobody can say it didn't go. */
  placing?: string[]
  /** When this browser asked for this reading (ms): what was sent well before that, the server knows of. */
  askedAt?: number
  /** The UTC day it was at the server then: `today` is about that one. */
  day?: number
  /** Your agent's proposals waiting for Place it or Skip this one (Ask me first), newest first. */
  proposals: RealProposal[]
  activity: RealActivity[]
  /**
   * Pacifica didn't answer this time: the account or the positions shown are the last good ones. A screen
   * keeps what it had (never a $0.00 balance, never a trade that looks closed).
   */
  stale?: { account?: boolean; positions?: boolean }
}

export { sizeOut }

/**
 * What each order pays as a fraction of its size: the account's taker fee (0.04% until it's known), plus Nacvik's once
 * approved. Until Nacvik may trade on an account at all it counts too: you approve both in one step, before any order.
 */
export function feeRate(v: Pick<RealView, 'account' | 'builder'> & { key?: Pick<RealView['key'], 'bound'> }): number {
  const taker = v.account?.takerFee != null && v.account.takerFee > 0 ? v.account.takerFee : 0.0004
  return taker + (v.builder && (v.builder.approved || v.key?.bound === false) ? v.builder.fee : 0)
}
export { MIN_DEPOSIT, MY_BOUNDS, MY_DEFAULTS, REAL_LIMITS, WITHDRAW_FEE_USD, leastMargin, lossAtStop, marginForRisk, stopOnTick, toStep }
export type { MyLimits }

const clients = new Set<QueryClient>()
function refresh() {
  for (const qc of clients) {
    void qc.invalidateQueries({ queryKey: ['real'] })
    void qc.invalidateQueries({ queryKey: ['me'] })
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`
const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const NO_ANSWER = 'Nacvik didn’t answer. Check your connection and try again.'
/** It failed and didn't say why: that's never our server, only something before it. */
const NO_WORDS = 'That didn’t work. Try again.'
/** What a call failed with. `refused`: our server said no to it, and why. */
class CallError extends Error {
  constructor(words: string, readonly refused: boolean) {
    super(words)
  }
}
/** Our server said how it ended. Without that nobody knows: it may still be at it, or have done it. */
const said = (e: CallError) => e.message !== NO_ANSWER && e.message !== NO_WORDS

/** Money that didn't simply go. `unsure`: it was sent, and nobody has said yet whether it went through, so it isn't sent again. */
export class MoneyError extends Error {
  constructor(words: string, readonly unsure = false) {
    super(words)
  }
}

/**
 * Whose account this page shows. What you send says so, and our server does nothing for anybody else: signed out, or in with
 * another wallet, in another tab, the page doesn't know yet and the cookie does.
 */
let whose: string | null = null
/** Asks again who's signed in: an answer just now was about somebody else, or about nobody. */
const whoNow = () => {
  for (const qc of clients) void qc.invalidateQueries({ queryKey: ['session'] })
}

async function getView(): Promise<RealView> {
  const askedAt = Date.now()
  let r: Response
  try {
    // A phone that lost its connection can wait for minutes without an answer: then the page says so, and asks again.
    r = await fetch('/api/real', { cache: 'no-store', signal: limit(20_000) })
  } catch {
    throw new Error(NO_ANSWER)
  }
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((body as { error?: string }).error ?? 'Real money didn’t load. Try again.')
  clockFrom(r.headers.get('date'))
  // A server from before orders could wait at a price says nothing of them.
  return { ...(body as RealView), atPrice: (body as Partial<RealView>).atPrice ?? [], askedAt, day: dayOf(atServer(askedAt)) }
}

const DAY = 86_400_000
const dayOf = (ms: number) => Math.floor(ms / DAY)
export { serverNow }

/** A reading from the day before says nothing about today: not what it came to, and not that it has stopped. */
export const onDay = (r: RealView, day: number): RealView => (r.day == null || r.day === day ? r : { ...r, today: { ...r.today, pnl: null, stopped: false, mineStopped: false, stopUsd: null } })

const eachSecond = (f: () => void) => {
  const t = setInterval(f, 1_000)
  return () => clearInterval(t)
}
/** The day it is there. It turns while you look. */
const useDay = () => useSyncExternalStore(eachSecond, () => dayOf(serverNow()), () => dayOf(Date.now()))

/**
 * `ms`: how long to wait for an answer. After a minute the server in front has given up as well. For an order that isn't a
 * no: what became of it is on the account's next readings.
 */
async function call<T>(body: Record<string, unknown>, ms = 60_000): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api/real', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(whose ? { ...body, wallet: whose } : body), signal: limit(ms) })
  } catch {
    throw new CallError(NO_ANSWER, false)
  }
  const out = await r.json().catch(() => ({}))
  if (r.ok) return out as T
  if (r.status === 401 || r.status === 409) whoNow()
  const words = (out as { error?: string }).error
  // A gateway that gave up waiting isn't a no: our server may still be at it.
  throw new CallError(words ?? (r.status >= 502 && r.status <= 504 ? NO_ANSWER : NO_WORDS), words != null && r.status < 500)
}

/** Your real-money account, refreshed every 10 seconds while it's open and every minute before. */
export function useReal(): UseQueryResult<RealView> {
  const qc = useQueryClient()
  const session = useSession()
  const day = useDay()
  const mine = session.data?.guest ? null : (session.data?.wallet ?? null)
  useEffect(() => {
    whose = mine
  }, [mine])
  // It stays: one that unmounts isn't the only one here, and a tab has one client for good.
  useEffect(() => void clients.add(qc), [qc])
  return useQuery({
    queryKey: ['real', session.data?.wallet ?? null],
    queryFn: async () => {
      const r = await getView()
      if (r.wallet === mine) return r
      whoNow()
      throw new Error(NO_ANSWER)
    },
    enabled: !session.isLoading,
    staleTime: 5_000,
    select: useCallback((r: RealView) => onDay(r, day), [day]),
    refetchInterval: ({ state: { data: r } }) => asksEvery(r, day),
  })
}

const declined = (e: unknown) => /reject|declin|denied|cancel/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e))

function walletOf(wallet: WalletContextState, account: string) {
  const mine = wallet.publicKey?.toBase58()
  if (!mine) throw new Error('Connect your wallet first.')
  if (mine !== account) throw new Error(`Switch your wallet to ${short(account)}, the one you signed in with.`)
}

async function signText(wallet: WalletContextState, message: string): Promise<string> {
  if (!wallet.signMessage) throw new Error('This wallet can’t sign messages. Try Phantom, Solflare or Backpack.')
  try {
    return bs58.encode(await wallet.signMessage(new TextEncoder().encode(message)))
  } catch (e) {
    throw new Error(declined(e) ? 'You declined in your wallet.' : 'Your wallet didn’t sign it. Try again.')
  }
}

// ---- what you ask for, until it's known how it ended ----

/** The key, Nacvik's fee, taking the key back, your limits, money out and in. */
export type Asked = 'approve' | 'fee' | 'key' | 'limits' | 'withdraw' | 'deposit'
/** Your wallet asks you; it's out, and nobody has answered yet; nobody did, and your account's next readings say what became of it. */
export type Part = 'wallet' | 'asked' | 'checking'

const parts = new Map<Asked, Part>()
const hears = new Set<() => void>()
const isAt = (what: Asked, part: Part | null) => {
  if (part) parts.set(what, part)
  else parts.delete(what)
  hears.forEach(f => f())
}
const hear = (f: () => void) => {
  hears.add(f)
  return () => void hears.delete(f)
}
/** Where it is now; null while nothing of it is out. */
export const usePart = (what: Asked) => useSyncExternalStore(hear, () => parts.get(what) ?? null, () => null)

const out = new Map<Asked, Promise<unknown>>()
/** One of each at a time: asked for again while it's out, it's the same one. */
function one<T>(what: Asked, f: () => Promise<T>): Promise<T> {
  const before = out.get(what)
  if (before) return before as Promise<T>
  const run = f().finally(() => {
    out.delete(what)
    isAt(what, null)
    refresh()
  })
  out.set(what, run)
  return run
}

/** What your wallet signed counts for 30 seconds, and our server waits 12 for the exchange: this long after it went out (ms), nothing of it can still arrive. */
const OVER = 45_000
const NOBODY = 'Nobody could say whether it went through. Your account will show it.'

/**
 * Sends it, and says how it ended: never a guess. No answer isn't a no, because it may have gone through all the same. Then
 * your account is read until it shows it (`so`), or until a reading asked for after `over` (ms from now), when nothing of
 * it can arrive any more, still doesn't: then it's a no, in the words of `no`, unless that says our server is still at it.
 */
async function sure<T>(what: Asked, send: () => Promise<T>, o: { so: (r: RealView) => T | null; no: (r: RealView) => Error | null; over?: number; whose?: string; answered?: (e: CallError) => boolean }): Promise<T> {
  const went = Date.now()
  isAt(what, 'asked')
  try {
    return await send()
  } catch (e) {
    if (!(e instanceof CallError) || (o.answered ?? said)(e)) throw e
  }
  isAt(what, 'checking')
  const last = Math.max(Date.now(), went + (o.over ?? 0))
  for (let i = 0, whose = o.whose; ; i++) {
    const r = await getView().catch(() => null)
    if (r) {
      // Another wallet is signed in by now, or none: its account can't say.
      if (r.state !== 'open' || r.wallet !== (whose ??= r.wallet ?? undefined)) throw new MoneyError(NOBODY, true)
      const yes = o.so(r)
      if (yes != null) return yes
      const no = r.askedAt! >= last ? o.no(r) : null
      if (no) throw no
    }
    await sleep(i < 40 ? 1_500 : 10_000)
  }
}

/** Your wallet signs the message. */
async function sign(what: Asked, wallet: WalletContextState, message: string): Promise<string> {
  isAt(what, 'wallet')
  return signText(wallet, message)
}

/** Your account as it's shown, with what you've just had a yes to in it: the next reading has it too. */
function showNow(change: (r: RealView) => RealView) {
  for (const qc of clients)
    for (const { queryKey, state } of qc.getQueryCache().findAll({ queryKey: ['real'], type: 'active' })) {
      const r = state.data as RealView | undefined
      if (r?.state === 'open') qc.setQueryData(queryKey, change(r))
    }
}

/**
 * Approve trading on Pacifica: one signature from your wallet (no transaction, no fee) gives Nacvik a
 * trading key for your Pacifica account. The key only places orders. Signed within 30 seconds.
 * `declared`: you ticked that you're 18 or older and don't live where Pacifica isn't available. The server
 * needs it once per wallet (it keeps the first time), and says so before your wallet is asked to sign.
 */
export async function approveTrading(wallet: WalletContextState, o: { declared?: boolean } = {}): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  const declared = o.declared === true ? { declared: true } : {}
  return one('approve', async () => {
    const p = await call<{ account: string; message: string; timestamp: number; expiryWindow: number }>({ action: 'prepare-bind', ...declared })
    walletOf(wallet, p.account)
    const signature = await sign('approve', wallet, p.message)
    await sure('approve', () => call({ action: 'bind', signature, timestamp: p.timestamp, expiryWindow: p.expiryWindow, ...declared }), {
      so: r => r.key.bound || null,
      no: () => new MoneyError('Your approval didn’t go through. Try again.'),
      over: OVER,
      whose: p.account,
    })
    showNow(r => ({ ...r, key: { ...r.key, bound: true, boundAt: Math.floor(serverNow() / 1000) } }))
  })
}

/**
 * Approve Nacvik's fee: one more signature from your wallet (no transaction, no fee) lets Nacvik's builder code
 * ride on this account's orders at exactly the rate shown, never more. Signed within 30 seconds.
 */
export async function approveFee(wallet: WalletContextState): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  return one('fee', async () => {
    const p = await call<{ account: string; message: string; timestamp: number; expiryWindow: number }>({ action: 'prepare-builder' })
    walletOf(wallet, p.account)
    const signature = await sign('fee', wallet, p.message)
    await sure('fee', () => call({ action: 'builder', signature, timestamp: p.timestamp, expiryWindow: p.expiryWindow }), {
      so: r => r.builder?.approved || null,
      no: () => new MoneyError('Your approval didn’t go through. Try again.'),
      over: OVER,
      whose: p.account,
    })
    showNow(r => (r.builder ? { ...r, builder: { ...r.builder, approved: true } } : r))
  })
}

/**
 * The price check every real order passes first: Pacifica's mark beside CoinGecko's price (null when
 * CoinGecko couldn't say; your own order then goes without the check), and how far apart, as a fraction.
 */
export type PriceCheckOut = { pacifica: number; coingecko: number | null; gap: number | null }

/** Your order as the screens ask for it. */
export type RealOrderAsk = {
  market: string
  side: 'long' | 'short'
  marginUsd: number
  leverage: number
  stopPct?: number | null
  targetPct?: number | null
  stopPrice?: number | null
  targetPrice?: number | null
  log?: unknown
}

/**
 * Your own real order on Pacifica: `market` is the app's id ("pac-SOL"), `marginUsd`, a whole `leverage`
 * up to your limit, a stop required and a take profit optional, each as a price (the one on the chart: it goes to
 * the exchange as it stands) or as a distance from the price when it goes (0.02 is 2%). A price wins over a distance.
 * What it loses at the stop must fit your limit a trade. `log` is what you changed while writing it (the ticket's draft log).
 * Resolves once Pacifica takes it, with the fill when the position shows within about three seconds (null
 * otherwise; it shows on the next refresh), and the price check. Throws with the reason when a check
 * refuses it.
 */
export async function placeRealOrder(o: RealOrderAsk): Promise<{ orderId: number | null; fill: number | null; check: PriceCheckOut }> {
  try {
    return await call<{ orderId: number | null; fill: number | null; check: PriceCheckOut }>({ action: 'order', ...o })
  } finally {
    refresh()
  }
}

/**
 * An order of yours that waits on the exchange at `price`, with its stop and take profit, until the market comes to it: a
 * long under the market's price, a short over it, for about 30 days. Everything `placeRealOrder` checks is checked here
 * too, at that price, and a stop or take profit given as a distance counts from it. Resolves once the exchange has it;
 * `id` is its own among `RealView.atPrice`, which says from then on what it's doing and what became of it.
 */
export async function placeAtPrice(o: RealOrderAsk & { price: number }): Promise<{ id: number; orderId: number | null }> {
  try {
    return await call<{ id: number; orderId: number | null }>({ action: 'at-price', ...o })
  } finally {
    refresh()
  }
}

/** What became of an order at a price when you cancelled it. `leaving`: that isn't known yet, and the account's next readings say it. */
export type CancelledAtPrice = { became: 'cancelled' | 'filled' | 'part' | 'expired' | 'failed' | 'leaving'; words: string }

/** Cancels an order of yours that waits at a price, by its `id`, and says what became of it: all or some of it can have filled first. */
export async function cancelAtPrice(id: number): Promise<CancelledAtPrice> {
  try {
    return await call<CancelledAtPrice>({ action: 'cancel-at-price', id })
  } finally {
    refresh()
  }
}

/** Changes your limits, at once, tighter or looser. (`later` is always null: nothing waits any more.) */
export async function setMyLimits(want: Partial<MyLimits>): Promise<{ now: MyLimits; later: Partial<MyLimits> | null }> {
  type Set = { now: MyLimits; later: Partial<MyLimits> | null }
  return one('limits', async () => {
    const set = await sure<Set>('limits', () => call<Set>({ action: 'limits', ...want }), {
      so: r => ((Object.keys(want) as (keyof MyLimits)[]).every(k => Math.abs(want[k]! - r.mine.now[k]) < 1e-9) ? { now: r.mine.now, later: null } : null),
      no: () => new MoneyError('Your limits are as they were: the change didn’t go through. Try again.'),
    })
    showNow(r => ({ ...r, mine: { ...r.mine, now: set.now } }))
    return set
  })
}

/** Closes the whole position with a reduce-only market order. `symbol` is Pacifica's ("SOL"); "pac-SOL" works too. */
export async function closeRealPosition(symbol: string): Promise<void> {
  try {
    await call({ action: 'close', symbol })
  } finally {
    refresh()
  }
}

export type Lines = { stop: number | null; target: number | null }
/** Each trade's newest change to its lines: on its way, or still waiting for the one before it. */
const moves = new Map<string, { ask: { stop?: number; target?: number }; gone: boolean; done: Promise<Lines> }>()

/**
 * Moves the stop or the take profit of an open trade of yours, or sets one it hasn't got. Resolves with where both stand
 * once the exchange shows it, and throws with the reason when it can't. A trade's changes go one at a time: one asked for
 * meanwhile waits for the one before, and goes with the newest price of each line.
 */
export function moveRealLines(symbol: string, ask: { stop?: number | null; target?: number | null }): Promise<Lines> {
  const want: { stop?: number; target?: number } = { ...(ask.stop != null && { stop: ask.stop }), ...(ask.target != null && { target: ask.target }) }
  const before = moves.get(symbol)
  if (before && !before.gone) {
    Object.assign(before.ask, want)
    return before.done
  }
  const mine = { ask: want, gone: false, done: null as unknown as Promise<Lines> }
  mine.done = (async () => {
    await before?.done.catch(() => {})
    mine.gone = true
    try {
      const at = await call<Lines>({ action: 'move', symbol, ...mine.ask })
      showLines(symbol, at)
      return at
    } finally {
      if (moves.get(symbol) === mine) moves.delete(symbol)
      refresh()
    }
  })()
  moves.set(symbol, mine)
  return mine.done
}

/** Every cached account view, with a trade's lines where the exchange just showed them: the next read has them too. */
function showLines(symbol: string, at: Lines) {
  for (const qc of clients)
    for (const [key, data] of qc.getQueriesData<RealView>({ queryKey: ['real'] })) {
      if (!data?.positions?.some(p => p.symbol === symbol)) continue
      qc.setQueryData(key, { ...data, positions: data.positions.map(p => (p.symbol === symbol ? { ...p, ...at } : p)) })
    }
}

/**
 * Every cached account view, its agent mode set at once: the switch answers the tap, not the next read of
 * Pacifica (which takes seconds when the exchange is busy). It's marked as asked for until the server agrees, so nobody
 * says it happened before it did. Returns what to do on its yes, and on its no.
 */
function showMode(mode: 'off' | 'ask' | 'auto'): { settle: () => void; undo: () => void } {
  const was: [readonly unknown[], unknown][] = []
  // A read already on its way would land with the old mode after this: it's dropped, and the refresh after the action reads again.
  for (const qc of clients) void qc.cancelQueries({ queryKey: ['real'] })
  for (const qc of clients)
    for (const [key, data] of qc.getQueriesData<{ agentMode?: string }>({ queryKey: ['real'] })) {
      if (!data || typeof data !== 'object' || !('agentMode' in data)) continue
      was.push([key, data])
      qc.setQueryData(key, { ...data, agentMode: mode, asking: true })
    }
  return {
    settle: () => {
      for (const qc of clients) for (const [key, data] of qc.getQueriesData<{ asking?: boolean }>({ queryKey: ['real'] })) if (data?.asking) qc.setQueryData(key, { ...data, asking: false })
    },
    undo: () => {
      for (const qc of clients) for (const [key, data] of was) qc.setQueryData(key, data)
    },
  }
}

/** Off (the default), Ask me first, or On its own. Ask and auto need the trading key and your agent's strategy. */
export async function setAgentMode(mode: 'off' | 'ask' | 'auto'): Promise<void> {
  const shown = showMode(mode)
  try {
    await call({ action: 'agent-mode', mode }, 15_000)
    shown.settle()
  } catch (e) {
    shown.undo()
    throw e
  } finally {
    refresh()
  }
}

/** What a live test's first order would be now, as the server would place it. Throws with the reason it can't start. */
export async function testPlan(): Promise<TestPlan> {
  return (await call<{ plan: TestPlan }>({ action: 'live-test', go: 'plan' })).plan
}

/** Starts your agent's live test (the smallest real orders, up to 10, −$2 at most), or stops it. */
export async function liveTest(go: 'start' | 'stop'): Promise<LiveTest | null> {
  try {
    return (await call<{ test: LiveTest | null }>({ action: 'live-test', go })).test
  } finally {
    refresh()
  }
}

/** Place it (through the same checks as your own orders, recorded as your agent's) or Skip this one. */
export async function answerProposal(id: number, answer: 'place' | 'skip'): Promise<void> {
  try {
    await call({ action: 'proposal', id, answer })
  } finally {
    refresh()
  }
}

/**
 * Deletes the trading key (our only copy) and turns your agent off. Pacifica documents no revoke, so this
 * is the whole of it: Nacvik can't place orders until you approve a new key. Positions stay open, with
 * their stops on Pacifica. Orders that wait at a price are cancelled first: `left` names the ones the exchange didn't
 * confirm in time, in a sentence, and is null when there are none. No signature needed.
 */
export async function takeKeyBack(): Promise<{ left: string | null }> {
  return one('key', async () => {
    const shown = showMode('off')
    try {
      const { left } = await sure<{ left?: string | null }>('key', () => call({ action: 'take-back' }), {
        // Whatever still waits then couldn't be cancelled first, and nobody has said so yet.
        so: r => (r.key.bound ? null : { left: leftWords(r.atPrice.filter(o => o.endedAt == null)) }),
        // The key goes last, once the orders that wait at a price are cancelled.
        no: r => (r.atPrice.some(o => o.is === 'leaving') ? null : new MoneyError('Your trading key is still on: taking it back didn’t go through. Try again.')),
        // What has just filled gets its stop before the key goes, and that shows nowhere here.
        over: 12_000,
      })
      shown.settle()
      showNow(r => ({ ...r, key: { bound: false, boundAt: null, agentWallet: null } }))
      return { left: left ?? null }
    } catch (e) {
      shown.undo()
      throw e
    }
  })
}

/** Solana's library and the deposit it builds: fetched when a wallet's money is looked at or moved, never on a first visit. */
const solana = async () => {
  const [web3, deposit] = await bring(() => Promise.all([import('@solana/web3.js'), import('@/lib/live/deposit')])).catch(() => {
    throw new Error('That didn’t load, so nothing was sent. Check your connection and try again.')
  })
  return { PublicKey: web3.PublicKey, depositTransaction: deposit.depositTransaction, usdcAccountOf: deposit.usdcAccountOf }
}

/** The USDC a wallet can deposit (its USDC account), or null when Solana didn't answer. */
export async function walletUsdc(owner: string): Promise<number | null> {
  let account: string
  try {
    const { PublicKey, usdcAccountOf } = await solana()
    account = usdcAccountOf(new PublicKey(owner)).toBase58()
  } catch {
    return null
  }
  try {
    const r = await fetch('/api/solana', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountBalance', params: [account, { commitment: 'confirmed' }] }),
    })
    const j = (await r.json()) as { result?: { value?: { uiAmountString?: string; uiAmount?: number | null } }; error?: { message?: string } }
    if (j.error) return /could not find account/i.test(j.error.message ?? '') ? 0 : null
    const v = Number(j.result?.value?.uiAmountString ?? j.result?.value?.uiAmount)
    return Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}

/**
 * The least SOL a deposit asks for: Solana's network fee is paid in SOL, a fraction of a cent (5,000
 * lamports, plus whatever priority fee the wallet adds), but a wallet with none can't send anything.
 */
export const FEE_SOL = 0.00002

/** The SOL a wallet holds for network fees, or null when Solana didn't answer. */
export async function walletSol(owner: string): Promise<number | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(owner)) return null
  try {
    const r = await fetch('/api/solana', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [owner, { commitment: 'confirmed' }] }),
    })
    const j = (await r.json()) as { result?: { value?: number }; error?: unknown }
    const v = Number(j.result?.value)
    return j.error || !Number.isFinite(v) ? null : v / 1e9
  } catch {
    return null
  }
}

/** What to say when a wallet can't pay Solana's network fee. */
export const NO_FEE_SOL = 'Your wallet needs a little SOL for Solana’s network fee, a fraction of a cent. Add some SOL (0.01 is plenty), then add USDC.'

async function confirmed(connection: Connection, signature: string, lastValidBlockHeight: number) {
  const late = 'Solana didn’t confirm the deposit in time. Check your wallet’s activity before trying again.'
  for (let i = 0; i < 80; i++) {
    const s = (await connection.getSignatureStatuses([signature]).catch(() => null))?.value?.[0]
    if (s?.err) throw new MoneyError('The deposit failed on Solana, so your USDC stayed in your wallet.')
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return
    if (i % 4 === 3) {
      const height = await connection.getBlockHeight('confirmed').catch(() => 0)
      if (height > lastValidBlockHeight) {
        const last = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => null))?.value?.[0]
        if (last && !last.err) return
        throw new MoneyError(late, true)
      }
    }
    await sleep(1_500)
  }
  throw new MoneyError(late, true)
}

/** Some wallets send it, and then say that something went wrong. What was never signed, or failed when it was tried out, never went. */
const mayHaveGone = (e: unknown) => e instanceof Error && e.name === 'WalletSendTransactionError' && !/simulation|insufficient|blockhash/i.test(e.message)

/** For this many blocks, about a minute, Solana still takes what was signed. */
const TAKES = 150

/**
 * Whether it has left your wallet after all: what's in it tells. It's a no only once Solana doesn't take any more of what
 * was signed by now, and null when Solana can't say.
 */
async function hasLeft(connection: Connection, owner: string, had: number | null, amount: number): Promise<boolean | null> {
  let until: number | null = null
  for (let silent = 0; had != null && silent < 12; ) {
    await sleep(2_500)
    // The height first: then what's in it is from after that.
    const height = await connection.getBlockHeight('confirmed').catch(() => null)
    const has = await walletUsdc(owner)
    if (has != null && had - has > amount - 0.005) return true
    if (height == null || has == null) {
      silent++
      continue
    }
    silent = 0
    until ??= height + TAKES
    if (height > until) return false
  }
  return null
}

/**
 * Add USDC: from your wallet to your Pacifica account, $10 at least. Steps: 'approve' (your wallet asks),
 * 'confirming' (on Solana), then 'done' once Pacifica shows it in your account (usually seconds). If
 * Pacifica takes longer than a minute it resolves without 'done', and the deposit reads as pending in
 * `activity` until Pacifica shows it. `declared` goes with the record (the server keeps the first time);
 * a deposit is never refused without it, since the money has already moved.
 *
 * The server knows of it from the moment it's sent, so a page that closes, or a Solana that's slow to confirm, never
 * loses one: it reads as pending there until it's done or failed. 'confirming' is said twice, with the transaction: when
 * it's sent, and again (`confirmed`) once Solana has it. A wallet that sent it without saying so leaves no transaction to
 * name: `tx` is empty then.
 */
export async function depositUsdc(
  wallet: WalletContextState,
  connection: Connection,
  amount: number,
  onStep?: (s: 'approve' | 'confirming' | 'done', at?: { tx: string; confirmed: boolean }) => void,
  o: { declared?: boolean } = {},
): Promise<{ tx: string }> {
  const owner = wallet.publicKey
  if (!owner || !wallet.connected) throw new Error('Connect your wallet first.')
  if (!Number.isFinite(amount) || amount < MIN_DEPOSIT) throw new Error(`The smallest deposit is $${MIN_DEPOSIT}.`)
  const view = await getView()
  if (view.copy) throw new Error(view.copy)
  if (!view.wallet) throw new Error('Connect your Solana wallet first.')
  if (view.wallet !== owner.toBase58()) throw new Error(`Switch your wallet to ${short(view.wallet)}, the one you signed in with. A deposit goes to the trading account of the wallet that sends it.`)
  const have = await walletUsdc(view.wallet)
  if (have != null && have + 1e-9 < amount) throw new Error(`Your wallet has ${money(have)} USDC.`)
  const sol = await walletSol(view.wallet)
  if (sol != null && sol < FEE_SOL) throw new Error(NO_FEE_SOL)

  onStep?.('approve')
  let latest: { blockhash: string; lastValidBlockHeight: number }
  try {
    latest = await connection.getLatestBlockhash('confirmed')
  } catch {
    throw new Error('Solana didn’t answer. Try again.')
  }
  const tx = (await solana()).depositTransaction(owner, amount)
  tx.feePayer = owner
  tx.recentBlockhash = latest.blockhash
  let signature: string
  try {
    signature = await wallet.sendTransaction(tx, connection)
  } catch (e) {
    if (declined(e)) throw new Error('You declined in your wallet.')
    if (!mayHaveGone(e)) throw new Error('Your wallet didn’t send it. Try again.')
    isAt('deposit', 'checking')
    const left = await hasLeft(connection, view.wallet, have, amount).finally(() => isAt('deposit', null))
    if (left == null) throw new Error('Your wallet gave an error, and Solana isn’t answering. Look at your wallet’s activity before you try again.')
    if (!left) throw new Error('Your wallet gave an error. Nothing was sent. Try again.')
    refresh()
    return { tx: '' }
  }

  onStep?.('confirming', { tx: signature, confirmed: false })
  const record = () => call({ action: 'deposit', tx: signature, amount, ...(o.declared === true ? { declared: true } : {}) })
  const kept = record().catch(() => sleep(1_500).then(record)).then(() => true, () => false)
  void kept.then(refresh)
  await confirmed(connection, signature, latest.lastValidBlockHeight)
  onStep?.('confirming', { tx: signature, confirmed: true })
  if (!(await kept)) await record().catch(() => null)
  refresh()
  for (let i = 0; i < 20; i++) {
    await sleep(3_000)
    const a = (await getView().catch(() => null))?.activity.find(x => x.tx === signature)
    if (a?.status === 'done') {
      onStep?.('done')
      break
    }
  }
  refresh()
  return { tx: signature }
}

/**
 * Withdraw: your own wallet signs the withdrawal request (no transaction, no fee here); Pacifica sends the
 * USDC to your own wallet, less its $1 fee. Up to `account.withdrawable`. Resolves once Pacifica took it. When our server
 * asked for it and Pacifica never answered, it ends as a `MoneyError` that's `unsure`: it stays in `activity` until
 * Pacifica's history shows it.
 */
export async function withdrawUsdc(wallet: WalletContextState, amount: number): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  return one('withdraw', async () => {
    const p = await call<{ account: string; amount: string; timestamp: number; expiryWindow: number; message: string }>({ action: 'prepare-withdraw', amount })
    walletOf(wallet, p.account)
    const signature = await sign('withdraw', wallet, p.message)
    const its = (r: RealView) => r.activity.find(a => a.kind === 'withdraw' && a.status !== 'failed' && a.at >= Math.floor(p.timestamp / 1000) && Math.abs(a.amount - Number(p.amount)) < 0.005)
    await sure('withdraw', () => call({ action: 'withdraw', amount: p.amount, timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature }), {
      // Money goes out once: only what our server refused, and said why, is a no.
      answered: e => e.refused && !/Check your activity|already sent/.test(e.message),
      so: r => {
        const a = its(r)
        return a && (a.status === 'done' || a.unsure === false) ? true : null
      },
      no: r => (its(r) ? new MoneyError('Pacifica didn’t answer, so it may have gone or not.', true) : new MoneyError('Your withdrawal didn’t go through. Your money is still in your account.')),
      over: OVER,
      whose: p.account,
    })
  })
}
