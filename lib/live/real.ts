import bs58 from 'bs58'
import { styleFor, yourLevelsFor } from '@/lib/agent/marks'
import nacl from 'tweetnacl'
import { db, event, now } from '@/lib/db'
import { isGuest } from '@/lib/session'
import { agentOf, passed, readStep } from '@/lib/agent/trader'
import { readinessFor } from '@/lib/agent/gates'
import { proposeText, realPlaceText, step } from '@/lib/agent/steps'
import { coached, correctionValues, rulesFor } from '@/lib/agent/coach'
import { provenRules, waitingOf } from '@/lib/agent/proven'
import { tradeContext } from '@/lib/agent/market-read'
import { callRule } from '@/lib/course/rules'
import { verdictFor } from '@/lib/agent/verdict'
import { askNotice, fillNotice, notify, stopNotice } from '@/lib/push/notify'
import type { Meter, Proposal } from '@/lib/client/agent'
import { decide } from '@/lib/agent/decide'
import { readMarket } from '@/lib/agent/read'
import { pacMarkets, pacPrices, type PacMarket } from '@/lib/markets/pacifica'
import { needsOpened, streamAccount } from '@/lib/markets/pacstream'
import { followAccount } from './streamfills'
import { cleanDraft, type Because } from '@/lib/practice/draft'
import { TAKER_FEE } from '@/lib/practice/math'
import type { RealActivity, RealOrder, RealPosition, RealProposal, RealView } from '@/lib/client/real'
import { newAgentKey, open } from './keys'
import { checkPrice, checkStep, passes, refusal, type PriceCheck } from './pricecheck'
import { messageFor, PACIFICA_EXPIRY_MS } from './sign'
import { sizeOut, sizeWords, type Earned } from './earned'
import { earnedFor } from './earnedof'
import { approveData, approvalKey, BUILDER, builderRefused, feeWith, feeWords } from './builder'
import { builderOf, forgetBuilder } from './builderof'
import {
  approveBuilderCode,
  bindAgent,
  cancelStopOrder,
  marketOrder,
  pacAccount,
  pacBalanceHistory,
  pacEquityHistory,
  pacLeverages,
  pacOpenOrders,
  pacPositions,
  PacificaError,
  requestWithdrawal,
  updateLeverage,
  type PacAccount,
  type PacBalanceEvent,
  type PacOrder,
  type PacPosition,
  type Signer,
} from './pacifica'
import { busyPairs, earnedPairs, pairRecords } from '@/lib/agent/pairs'
import { zoneHalfOf } from '@/lib/agent/style'
import {
  agentCap,
  agentSize,
  agentSizeWhy,
  buildOrder,
  changeMyLimits,
  dayStops,
  flowsAfter,
  leastMargin,
  myCap,
  myLimitsKept,
  myLimitsNow,
  CLOSE_SLIPPAGE,
  FLOW_EVENTS,
  MIN_DAY_START,
  modeOf,
  OPEN_SLIPPAGE,
  openRisk,
  pastDayStop,
  pnlToday,
  PROPOSAL_TTL_SEC,
  REAL_LIMITS,
  stoppedToday,
  utcDay,
  WITHDRAW_FEE_USD,
  type AgentMode,
  type BuiltOrder,
  type MyLimits,
  type OpenRisk,
  type OrderAsk,
} from './limits'
import { accountRow, ensure, isBound, type AccountRow, type ActivityRow, type OrderRow, type ProposalRow } from './store'

/**
 * Real money on Pacifica, server side. Your USDC sits in your own Pacifica account; Nacvik holds one
 * trading key for it, approved by one signature from your wallet, and that key only places orders: yours
 * when you tap Place, your agent's when its mode allows. Every order, yours or your agent's, goes through
 * placeOrder: signed in with a wallet, a key, a stop on the right side of the price and before liquidation,
 * Pacifica's $10 minimum, the amount on the lot, and the limits of whoever places it:
 * - yours: what one trade can lose at its stop (2% of the account unless you change it), your leverage
 *   (5×), and the account's day stop (−5%);
 * - your agent's: up to $25 a trade, 3×, its day stop at −$10, and inside yours.
 * Withdrawals are signed by your own wallet and go to your own wallet.
 */

const usd = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const isSymbol = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9]{1,24}$/.test(s)
const sideWord = (s: 'long' | 'short') => (s === 'long' ? 'long' : 'short')

/** Pacifica's own words when it says no; a plain line when it can't be reached. */
function pacReason(e: unknown): string {
  // Turned away by the rate limit: Pacifica didn't look at it, so nothing happened. Said plainly, not as its raw reason.
  if (e instanceof PacificaError && e.status === 429) return 'the exchange was busy for a moment'
  if (e instanceof PacificaError) return e.reason.trim().replace(/[.\s]+$/, '') || `error ${e.status}`
  return 'it didn’t answer'
}

/**
 * Why a trade can't open under the day stop, in a sentence: `you` for your own order, `its` for your agent's
 * proposal you placed, `agent` for your agent's own step ("I passed on SOL: …").
 */
function dayStopWords(end: number, stopUsd: number, open: OpenRisk, voice: 'you' | 'its' | 'agent'): string {
  const others = open.usd > 0
  const down = `the day would be down ${usd(-end)}`
  const head =
    voice === 'agent'
      ? `${others ? 'if it and the open trades all hit their stops' : 'if it hit its stop'}, ${down}, past my day stop of −${usd(stopUsd)}.`
      : voice === 'its'
        ? `If this trade${others ? ' and the open ones all hit their stops' : ' hits its stop'}, ${down}, past your agent’s day stop of −${usd(stopUsd)}. Skip this one, or close a trade first.`
        : `If this trade${others ? ' and your open ones all hit their stops' : ' hits its stop'}, ${down}, past your day stop of −${usd(stopUsd)}. Make it smaller or move the stop closer.`
  const n = open.noStop.length
  if (!n) return head
  const list = n === 1 ? open.noStop[0] : `${open.noStop.slice(0, -1).join(', ')} and ${open.noStop[n - 1]}`
  return `${head} Your ${list} position${n === 1 ? ' has' : 's have'} no stop, so ${n === 1 ? 'it counts' : 'they count'} all the way to liquidation.`
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
// No answer, or a gateway error (5xx), isn't a no: the order may still have gone through (lib/live/closes.ts finds it).
const timedOut = (e: unknown) => !(e instanceof PacificaError) || e.status >= 500

// ---- reads, shared briefly so a screen refreshing and an order checking don't double Pacifica's load ----

const cache = new Map<string, { at: number; p: Promise<unknown> }>()
function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ms) return hit.p as Promise<T>
  const p = fn()
  cache.set(key, { at: Date.now(), p })
  p.catch(() => {
    if (cache.get(key)?.p === p) cache.delete(key)
  })
  if (cache.size > 5_000) for (const [k, v] of cache) if (Date.now() - v.at > 300_000) cache.delete(k)
  return p
}

const lastReconcile = new Map<string, number>()
/** Each wallet's last account and positions read in full, for a moment when Pacifica doesn't answer. */
const lastGood = new Map<string, { account: PacAccount | null; positions: PacPosition[]; at: number }>()

/** After anything you do, the next look reads Pacifica fresh. */
export function forgetReads(wallet: string) {
  for (const k of cache.keys()) if (k.endsWith(`:${wallet}`) || k.includes(`:${wallet}:`)) cache.delete(k)
  lastReconcile.delete(wallet)
}

// ---- your limits: a change applies at once ----

/** Your limits today, and anything still waiting from the old rule (looser values held for the next UTC day). */
export function myLimitsOf(wallet: string, r: AccountRow | undefined = accountRow(wallet)): { now: MyLimits; next: (Partial<MyLimits> & { from: number }) | null } {
  const kept = myLimitsKept(r?.mine ?? null, utcDay(now()))
  const { next, ...cur } = kept
  return { now: cur, next: next ?? null }
}

/** Changes your limits (each inside its bounds), at once. A day that has stopped stays stopped until 00:00 UTC. */
export function setMyLimits(wallet: string, want: Partial<MyLimits>): { now: MyLimits; later: Partial<MyLimits> | null } {
  ensure()
  const t = now()
  const r = accountRow(wallet)
  const out = changeMyLimits(r?.mine ?? null, want, utcDay(t))
  db()
    .prepare(
      `INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, status, limits, mine, created_at, updated_at) VALUES (?, '', '', 'off', ?, ?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET mine = excluded.mine, updated_at = excluded.updated_at`,
    )
    .run(wallet, JSON.stringify(REAL_LIMITS), JSON.stringify(out.kept), t, t)
  const pct = (f: number) => `${+(f * 100).toFixed(1)}%`
  const words = (l: Partial<MyLimits>) =>
    [l.riskPct != null && `${pct(l.riskPct)} a trade at the stop`, l.maxLeverage != null && `${l.maxLeverage}× at most`, l.dailyPct != null && `the day stops at −${pct(l.dailyPct)}`].filter(Boolean).join(', ')
  event(wallet, 'limits', `Your limits: ${words(out.now)}.${out.later ? ` From 00:00 UTC: ${words(out.later)}.` : ''}`)
  return { now: out.now, later: out.later }
}

// ---- the declaration: 18 or older, and not living where Pacifica isn't available ----

/**
 * Pacifica bars people who live in the US, Cuba, Crimea, Iran, Afghanistan, Syria and North Korea, and
 * blocks its own site by IP. Orders here go from the server's IP, so the bind asks you to say both first.
 */
export const DECLARE_FIRST = 'Tick that you’re 18 or older and don’t live in a restricted country.'

/**
 * Keeps the first time you declared, per wallet. Deposits carry it too, and can come before any trading
 * key: then a row with no key holds it (prepareBind makes the key into that row, as after a take-back).
 */
export function recordDeclared(wallet: string, at = now()) {
  ensure()
  db()
    .prepare(
      `INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, status, limits, declared_at, created_at, updated_at) VALUES (?, '', '', 'off', ?, ?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET declared_at = COALESCE(live_accounts.declared_at, excluded.declared_at)`,
    )
    .run(wallet, JSON.stringify(REAL_LIMITS), at, at, at)
}

/** The bind needs your declaration: in this call, or from before. */
function needDeclared(wallet: string, declared: boolean | undefined) {
  if (declared === true) return recordDeclared(wallet)
  if (accountRow(wallet)?.declared_at == null) throw new Error(DECLARE_FIRST)
}

// ---- the trading key: approve (one wallet signature), and take it back ----

/**
 * Makes (or reuses) the trading key and returns the exact message the wallet signs to approve it. Your
 * declaration comes first (`declared`, or one on record), so you're never asked to sign for a refusal.
 */
