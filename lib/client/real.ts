'use client'

import { useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { WalletContextState } from '@solana/wallet-adapter-react'
import { PublicKey, type Connection } from '@solana/web3.js'
import bs58 from 'bs58'
import { useSession } from './hooks'
import { MIN_DEPOSIT, depositTransaction, usdcAccountOf } from '@/lib/live/deposit'
import { MY_BOUNDS, MY_DEFAULTS, REAL_LIMITS, WITHDRAW_FEE_USD, leastMargin, lossAtStop, marginForRisk, stopOnTick, toStep, type MyLimits } from '@/lib/live/limits'
import { sizeOut, type SizeView } from '@/lib/live/earned'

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
  /** Who opened it from Nacvik; null when it was opened somewhere else. */
  who: 'you' | 'agent' | null
  openedAt: number | null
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
  at: number
  /** 'close' for a Close (a reduce-only market order for the whole position; `side` is the side closed). */
  kind?: 'open' | 'close'
  /** Your agent's trades, once Pacifica shows them closed: when, at what price, the result with fees, and how. */
  closed?: { at: number; exit: number | null; pnl: number | null; how: 'stop' | 'target' | 'liquidated' | 'settled' | 'you' | 'closed' }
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
}
export type RealView = {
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
  today: { pnl: number; stopped: boolean; mineStopped: boolean; stopUsd: number | null; agentStopUsd: number }
  positions: RealPosition[]
  orders: RealOrder[]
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

/** What each order pays as a fraction of its size: the account's taker fee (0.04% until it's known), plus Nacvik's once approved. */
export function feeRate(v: Pick<RealView, 'account' | 'builder'>): number {
  const taker = v.account?.takerFee != null && v.account.takerFee > 0 ? v.account.takerFee : 0.0004
  return taker + (v.builder?.approved ? v.builder.fee : 0)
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

async function getView(): Promise<RealView> {
  let r: Response
  try {
    r = await fetch('/api/real', { cache: 'no-store' })
  } catch {
    throw new Error(NO_ANSWER)
  }
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((body as { error?: string }).error ?? 'Real money didn’t load. Try again.')
  return body as RealView
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api/real', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    throw new Error(NO_ANSWER)
  }
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((out as { error?: string }).error ?? 'That didn’t work. Try again.')
  return out as T
}

/** Your real-money account, refreshed every 10 seconds while it's open and every minute before. */
export function useReal(): UseQueryResult<RealView> {
  const qc = useQueryClient()
  const session = useSession()
  useEffect(() => {
    clients.add(qc)
    return () => {
      clients.delete(qc)
    }
  }, [qc])
  return useQuery({
    queryKey: ['real', session.data?.wallet ?? null],
    queryFn: getView,
    enabled: !session.isLoading,
    staleTime: 5_000,
    // Every 3 seconds while a trade is open (the server reads it from Pacifica's live stream), else every 10.
    refetchInterval: q => (q.state.data?.state !== 'open' ? 60_000 : q.state.data.positions.length ? 3_000 : 10_000),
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

/**
 * Approve trading on Pacifica: one signature from your wallet (no transaction, no fee) gives Nacvik a
 * trading key for your Pacifica account. The key only places orders. Signed within 30 seconds.
 * `declared`: you ticked that you're 18 or older and don't live where Pacifica isn't available. The server
 * needs it once per wallet (it keeps the first time), and says so before your wallet is asked to sign.
 */
export async function approveTrading(wallet: WalletContextState, o: { declared?: boolean } = {}): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  const declared = o.declared === true ? { declared: true } : {}
  try {
    const p = await call<{ account: string; message: string; timestamp: number; expiryWindow: number }>({ action: 'prepare-bind', ...declared })
    walletOf(wallet, p.account)
    const signature = await signText(wallet, p.message)
    await call({ action: 'bind', signature, timestamp: p.timestamp, expiryWindow: p.expiryWindow, ...declared })
  } finally {
    refresh()
  }
}

/**
 * Approve Nacvik's fee: one more signature from your wallet (no transaction, no fee) lets Nacvik's builder code
 * ride on this account's orders at exactly the rate shown, never more. Signed within 30 seconds.
 */
export async function approveFee(wallet: WalletContextState): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  try {
    const p = await call<{ account: string; message: string; timestamp: number; expiryWindow: number }>({ action: 'prepare-builder' })
    walletOf(wallet, p.account)
    const signature = await signText(wallet, p.message)
    await call({ action: 'builder', signature, timestamp: p.timestamp, expiryWindow: p.expiryWindow })
  } finally {
    refresh()
  }
}

/**
 * The price check every real order passes first: Pacifica's mark beside CoinGecko's price (null when
 * CoinGecko couldn't say; your own order then goes without the check), and how far apart, as a fraction.
 */
export type PriceCheckOut = { pacifica: number; coingecko: number | null; gap: number | null }

/**
 * Your own real order on Pacifica: `market` is the app's id ("pac-SOL"), `marginUsd`, a whole `leverage`
 * up to your limit, `stopPct` required (0.02 is 2% from the price), `targetPct` optional. What it loses at
 * the stop must fit your limit a trade. `log` is what you changed while writing it (the ticket's draft log).
 * Resolves once Pacifica takes it, with the fill when the position shows within about three seconds (null
 * otherwise; it shows on the next refresh), and the price check. Throws with the reason when a check
 * refuses it.
 */
export async function placeRealOrder(o: { market: string; side: 'long' | 'short'; marginUsd: number; leverage: number; stopPct: number; targetPct: number | null; log?: unknown }): Promise<{ orderId: number | null; fill: number | null; check: PriceCheckOut }> {
  try {
    return await call<{ orderId: number | null; fill: number | null; check: PriceCheckOut }>({ action: 'order', ...o })
  } finally {
    refresh()
  }
}

/** Changes your limits. Tighter applies at once; looser from 00:00 UTC. Resolves with both. */
export async function setMyLimits(want: Partial<MyLimits>): Promise<{ now: MyLimits; later: Partial<MyLimits> | null }> {
  try {
    return await call<{ now: MyLimits; later: Partial<MyLimits> | null }>({ action: 'limits', ...want })
  } finally {
    refresh()
  }
}

/** Closes the whole position with a reduce-only market order. `symbol` is Pacifica's ("SOL"); "pac-SOL" works too. */
export async function closeRealPosition(symbol: string): Promise<void> {
  try {
    await call({ action: 'close', symbol })
  } finally {
    refresh()
  }
}

/**
 * Every cached account view, its agent mode set at once: the switch answers the tap, not the next read of
 * Pacifica (which takes seconds when the exchange is busy). Returns how to put the old modes back.
 */
function showMode(mode: 'off' | 'ask' | 'auto'): () => void {
  const was: [readonly unknown[], unknown][] = []
  // A read already on its way would land with the old mode after this: it's dropped, and the refresh after the action reads again.
  for (const qc of clients) void qc.cancelQueries({ queryKey: ['real'] })
  for (const qc of clients)
    for (const [key, data] of qc.getQueriesData<{ agentMode?: string }>({ queryKey: ['real'] })) {
      if (!data || typeof data !== 'object' || !('agentMode' in data)) continue
      was.push([key, data])
      qc.setQueryData(key, { ...data, agentMode: mode })
    }
  return () => {
    for (const qc of clients) for (const [key, data] of was) qc.setQueryData(key, data)
  }
}

/** Off (the default), Ask me first, or On its own. Ask and auto need the trading key and your agent's strategy. */
export async function setAgentMode(mode: 'off' | 'ask' | 'auto'): Promise<void> {
  const undo = showMode(mode)
  try {
    await call({ action: 'agent-mode', mode })
  } catch (e) {
    undo()
    throw e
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
 * their stops on Pacifica. No signature needed.
 */
export async function takeKeyBack(): Promise<void> {
  const undo = showMode('off')
  try {
    await call({ action: 'take-back' })
  } catch (e) {
    undo()
    throw e
  } finally {
    refresh()
  }
}

/** The USDC a wallet can deposit (its USDC account), or null when Solana didn't answer. */
export async function walletUsdc(owner: string): Promise<number | null> {
  let account: string
  try {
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
  try {
    new PublicKey(owner)
  } catch {
    return null
  }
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
    if (s?.err) throw new Error('The deposit failed on Solana, so your USDC stayed in your wallet.')
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return
    if (i % 4 === 3) {
      const height = await connection.getBlockHeight('confirmed').catch(() => 0)
      if (height > lastValidBlockHeight) {
        const last = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => null))?.value?.[0]
        if (last && !last.err) return
        throw new Error(late)
      }
    }
    await sleep(1_500)
  }
  throw new Error(late)
}

/**
 * Add USDC: from your wallet to your Pacifica account, $10 at least. Steps: 'approve' (your wallet asks),
 * 'confirming' (on Solana), then 'done' once Pacifica shows it in your account (usually seconds). If
 * Pacifica takes longer than a minute it resolves without 'done', and the deposit reads as pending in
 * `activity` until Pacifica shows it. `declared` goes with the record (the server keeps the first time);
 * a deposit is never refused without it, since the money has already moved.
 */
export async function depositUsdc(
  wallet: WalletContextState,
  connection: Connection,
  amount: number,
  onStep?: (s: 'approve' | 'confirming' | 'done') => void,
  o: { declared?: boolean } = {},
): Promise<{ tx: string }> {
  const owner = wallet.publicKey
  if (!owner || !wallet.connected) throw new Error('Connect your wallet first.')
  if (!Number.isFinite(amount) || amount < MIN_DEPOSIT) throw new Error(`The smallest deposit is $${MIN_DEPOSIT}.`)
  const view = await getView()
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
    throw new Error('Solana didn’t answer. Try again in a moment.')
  }
  const tx = depositTransaction(owner, amount)
  tx.feePayer = owner
  tx.recentBlockhash = latest.blockhash
  let signature: string
  try {
    signature = await wallet.sendTransaction(tx, connection)
  } catch (e) {
    throw new Error(declined(e) ? 'You declined in your wallet.' : 'Your wallet didn’t send the deposit. Try again.')
  }

  onStep?.('confirming')
  await confirmed(connection, signature, latest.lastValidBlockHeight)
  const record = () => call({ action: 'deposit', tx: signature, amount, ...(o.declared === true ? { declared: true } : {}) })
  await record().catch(() => sleep(1_500).then(record).catch(() => null))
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
 * USDC to your own wallet, less its $1 fee. Up to `account.withdrawable`.
 */
export async function withdrawUsdc(wallet: WalletContextState, amount: number): Promise<void> {
  if (!wallet.publicKey) throw new Error('Connect your wallet first.')
  try {
    const p = await call<{ account: string; amount: string; timestamp: number; expiryWindow: number; message: string }>({ action: 'prepare-withdraw', amount })
    walletOf(wallet, p.account)
    const signature = await signText(wallet, p.message)
    await call({ action: 'withdraw', amount: p.amount, timestamp: p.timestamp, expiryWindow: p.expiryWindow, signature })
  } finally {
    refresh()
  }
}