export function prepareBind(wallet: string, o: { declared?: boolean } = {}): { account: string; agentWallet: string; timestamp: number; expiryWindow: number; message: string } {
  ensure()
  needDeclared(wallet, o.declared)
  const r = accountRow(wallet)
  const t = now()
  if (!r) {
    const k = newAgentKey()
    db()
      .prepare('INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, status, limits, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(wallet, k.address, k.sealed, 'off', JSON.stringify(REAL_LIMITS), t, t)
  } else if (!r.agent_sealed) {
    // The last key was taken back: a new one, never the old one.
    const k = newAgentKey()
    db().prepare('UPDATE live_accounts SET agent_wallet = ?, agent_sealed = ?, bound_at = NULL, updated_at = ? WHERE wallet = ?').run(k.address, k.sealed, t, wallet)
  }
  const agentWallet = accountRow(wallet)!.agent_wallet
  const timestamp = Date.now()
  const expiryWindow = PACIFICA_EXPIRY_MS * 6
  return { account: wallet, agentWallet, timestamp, expiryWindow, message: messageFor('bind_agent_wallet', { agent_wallet: agentWallet }, timestamp, expiryWindow) }
}

function checkWalletSignature(wallet: string, message: string, signature: string) {
  let ok = false
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(signature), bs58.decode(wallet))
  } catch {
    ok = false
  }
  if (!ok) throw new Error('That signature isn’t from the wallet you signed in with.')
}

function checkWindow(timestamp: number, expiryWindow: number) {
  if (!Number.isFinite(timestamp) || !Number.isFinite(expiryWindow) || expiryWindow <= 0 || expiryWindow > 120_000) throw new Error('Something was missing from the request. Try again.')
  if (Date.now() > timestamp + expiryWindow || timestamp > Date.now() + 10_000) throw new Error('That request expired before it went through. Try again, and approve in your wallet within 30 seconds.')
}

/**
 * Checks your declaration (in this call, or on record) and the wallet's signature here, then sends it to
 * Pacifica, approving the trading key for the account.
 */
export async function completeBind(wallet: string, signature: string, timestamp: number, expiryWindow: number, o: { declared?: boolean } = {}) {
  const r = accountRow(wallet)
  if (!r?.agent_sealed) throw new Error('Start again: there’s no trading key to approve yet.')
  needDeclared(wallet, o.declared)
  checkWindow(timestamp, expiryWindow)
  checkWalletSignature(wallet, messageFor('bind_agent_wallet', { agent_wallet: r.agent_wallet }, timestamp, expiryWindow), signature)
  try {
    await bindAgent({ account: wallet, agentWallet: r.agent_wallet, signature, timestamp, expiryWindow })
  } catch (e) {
    throw new Error(`The trading key wasn’t approved: ${pacReason(e)}.`)
  }
  const t = now()
  db().prepare('UPDATE live_accounts SET bound_at = ?, taken_back_at = NULL, updated_at = ? WHERE wallet = ?').run(t, t, wallet)
  db().prepare('INSERT INTO live_key_log (wallet, agent_wallet, action, at) VALUES (?, ?, ?, ?)').run(wallet, r.agent_wallet, 'approved', t)
  event(wallet, 'live_bound', 'You approved trading. Your agent only places orders.')
  forgetReads(wallet)
}

/**
 * Takes the key back: deletes our only copy of the trading key and its approval time, and turns your
 * agent off. Pacifica documents no way to revoke a key, so this is what it means: nothing here can sign for
 * your account until you approve a new key. Positions stay open, with their stops on Pacifica.
 */
export function takeKeyBack(wallet: string): { took: boolean } {
  const r = accountRow(wallet)
  if (!r?.agent_sealed) return { took: false }
  const t = now()
  const d = db()
  // Overwrite the deleted bytes instead of leaving them in free pages, then fold the log into the file.
  d.pragma('secure_delete = ON')
  d.transaction(() => {
    d.prepare("UPDATE live_accounts SET agent_sealed = '', bound_at = NULL, status = 'off', taken_back_at = ?, updated_at = ? WHERE wallet = ?").run(t, t, wallet)
    d.prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
    d.prepare('INSERT INTO live_key_log (wallet, agent_wallet, action, at) VALUES (?, ?, ?, ?)').run(wallet, r.agent_wallet, 'taken-back', t)
  })()
  try {
    d.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    // Busy: the next checkpoint folds it in.
  }
  event(wallet, 'live_key_back', 'You took your agent’s key back.')
  forgetReads(wallet)
  return { took: true }
}

// ---- the agent's mode: off, on its own, or asking you before each trade ----

/**
 * Unlock, take it back, or have it ask you before each trade. Unlocking waits for your agent to say it's ready
 * (lib/agent/readiness.ts): its strategy learned from you, its practice and past prices holding up. Once
 * unlocked, moving between on its own and asking first is yours to choose; taking it back is always open.
 */
export function setAgentMode(wallet: string, mode: AgentMode) {
  if (mode !== 'off' && mode !== 'ask' && mode !== 'auto') throw new Error('Pick off, on its own, or ask me first.')
  const r = accountRow(wallet)
  const cur = unlocked(r) ? modeOf(r?.status) : 'off'
  if (mode !== 'off') {
    if (isGuest(wallet)) throw new Error('Connect your Solana wallet first.')
    if (!isBound(r)) throw new Error('Approve trading first: one signature in your wallet.')
    if (cur === 'off') {
      const ready = readinessFor(wallet)
      if (!ready.ready) throw new Error(ready.next ?? 'Your agent isn’t ready yet.')
    }
  }
  if (!r || (cur === mode && modeOf(r.status) === mode)) return
  const t = now()
  db().prepare('UPDATE live_accounts SET status = ?, unlocked_at = ?, updated_at = ? WHERE wallet = ?').run(mode, mode === 'off' ? null : cur === 'off' ? t : (r.unlocked_at ?? t), t, wallet)
  // A proposal belongs to the mode that made it.
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
  event(
    wallet,
    'live_mode',
    mode === 'off'
      ? 'You took your agent back. It keeps practising and learning, with no money.'
      : mode === 'ask'
        ? cur === 'off'
          ? 'You unlocked your agent. It asks you before each real trade.'
          : 'Your agent asks you before each real trade.'
        : `${cur === 'off' ? 'You unlocked your agent. It trades' : 'Your agent trades'} real USDC on its own: up to ${sizeWords(earnedFor(wallet))}, ${REAL_LIMITS.maxLeverage}× at most, a stop on every order, and inside your limits.`,
  )
}

/** Unlocked: you let it trade while it was ready, and haven't taken it back. */
const unlocked = (r: AccountRow | undefined | null) => Boolean(r?.unlocked_at)

/** The stored mode, read fresh. */
const statusOf = (wallet: string) => (db().prepare('SELECT status FROM live_accounts WHERE wallet = ?').get(wallet) as { status: string } | undefined)?.status ?? null

/**
 * The mode your agent may act in now: the one you chose, once you unlocked it, and only while it has a strategy.
 * A mode stored without an unlock (an older row) acts as off.
 */
function allowedMode(wallet: string, mode: AgentMode): AgentMode {
  if (mode === 'off') return 'off'
  if (!unlocked(accountRow(wallet))) return 'off'
  return agentOf(wallet)?.learned?.strategy ? mode : 'off'
}

// ---- Nacvik's fee: your wallet approves the builder code once, for exactly the rate shown ----

/** The exact message your wallet signs to approve Nacvik's fee, and the fee in words. */
export function prepareBuilder(wallet: string): { account: string; timestamp: number; expiryWindow: number; message: string; fee: number; words: string } {
  if (!BUILDER) throw new Error('Nacvik charges no fee of its own right now, so there’s nothing to approve.')
  ensure()
  if (!accountRow(wallet)) throw new Error('Approve trading first, then Nacvik’s fee.')
  const timestamp = Date.now()
  const expiryWindow = PACIFICA_EXPIRY_MS * 6
  return { account: wallet, timestamp, expiryWindow, message: messageFor('approve_builder_code', approveData(BUILDER), timestamp, expiryWindow), fee: BUILDER.fee, words: feeWords(BUILDER.fee) }
}

/** Checks the wallet's signature here, then sends the approval to Pacifica and keeps it on the account. */
export async function completeBuilder(wallet: string, signature: string, timestamp: number, expiryWindow: number) {
  if (!BUILDER) throw new Error('Nacvik charges no fee of its own right now, so there’s nothing to approve.')
  ensure()
  if (!accountRow(wallet)) throw new Error('Approve trading first, then Nacvik’s fee.')
  checkWindow(timestamp, expiryWindow)
  checkWalletSignature(wallet, messageFor('approve_builder_code', approveData(BUILDER), timestamp, expiryWindow), signature)
  try {
    await approveBuilderCode({ account: wallet, signature, timestamp, expiryWindow, builderCode: BUILDER.code, maxFeeRate: BUILDER.rate })
  } catch (e) {
    throw new Error(`Nacvik’s fee wasn’t approved: ${pacReason(e)}. You can still trade; it asks again later.`)
  }
  const t = now()
  db().prepare('UPDATE live_accounts SET builder_ok = ?, builder_at = ?, updated_at = ? WHERE wallet = ?').run(approvalKey(BUILDER), t, t, wallet)
  event(wallet, 'live_builder', `You approved Nacvik’s fee: ${feeWords(BUILDER.fee)} of each order’s size, added to the exchange’s fee.`)
  forgetReads(wallet)
}

// ---- today: the day stops (yours for the account, your agent's −$10) ----

/** Deposits, withdrawals and transfers, from Pacifica's own balance history. */
async function flowsOf(wallet: string, maxAgeMs: number): Promise<PacBalanceEvent[]> {
  return (await cached(`bal:${wallet}`, maxAgeMs, () => pacBalanceHistory(wallet, 30))).filter(h => FLOW_EVENTS.has(h.event))
}

/**
 * How old today's history reads may be on a first look. Pacifica adds an equity point every 15 minutes, so a point
 * read a few minutes ago draws the same day; the account's equity itself is always read fresh. These two history
 * reads are Pacifica's costliest, and a screen asks for today every few seconds: read every time, they spent the
 * credits a chart needs. Before any day stop holds, todayOf reads everything again with nothing kept (FRESH).
 */
type ReadAges = { points: number; flows: number }
const FIRST_LOOK: ReadAges = { points: 5 * 60_000, flows: 60_000 }
const FRESH: ReadAges = { points: 0, flows: 0 }

/**
 * Today's PnL from Pacifica's own numbers. With its equity history: its own arithmetic (pnlToday). Without it
 * (a new account has no points for its first minutes): the equity against the day's first reading, less what
 * Pacifica credited after that reading. Null when Pacifica's balance history didn't answer: no stop is decided
 * on a guess.
 */
async function pacificaPnl(wallet: string, equity: number, day: number, ages: ReadAges, start: { equity: number; ms: number } | null): Promise<number | null> {
  const dayStartMs = day * 86_400_000
  const [points, flows] = await Promise.all([cached(`eq:${wallet}:${day}`, ages.points, () => pacEquityHistory(wallet, dayStartMs - 2 * 3_600_000)).catch(() => []), flowsOf(wallet, ages.flows)])
  return pnlToday({ equityNow: equity, points, flows, dayStartMs }) ?? (start ? equity - start.equity - flowsAfter(start.ms, flows) : null)
}

/**
 * Today on the account: `pnl` since 00:00 UTC; `stopped` when your agent opens nothing more today (its −$10,
 * or your day stop); `mineStopped` when the account opens nothing more today, yours included (your day stop,
 * a share of the day's starting equity); and both stops in dollars.
 */
export type Today = { pnl: number | null; stopped: boolean; mineStopped: boolean; stops: { you: number | null; agent: number }; mine: MyLimits; size: Earned }

/**
 * Today's profit or loss on Pacifica (00:00 UTC on), and whether either day stop has been hit. A stop is
 * confirmed by reading everything again together before it holds for the day, so a deposit caught between
 * two reads never stops trading.
 */
async function todayOf(wallet: string, r: AccountRow | undefined, equity: number | null): Promise<Today> {
  const day = utcDay(now())
  const mine = myLimitsNow(r?.mine ?? null, day)
  const read = equity != null && Number.isFinite(equity)
  const startOf = (x: AccountRow | undefined) => (x?.day === day && x.day_start_equity != null && x.day_start_equity >= MIN_DAY_START && x.day_start_ms != null ? { equity: x.day_start_equity, ms: x.day_start_ms } : null)
  // The day starts at its first reading of at least $1, and remembers when: whatever Pacifica credited before
  // then is inside it, so a first deposit opens the day instead of counting as a loss.
  if (r && !startOf(r) && read && equity >= MIN_DAY_START) {
    const ms = now() * 1000
    db().prepare('UPDATE live_accounts SET day = ?, day_start_equity = ?, day_start_ms = ? WHERE wallet = ?').run(day, equity, ms, wallet)
    Object.assign(r, { day, day_start_equity: equity, day_start_ms: ms })
  }
  const start = startOf(r)
  // The day stop is a share of the money the day had to trade: its first reading, plus what came in or went
  // out on Pacifica since.
  const flows = read && start ? await flowsOf(wallet, FIRST_LOOK.flows).catch(() => null) : null
  // Your agent's size and its own day stop, earned on its real record.
  const size = earnedFor(wallet)
  const stops = dayStops(start ? start.equity + (flows ? flowsAfter(start.ms, flows) : 0) : read ? equity : null, mine, size.dayStopUsd)
  const was = { agent: r?.stopped_day === day, you: r?.mine_stopped_day === day }
  const held = (pnl: number | null): Today => ({ pnl, stopped: was.agent || was.you, mineStopped: was.you, stops, mine, size })
  if (!read) return held(null)
  const pnl = await pacificaPnl(wallet, equity, day, FIRST_LOOK, start).catch(() => null)
  const crosses = (x: number, s = stops) => ({ agent: !was.agent && stoppedToday(x, s.agent), you: !was.you && s.you != null && stoppedToday(x, s.you) })
  if (pnl == null) return held(null)
  const first = crosses(pnl)
  if (!first.agent && !first.you) return held(pnl)

  await sleep(1_000)
  forgetReads(wallet)
  const again = await pacAccount(wallet).catch(() => null)
  const eq = again ? Number(again.account_equity) : NaN
  const sure = Number.isFinite(eq) ? await pacificaPnl(wallet, eq, day, FRESH, start).catch(() => null) : null
  // Couldn't read it again: no new orders this time from whoever crossed, but the day isn't stopped on one read.
  if (sure == null) return { pnl, stopped: true, mineStopped: was.you || first.you, stops, mine, size }
  // The stops themselves on that same fresh history (already read, so no new request): money that came in or went
  // out in the last minute counts before a day stops.
  const fresh = start ? await flowsOf(wallet, 5_000).catch(() => null) : null
  const sureStops = start && fresh ? dayStops(start.equity + flowsAfter(start.ms, fresh), mine, size.dayStopUsd) : stops
  const now2 = crosses(sure, sureStops)
  if (r && now2.you) {
    db().prepare('UPDATE live_accounts SET mine_stopped_day = ? WHERE wallet = ?').run(day, wallet)
    r.mine_stopped_day = day
    const text = `Trading stopped for today: the account is down ${usd(-sure)}, past your day stop of −${usd(sureStops.you ?? 0)} (${+(mine.dailyPct * 100).toFixed(1)}% of the account). It opens again at 00:00 UTC.`
    const id = event(wallet, 'live_stopped', text)
    step(wallet, 'real', 'manage', text, { key: `e:${id}` })
    notify(wallet, stopNotice({ day, lossUsd: -sure, limitUsd: sureStops.you ?? 0 }))
  }
  if (r && now2.agent) {
    db().prepare('UPDATE live_accounts SET stopped_day = ? WHERE wallet = ?').run(day, wallet)
    r.stopped_day = day
    if (!now2.you) {
      const text = `Your agent stopped for today: the account is down ${usd(-sure)}, past its −${usd(sureStops.agent)} day stop. It trades again at 00:00 UTC.`
      const id = event(wallet, 'live_stopped', text)
      step(wallet, 'real', 'manage', text, { key: `e:${id}` })
    }
  }
  const you = was.you || now2.you
  return { pnl: sure, stopped: was.agent || now2.agent || you, mineStopped: you, stops: sureStops, mine, size }
}

// ---- orders: yours, your agent's, and closing ----

const BECAUSE_TEXT: Record<Because, string> = { trend: 'With the trend.', level: 'At a level.', dip: 'On a dip.', pump: 'On a pump.', 'after-loss': 'After a loss.', hunch: 'On a hunch.' }

function logOf(log: unknown): { text: string | null; because: string | null } {
  if (log == null) return { text: null, because: null }
  let text: string | null = null
  try {
    text = JSON.stringify(log).slice(0, 4_000)
  } catch {
    text = null
  }
  const because = cleanDraft(log as Parameters<typeof cleanDraft>[0])?.because ?? null
  return { text, because: because ? BECAUSE_TEXT[because] : null }
}

async function marketAndMark(symbol: string): Promise<{ spec: PacMarket; mark: number }> {
  const [markets, prices] = await Promise.all([pacMarkets(), pacPrices(2_000)]).catch(() => {
    throw new Error('The exchange didn’t answer. Try again in a moment.')
  })
  const spec = markets.find(m => m.symbol === symbol)
  if (!spec) throw new Error(`${symbol} isn’t a market here.`)
  const mark = prices.get(symbol)?.mark
  if (!mark || !(mark > 0)) throw new Error(`No live price for ${symbol} right now. Try again in a moment.`)
  return { spec, mark }
}

/**
 * Why a new order on this market must wait, or null. An order is on its way; for a new position, one went out
 * so recently that Pacifica may not show it yet, or one timed out in the last two minutes and may still fill
 * (so a second tap can't double it). A close never waits for those.
 */
function inFlight(wallet: string, symbol: string, opening: boolean): string | null {
  const t = now()
  const r = db()
    .prepare("SELECT state FROM live_orders WHERE wallet = ? AND symbol = ? AND ((state = 'sending' AND at > ?) OR (? AND state = 'sent' AND at > ?) OR (? AND state = 'unknown' AND at > ?)) ORDER BY id DESC LIMIT 1")
    .get(wallet, symbol, t - 30, opening ? 1 : 0, t - 8, opening ? 1 : 0, t - 120) as { state: string } | undefined
  if (!r) return null
  return r.state === 'unknown' ? `Your last ${symbol} order may still be going through. Check your positions; you can try again in two minutes.` : `An order on ${symbol} is already on its way.`
}

/** Checks and records in one step (across the web app and the engine), so two taps never send two orders. */
function claim(wallet: string, symbol: string, opening: boolean, insert: () => number): number {
  return db()
    .transaction(() => {
      const wait = inFlight(wallet, symbol, opening)
      if (wait) throw new Error(wait)
      return insert()
    })
    .immediate()
}

/** The key, opened just for this signature and wiped after. Re-read so a key taken back a moment ago can't sign. */
function withSigner<T>(wallet: string, agentWallet: string, fn: (s: Signer) => Promise<T>): Promise<T> {
  const r = accountRow(wallet)
  if (!isBound(r) || r.agent_wallet !== agentWallet) return Promise.reject(new Error('Your trading key was taken back, so nothing was sent.'))
  const secretKey = open(r.agent_sealed)
  return fn({ account: wallet, agentWallet, secretKey }).finally(() => secretKey.fill(0))
}

async function fillOf(wallet: string, symbol: string): Promise<number | null> {
  // Pacifica fills market orders after about 200 ms; the position's entry is the fill.
  for (let i = 0; i < 6; i++) {
    await sleep(i === 0 ? 400 : 500)
    const p = (await pacPositions(wallet).catch(() => [] as PacPosition[])).find(x => x.symbol === symbol)
    if (p && Number(p.entry_price) > 0) return Number(p.entry_price)
  }
  return null
}

/**
 * Pacifica shows no stop loss for the position just opened on this market: two reads of its open orders,
 * 1.5 seconds apart. A read that fails proves nothing.
 */
async function stopMissing(wallet: string, symbol: string, openSide: 'bid' | 'ask'): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    if (i) await sleep(1_500)
    const orders = await pacOpenOrders(wallet).catch(() => null)
    if (!orders) return false
    if (hasStop(orders, symbol, openSide)) return false
  }
  return true
}

/** A stop loss on the closing side of this market's position, among the account's open orders. */
export function hasStop(orders: PacOrder[], symbol: string, openSide: 'bid' | 'ask'): boolean {
  return orders.some(x => x.symbol === symbol && x.reduce_only && x.side !== openSide && x.stop_price != null && (x.order_type.startsWith('stop_loss') || x.order_type === 'stop_market'))
}

/** Who opened a position from Nacvik: one of our orders on its market went out within two minutes of it. */
function holderOf(wallet: string, p: PacPosition): 'you' | 'agent' | null {
  const openedAt = p.created_at ? Math.floor(p.created_at / 1000) : null
  if (openedAt == null) return null
  const row = db().prepare('SELECT who FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 0 AND order_id IS NOT NULL AND ABS(at - ?) <= 120 ORDER BY id DESC LIMIT 1').get(wallet, p.symbol, openedAt) as { who: 'you' | 'agent' } | undefined
  return row?.who ?? null
}

export type RealAsk = OrderAsk & { symbol: string; why?: string | null; by?: 'claude' | 'rules' | null; log?: unknown; proposal?: { id: number; worstUsd: number } }

/**
 * The one checked way to a real order, for you and for your agent. Checks Pacifica's price against
 * CoinGecko's (./pricecheck.ts), sets the leverage with the trading key, then sends the market order with
 * its stop loss and take profit attached, and records it with who placed it.
 */
export async function placeOrder(wallet: string, who: 'you' | 'agent', ask: RealAsk, opts: { waitFill?: boolean } = {}): Promise<{ orderId: number | null; fill: number | null; row: number; check: PriceCheck }> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to trade.')
  const r = accountRow(wallet)
  if (!isBound(r)) throw new Error('Approve trading first: one signature in your wallet.')
  if (!isSymbol(ask.symbol)) throw new Error('Pick a market.')
  const symbol = ask.symbol
  const wait = inFlight(wallet, symbol, true)
  if (wait) throw new Error(wait)

  // Your agent's order reads the positions from the API, never the stream's last snapshot: a quiet stream must not
  // let it add to a position it already holds.
  const positionsNow =
    who === 'agent'
      ? pacPositions(wallet, { strict: true }).catch(() => {
          throw new Error('The positions couldn’t be read just now, so nothing was sent. It looks again in a minute.')
        })
      : pacPositions(wallet)
  const [{ spec, mark }, account, positions, orders] = await Promise.all([marketAndMark(symbol), pacAccount(wallet), positionsNow, pacOpenOrders(wallet)])
  if (!account) throw new Error('Add USDC to your account first.')
  const equity = Number(account.account_equity)
  const today = await todayOf(wallet, r, equity)
  // No reading of today, no order from your agent: its day stop can't be checked without it.
  if (who === 'agent' && today.pnl == null) throw new Error('Today’s result couldn’t be read, so the day stop can’t be checked. Nothing was sent; it looks again in a minute.')
  if (today.mineStopped) throw new Error(`Trading has stopped for today: the account reached your day stop${today.stops.you != null ? ` of −${usd(today.stops.you)}` : ''}. It opens again at 00:00 UTC.`)
  if (who === 'agent' && today.stopped) throw new Error(`Your agent has stopped for today at −$${today.stops.agent}. It trades again at 00:00 UTC.`)
  // One account, one position per market: whoever holds a market keeps it until it closes.
  const holding = positions.find(p => p.symbol === symbol)
  if (holding) {
    const its = holderOf(wallet, holding) === 'agent'
    throw new Error(
      who === 'agent'
        ? `You hold ${symbol}, so your agent leaves it alone.`
        : its
          ? `Your agent holds ${symbol} right now. Close its trade first, or wait for its stop or take profit.`
          : `Your ${symbol} position is already open. Close it first.`,
    )
  }

  // Stops and take profits are their own orders on Pacifica. One left on this market by a position that's gone
  // would act on the new one (an old take profit closing it early), so they're cancelled before it opens.
  const leftover = orders.filter(x => x.symbol === symbol && x.reduce_only && x.stop_price != null)

  // Pacifica's taker fee, and Nacvik's when this account approved it: every worst case counts both.
  const builder = builderOf(wallet, r)
  const fee = feeWith(Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builder)
  const cap = who === 'you' ? myCap(equity, today.mine) : agentCap(equity, today.mine, today.size.perTradeUsd)
  const o = buildOrder(spec, mark, ask, fee, cap)
  if (ask.proposal && o.worstUsd > ask.proposal.worstUsd * 1.25 + 0.05) {
    throw new Error('The price moved since your agent asked, so this trade could now lose more than it said. Skip this one; it asks again if the setup comes back.')
  }
  // No trade takes the day past its stop: today so far, what the open positions could still lose at their
  // stops, and this trade's worst case, together. Yours for your orders; your agent's (its own, or yours) for its.
  const stopUsd = who === 'agent' ? today.stops.agent : today.stops.you
  if (stopUsd != null) {
    const prices = await pacPrices(2_000).catch(() => null)
    const open = openRisk(positions, orders, x => prices?.get(x)?.mark, fee)
    const end = pastDayStop({ pnl: today.pnl, open, worstUsd: o.worstUsd, stopUsd })
    if (end != null) throw new Error(dayStopWords(end, stopUsd, open, who === 'you' ? 'you' : ask.proposal ? 'its' : 'agent'))
  }
  const free = Number(account.available_to_spend)
  if (!(free >= o.notional / o.leverage + o.notional * fee)) throw new Error(`Not enough free USDC: ${usd(Number.isFinite(free) ? free : 0)} free.`)

  const log = who === 'you' ? logOf(ask.log) : { text: null, because: null }
  const why = (who === 'agent' ? ask.why : log.because ?? (typeof ask.why === 'string' ? ask.why : null))?.slice(0, 300) ?? null
  const insert = (state: 'sending' | 'failed', error: string | null) =>
    Number(
      db()
        .prepare('INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, by, log, proposal_id, state, error, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(wallet, who, symbol, o.side, o.amount, o.notional, o.leverage, o.stop, o.target, why, who === 'agent' ? (ask.by ?? null) : null, log.text, ask.proposal?.id ?? null, state, error, now()).lastInsertRowid,
    )
  // The second price: refused orders are kept with their reason, and your agent waits 15 minutes on that market.
  const check = await checkPrice(symbol, mark)
  if (!passes(check, who)) {
    const reason = refusal(check)
    logCheck(wallet, who, check, o.side, insert('failed', reason))
    throw new Error(reason)
  }
  const row = claim(wallet, symbol, true, () => {
    // Your agent on its own: its mode and its earned steps are read again in the same write as the order row,
    // so switching it to ask or off a moment ago stops an order its last look was about to send.
    if (who === 'agent' && !ask.proposal && allowedMode(wallet, modeOf(statusOf(wallet))) !== 'auto') throw new Error('Your agent isn’t set to trade on its own now, so nothing was sent.')
    return insert('sending', null)
  })
  logCheck(wallet, who, check, o.side, row)
  const failed = (error: string, state: 'failed' | 'unknown' = 'failed') => {
    db().prepare('UPDATE live_orders SET state = ?, error = ? WHERE id = ?').run(state, error.slice(0, 300), row)
    return new Error(error)
  }

  let orderId: number | null = null
  try {
    orderId = await withSigner(wallet, r.agent_wallet, async s => {
      for (const x of leftover) {
        try {
          await cancelStopOrder(s, symbol, x.order_id)
        } catch (e) {
          throw failed(`An old ${x.order_type.startsWith('take_profit') ? 'take profit' : 'stop'} on ${symbol} is still open and didn’t cancel: ${pacReason(e)}. Try again in a moment. If it’s still there, cancel it on pacifica.fi with this wallet.`)
        }
      }
      try {
        await updateLeverage(s, symbol, o.leverage)
      } catch (e) {
        throw failed(`Couldn’t set ${o.leverage}× on ${symbol}: ${pacReason(e)}.`)
      }
      const send = (code: string | null) => marketOrder(s, { symbol, side: o.pacSide, amount: o.amount, slippagePct: OPEN_SLIPPAGE, stopLoss: o.stop, takeProfit: o.target, builderCode: code })
      try {
        let res: { order_id: number } | null
        try {
          res = await send(builder?.code ?? null)
        } catch (e) {
          // Refused because of Nacvik's code (approved below its rate, or revoked elsewhere): nothing was placed,
          // so it goes once more without the code, and the approval is asked for again.
          if (!builder || !(e instanceof PacificaError) || !builderRefused(e.status, e.reason)) throw e
          res = await send(null)
          forgetBuilder(wallet)
        }
        return res?.order_id ?? null
      } catch (e) {
        // No answer isn't a no: Pacifica may still fill it, so the market waits two minutes (inFlight).
        throw timedOut(e) ? failed('The exchange didn’t answer in time, so the order may or may not have gone through. Check your positions before trying again.', 'unknown') : failed(`The order didn’t go through: ${pacReason(e)}.`)
      }
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'The order didn’t go through.'
    db().prepare("UPDATE live_orders SET state = 'failed', error = COALESCE(error, ?) WHERE id = ? AND state = 'sending'").run(msg.slice(0, 300), row)
    throw e instanceof Error ? e : new Error(msg)
  }
  db().prepare("UPDATE live_orders SET state = 'sent', order_id = ? WHERE id = ?").run(orderId, row)
  const words = `${sideWord(o.side)} ${symbol} with real USDC: ${usd(o.marginUsd)} at ${o.leverage}×, stop $${o.stop}${o.target ? `, take profit $${o.target}` : ''}${orderId ? `. Order ${orderId}.` : '.'}`
  event(wallet, who === 'you' ? 'live_order_you' : 'live_order', who === 'you' ? `You went ${words}` : `Your agent went ${words}`)
  if (who === 'agent') step(wallet, 'real', 'place', realPlaceText({ symbol, side: o.side, notional: o.notional, leverage: o.leverage, stop: o.stop, why }), { key: `o:${row}`, ref: { orderId: row, symbol, ...(ask.proposal ? { proposalId: ask.proposal.id } : {}) }, by: ask.by ?? null })

  forgetReads(wallet)
  const fill = opts.waitFill ? await fillOf(wallet, symbol) : null
  if (fill != null) db().prepare('UPDATE live_orders SET fill = ? WHERE id = ?').run(fill, row)
  // Every trade your agent makes has a stop. If Pacifica shows none once it's filled, it closes the trade at
  // once rather than hold it without one; you hear about it either way.
  if (who === 'agent' && fill != null && (await stopMissing(wallet, symbol, o.pacSide))) {
    let closed = false
    try {
      await closePosition(wallet, symbol, 'agent')
      closed = true
    } catch {
      // Told below: the trade is still open, with no stop.
    }
    const text = closed
      ? `My ${symbol} ${o.side} had no stop after it filled, so I closed it at once. Every trade I make has a stop.`
      : `My ${symbol} ${o.side} has no stop, and my close didn’t go through. Close it on your desk now.`
    const id = event(wallet, 'live_close', text)
    step(wallet, 'real', 'close', text, { key: `e:${id}`, ref: { orderId: row, symbol } })
    notify(wallet, { kind: 'close', key: `nostop:${row}`, title: closed ? `Your agent closed its ${symbol} trade` : `Your agent’s ${symbol} trade has no stop`, body: text, url: '/' })
    return { orderId, fill, row, check }
  }
  // Your agent traded on its own: you hear about it. One you placed from its proposal, you already know.
  if (who === 'agent' && !ask.proposal) notify(wallet, fillNotice({ account: 'real', id: row, symbol, side: o.side, marginUsd: o.marginUsd, leverage: o.leverage, fill, stop: Number(o.stop) }))
  return { orderId, fill, row, check }
}

/** Every price check is a line in the log; your agent's refusal is its place step for that order. */
function logCheck(wallet: string, who: 'you' | 'agent', c: PriceCheck, side: string, row: number) {
  const { text, skipped } = checkStep(c, who, side)
  const mine = who === 'agent' && !passes(c, who)
  step(wallet, 'real', mine ? 'place' : 'read', text, { key: mine ? `o:${row}` : `pc:${row}`, skipped, ref: { orderId: row, symbol: c.symbol } })
}

/** Closes a whole position with a reduce-only market order. Always allowed while a key exists: no limits on closing. */
export async function closePosition(wallet: string, symbolIn: string, by: 'you' | 'agent' = 'you'): Promise<{ orderId: number | null }> {
  const symbol = typeof symbolIn === 'string' ? symbolIn.replace(/^pac-/, '') : ''
  if (!isSymbol(symbol)) throw new Error('Pick a position to close.')
  const r = accountRow(wallet)
  if (!isBound(r)) throw new Error('Approve trading again to close it here. Its stop is still in place.')
  const wait = inFlight(wallet, symbol, false)
  if (wait) throw new Error(wait)
  const [positions, prices, leverages] = await Promise.all([pacPositions(wallet), pacPrices(3_000).catch(() => new Map()), pacLeverages(wallet).catch(() => new Map())])
  const p = positions.find(x => x.symbol === symbol)
  if (!p) throw new Error(`There’s no open ${symbol} position.`)
  const side = p.side === 'bid' ? 'long' : 'short'
  const mark = (prices.get(symbol) as { mark?: number } | undefined)?.mark ?? Number(p.entry_price)
  const leverage = (leverages.get(symbol) as { leverage?: number } | undefined)?.leverage ?? 0
  const row = claim(wallet, symbol, false, () =>
    Number(
      db()
        .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, why, reduce_only, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'sending', ?)")
        .run(wallet, by, symbol, side, p.amount, Number(p.amount) * mark, leverage, by === 'agent' ? 'Closed at once: it had no stop.' : 'Closed the whole position.', now()).lastInsertRowid,
    ),
  )
  let orderId: number | null = null
  try {
    const builder = builderOf(wallet, r)
    orderId = await withSigner(wallet, r.agent_wallet, async s => {
      const send = (code: string | null) => marketOrder(s, { symbol, side: p.side === 'bid' ? 'ask' : 'bid', amount: p.amount, slippagePct: CLOSE_SLIPPAGE, reduceOnly: true, builderCode: code })
      let res: { order_id: number } | null
      try {
        res = await send(builder?.code ?? null)
      } catch (e) {
        if (!builder || !(e instanceof PacificaError) || !builderRefused(e.status, e.reason)) throw e
        res = await send(null)
        forgetBuilder(wallet)
      }
      return res?.order_id ?? null
    })
  } catch (e) {
    const msg =
      e instanceof PacificaError
        ? `It didn’t close: ${pacReason(e)}.`
        : e instanceof Error && /taken back/.test(e.message)
          ? e.message
          : 'The exchange didn’t answer in time, so it may or may not be closed. Check your positions before trying again.'
    db().prepare("UPDATE live_orders SET state = 'failed', error = ? WHERE id = ?").run(msg.slice(0, 300), row)
    throw new Error(msg)
  }
  db().prepare("UPDATE live_orders SET state = 'sent', order_id = ? WHERE id = ?").run(orderId, row)
  if (by === 'you') event(wallet, 'live_close', `You closed your ${symbol} ${side}${orderId ? `. Order ${orderId}.` : '.'}`)
  forgetReads(wallet)
  return { orderId }
}

// ---- proposals: your agent asks first ----

/** Place it or Skip this one. Placing goes through the same checked order path, as your agent's order. */
export async function answerProposal(wallet: string, id: number, answer: 'place' | 'skip'): Promise<{ orderId: number | null; fill: number | null; row: number } | null> {
  ensure()
  const p = db().prepare('SELECT * FROM live_proposals WHERE id = ? AND wallet = ?').get(id, wallet) as ProposalRow | undefined
  if (!p) throw new Error('That proposal isn’t here anymore.')
  const t = now()
  if (p.status === 'pending' && p.expires_at <= t) {
    db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ?").run(id)
    throw new Error('That proposal expired. Your agent asks again if the setup comes back.')
  }
  if (p.status !== 'pending') throw new Error(p.status === 'placed' || p.status === 'placing' ? 'You already placed this one.' : p.status === 'skipped' ? 'You skipped this one.' : 'That proposal expired. Your agent asks again if the setup comes back.')
  if (answer === 'skip') {
    db().prepare("UPDATE live_proposals SET status = 'skipped', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id)
    event(wallet, 'live_skip', `You skipped your agent’s ${p.side} on ${p.symbol}. It won’t ask about ${p.symbol} again for an hour.`, { proposal: id, symbol: p.symbol, side: p.side })
    step(wallet, 'real', 'propose', `You skipped my ${p.symbol} ${p.side}.`, { key: `lp-skip:${id}`, at: t, skipped: true, ref: { proposalId: id, symbol: p.symbol } })
    return null
  }
  if (answer !== 'place') throw new Error('Place it or skip this one.')
  // Claim it first, so two taps can't place it twice.
  if (db().prepare("UPDATE live_proposals SET status = 'placing', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id).changes !== 1) throw new Error('You already answered this one.')
  try {
    const res = await placeOrder(wallet, 'agent', { symbol: p.symbol, side: p.side, marginUsd: p.margin_usd, leverage: p.leverage, stopPrice: p.stop, targetPrice: p.target, why: p.why, by: p.by ?? 'rules', proposal: { id: p.id, worstUsd: p.worst_usd } }, { waitFill: true })
    db().prepare("UPDATE live_proposals SET status = 'placed', order_row = ? WHERE id = ?").run(res.row, id)
    return { orderId: res.orderId, fill: res.fill, row: res.row }
  } catch (e) {
    db().prepare("UPDATE live_proposals SET status = CASE WHEN expires_at > ? THEN 'pending' ELSE 'expired' END WHERE id = ? AND status = 'placing'").run(now(), id)
    throw e
  }
}

/** What you skipped, with the market read at the time: a signal for your agent's learning. */
export function skippedProposals(wallet: string, limit = 50): { symbol: string; side: 'long' | 'short'; why: string; read: unknown; at: number }[] {
  ensure()
  const rows = db().prepare("SELECT symbol, side, why, read, answered_at FROM live_proposals WHERE wallet = ? AND status = 'skipped' ORDER BY id DESC LIMIT ?").all(wallet, limit) as { symbol: string; side: 'long' | 'short'; why: string; read: string | null; answered_at: number }[]
  return rows.map(r => {
    let read: unknown = null
    try {
      read = r.read ? JSON.parse(r.read) : null
    } catch {
      read = null
    }
    return { symbol: r.symbol, side: r.side, why: r.why, read, at: r.answered_at }
  })
}

// ---- deposits and withdrawals ----

/**
 * Records a deposit your wallet sent and Solana confirmed. It reads as done once Pacifica's history shows it.
 * Never refused for a missing declaration: the money already moved onchain, so it's only recorded. A
 * declaration that comes with it is kept (the first time only).
 */
export function recordDeposit(wallet: string, tx: string, amount: number, o: { declared?: boolean } = {}) {
  ensure()
  let ok = false
  try {
    ok = typeof tx === 'string' && bs58.decode(tx).length === 64
  } catch {
    ok = false
  }
  if (!ok) throw new Error('That isn’t a Solana transaction signature.')
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) throw new Error('Say how much you deposited.')
  const t = now()
  const res = db().prepare("INSERT OR IGNORE INTO live_activity (wallet, kind, amount, tx, status, at, updated_at) VALUES (?, 'deposit', ?, ?, 'pending', ?, ?)").run(wallet, amount, tx, t, t)
  if (res.changes) event(wallet, 'live_deposit', `You sent ${usd(amount)} USDC from your wallet to your trading account.`)
  if (o.declared === true) recordDeclared(wallet, t)
  forgetReads(wallet)
}

/** The exact withdrawal message for your own wallet to sign. Pacifica sends it to your own wallet; its fee is $1. */
export async function prepareWithdraw(wallet: string, amountIn: number): Promise<{ account: string; amount: string; fee: number; timestamp: number; expiryWindow: number; message: string }> {
  const amount = Math.floor(Number(amountIn) * 100) / 100
  if (!Number.isFinite(amount) || amount <= WITHDRAW_FEE_USD) throw new Error(`Withdrawals have a $${WITHDRAW_FEE_USD} fee, so withdraw more than $${WITHDRAW_FEE_USD}.`)
  const account = await pacAccount(wallet).catch(() => {
    throw new Error('The exchange didn’t answer. Try again in a moment.')
  })
  if (!account) throw new Error('There’s no USDC in your account yet.')
  const free = Number(account.available_to_withdraw)
  if (!(amount <= free + 1e-9)) throw new Error(`You can withdraw up to ${usd(Number.isFinite(free) ? Math.max(0, free) : 0)} right now${Number(account.account_equity) > free + 0.01 ? ': the rest is holding open positions' : ''}.`)
  const timestamp = Date.now()
  const expiryWindow = PACIFICA_EXPIRY_MS * 6
  const text = amount.toFixed(2)
  return { account: wallet, amount: text, fee: WITHDRAW_FEE_USD, timestamp, expiryWindow, message: messageFor('withdraw', { amount: text }, timestamp, expiryWindow) }
}

/** Checks your wallet's signature on the withdrawal, sends it to Pacifica once, and records it. */
export async function withdraw(wallet: string, o: { amount: string; timestamp: number; expiryWindow: number; signature: string }): Promise<{ requested: string; fee: number }> {
  ensure()
  if (typeof o.amount !== 'string' || !/^\d{1,9}(\.\d{1,2})?$/.test(o.amount) || !(Number(o.amount) > WITHDRAW_FEE_USD)) throw new Error('Pick an amount to withdraw.')
  if (typeof o.signature !== 'string' || !o.signature) throw new Error('Approve the withdrawal in your wallet first.')
  checkWindow(Number(o.timestamp), Number(o.expiryWindow))
  checkWalletSignature(wallet, messageFor('withdraw', { amount: o.amount }, Number(o.timestamp), Number(o.expiryWindow)), o.signature)
  // Claim it first, so two taps can't send the same withdrawal twice.
  const t = now()
  let row: number | bigint
  try {
    row = db().prepare("INSERT INTO live_activity (wallet, kind, amount, sig, status, at, updated_at) VALUES (?, 'withdraw', ?, ?, 'pending', ?, ?)").run(wallet, Number(o.amount), o.signature, t, t).lastInsertRowid
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw new Error('That withdrawal was already sent.')
    throw e
  }
  let res: { batch_nonce?: number; fee_amount?: string } | null = null
  try {
    res = await requestWithdrawal({ account: wallet, amount: o.amount, signature: o.signature, timestamp: Number(o.timestamp), expiryWindow: Number(o.expiryWindow) })
  } catch (e) {
    forgetReads(wallet)
    // No answer: it may have gone through, so it stays pending until Pacifica's history shows it.
    if (timedOut(e)) throw new Error('The exchange didn’t answer. Check your activity in a few minutes before you try again.')
    db().prepare('DELETE FROM live_activity WHERE id = ?').run(row)
    const why = pacReason(e)
    throw new Error(`The withdrawal didn’t go through: ${why}.${/two.?factor|2fa/i.test(why) ? ' Your account uses two-factor on pacifica.fi, so withdraw there.' : ''}`)
  }
  db().prepare('UPDATE live_activity SET ref = ?, updated_at = ? WHERE id = ?').run(res?.batch_nonce != null ? String(res.batch_nonce) : null, now(), row)
  forgetReads(wallet)
  const fee = Number(res?.fee_amount ?? WITHDRAW_FEE_USD)
  event(wallet, 'live_withdraw', `You asked to withdraw ${usd(Number(o.amount))} to your wallet. The fee is ${usd(Number.isFinite(fee) ? fee : WITHDRAW_FEE_USD)}.`)
  return { requested: o.amount, fee: Number.isFinite(fee) ? fee : WITHDRAW_FEE_USD }
}

const RPC = process.env.SOLANA_RPC ?? 'https://api.mainnet-beta.solana.com'

/** A deposit's status on Solana: confirmed, failed, or not seen. Read-only. */
async function txStatus(sig: string): Promise<'ok' | 'failed' | 'unknown'> {
  try {
    const r = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignatureStatuses', params: [[sig], { searchTransactionHistory: true }] }),
      signal: AbortSignal.timeout(8_000),
    })
    const s = ((await r.json()) as { result?: { value?: ({ err: unknown; confirmationStatus?: string } | null)[] } }).result?.value?.[0]
    if (!s) return 'unknown'
    if (s.err) return 'failed'
    return s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized' ? 'ok' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Pending deposits and withdrawals, matched against Pacifica's balance history. */
async function reconcile(wallet: string) {
  const pending = db().prepare("SELECT * FROM live_activity WHERE wallet = ? AND status = 'pending' ORDER BY at ASC").all(wallet) as ActivityRow[]
  if (!pending.length || Date.now() - (lastReconcile.get(wallet) ?? 0) < 8_000) return
  lastReconcile.set(wallet, Date.now())
  const history = await cached(`bal:${wallet}`, 5_000, () => pacBalanceHistory(wallet, 30)).catch(() => null)
  // Each history entry matches one deposit or withdrawal at most, across passes too.
  const used = new Set((db().prepare('SELECT kind, matched FROM live_activity WHERE wallet = ? AND matched IS NOT NULL').all(wallet) as { kind: string; matched: string }[]).map(x => `${x.kind}:${x.matched}`))
  const t = now()
  for (const a of pending) {
    const hit = (history ?? [])
      .slice()
      .reverse()
      .find(
        h =>
          !used.has(`${a.kind}:${h.at}`) &&
          (a.kind === 'deposit'
            ? h.event === 'deposit' && Math.abs(h.amount - a.amount) < 0.011 && h.at >= (a.at - 300) * 1000
            : h.event === 'withdraw' && Math.abs(Math.abs(h.amount) - a.amount) <= WITHDRAW_FEE_USD + 0.011 && h.at >= (a.at - 120) * 1000),
      )
    if (hit) {
      used.add(`${a.kind}:${hit.at}`)
      db().prepare("UPDATE live_activity SET status = 'done', matched = ?, updated_at = ? WHERE id = ?").run(`${hit.at}`, t, a.id)
      continue
    }
    // A withdrawal Pacifica never answered and its history never showed, a day on.
    if (a.kind === 'withdraw' && a.ref == null && t - a.at > 86_400) {
      db().prepare("UPDATE live_activity SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run('Your account’s history doesn’t show it.', t, a.id)
      continue
    }
    if (a.kind === 'deposit' && a.tx && t - a.at > 90) {
      const s = await txStatus(a.tx)
      if (s === 'failed') db().prepare("UPDATE live_activity SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run('The transaction failed on Solana.', t, a.id)
      else if (s === 'unknown' && t - a.at > 900) db().prepare("UPDATE live_activity SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run('Solana has no record of it.', t, a.id)
    }
  }
}

// ---- the view every screen reads ----

/** Your agent's earned size for the screens: the numbers, and what earns the next one in words. */
function sizeView(e: Earned | null): RealView['size'] {
  return e ? sizeOut(e) : sizeOut()
}

const emptyView = (state: RealView['state'], wallet: string | null, mine: RealView['mine'] = { now: myLimitsNow(null, 0), next: null }): RealView => ({
  state,
  wallet,
  account: null,
  key: { bound: false, boundAt: null, agentWallet: null },
  declaredAt: null,
  agentMode: 'off',
  limits: { ...REAL_LIMITS },
  size: sizeView(null),
  builder: BUILDER ? { fee: BUILDER.fee, words: feeWords(BUILDER.fee), approved: false } : null,
  mine,
  today: { pnl: 0, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: REAL_LIMITS.dailyLossUsd },
  positions: [],
  orders: [],
  proposals: [],
  activity: [],
})

function orderOut(o: OrderRow, t: number): RealOrder {
  const stale = o.state === 'sending' && t - o.at > 60
  return {
    id: o.id,
    who: o.who === 'you' ? 'you' : 'agent',
    symbol: o.symbol,
    side: o.side === 'short' ? 'short' : 'long',
    notional: o.notional,
    leverage: o.leverage,
    stop: o.stop,
    target: o.target,
    why: o.why,
    orderId: o.order_id,
    error: o.error ?? (stale ? 'No answer was recorded. Check your positions.' : null),
    at: o.at,
    kind: o.reduce_only ? 'close' : 'open',
    ...(o.closed_at != null && o.close_reason && o.close_reason !== 'unfilled' ? { closed: { at: o.closed_at, exit: o.exit, pnl: o.pnl, how: o.close_reason } } : {}),
  }
}

function positionOut(p: PacPosition, mark: number | null, leverage: number | null, orders: PacOrder[] | null, rows: OrderRow[]): RealPosition {
  const side = p.side === 'bid' ? 'long' : 'short'
  const amount = Number(p.amount)
  const entry = Number(p.entry_price)
  const openedAt = p.created_at ? Math.floor(p.created_at / 1000) : null
  // Ours if one of our orders on this market went out within two minutes of the position opening.
  const row = openedAt != null ? rows.find(x => x.symbol === p.symbol && !x.reduce_only && x.order_id != null && Math.abs(x.at - openedAt) <= 120) : undefined
  const lev = leverage ?? row?.leverage ?? null
  const closing = p.side === 'bid' ? 'ask' : 'bid'
  const mine = (orders ?? []).filter(o => o.symbol === p.symbol && o.reduce_only && o.side === closing && o.stop_price != null)
  const stopOrder = mine.find(o => o.order_type.startsWith('stop_loss')) ?? mine.find(o => o.order_type === 'stop_market')
  const targetOrder = mine.find(o => o.order_type.startsWith('take_profit'))
  // Pacifica's open orders are the truth for stops; our record stands in only when they couldn't be read.
  const stop = stopOrder ? Number(stopOrder.stop_price) : orders == null && row?.stop ? Number(row.stop) : null
  const target = targetOrder ? Number(targetOrder.stop_price) : orders == null && row?.target ? Number(row.target) : null
  const liq = p.liquidation_price != null ? Number(p.liquidation_price) : NaN
  return {
    symbol: p.symbol,
    side,
    amount,
    entry,
    mark,
    liquidation: Number.isFinite(liq) && liq > 0 ? liq : null,
    upnl: mark != null ? (mark - entry) * amount * (side === 'long' ? 1 : -1) : null,
    marginUsd: p.isolated && Number(p.margin) > 0 ? Number(p.margin) : lev ? (entry * amount) / lev : null,
    leverage: lev,
    stop,
    target,
    who: row?.who ?? null,
    openedAt,
  }
}

const settled = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

/** Everything real money shows, for whoever is asking: signed out, a guest (an old practice session), or a wallet. */
export async function realView(id: string | null): Promise<RealView> {
  if (!id) return emptyView('signed-out', null)
  if (isGuest(id)) return emptyView('guest', null)
  ensure()
  const wallet = id
  const r = accountRow(wallet)
  const view = emptyView('open', wallet, myLimitsOf(wallet, r))
  const t = now()
  const rows = db().prepare('SELECT * FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 50').all(wallet) as OrderRow[]
  view.key = { bound: isBound(r), boundAt: isBound(r) ? r.bound_at : null, agentWallet: isBound(r) ? r.agent_wallet : null }
  view.declaredAt = r?.declared_at ?? null
  // The mode it acts in: the one you set, once you unlocked it (an older row without an unlock reads as off).
  view.agentMode = r?.unlocked_at ? modeOf(r?.status) : 'off'
  const w = waitingOf(wallet, r?.unlocked_at ?? null)
  view.waiting = w ? { changes: w.changes, kept: w.kept, n: w.n, need: w.need, pnl: w.pnl } : null
  view.orders = rows.map(o => orderOut(o, t))
  // Every wallet's Pacifica account is read: an account opened on Pacifica's own app counts too. While someone
  // looks, the live stream follows it (balance, positions, fills); only open orders and leverage are asked for.
  followAccount(wallet)
  const live = streamAccount(wallet)
  if (live && needsOpened(wallet)) void cached(`opened:${wallet}`, 60_000, () => pacPositions(wallet, { fresh: true })).catch(() => {})
  const [account, positions, orders, leverages, prices] = await Promise.allSettled([
    live?.info ? pacAccount(wallet) : cached(`acct:${wallet}`, 5_000, () => pacAccount(wallet)),
    live ? pacPositions(wallet) : cached(`pos:${wallet}`, 4_000, () => pacPositions(wallet)),
    cached(`ord:${wallet}:${live?.fills ?? 0}`, live ? 10_000 : 4_000, () => pacOpenOrders(wallet)),
    cached(`lev:${wallet}`, 30_000, () => pacLeverages(wallet)),
    pacPrices(3_000),
  ])
  // A read that failed never shows as an empty account or a closed trade: the last good answer stands in,
  // marked stale, so the screen keeps what it had.
  const kept = lastGood.get(wallet)
  const fresh = Date.now() - (kept?.at ?? 0) < 180_000 ? kept : undefined
  let acct = settled(account)
  let pos = settled(positions)
  const ords = settled(orders)
  if (account.status === 'rejected') {
    acct = fresh?.account ?? null
    view.stale = { ...view.stale, account: true }
  }
  if (positions.status === 'rejected') {
    pos = fresh?.positions ?? []
    view.stale = { ...view.stale, positions: true }
  }
  if (account.status === 'fulfilled' && positions.status === 'fulfilled') lastGood.set(wallet, { account: acct, positions: pos ?? [], at: Date.now() })
  if (lastGood.size > 2_000) for (const [k, v] of lastGood) if (Date.now() - v.at > 600_000) lastGood.delete(k)
  if (acct) {
    view.account = { balance: Number(acct.balance), equity: Number(acct.account_equity), available: Number(acct.available_to_spend), withdrawable: Number(acct.available_to_withdraw), ...(Number(acct.taker_fee) > 0 ? { takerFee: Number(acct.taker_fee) } : {}) }
  }
  const markOf = (s: string) => settled(prices)?.get(s)?.mark ?? null
  const levs = settled(leverages)
  view.positions = (pos ?? []).map(p => positionOut(p, markOf(p.symbol), levs?.get(p.symbol)?.leverage ?? null, ords, rows))

  await reconcile(wallet).catch(() => {})
  const today = await todayOf(wallet, r, acct ? Number(acct.account_equity) : null)
  view.today = { pnl: today.pnl != null ? Math.round(today.pnl * 100) / 100 : 0, stopped: today.stopped, mineStopped: today.mineStopped, stopUsd: today.stops.you, agentStopUsd: today.stops.agent }
  view.limits = { ...REAL_LIMITS, perTradeUsd: today.size.perTradeUsd, dailyLossUsd: today.size.dayStopUsd }
  view.builder = BUILDER ? { fee: BUILDER.fee, words: feeWords(BUILDER.fee), approved: Boolean(builderOf(wallet, r ?? null)) } : null
  view.size = sizeView(today.size)

  const proposals = db().prepare("SELECT * FROM live_proposals WHERE wallet = ? AND status = 'pending' AND expires_at > ? ORDER BY id DESC LIMIT 10").all(wallet, t) as ProposalRow[]
  view.proposals = proposals.map(
    (p): RealProposal => ({ id: p.id, symbol: p.symbol, side: p.side, marginUsd: p.margin_usd, leverage: p.leverage, stop: p.stop, target: p.target, worstUsd: p.worst_usd, why: p.why, at: p.at, expiresAt: p.expires_at }),
  )
  const activity = db().prepare('SELECT * FROM live_activity WHERE wallet = ? ORDER BY id DESC LIMIT 30').all(wallet) as ActivityRow[]
  view.activity = activity.map((a): RealActivity => ({ kind: a.kind, amount: a.amount, tx: a.tx, at: a.at, status: a.status }))
  return view
}

// ---- the engine: your agent, once a minute ----

function recentlyAnswered(wallet: string, symbol: string, t: number): boolean {
  // A skip keeps it quiet on that market for an hour; an unanswered one for half an hour.
  return Boolean(
    db()
      .prepare("SELECT 1 FROM live_proposals WHERE wallet = ? AND symbol = ? AND ((status = 'skipped' AND answered_at > ?) OR (status = 'expired' AND expires_at > ?)) LIMIT 1")
      .get(wallet, symbol, t - 3_600, t - 1_800),
  )
}

/** Its last real trade, when it closed at a loss. */
function lastRealLoss(wallet: string): { id: number; symbol: string; pnl: number; closedAt: number } | null {
  const r = db().prepare("SELECT id, symbol, pnl, closed_at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NOT NULL AND pnl IS NOT NULL AND close_reason != 'unfilled' ORDER BY closed_at DESC, id DESC LIMIT 1").get(wallet) as { id: number; symbol: string; pnl: number; closed_at: number } | undefined
  return r && r.pnl < 0 ? { id: r.id, symbol: r.symbol, pnl: r.pnl, closedAt: r.closed_at } : null
}

/** One of its real trades is gone from the positions but its close isn't recorded yet. */
function closingNow(wallet: string, open: string[], t: number): boolean {
  const rows = db().prepare("SELECT symbol FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND state = 'sent' AND closed_at IS NULL AND at > ? AND at < ?").all(wallet, t - 14 * 86_400, t - 20) as { symbol: string }[]
  return rows.some(x => !open.includes(x.symbol))
}

function recentlyFailed(wallet: string, symbol: string, t: number): boolean {
  return Boolean(db().prepare("SELECT 1 FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'agent' AND error IS NOT NULL AND at > ? LIMIT 1").get(wallet, symbol, t - 900))
}

// ---- your agent's real proposals: the card, its meters, and your corrections ----

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * Every limit a real proposal must fit: its earned size a trade, its leverage, what it loses at the stop against your
 * limit a trade, what's left of today's stop, and the stop before liquidation.
 */
export function realMeters(
  o: Pick<BuiltOrder, 'marginUsd' | 'leverage' | 'mark' | 'stop' | 'liquidation' | 'worstUsd'>,
  todayPnl: number | null,
  rules: { size: number | null; leverage: number | null },
  cap: { dayStopUsd: number; riskUsd: number | null; maxLeverage: number; perTradeUsd?: number | null } = { dayStopUsd: REAL_LIMITS.dailyLossUsd, riskUsd: null, maxLeverage: REAL_LIMITS.maxLeverage },
  openUsd = 0,
): Meter[] {
  // How much of today's stop it would use: the day so far, what the open positions could still lose, and this one.
  const today = Math.max(0, -(todayPnl ?? 0) + openUsd + o.worstUsd)
  return [
    { label: 'Per trade', used: cents(o.marginUsd), max: Math.min(cap.perTradeUsd === undefined ? REAL_LIMITS.perTradeUsd : (cap.perTradeUsd ?? Infinity), rules.size ?? Infinity), unit: 'usd' },
    { label: 'Leverage', used: o.leverage, max: Math.min(cap.maxLeverage, rules.leverage ?? Infinity), unit: 'x' },
    ...(cap.riskUsd != null ? [{ label: 'At the stop', used: cents(o.worstUsd), max: cap.riskUsd, unit: 'usd' as const }] : []),
    { label: 'Today', used: cents(today), max: cap.dayStopUsd, unit: 'usd' },
    { label: 'Stop vs liquidation', used: cents((Math.abs(o.mark - Number(o.stop)) / o.mark) * 100), max: cents((Math.abs(o.mark - o.liquidation) / o.mark) * 100), unit: 'pct' },
  ]
}

const bestOf = (o: Pick<BuiltOrder, 'notional' | 'mark' | 'target'>, fee: number) =>
  o.target == null ? null : Math.floor((o.notional * (Math.abs(Number(o.target) - o.mark) / o.mark) - o.notional * fee * 2) * 100) / 100

const parseJson = <T>(s: string | null): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null
  } catch {
    return null
  }
}

/** A real proposal as the card shows it (one card for practice and real). */
export function realProposalOut(p: ProposalRow): Proposal {
  return {
    id: p.id,
    account: 'real',
    symbol: p.symbol,
    marketId: p.market_id,
    side: p.side,
    marginUsd: p.margin_usd,
    leverage: p.leverage,
    stop: p.stop,
    target: p.target,
    worstUsd: p.worst_usd,
    bestUsd: p.best_usd ?? null,
    why: p.why,
    by: p.by === 'claude' ? 'claude' : 'rules',
    at: p.at,
    expiresAt: p.expires_at,
    was: parseJson(p.was),
    meters: parseJson<Meter[]>(p.meters) ?? [],
    rule: p.rule ?? null,
  }
}

/** Your agent's real proposals waiting for you, newest first. */
export function realProposals(wallet: string): Proposal[] {
  ensure()
  const rows = db().prepare("SELECT * FROM live_proposals WHERE wallet = ? AND status = 'pending' AND expires_at > ? ORDER BY id DESC LIMIT 10").all(wallet, now()) as ProposalRow[]
  return rows.map(realProposalOut)
}

/**
 * Too big (×0.6, never under Pacifica's $10 minimum) or too much leverage (one step down, never under 1×):
 * the proposal is rebuilt through the same checks as an order, keeps waiting, and comes back resized.
 */
export async function correctRealProposal(wallet: string, id: number, kind: 'smaller' | 'less-leverage'): Promise<Proposal> {
  ensure()
  const p = db().prepare('SELECT * FROM live_proposals WHERE id = ? AND wallet = ?').get(id, wallet) as ProposalRow | undefined
  if (!p) throw new Error('That proposal isn’t here anymore.')
  if (p.status === 'pending' && p.expires_at <= now()) {
    db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ? AND status = 'pending'").run(id)
    throw new Error('That proposal expired. Your agent asks again if the setup comes back.')
  }
  if (p.status !== 'pending') throw new Error(p.status === 'skipped' ? 'You skipped this one.' : p.status === 'expired' ? 'That proposal expired. Your agent asks again if the setup comes back.' : 'You already placed this one.')
  const [{ spec, mark }, account] = await Promise.all([marketAndMark(p.symbol), pacAccount(wallet).catch(() => null)])
  const fee = feeWith(Number(account?.taker_fee) > 0 ? Number(account?.taker_fee) : TAKER_FEE, builderOf(wallet))
  let marginUsd = p.margin_usd
  let leverage = p.leverage
  if (kind === 'smaller') {
    const least = leastMargin(spec, mark, leverage)
    marginUsd = Math.max(least, Math.floor(p.margin_usd * 0.6 * 100) / 100)
    if (marginUsd >= p.margin_usd - 0.005) throw new Error(`It’s already the smallest ${p.symbol} trade at ${leverage}×.`)
  } else {
    if (leverage <= 1) throw new Error('It’s already at 1×.')
    leverage -= 1
  }
  const equity = Number(account?.account_equity)
  const mine = myLimitsOf(wallet).now
  const own = earnedFor(wallet).perTradeUsd
  const o = buildOrder(spec, mark, { side: p.side, marginUsd, leverage, stopPrice: p.stop, targetPrice: p.target }, fee, Number.isFinite(equity) ? agentCap(equity, mine, own) : undefined)
  const today = account ? await todayOf(wallet, accountRow(wallet), equity).catch(() => null) : null
  const open = account ? await Promise.all([pacPositions(wallet), pacOpenOrders(wallet), pacPrices(2_000)]).then(([ps, os, pr]) => openRisk(ps, os, x => pr.get(x)?.mark, fee)).catch(() => null) : null
  const values = correctionValues(wallet)
  const rules = { size: kind === 'smaller' ? o.marginUsd : values.size, leverage: kind === 'less-leverage' ? o.leverage : values.leverage }
  const was = { marginUsd: p.margin_usd, leverage: p.leverage }
  const meters = realMeters(o, today?.pnl ?? null, rules, { dayStopUsd: today?.stops.agent ?? REAL_LIMITS.dailyLossUsd, riskUsd: Number.isFinite(equity) ? agentCap(equity, mine).riskUsd : null, maxLeverage: Math.min(REAL_LIMITS.maxLeverage, mine.maxLeverage), perTradeUsd: own }, open?.usd ?? 0)
  const changed = db()
    .prepare("UPDATE live_proposals SET margin_usd = ?, leverage = ?, stop = ?, target = ?, worst_usd = ?, best_usd = ?, meters = ?, was = ? WHERE id = ? AND status = 'pending'")
    .run(o.marginUsd, o.leverage, Number(o.stop), o.target == null ? null : Number(o.target), o.worstUsd, bestOf(o, fee), JSON.stringify(meters), JSON.stringify(was), id).changes
  if (changed !== 1) throw new Error('You already answered this one.')
  return realProposalOut(db().prepare('SELECT * FROM live_proposals WHERE id = ?').get(id) as ProposalRow)
}

/**
 * One look for every account whose agent is on. Your rules are laid over the strategy, and Claude says yes
 * or no to each setup it finds (with CoinGecko's context; a verdict stands while the setup lasts). A no is a
 * step with Claude's reason. On its own (auto): it places the yes through the checked order path. Ask me
 * first: it writes a proposal instead (one waiting per market, gone after 10 minutes) and never orders.
 * Off: nothing. No answer from Claude: nothing either, this time.
 */
export async function liveTick(): Promise<{ placed: number; proposed: number }> {
  ensure()
  const t = now()
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(t)
  // A yes whose order never came back (the app restarted mid-order): the market opens again after two minutes, and
  // lib/live/closes.ts finds the order if it went through.
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE status = 'placing' AND answered_at IS NOT NULL AND answered_at <= ?").run(t - 120)
  const rows = db().prepare("SELECT * FROM live_accounts WHERE status IN ('auto', 'on', 'ask') AND bound_at IS NOT NULL AND agent_sealed != ''").all() as AccountRow[]
  if (!rows.length) return { placed: 0, proposed: 0 }
  const [markets, prices, busy] = await Promise.all([pacMarkets(), pacPrices(3_000), busyPairs()])
  let placed = 0
  let proposed = 0
  for (const r of rows) {
    try {
      const ag = agentOf(r.wallet)
      const learnedStrategy = ag?.learned?.strategy
      if (!learnedStrategy || modeOf(r.status) === 'off' || isGuest(r.wallet)) continue
      // Only once you unlocked it (lib/agent/readiness.ts), checked on every look, whatever the stored mode says.
      const mode = allowedMode(r.wallet, modeOf(r.status))
      if (mode === 'off') continue
      const c = coached(r.wallet, learnedStrategy, 'real')
      // Real money trades only rules its practice has proved: a change joins after its practice holds up (lib/agent/proven.ts).
      const { strategy: s } = provenRules(r.wallet, c.strategy, r.unlocked_at ?? 0)
      const { maxMarginUsd, rules } = c
      // An agent that's on is followed on the live stream, so its looks read no balance or positions from the API.
      followAccount(r.wallet, 10 * 60_000)
      const acct = await pacAccount(r.wallet)
      if (!acct) continue
      const equity = Number(acct.account_equity)
      const today = await todayOf(r.wallet, r, equity)
      if (today.stopped) continue
      // No reading of today: its day stop can't be checked, so it waits. Said once each half hour.
      if (today.pnl == null) {
        step(r.wallet, 'real', 'manage', 'I couldn’t read today’s result, so I can’t check my day stop. I’m waiting until I can.', { skipped: true, key: `noday:${Math.floor(t / 1800)}` })
        continue
      }
      // After a loss, its wait: the same rule its practice keeps. Said once for each loss.
      const lost = lastRealLoss(r.wallet)
      if (lost && t - lost.closedAt < s.cooldownMin * 60) {
        const until = new Date((lost.closedAt + s.cooldownMin * 60) * 1000).toISOString().slice(11, 16)
        step(r.wallet, 'real', 'manage', `My ${lost.symbol} trade lost ${usd(-lost.pnl)}, so I wait ${s.cooldownMin} minutes before my next one, as my rules say: until ${until} UTC.`, { key: `wait:${lost.id}`, ref: { orderId: lost.id, symbol: lost.symbol } })
        continue
      }
      const open = await pacPositions(r.wallet)
      // A trade of its own whose position is gone but whose close isn't read yet: it waits for the close (and its
      // wait after a loss) before it looks for the next one.
      if (closingNow(r.wallet, open.map(p => p.symbol), t)) continue
      const dayStart = utcDay(t) * 86_400
      const usedToday = (db().prepare("SELECT COUNT(*) AS n FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND order_id IS NOT NULL AND at >= ?").get(r.wallet, dayStart) as { n: number }).n
      const waiting = (db().prepare("SELECT symbol FROM live_proposals WHERE wallet = ? AND status IN ('pending', 'placing')").all(r.wallet) as { symbol: string }[]).map(x => x.symbol)
      let room = Math.max(0, s.maxPerDay - usedToday - waiting.length)
      const fee = feeWith(Number(acct.taker_fee) > 0 ? Number(acct.taker_fee) : TAKER_FEE, builderOf(r.wallet, r))
      // What the open positions could still lose at their stops: read once, the first time a setup needs it.
      let risk: OpenRisk | null = null
      const openNow = async () => (risk ??= openRisk(open, await pacOpenOrders(r.wallet), x => prices.get(x)?.mark, fee))
      const halfHour = Math.floor(now() / 1800)
      // Your pairs, then any pair where its practice of your strategy holds up (lib/agent/pairs.ts): same limits, same size.
      const own = s.markets.filter(x => x.id.startsWith('pac-'))
      const zoneHalf = zoneHalfOf(styleFor(r.wallet))
      for (const m of [...own, ...earnedPairs(own, busy, pairRecords(r.wallet, { basics: false }))]) {
        if (room <= 0) break
        const symbol = m.id.slice(4)
        if (open.some(p => p.symbol === symbol) || waiting.includes(symbol) || recentlyFailed(r.wallet, symbol, t)) continue
        if (mode === 'ask' && recentlyAnswered(r.wallet, symbol, t)) continue
        const info = markets.find(x => x.symbol === symbol)
        const mark = prices.get(symbol)?.mark
        if (!info || !mark) continue
        // Its read of the market, with your marks there as the levels it trades at first.
        const read = await readMarket(m.id, mark, yourLevelsFor(r.wallet, symbol, mark), zoneHalf)
        if (!read) continue
        const call = decide(s, read)
        if (!call) continue
        readStep(r.wallet, 'real', symbol, call.side, call.why)
        const sizing = { equity, available: Number(acct.available_to_spend), marginPct: s.marginPct, leverage: s.leverage, market: info, mark, maxMarginUsd, mine: today.mine, stopPct: s.stopPct, fee, perTradeUsd: today.size.perTradeUsd }
        const size = agentSize(sizing)
        if (!size) {
          // A setup it can't size inside the limits says why, once per setup each half hour, and asks Claude nothing.
          const why = agentSizeWhy(sizing)
          if (why) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${why}`, { skipped: true, key: `nosize:${symbol}:${call.side}:${Math.floor(now() / 1800)}`, ref: { symbol } })
          continue
        }
        const ask: OrderAsk = { side: call.side, marginUsd: size.marginUsd, leverage: size.leverage, stopPct: s.stopPct, targetPct: s.targetPct }
        let o: BuiltOrder
        try {
          o = buildOrder(info, mark, ask, fee, agentCap(equity, today.mine, today.size.perTradeUsd))
        } catch (e) {
          // An order the checks refuse is a step that says why, once per setup each half hour, and Claude is asked nothing.
          if (e instanceof Error) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${lowerFirst(e.message)}`, { skipped: true, key: `nobuild:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
          continue
        }
        // Room under the day stop for this one, with what the open positions could still lose.
        const openRiskNow = await openNow()
        const end = pastDayStop({ pnl: today.pnl, open: openRiskNow, worstUsd: o.worstUsd, stopUsd: today.stops.agent })
        if (end != null) {
          step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${dayStopWords(end, today.stops.agent, openRiskNow, 'agent')}`, { skipped: true, key: `daystop:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
          continue
        }
        // Claude's yes or no, with real money's limits and today's result in front of it.
        const verdict = await verdictFor({
          wallet: r.wallet,
          account: 'real',
          marketId: m.id,
          symbol,
          side: call.side,
          found: call.why,
          strategy: s,
          rules,
          read,
          mark,
          recentTrades: (db().prepare("SELECT symbol, side, notional, leverage, why, error, at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 ORDER BY id DESC LIMIT 5").all(r.wallet) as unknown[]),
          money: { equity, available: Number(acct.available_to_spend), openPositions: open.length, openRiskUsd: openRiskNow.usd, todayPnl: today.pnl, limits: { perTradeUsd: today.size.perTradeUsd ?? 'none of its own: only your limits', maxLeverage: Math.min(REAL_LIMITS.maxLeverage, today.mine.maxLeverage), dailyStopUsd: today.stops.agent }, thisTrade: { marginUsd: o.marginUsd, leverage: o.leverage, worstUsd: o.worstUsd } },
        })
        if (!verdict) continue
        if (!verdict.take) {
          if (verdict.fresh) passed(r.wallet, 'real', symbol, verdict.why)
          continue
        }
        if (mode === 'auto') {
          try {
            await placeOrder(r.wallet, 'agent', { ...ask, symbol, why: verdict.why, by: verdict.by }, { waitFill: true })
            placed++
            room--
          } catch (e) {
            // Recorded on the order row when it got that far, and it waits 15 minutes before trying this market
            // again. Refused before then: a step that says why, once per setup each half hour.
            if (e instanceof Error && !recentlyFailed(r.wallet, symbol, now())) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${lowerFirst(e.message)}`, { skipped: true, key: `nogo:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
          }
          continue
        }
        const meters = realMeters(o, today.pnl, correctionValues(r.wallet), { dayStopUsd: today.stops.agent, riskUsd: agentCap(equity, today.mine).riskUsd, maxLeverage: Math.min(REAL_LIMITS.maxLeverage, today.mine.maxLeverage), perTradeUsd: today.size.perTradeUsd }, openRiskNow.usd)
        // The rule of yours this call keeps, named on its card: "Your rule, from trade 3: go in at a level price has respected."
        const stopPx = Number(o.stop)
        const targetPx = o.target == null ? null : Number(o.target)
        // Naming the rule never stands in the way of the ask: if it can't be worked out, the card names none.
        let rule: string | null = null
        try {
          const ctx = tradeContext(read, { side: o.side, leverage: o.leverage, margin: o.marginUsd, equity, entry: o.mark, stop: stopPx, target: targetPx }, null, t)
          rule = callRule(rulesFor(r.wallet, learnedStrategy, ag?.updated_at ?? 0), {
            id: 0,
            side: o.side,
            leverage: o.leverage,
            margin: o.marginUsd,
            size: o.notional,
            entry: o.mark,
            stop: stopPx,
            target: targetPx,
            pnl: null,
            fees: o.notional * fee * 2,
            opened_at: t,
            closed_at: null,
            // A call from a level entry is at a level by the decision itself.
            context: { ...ctx, atLevel: s.entry === 'level' ? true : ctx.atLevel },
          })
        } catch {
          rule = null
        }
        // The check and the insert in one write transaction: one proposal waiting per market, whoever looks.
        const pid = db()
          .transaction(() => {
            // Switched away from asking first since this look began (to off, or to on its own): no proposal.
            if (allowedMode(r.wallet, modeOf(statusOf(r.wallet))) !== 'ask') return null
            if (db().prepare("SELECT 1 FROM live_proposals WHERE wallet = ? AND symbol = ? AND status IN ('pending', 'placing') AND expires_at > ? LIMIT 1").get(r.wallet, symbol, now())) return null
            return Number(
              db()
                .prepare('INSERT INTO live_proposals (wallet, symbol, market_id, side, margin_usd, leverage, stop, target, worst_usd, best_usd, why, by, meters, rule, read, at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(r.wallet, symbol, m.id, o.side, o.marginUsd, o.leverage, stopPx, targetPx, o.worstUsd, bestOf(o, fee), verdict.why, verdict.by, JSON.stringify(meters), rule, JSON.stringify(read), t, t + PROPOSAL_TTL_SEC).lastInsertRowid,
            )
          })
          .immediate()
        if (pid == null) continue
        step(r.wallet, 'real', 'propose', proposeText(o.side, symbol, o.marginUsd, o.leverage, o.worstUsd, true), { key: `lp:${pid}`, at: t, by: verdict.by, ref: { proposalId: pid, symbol } })
        notify(r.wallet, askNotice({ account: 'real', id: pid, symbol, side: o.side, marginUsd: o.marginUsd, leverage: o.leverage, worstUsd: o.worstUsd, expiresAt: t + PROPOSAL_TTL_SEC }))
        event(r.wallet, 'live_proposal', `Your agent asks: ${o.side} ${symbol} with ${usd(o.marginUsd)} at ${o.leverage}×, stop $${o.stop}. At most −${usd(o.worstUsd)}.`)
        proposed++
        room--
        waiting.push(symbol)
      }
    } catch {
      // One account's trouble never stops the others.
    }
  }
  return { placed, proposed }
}
