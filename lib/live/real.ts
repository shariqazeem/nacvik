import bs58 from 'bs58'
import { styleFor, yourLevelsFor } from '@/lib/agent/marks'
import { deadline } from '@/lib/deadline'
import nacl from 'tweetnacl'
import { COINGECKO_ID } from '@/lib/coingecko'
import { db, event, now } from '@/lib/db'
import { AT_PRICE_CLOSED, atPriceOpen } from '@/lib/open'
import { isGuest } from '@/lib/session'
import { andList } from '@/lib/client/format'
import { agentOf, passed, passedOver, readStep } from '@/lib/agent/trader'
import { readinessFor } from '@/lib/agent/gates'
import { proposeText, realPlaceText, step } from '@/lib/agent/steps'
import { coached, correctionValues, rulesFor } from '@/lib/agent/coach'
import { forgetKept, provenRules, waitingOf } from '@/lib/agent/proven'
import { tradeContext } from '@/lib/agent/market-read'
import { callRule, lowerFirst } from '@/lib/course/rules'
import { budgetLeft } from '@/lib/agent/budget'
import { verdictFor } from '@/lib/agent/verdict'
import { askNotice, fillNotice, notify, stopNotice } from '@/lib/push/notify'
import type { Meter, Proposal } from '@/lib/client/agent'
import { linesFor, nearestStop } from '@/lib/agent/chartstop'
import { decide } from '@/lib/agent/decide'
import type { Strategy } from '@/lib/agent/learn'
import { closesWords, leaveFrom, onlyFar, onlyStops, shownTarget, type WentWith } from '@/lib/agent/own'
import { goesWith, overAlready, readMarket } from '@/lib/agent/read'
import { BusyError, mayCall, refreshIn, waitTurn, withPriority } from '@/lib/markets/pacbudget'
import { MarketDataError, pacMarkets, pacPrices, type PacMarket } from '@/lib/markets/pacifica'
import { needsOpened, streamAccount } from '@/lib/markets/pacstream'
import { followAccount } from './streamfills'
import { addAtPrice, atPriceById, atPriceByOrder, atPriceView, endAtPrice, endingOf, itHas, nobodySaid, sentAs, waitingFor, waitingOn, waitingRisk, waitsThere, withoutTarget, type Waits } from './atprice'
import { cleanDraft, type Because } from '@/lib/practice/draft'
import { TAKER_FEE } from '@/lib/practice/math'
import type { RealActivity, RealOrder, RealPosition, RealProposal, RealView } from '@/lib/client/real'
import { newAgentKey, open } from './keys'
import { checkPrice, checkStep, passes, refusal, type PriceCheck } from './pricecheck'
import { messageFor, PACIFICA_EXPIRY_MS } from './sign'
import { sizeOut, sizeWords, type Earned } from './earned'
import { earnedFor } from './earnedof'
import { TEST_DAYS, TEST_LOSS_USD, TEST_TRADES, testMayOpen, testOver, testPastLoss, type LiveTest, type TestNote, type TestPlan } from './livetest'
import { endTest, lastTest, mayTest, noteTest, openAgentTrades, openTest, runningTest } from './livetestof'
import { GIVE_UP_SEC, leftToClose, NO_FILL, openedBy, surelyIts } from './own'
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
  pacBook,
  pacOpenOrders,
  pacPositions,
  PacificaError,
  priceOrder,
  requestWithdrawal,
  setPositionLines,
  updateLeverage,
  type PacAccount,
  type PacBalanceEvent,
  type PacOrder,
  type PacPosition,
  type Signer,
} from './pacifica'
import { busyPairs, earnedPairs, pairRecords, practicePairs } from '@/lib/agent/pairs'
import { AGENT_LIMITS } from '@/lib/agent/limits'
import { zoneHalfOf } from '@/lib/agent/style'
import {
  agentCap,
  agentSize,
  agentSizeWhy,
  beyondMargin,
  buildOrder,
  changeMyLimits,
  dayMoney,
  dayStops,
  flowsAfter,
  leastMargin,
  lossAtStop,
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
  riskCapUsd,
  stoppedToday,
  utcDay,
  waitPrice,
  waitUntilMs,
  WITHDRAW_FEE_USD,
  type AgentMode,
  type BuiltOrder,
  type MyLimits,
  type OpenRisk,
  type OrderAsk,
} from './limits'
import { firstToFill, isCloser, isWhole, lineAhead, lineOnTick, lineProblem, linesOf, losesAt, partWord, type OpenTrade, type Part } from './move'
import { accountRow, ensure, isBound, lastMove, unread, type AccountRow, type ActivityRow, type OrderRow, type ProposalRow } from './store'

/**
 * Real money on Pacifica, server side. Your USDC sits in your own Pacifica account; Nacvik holds one
 * trading key for it, approved by one signature from your wallet, and that key only places orders: yours
 * when you tap Place, your agent's when its mode allows. Every order, yours or your agent's, goes through
 * placeOrder: signed in with a wallet, a key, a stop on the right side of the price and before liquidation,
 * Pacifica's $10 minimum, the amount on the lot, and the limits of whoever places it:
 * - yours: what one trade can lose at its stop (2% of the account unless you change it), your leverage
 *   (5×), and the account's day stop (−5%);
 * - your agent's: up to $25 a trade, 3×, its day stop at −$10, and inside yours. It trades once you unlock it, or in a
 *   live test you started: the smallest order each market takes (./livetest.ts).
 * Withdrawals are signed by your own wallet and go to your own wallet.
 */

const usd = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const isSymbol = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9]{1,24}$/.test(s)
const sideWord = (s: 'long' | 'short') => (s === 'long' ? 'long' : 'short')

/** Turned away by the rate limit: Pacifica didn't look at it, so nothing happened. */
export const turnedAway = (e: unknown) => e instanceof PacificaError && e.status === 429
const BUSY = 'the exchange was busy for a moment'

/** Pacifica's own words when it says no; a plain line when it can't be reached. */
function pacReason(e: unknown): string {
  if (turnedAway(e)) return BUSY
  if (e instanceof PacificaError) return e.reason.trim().replace(/[.\s]+$/, '') || `error ${e.status}`
  return 'it didn’t answer'
}

/**
 * Why a trade can't open under the day stop, in a sentence: `you` for your own order, `its` for your agent's
 * proposal you placed, `agent` for your agent's own step ("I passed on SOL: …").
 */
function dayStopWords(end: number, stopUsd: number, open: DayRisk, voice: 'you' | 'its' | 'agent'): string {
  const trades = open.usd - (open.waits?.usd ?? 0) > 0.005
  const down = `the day would be down ${usd(-end)}`
  /** This one, with the others there are: "this trade, your open ones and your order waiting on SOL all hit their stops". */
  const hit = (it: string, others: string, alone: string) => {
    const all = [it, ...(trades ? [others] : []), ...(open.waits ? [waitsWords(open.waits)] : [])]
    return all.length === 1 ? `${it} ${alone}` : `${andList(all)} ${trades || open.waits!.symbols.length > 1 ? 'all' : 'both'} hit their stops`
  }
  const head =
    voice === 'agent'
      ? `if ${hit('it', 'the open trades', 'hit its stop')}, ${down}, past my day stop of −${usd(stopUsd)}.`
      : voice === 'its'
        ? `If ${hit('this trade', 'the open ones', 'hits its stop')}, ${down}, past your agent’s day stop of −${usd(stopUsd)}. Skip this one, or ${open.waits && !trades ? 'cancel an order that waits' : 'close a trade'} first.`
        : `If ${hit('this trade', 'your open ones', 'hits its stop')}, ${down}, past your day stop of −${usd(stopUsd)}. Make it smaller or move the stop closer.`
  return head + noStopWords(open)
}

/** What could still be lost today: by what's open (./limits.ts, openRisk), and by the orders that wait at a price, as if each had filled. */
type DayRisk = OpenRisk & { waits?: Waits }

function withWaits(wallet: string, positions: PacPosition[], open: OpenRisk): DayRisk {
  const waits = waitingRisk(wallet, positions)
  return waits.usd > 0 ? { ...open, usd: open.usd + waits.usd, waits } : open
}

/** "your order waiting on SOL", "your orders waiting on SOL and BTC". */
const waitsWords = (w: Waits) => `your order${w.symbols.length === 1 ? '' : 's'} waiting on ${andList(w.symbols)}`

function noStopWords(open: OpenRisk): string {
  const n = open.noStop.length
  return n ? ` Your ${andList(open.noStop)} position${n === 1 ? ' has' : 's have'} no stop, so ${n === 1 ? 'it counts' : 'they count'} all the way to liquidation.` : ''
}

/** " Try again in 23 seconds.", when that is all it takes. */
function tryIn(e: unknown): string {
  const sec = Math.ceil(refreshIn() / 1000)
  return turnedAway(e) && sec > 1 ? ` Try again in ${sec} seconds.` : ''
}
// No answer, or a gateway error (5xx), isn't a no: the order may still have gone through (lib/live/closes.ts finds it).
export const timedOut = (e: unknown) => !(e instanceof PacificaError) || e.status >= 500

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
const lastGood = new Map<string, { account: PacAccount | null; positions: PacPosition[]; at: number; day?: { n: number; pnl: number } }>()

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
    d.prepare("UPDATE live_accounts SET agent_sealed = '', bound_at = NULL, status = 'off', unlocked_at = NULL, taken_back_at = ?, updated_at = ? WHERE wallet = ?").run(t, t, wallet)
    d.prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
    d.prepare('INSERT INTO live_key_log (wallet, agent_wallet, action, at) VALUES (?, ?, ?, ?)').run(wallet, r.agent_wallet, 'taken-back', t)
  })()
  try {
    d.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    // Busy: the next checkpoint folds it in.
  }
  event(wallet, 'live_key_back', 'You took your agent’s key back.')
  endTest(wallet, 'key')
  forgetReads(wallet)
  return { took: true }
}

/** Your agent stops now, its questions and its live test with it: the first half of taking the key back, for when orders of yours have to be cancelled with that key before it goes (./atpricewatch.ts, endKey). */
export function quietAgent(wallet: string) {
  const t = now()
  db()
    .transaction(() => {
      db().prepare("UPDATE live_accounts SET status = 'off', unlocked_at = NULL, updated_at = ? WHERE wallet = ?").run(t, wallet)
      db().prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
    })
    .immediate()
  endTest(wallet, 'key')
}

// ---- the agent's mode: off, on its own, or asking you before each trade ----

/**
 * Unlock, take it back, or have it ask you before each trade. Unlocking waits for your agent to say it's ready
 * (lib/agent/readiness.ts): its strategy learned from you, its practice and past prices holding up. Once
 * unlocked, moving between on its own and asking first is yours to choose; taking it back is always open.
 */
export function setAgentMode(wallet: string, mode: AgentMode) {
  if (mode !== 'off' && mode !== 'ask' && mode !== 'auto') throw new Error('Pick off, on its own, or ask me first.')
  const t = now()
  const done = db()
    .transaction(() => {
      const r = accountRow(wallet)
      const cur = unlocked(r) ? modeOf(r?.status) : 'off'
      const strategy = agentOf(wallet)?.learned?.strategy
      if (mode !== 'off') {
        if (isGuest(wallet)) throw new Error('Connect your Solana wallet first.')
        if (!isBound(r)) throw new Error('Approve trading first: one signature in your wallet.')
        if (cur === 'off') {
          const ready = readinessFor(wallet)
          if (!ready.ready || !strategy) throw new Error(ready.next ?? 'Your agent isn’t ready yet.')
        }
      }
      // Off is off, a live test included; unlocking it is past one.
      endTest(wallet, mode === 'off' ? 'you' : 'unlocked')
      if (!r || (cur === mode && modeOf(r.status) === mode)) return null
      db().prepare('UPDATE live_accounts SET status = ?, unlocked_at = ?, updated_at = ? WHERE wallet = ?').run(mode, mode === 'off' ? null : cur === 'off' ? t : (r.unlocked_at ?? t), t, wallet)
      // The rules it was ready with are the ones your money goes by, from this moment: one you change before its first
      // look waits for its practice like any other (lib/agent/proven.ts).
      if (mode !== 'off' && cur === 'off' && strategy) {
        forgetKept(wallet)
        provenRules(wallet, coached(wallet, strategy, 'real').strategy, t)
      }
      // A proposal belongs to the mode that made it.
      db().prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
      return { cur }
    })
    .immediate()
  if (!done) return
  const { cur } = done
  event(
    wallet,
    'live_mode',
    mode === 'off'
      ? 'You took your agent back. It keeps practising and learning, with no money.'
      : mode === 'ask'
        ? cur === 'off'
          ? 'You unlocked your agent. It asks you before each real trade.'
          : 'Your agent asks you before each real trade.'
        : `${cur === 'off' ? 'You unlocked your agent. It trades' : 'Your agent trades'} real USDC on its own: up to ${sizeWords(earnedFor(wallet))}, ${REAL_LIMITS.maxLeverage}× at most, and a stop on every order.`,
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

// ---- a live test: the smallest real orders, before it says it's ready, because you started it ----

/**
 * What a live test (./livetest.ts) would trade: its first order as it stands now, or the reason it can't start. It needs
 * what that order would: your approval, a strategy, and room for the smallest order at that strategy's stop, inside your
 * limits and your day stop, so a test that could never trade says why instead of starting. Being ready isn't one of
 * them: that is what unlocking waits for, and a live test unlocks nothing.
 */
export async function testPlan(wallet: string): Promise<TestPlan> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet first.')
  if (!mayTest(wallet)) throw new Error('Live tests aren’t open to everyone yet.')
  const r = accountRow(wallet)
  if (!isBound(r)) throw new Error('Approve trading first: one signature in your wallet.')
  if (unlocked(r)) throw new Error('Your agent trades your balance already, so there’s nothing to test.')
  const strategy = agentOf(wallet)?.learned?.strategy
  if (!strategy) throw new Error('Your agent has no strategy yet. Give it one in your own words, or make five trades and it learns yours.')
  oneAtATime(wallet)
  const account = await pacAccount(wallet)
  if (!account) throw new Error('Add USDC to your account first.')
  const { strategy: s } = coached(wallet, strategy, 'real')
  // Its first pair it can trade for real (every real order needs CoinGecko's price too), or SOL when it names none: a
  // smallest order comes to about the same dollars on any of them.
  const own = s.markets.filter(m => m.id.startsWith('pac-')).map(m => m.id.slice(4))
  const symbol = own.find(x => COINGECKO_ID[x]) ?? 'SOL'
  if (s.only && own.length && !own.some(x => COINGECKO_ID[x])) throw new Error(`I check every real order against CoinGecko’s price, and it has none for ${own.slice(0, 3).join(', ')}. So I can practise there, and a live test needs another pair.`)
  const { spec, mark } = await marketAndMark(symbol)
  const equity = Number(account.account_equity)
  const mine = myLimitsOf(wallet, r).now
  const fee = feeWith(Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builderOf(wallet, r))
  const sizing = { equity, available: Number(account.available_to_spend), marginPct: s.marginPct, leverage: s.leverage, market: spec, mark, mine, stopPct: nearestStop(s), fee, smallest: true }
  const size = agentSize(sizing)
  if (!size) throw new Error(agentSizeWhy(sizing) ?? 'The smallest order doesn’t fit your account right now.')
  const cap = agentCap(equity, mine)
  const { worstUsd, notional } = buildOrder(spec, mark, { side: s.sides[0] ?? 'long', ...size, stopPct: nearestStop(s), targetPct: s.targetPct }, fee, cap)
  const { agent: stopUsd } = dayStops(equity, mine)
  const end = pastDayStop({ pnl: 0, open: { usd: 0, noStop: [] }, worstUsd, stopUsd })
  if (end != null) throw new Error(`One trade could lose ${usd(worstUsd)} at its stop, more than your day stop of −${usd(stopUsd)}. With more USDC, or a wider day stop, I can take trades like this.`)
  // Set by the chart, a stop is as far as it needs to be: this is the most one may lose, by how far it goes and by your limits.
  const most = s.own?.stop ? Math.max(worstUsd, Math.min(lossAtStop(notional, s.stopPct, fee), cap.riskUsd ?? Infinity, stopUsd)) : worstUsd
  return { symbol, only: s.only === true, marginUsd: size.marginUsd, leverage: size.leverage, worstUsd: most, dayStopUsd: stopUsd, ...(s.own?.stop ? { upTo: true as const } : {}) }
}

/** A live test makes one trade at a time, so the next one waits for a trade of its last one to close. */
function oneAtATime(wallet: string) {
  const left = openAgentTrades(wallet)[0]
  if (!left) return
  throw new Error(left.state === 'sent' ? `Your agent’s ${left.symbol} ${left.side} is still open. Start a live test once it closes.` : `Your agent’s last ${left.symbol} order is still being confirmed. Try again in a few minutes.`)
}

/**
 * Starts a live test when its plan holds (testPlan), or returns the one running. The plan reads the exchange, so what
 * could have changed meanwhile is read again in the write that starts it. The rules it has now are the ones it trades:
 * a change after this waits for its practice to hold up, as an unlocked agent's does (lib/agent/proven.ts).
 */
export async function startTest(wallet: string): Promise<LiveTest> {
  const running = isGuest(wallet) ? null : runningTest(wallet)
  if (running) return running
  await testPlan(wallet)
  const { test, fresh } = db()
    .transaction(() => {
      const r = accountRow(wallet)
      const strategy = agentOf(wallet)?.learned?.strategy
      if (!isBound(r) || unlocked(r) || !strategy) throw new Error('Something changed while that was checked. Try again.')
      oneAtATime(wallet)
      const started = openTest(wallet, now())
      // The rules of this moment, whatever the last test kept.
      if (started.fresh) {
        forgetKept(wallet)
        provenRules(wallet, coached(wallet, strategy, 'real').strategy, started.test.startedAt)
      }
      return started
    })
    .immediate()
  if (fresh) {
    const id = event(wallet, 'live_test', `You started a live test: up to ${TEST_TRADES} real trades, the smallest each market takes, one at a time. It ends at −$${TEST_LOSS_USD}, after ${TEST_DAYS} days, or when you stop it.`)
    step(wallet, 'real', 'manage', `You started my live test: up to ${TEST_TRADES} real trades, the smallest each market takes, one at a time. I stop at −$${TEST_LOSS_USD} or after ${TEST_DAYS} days. I’m not ready yet, so I keep practising beside it.`, { key: `e:${id}` })
  }
  return test
}

/** Stops it: nothing more is placed, and what's open keeps its stop and take profit. */
export function stopTest(wallet: string): LiveTest | null {
  return endTest(wallet, 'you') ?? lastTest(wallet)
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

/** Accounts whose balance history had something in it. That doesn't go away: an empty answer after it is no answer. */
const hadMoney = new Set<string>()
/** Pacifica's own balance history. It lists money moving in and out and nothing else, so one page holds any day's. */
const balanceHistory = (wallet: string, maxAgeMs: number) =>
  cached(`bal:${wallet}`, maxAgeMs, async () => {
    const rows = await pacBalanceHistory(wallet, 100)
    if (rows.length) hadMoney.add(wallet)
    else if (hadMoney.has(wallet)) throw new Error('a balance history with nothing in it')
    return rows
  })
/** Deposits, withdrawals and transfers. */
const flowsOf = async (wallet: string, maxAgeMs: number): Promise<PacBalanceEvent[]> => (await balanceHistory(wallet, maxAgeMs)).filter(h => FLOW_EVENTS.has(h.event))

/**
 * How old today's history reads may be on a first look. Pacifica adds an equity point every 15 minutes, so a point
 * read a few minutes ago draws the same day; the account's equity itself is always read fresh. These two history
 * reads are Pacifica's costliest, and a screen asks for today every few seconds: read every time, they spent the
 * credits a chart needs. Before any day stop holds, todayOf reads everything again with nothing kept (FRESH).
 */
type ReadAges = { points: number; flows: number }
const FIRST_LOOK: ReadAges = { points: 5 * 60_000, flows: 60_000 }
/** For an order about to be sent, yours or its: a deposit of the last minute would read as money made today. */
const AN_ORDER: ReadAges = { points: 5 * 60_000, flows: 5_000 }
const FRESH: ReadAges = { points: 0, flows: 0 }

type Points = Awaited<ReturnType<typeof pacEquityHistory>>
/** Each account's points as last read. */
const pointsKept = new Map<string, { day: number; points: Points }>()

/**
 * The day's equity points. When a read fails, the ones read earlier today stand in: what came after them is in the
 * equity itself. Reading everything again before a day stop holds takes no old answer, and none at all is a read that
 * failed, never "nothing happened before our first look".
 */
async function pointsOf(wallet: string, day: number, maxAgeMs: number): Promise<Points> {
  const kept = pointsKept.get(wallet)
  const old = maxAgeMs > 0 && kept?.day === day ? kept.points : null
  try {
    const points = await cached(`eq:${wallet}:${day}`, maxAgeMs, () => pacEquityHistory(wallet, day * 86_400_000 - 2 * 3_600_000))
    // Points don't go away: an empty list from an account that had some today is no answer.
    if (!points.length && kept?.day === day && kept.points.length) throw new Error('an equity history with no points in it')
    if (pointsKept.size > 2_000) for (const [k, v] of pointsKept) if (v.day !== day) pointsKept.delete(k)
    pointsKept.set(wallet, { day, points })
    return points
  } catch (e) {
    if (old) return old
    throw e
  }
}

/**
 * Today's PnL from Pacifica's own numbers. With its equity history: its own arithmetic (pnlToday). Without it
 * (a new account has no points for its first minutes): the equity against the day's first reading, less what
 * Pacifica credited after that reading. It fails when either history didn't answer: no stop is decided on a guess.
 */
async function pacificaPnl(wallet: string, equity: number, day: number, ages: ReadAges, start: { equity: number; ms: number } | null): Promise<number | null> {
  const dayStartMs = day * 86_400_000
  const points = pointsOf(wallet, day, ages.points).catch((e: unknown) => {
    // Taken within a quarter of an hour of midnight, the day's first reading says where it started as well as a point does.
    if (start && start.ms - dayStartMs <= 15 * 60_000) return [] as Points
    throw e
  })
  const [history, flows] = await Promise.all([points, flowsOf(wallet, ages.flows)])
  return pnlToday({ equityNow: equity, points: history, flows, dayStartMs, first: start }) ?? (start ? equity - start.equity - flowsAfter(start, flows) : null)
}

/**
 * Today on the account: `pnl` since 00:00 UTC; `stopped` when your agent opens nothing more today (its −$10,
 * or your day stop); `mineStopped` when the account opens nothing more today, yours included (your day stop,
 * a share of the day's starting equity); and both stops in dollars.
 */
export type Today = { pnl: number | null; stopped: boolean; mineStopped: boolean; stops: { you: number | null; agent: number }; mine: MyLimits; size: Earned }

/** A day stops once two looks at least this far apart both find the account past its stop. */
const CROSS_SEC = 20
/** The first of the two stands this long; after that, the next one is a first look again. */
const CROSS_KEEP_SEC = 900

/**
 * What the account is worth, for today's result, or null when nothing can say. The reading a day opens on stands until
 * midnight, so it comes from the exchange itself (`fresh`: this one just did): the live stream's last word, or one kept
 * for a few seconds, can still be last night's.
 */
async function worthToday(wallet: string, equity: number | null, opened: boolean, o: { kept: boolean; fresh: boolean }): Promise<number | null> {
  if (equity == null || !Number.isFinite(equity)) return null
  if (opened) return equity
  if (o.kept) return null
  if (o.fresh || equity < MIN_DAY_START) return equity
  const read = Number((await pacAccount(wallet, { fresh: true }).catch(() => null))?.account_equity ?? NaN)
  return Number.isFinite(read) ? read : null
}

/**
 * Today's profit or loss on Pacifica (00:00 UTC on), and whether either day stop has been hit. A look past one reads
 * everything again, so a deposit caught between two reads is no loss. And money on its way out can leave the balance
 * moments before the exchange's own history says so, so a day stops only when a second such look, twenty seconds on or
 * more, finds the account past its stop too. In between nothing opens either way: no trade fits under a stop already
 * passed (placeOrder). `last`: what the account is worth, as the caller last read it; `kept` when that is an earlier answer
 * standing in, which never opens a day, and on one that hasn't opened it can be last night's, so it says nothing.
 */
async function todayOf(wallet: string, r: AccountRow | undefined, last: number | null, { kept = false, fresh = false, ages = FIRST_LOOK }: { kept?: boolean; fresh?: boolean; ages?: ReadAges } = {}): Promise<Today> {
  const day = utcDay(now())
  const mine = myLimitsNow(r?.mine ?? null, day)
  const startOf = (x: AccountRow | undefined) => (x?.day === day && x.day_start_equity != null && x.day_start_equity >= MIN_DAY_START && x.day_start_ms != null ? { equity: x.day_start_equity, ms: x.day_start_ms } : null)
  const equity = r ? await worthToday(wallet, last, startOf(r) != null, { kept, fresh }) : last != null && Number.isFinite(last) && !kept ? last : null
  const read = equity != null
  // The day starts at its first reading of at least $1, and remembers when: whatever Pacifica credited before
  // then is inside it, so a first deposit opens the day instead of counting as a loss. The web app and the engine both
  // look, and the first one to read it says where it started.
  if (r && !startOf(r) && read && equity >= MIN_DAY_START) {
    const start = { day, day_start_equity: equity, day_start_ms: now() * 1000 }
    const opened = db()
      .prepare('UPDATE live_accounts SET day = ?, day_start_equity = ?, day_start_ms = ? WHERE wallet = ? AND NOT (day IS ? AND COALESCE(day_start_equity, 0) >= ? AND day_start_ms IS NOT NULL)')
      .run(start.day, start.day_start_equity, start.day_start_ms, wallet, day, MIN_DAY_START).changes
    const kept = opened ? undefined : accountRow(wallet)
    Object.assign(r, kept ? { day: kept.day, day_start_equity: kept.day_start_equity, day_start_ms: kept.day_start_ms } : start)
  }
  const start = startOf(r)
  // The day stop is a share of the money the day had to trade: its first reading, plus what came in or went
  // out on Pacifica since.
  const flows = read && start ? await flowsOf(wallet, ages.flows).catch(() => null) : null
  // Your agent's size and its own day stop, earned on its real record.
  const size = earnedFor(wallet)
  const stops = dayStops(!read ? (start?.equity ?? null) : start ? dayMoney(start, flows ?? [], equity) : equity, mine, size.dayStopUsd)
  const was = { agent: r?.stopped_day === day, you: r?.mine_stopped_day === day }
  const held = (pnl: number | null): Today => ({ pnl, stopped: was.agent || was.you, mineStopped: was.you, stops, mine, size })
  if (!read) return held(null)
  const pnl = await pacificaPnl(wallet, equity, day, ages, start).catch(() => null)
  // A day with nothing to trade yet hasn't opened, and has nothing to stop.
  if (pnl == null || !r || !start) return held(pnl)
  const crosses = (x: number, s = stops) => ({ agent: !was.agent && stoppedToday(x, s.agent), you: !was.you && s.you != null && stoppedToday(x, s.you) })
  /** When it was first seen past a stop, or null once it isn't. */
  const seen = (at: number | null) => {
    if ((r.crossed_at ?? null) === at) return
    db().prepare('UPDATE live_accounts SET crossed_at = ? WHERE wallet = ?').run(at, wallet)
    r.crossed_at = at
  }
  const first = crosses(pnl)
  if (!first.agent && !first.you) {
    seen(null)
    return held(pnl)
  }
  // The first look was moments ago: the second is still to come, and nothing opens until then.
  const at = r.crossed_at != null && utcDay(r.crossed_at) === day && now() - r.crossed_at <= CROSS_KEEP_SEC ? r.crossed_at : null
  if (at != null && now() - at < CROSS_SEC) return held(pnl)

  await sleep(1_000)
  forgetReads(wallet)
  const again = await pacAccount(wallet, { fresh: true }).catch(() => null)
  const eq = again ? Number(again.account_equity) : NaN
  const sure = Number.isFinite(eq) ? await pacificaPnl(wallet, eq, day, FRESH, start).catch(() => null) : null
  // Couldn't read it again: a day isn't stopped on one look. The next one tries.
  if (sure == null) return held(pnl)
  // The stops themselves on that same fresh history (already read, so no new request): money that came in or went
  // out in the last minute counts before a day stops.
  const moved = await flowsOf(wallet, 5_000).catch(() => null)
  const sureStops = moved ? dayStops(dayMoney(start, moved, eq), mine, size.dayStopUsd) : stops
  const now2 = crosses(sure, sureStops)
  const found: Today = { ...held(sure), stops: sureStops }
  if (!now2.agent && !now2.you) {
    seen(null)
    return found
  }
  if (at == null) {
    seen(now())
    return found
  }
  seen(null)
  // Written by whichever process gets there first, and told once.
  const holds = (column: 'mine_stopped_day' | 'stopped_day') => db().prepare(`UPDATE live_accounts SET ${column} = ? WHERE wallet = ? AND ${column} IS NOT ?`).run(day, wallet, day).changes === 1
  if (now2.you) {
    r.mine_stopped_day = day
    if (holds('mine_stopped_day')) {
      const text = `Trading stopped for today: the account is down ${usd(-sure)}, past your day stop of −${usd(sureStops.you ?? 0)} (${+(mine.dailyPct * 100).toFixed(1)}% of the account). It opens again at 00:00 UTC.`
      const id = event(wallet, 'live_stopped', text)
      step(wallet, 'real', 'manage', text, { key: `e:${id}`, private: true })
      notify(wallet, stopNotice({ day, lossUsd: -sure, limitUsd: sureStops.you ?? 0 }))
    }
  }
  if (now2.agent) {
    r.stopped_day = day
    if (holds('stopped_day') && !now2.you) {
      const text = `Your agent stopped for today: the account is down ${usd(-sure)}, past its −${usd(sureStops.agent)} day stop. It trades again at 00:00 UTC.`
      const id = event(wallet, 'live_stopped', text)
      step(wallet, 'real', 'manage', text, { key: `e:${id}`, private: true })
    }
  }
  const you = was.you || now2.you
  return { ...found, stopped: was.agent || now2.agent || you, mineStopped: you }
}

/**
 * How far past your day stop everything together could take the day of an account with orders that wait at a price: each
 * open trade and each of those orders at its stop (./atpricewatch.ts), and the day's result that goes by. 0 when it all fits
 * or there's no stop, null when it can't be told now. `fresh`: from the exchange itself, like right before an order; otherwise what moved in and out is from
 * up to fifteen minutes ago. It reads the day as every look does (todayOf), so a day that has reached its stop is stopped here too.
 */
export async function pastToday(wallet: string, orders: PacOrder[] | null, fresh = false): Promise<{ past: number; pnl: number } | null> {
  const r = accountRow(wallet)
  const [account, positions, list, marks] = await Promise.all([pacAccount(wallet, { fresh }), pacPositions(wallet, fresh ? { strict: true } : {}), orders ?? pacOpenOrders(wallet), pacPrices(3_000)])
  if (!account || (fresh && leavesOut(account, positions))) return null
  const today = await todayOf(wallet, r, Number(account.account_equity), { fresh, ages: fresh ? AN_ORDER : { points: 15 * 60_000, flows: 15 * 60_000 } })
  const stopUsd = today.stops.you
  if (stopUsd == null || today.mineStopped) return { past: 0, pnl: today.pnl ?? 0 }
  if (today.pnl == null) return null
  const fee = feeWith(Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builderOf(wallet, r))
  const open = openRisk(positions, list, x => marks.get(x)?.mark, fee)
  // One that opened just now can have a stop the list doesn't show yet: it would count all the way to its liquidation.
  if (positions.some(p => open.noStop.includes(p.symbol) && Date.now() - p.created_at < JUST_OPENED_SEC * 1000)) return null
  const end = pastDayStop({ pnl: today.pnl, open: withWaits(wallet, positions, open), worstUsd: 0, stopUsd })
  return { past: end == null ? 0 : -end - stopUsd, pnl: today.pnl }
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

/**
 * The markets an order is being worked on for, by wallet, from the tap until there's an answer. It has no row until the
 * account and both prices are read, and that can take a while: without this it would look as if it had never come, and it
 * could still open.
 */
const lookingAt = ((globalThis as unknown as { __lookingAt?: Map<string, number> }).__lookingAt ??= new Map<string, number>())
const lookedAt = (wallet: string) => [...lookingAt.keys()].filter(k => k.startsWith(`${wallet}:`)).map(k => k.slice(wallet.length + 1))
async function lookingFor<T>(wallet: string, symbol: string, work: () => Promise<T>): Promise<T> {
  const key = `${wallet}:${symbol}`
  lookingAt.set(key, (lookingAt.get(key) ?? 0) + 1)
  try {
    return await work()
  } finally {
    const left = lookingAt.get(key)! - 1
    if (left > 0) lookingAt.set(key, left)
    else lookingAt.delete(key)
  }
}

/** How far the price may go, as a share of itself, between sizing an order and building it. */
const A_MOMENT = 0.001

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
  if (!r) return opening && moving(wallet, symbol) ? stillMoving(symbol) : null
  return r.state === 'unknown' ? `Your last ${symbol} order may still be going through. Check your positions; you can try again in two minutes.` : `An order on ${symbol} is already on its way.`
}

/** A stop or take profit on its way to a new price (moveLine, below). Nothing opens on that market meanwhile. */
export const moving = (wallet: string, symbol: string) => db().prepare("SELECT 1 FROM live_moves WHERE wallet = ? AND symbol = ? AND state = 'sending' AND at > ? LIMIT 1").get(wallet, symbol, now() - 30) != null
const stillMoving = (symbol: string) => `The last change to your ${symbol} trade is still on its way. Try again in a moment.`

/** An order the exchange took this recently can have a position its list doesn't show yet. */
const LANDING_SEC = 45

/**
 * What opening orders still on their way, yours or your agent's, could lose at their stops: the ones on markets that
 * weren't in the positions this order was checked against. Two sent within seconds of each other on different markets
 * each pass that check alone; the later one counts the other here, in the write that records it. A stop you moved further
 * away counts the same way, for what it added, until a list of open orders asked for a few seconds after the exchange
 * showed it there: `since` is when the caller began to read.
 */
function onTheirWay(wallet: string, positions: PacPosition[], fee: number, since: number): number {
  const t = now()
  const rows = db()
    .prepare(
      `SELECT * FROM live_orders o WHERE wallet = ? AND reduce_only = 0 AND closed_at IS NULL AND stop IS NOT NULL
         AND ((state = 'sending' AND at > ?) OR (state = 'unknown' AND at > ?) OR (state = 'sent' AND at > ?))
         AND NOT EXISTS (SELECT 1 FROM live_orders c WHERE c.wallet = o.wallet AND c.symbol = o.symbol AND c.reduce_only = 1 AND c.id > o.id AND c.state = 'sent')`,
    )
    .all(wallet, t - 60, t - 120, t - LANDING_SEC) as OrderRow[]
  const moved = db().prepare("SELECT COALESCE(SUM(extra), 0) AS usd FROM live_moves WHERE wallet = ? AND ((state IN ('sending', 'unknown') AND at > ?) OR (state = 'sent' AND done_at >= ?))").get(wallet, t - 120, since - 5) as { usd: number }
  return rows
    .filter(o => !positions.some(p => p.symbol === o.symbol))
    .reduce((s, o) => s + lossAtStop(o.notional, Math.abs(1 - (Number(o.amount) * Number(o.stop)) / o.notional), fee), moved.usd)
}

/** Checks and records in one step (across the web app and the engine), so two taps never send two orders. Nothing opens on a market where one of yours waits at a price. */
function claim(wallet: string, symbol: string, who: 'you' | 'agent', opening: boolean, insert: () => number): number {
  return db()
    .transaction(() => {
      const wait = inFlight(wallet, symbol, opening) ?? (opening ? waitsThere(wallet, symbol, who) : null)
      if (wait) throw new Error(wait)
      return insert()
    })
    .immediate()
}

/** The key, opened just for this signature and wiped after. Re-read so a key taken back a moment ago can't sign. */
export function withSigner<T>(wallet: string, agentWallet: string, fn: (s: Signer) => Promise<T>): Promise<T> {
  const r = accountRow(wallet)
  if (!isBound(r) || r.agent_wallet !== agentWallet) return Promise.reject(new Error('Your trading key was taken back, so nothing was sent.'))
  const secretKey = open(r.agent_sealed)
  return fn({ account: wallet, agentWallet, secretKey }).finally(() => secretKey.fill(0))
}

/**
 * What was switched off since an order was asked for, in words, or null: a live test you stopped, a mode you changed, or
 * (with `agentWallet`, the key it is being signed with) a key you took back. One you placed yourself only needs the key.
 */
function switchedOff(wallet: string, who: 'you' | 'agent', ask: Pick<RealAsk, 'proposal' | 'testId'>, was?: Pick<AccountRow, 'agent_wallet' | 'mine'>): string | null {
  if (was) {
    const r = accountRow(wallet)
    if (!isBound(r) || r.agent_wallet !== was.agent_wallet) return 'Your trading key was taken back, so nothing was sent.'
    if (r.mine !== was.mine) return `Your limits changed while ${who === 'agent' ? 'my' : 'this'} order was on its way, so nothing was sent.`
  }
  if (who === 'you' || ask.proposal) return null
  if (ask.testId != null) return runningTest(wallet)?.id === ask.testId ? null : 'My live test was stopped, so nothing was sent.'
  return allowedMode(wallet, modeOf(statusOf(wallet))) === 'auto' ? null : 'Your agent isn’t set to trade on its own now, so nothing was sent.'
}

/**
 * What an order filled at: Pacifica fills a market order after about 200 ms, and the entry price of the position it opened
 * is its fill. Another one on that market says nothing about it: one from before it that the stream still shows, or one
 * bigger than what was ordered. Its history does then, later (./closes.ts).
 */
async function fillOf(wallet: string, its: Pick<OrderRow, 'symbol' | 'side' | 'amount' | 'at'>): Promise<number | null> {
  let fill: number | null = null
  for (let i = 0; i < 6; i++) {
    await sleep(i === 0 ? 400 : 500)
    const p = (await pacPositions(wallet, { fresh: needsOpened(wallet) }).catch(() => [] as PacPosition[])).find(x => openedBy(its, x))
    if (!p || !(Number(p.entry_price) > 0) || Number(p.amount) > Number(its.amount)) continue
    fill = Number(p.entry_price)
    // It can fill in pieces, each at a price of its own.
    if (Number(p.amount) === Number(its.amount)) break
  }
  return fill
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
  return orders.some(x => x.symbol === symbol && x.reduce_only && x.side !== openSide && x.stop_price != null && x.order_type.startsWith('stop'))
}

/** Whose position it is: who placed the order of ours it opened with (./own.ts), or null for one opened elsewhere and for what's left of one once your agent's own part has closed. */
function holderOf(wallet: string, p: PacPosition): 'you' | 'agent' | null {
  if (!p.created_at) return null
  const rows = db().prepare("SELECT wallet, who, symbol, side, at, pos_ms, closed_at FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 0 AND order_id IS NOT NULL AND close_reason IS NOT 'unfilled' AND ABS(at - ?) <= 300 ORDER BY id DESC").all(wallet, p.symbol, Math.floor(p.created_at / 1000)) as Pick<OrderRow, 'wallet' | 'who' | 'symbol' | 'side' | 'at' | 'pos_ms' | 'closed_at'>[]
  const its = rows.find(o => openedBy(o, p))
  if (!its || itsPartClosed(its, p, 0)) return null
  return its.who === 'you' || its.who === 'agent' ? its.who : null
}

/** The account counts its own positions: a list that leaves one out isn't an answer to act on. */
const leavesOut = (account: PacAccount | null, positions: PacPosition[]) => Number(account?.positions_count ?? 0) > positions.length
/** Its last order got no answer: it can have opened a trade, and that can have closed at a loss. */
const UNSURE = 'My last order isn’t confirmed yet, and I find out what became of it before I make another. Nothing was sent.'
const CHANGED = 'Something changed in a trade I have open, and I find out what before I make another. Nothing was sent.'
const LEFT_OUT = {
  agent: 'The exchange’s list of positions leaves one out, so nothing was sent. It looks again in a minute.',
  you: 'Your positions couldn’t be read in full just now, so nothing was sent. Try again in a moment.',
}

/** About what an order takes from the exchange's window, with the reads right around it (lib/markets/pacbudget.ts). */
const ORDER_CREDITS = 22
const NO_ROOM = 'The exchange is busy right now. Nothing was sent; it looks again in a minute.'
/** The exchange has no room for an order now: the next pair wouldn't get one through either, so its look ends there. */
class ExchangeBusyError extends Error {}

/** `testId`: your agent's order in a live test you started (./livetest.ts). Its amount is the smallest the market takes, whatever was asked. */
export type RealAsk = OrderAsk & { symbol: string; why?: string | null; by?: 'claude' | 'rules' | null; log?: unknown; proposal?: { id: number; worstUsd: number }; testId?: number; /** Your agent's: the way out its strategy gives this trade (./closes.ts, keepRule). */ leave?: WentWith | null }

/**
 * The one checked way to a real order, for you and for your agent. Checks Pacifica's price against
 * CoinGecko's (./pricecheck.ts), sets the leverage with the trading key, then sends the market order with
 * its stop loss and take profit attached, and records it with who placed it. `hold` is asked in the same write that
 * records the order: a reason it must wait after all.
 */
export async function placeOrder(wallet: string, who: 'you' | 'agent', ask: RealAsk, opts: { waitFill?: boolean; hold?: () => string | null } = {}): ReturnType<typeof sendOrder> {
  return lookingFor(wallet, ask.symbol, () => sendOrder(wallet, who, ask, opts))
}

/** Sent by your agent on its own, with no yes of yours behind it. */
const isAlone = (who: 'you' | 'agent', ask: Pick<RealAsk, 'proposal'>) => who === 'agent' && !ask.proposal

/** An order to open that has passed every check against the account as it stands, and what it goes out with. */
type Checked = {
  r: AccountRow
  /** When its reads began (seconds): what went out since isn't in them. */
  since: number
  /** The market's price then. One that waits (`o.mark`) is checked at its own. */
  mark: number
  equity: number
  positions: PacPosition[]
  /** Stops and take profits that a position that's gone left on its market. */
  leftover: PacOrder[]
  builder: ReturnType<typeof builderOf>
  fee: number
  o: BuiltOrder
  /** The price it waits at, on the market's tick, or null for one that goes out now. */
  price: string | null
  /** Whether the day still takes it, with `sent` more at risk on its way to other markets: throws, in a sentence, when it doesn't. */
  fits: (sent: number) => void
}

/**
 * Every check an order to open goes through before it's written down, yours or your agent's, one that goes out now or one
 * that waits at a price of yours (`at`). That one is checked at its own price: it fills there.
 */
async function checkedOrder(wallet: string, who: 'you' | 'agent', ask: RealAsk, at: number | null = null): Promise<Checked> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to trade.')
  const unbound = 'Approve trading first: one signature in your wallet.'
  if (!isBound(accountRow(wallet))) throw new Error(unbound)
  if (!isSymbol(ask.symbol)) throw new Error('Pick a market.')
  const symbol = ask.symbol
  const wait = inFlight(wallet, symbol, true) ?? waitsThere(wallet, symbol, who)
  if (wait) throw new Error(wait)
  // On its own, your agent waits for room in the exchange's window: an order sent into a spent one is turned away. Your
  // tap goes at once.
  const alone = isAlone(who, ask)
  if (alone && !(await waitTurn('view', 65_000, ORDER_CREDITS))) throw new ExchangeBusyError(NO_ROOM)
  // The account as it is after that wait: limits you lowered meanwhile count.
  const r = accountRow(wallet)
  if (!isBound(r)) throw new Error(unbound)

  // The money and the positions come from the exchange itself, never the stream's last word: one that went quiet would
  // miss a position already open here, and take its stop for one left behind. What came in or went out is read beside them.
  void flowsOf(wallet, AN_ORDER.flows).catch(() => {})
  const since = now()
  const reads = Promise.all([marketAndMark(symbol), pacAccount(wallet, { fresh: true }), pacPositions(wallet, { strict: true }), pacBook(wallet)]).then(async ([market, money, held, book]) => {
    // The account counts its orders too. A list with fewer is asked for once more: a stop of a position that's gone, left
    // out of it, would stay there and close what opens now.
    const counted = Number(money?.orders_count ?? 0) + Number(money?.stop_orders_count ?? 0)
    const again = counted > book.listed ? await pacBook(wallet) : book
    return [market, money, held, again.listed < book.listed ? book : again] as const
  })
  const [{ spec, mark }, account, positions, { orders, idle }] = await (alone
    ? reads.catch((e: unknown) => {
        if (e instanceof BusyError || turnedAway(e)) throw new ExchangeBusyError(NO_ROOM)
        throw e instanceof Error && e.constructor === Error ? e : new Error('The account couldn’t be read just now, so nothing was sent. It looks again in a minute.')
      })
    : reads)
  if (!account) throw new Error('Add USDC to your account first.')
  // It would open on top of the one that's missing, and take its stop for a leftover.
  if (leavesOut(account, positions)) throw new Error(LEFT_OUT[who])
  const equity = Number(account.account_equity)
  const today = await todayOf(wallet, r, equity, { fresh: true, ages: AN_ORDER })
  if (today.mineStopped) throw new Error(`Trading has stopped for today: the account reached your day stop${today.stops.you != null ? ` of −${usd(today.stops.you)}` : ''}. It opens again at 00:00 UTC.`)
  if (who === 'agent' && today.stopped) throw new Error(`Your agent has stopped for today at −$${today.stops.agent}. It trades again at 00:00 UTC.`)
  // No reading of today, no order, yours or its: the day stop can't be checked without it.
  if (today.pnl == null && (who === 'agent' || today.stops.you != null)) {
    throw new Error(who === 'agent' ? 'Today’s result couldn’t be read, so the day stop can’t be checked. Nothing was sent; it looks again in a minute.' : 'Today’s result couldn’t be read just now, so your day stop can’t be checked. Nothing was sent. Try again in a moment.')
  }
  // Where the day stops for this order: yours for your orders; your agent's (its own, or yours) for its. Past it on this
  // look, nothing opens, though the day itself only stops once a second look agrees (todayOf).
  const stopUsd = who === 'agent' ? today.stops.agent : today.stops.you
  if (stopUsd != null && today.pnl != null && stoppedToday(today.pnl, stopUsd)) {
    throw new Error(`The account is down ${usd(-today.pnl)} today, past ${who === 'you' ? 'your' : ask.proposal ? 'your agent’s' : 'my'} day stop of −${usd(stopUsd)}, so nothing was sent.`)
  }
  // One account, one position per market: whoever holds a market keeps it until it closes.
  const holding = positions.find(p => p.symbol === symbol)
  if (holding) {
    const its = holderOf(wallet, holding) === 'agent'
    throw new Error(
      who === 'agent'
        ? its
          ? `Your agent already has a ${symbol} trade open.`
          : `You hold ${symbol}, so your agent leaves it alone.`
        : its
          ? `Your agent holds ${symbol} right now. Close its trade first, or wait for its stop or take profit.`
          : `Your ${symbol} position is already open. Close it first.`,
    )
  }
  // The same for a market where an order of yours is waiting to fill: it would land on your agent's trade, and two that
  // wait there could both fill, onto one position.
  const waits = orders.find(x => x.symbol === symbol && !x.reduce_only)
  if (waits && who === 'agent') throw new Error(`You have an order waiting on ${symbol}, so your agent leaves it alone.`)
  if (waits && at != null) throw new Error(atPriceByOrder(wallet, waits.order_id) ? `The exchange still shows your last ${symbol} order. Try again in a moment.` : `You have an order waiting on ${symbol} on the exchange’s own app. Cancel it there first.`)
  // On its own, it reads how its last trade ended before it makes another: that says whether it waits after a loss.
  const before = alone ? closingNow(wallet, positions, now()) : null
  if (before) throw new Error(before === 'unsure' ? UNSURE : before === 'changed' ? CHANGED : 'My last trade has just closed, and I read how it went before I make another. Nothing was sent.')

  // Stops and take profits are their own orders on Pacifica. One left on this market by a position that's gone
  // would act on the new one (an old take profit closing it early), so they're cancelled before it opens.
  const leftover = [...orders, ...idle].filter(x => x.symbol === symbol && x.reduce_only && x.stop_price != null)

  // Pacifica's taker fee, and Nacvik's when this account approved it: every worst case counts both.
  const builder = builderOf(wallet, r)
  const fee = feeWith(Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builder)
  const cap = who === 'you' ? myCap(equity, today.mine) : agentCap(equity, today.mine, today.size.perTradeUsd)
  const price = at == null ? null : waitPrice(spec, ask.side, at, mark)
  const o = buildOrder(spec, price == null ? mark : Number(price), who === 'you' || ask.testId == null ? ask : { ...ask, marginUsd: leastMargin(spec, mark, ask.leverage) }, fee, cap)
  if (ask.proposal && o.worstUsd > ask.proposal.worstUsd * 1.25 + 0.05) {
    throw new Error('The price moved since your agent asked, so this trade could now lose more than it said. Skip this one; it asks again if the setup comes back.')
  }
  // No trade takes the day past its stop: today so far, what the open positions could still lose at their
  // stops, what waits at a price as if it had filled, and this trade's worst case, together.
  const marks = stopUsd == null ? null : await pacPrices(2_000).catch(() => null)
  const open = openRisk(positions, orders, x => marks?.get(x)?.mark, fee)
  const fits = (sent: number) => {
    const risk = withWaits(wallet, positions, { ...open, usd: open.usd + sent })
    const end = pastDayStop({ pnl: today.pnl, open: risk, worstUsd: o.worstUsd, stopUsd })
    if (end != null && stopUsd != null) throw new Error(dayStopWords(end, stopUsd, risk, who === 'you' ? 'you' : ask.proposal ? 'its' : 'agent'))
  }
  fits(0)
  const free = Number(account.available_to_spend)
  if (!(free >= o.notional / o.leverage + o.notional * fee)) throw new Error(`Not enough free USDC: ${usd(Number.isFinite(free) ? free : 0)} free.`)
  return { r, since, mark, equity, positions, leftover, builder, fee, o, price, fits }
}

/** Your own reason for an order of yours, or your agent's for its. */
function whyOf(who: 'you' | 'agent', ask: RealAsk): { why: string | null; log: string | null } {
  const log = who === 'you' ? logOf(ask.log) : { text: null, because: null }
  return { why: (who === 'agent' ? ask.why : log.because ?? (typeof ask.why === 'string' ? ask.why : null))?.slice(0, 300) ?? null, log: log.text }
}

/** An order on its row, on its way out. */
type Going = {
  /** Its own row among your orders, or 0 when it has none there yet, and the newest one when its own was written. */
  row: number
  newest: number
  /** The id it goes out with. When it goes once more as an order of its own, it gets a new one, written down first (`renamed`). */
  clientId: string
  renamed: (id: string) => void
  /** Puts it down as not gone, or as one nobody has confirmed, and gives the error to say so with. */
  failed: (error: string, state?: 'failed' | 'unknown') => Error
  /** What to say when the exchange gave no answer. */
  silent: string
  /** Something else that calls it off meanwhile, in words, or null. */
  off: () => string | null
  /** After a no: whether it goes once more with something left out. */
  lighter?: (e: unknown) => boolean
  /** Signs and sends it. `still`: whether it's still wanted, for the one retry a rate limit gets. */
  send: (s: Signer, id: string, code: string | null, still: () => boolean) => Promise<{ order_id: number } | null>
}

/**
 * An order that's on its row goes out: what a position that's gone left on its market is cancelled, the leverage is set, and
 * it's signed and sent, once more without Nacvik's code when the exchange refused it for that. Returns its number there.
 */
function goOut(wallet: string, who: 'you' | 'agent', ask: RealAsk, c: Checked, its: Going): Promise<number | null> {
  const symbol = ask.symbol
  const { r, since, leftover, builder, o } = c
  const alone = isAlone(who, ask)
  /** The exchange said no. When it was only busy, you hear how long it takes too, and your agent's look ends there. */
  const refused = (error: string, e: unknown) => {
    its.failed(error)
    return alone && turnedAway(e) ? new ExchangeBusyError(error) : new Error(alone ? error : `${error}${tryIn(e)}`)
  }
  return withSigner(wallet, r.agent_wallet, async s => {
    /** The market is still free: read again right before something on it changes, for a position you opened there meanwhile. */
    const stillFree = async () => {
      const [money, held] = await withPriority('user', () => Promise.all([pacAccount(wallet, { fresh: true }), pacPositions(wallet, { strict: true })])).catch((e: unknown) => {
        throw refused(`The positions couldn’t be read again just before ${who === 'agent' ? 'my' : 'your'} ${symbol} order went, so nothing was sent: ${pacReason(e)}.`, e)
      })
      if (held.some(p => p.symbol === symbol)) throw its.failed(`A ${symbol} position opened just before ${who === 'agent' ? 'my' : 'your'} order went, so nothing was sent.`)
      if (leavesOut(money, held)) throw its.failed(who === 'agent' ? `The exchange’s list of positions left one out just before my ${symbol} order went, so nothing was sent.` : LEFT_OUT.you)
      // One of its own that closed since may have been a loss, and after one it waits.
      const other = alone ? closingNow(wallet, held, now(), its.row) : null
      if (other) throw its.failed(other === 'unsure' ? UNSURE : other === 'changed' ? CHANGED : `Another trade of mine closed just before my ${symbol} order went, and I read how it went before I make the next one. Nothing was sent.`)
    }
    /** Another order to open here, yours or its, that the positions this one was checked against can be from before. */
    const besides = (after = 0) =>
      db().prepare("SELECT 1 FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 0 AND state != 'failed' AND id != ? AND id > ? AND at > ? LIMIT 1").get(wallet, symbol, its.row, after, since - LANDING_SEC) != null
    /** Nothing is signed once you changed something meanwhile: a Stop, a mode, a limit or a key. Nor once this one took so long that another has gone after it (inFlight). */
    const stillOn = () => {
      const off = switchedOff(wallet, who, ask, r) ?? (besides(its.newest) ? `Another ${symbol} order went out while ${who === 'agent' ? 'mine' : 'this one'} was on its way, so nothing was sent.` : its.off())
      if (off) throw its.failed(off)
    }
    // A stop read a moment after the positions can belong to one opened in between: never cancelled.
    if (leftover.length) await stillFree()
    for (const x of leftover) {
      stillOn()
      try {
        await cancelStopOrder(s, symbol, x.order_id)
      } catch (e) {
        throw its.failed(`An old ${x.order_type.startsWith('take_profit') ? 'take profit' : 'stop'} on ${symbol} is still open and didn’t cancel: ${pacReason(e)}. Try again in a moment. If it’s still there, cancel it on pacifica.fi with this wallet.`)
      }
    }
    stillOn()
    try {
      await updateLeverage(s, symbol, o.leverage)
    } catch (e) {
      throw refused(`Couldn’t set ${o.leverage}× on ${symbol}: ${pacReason(e)}.`, e)
    }
    let code = builder?.code ?? null
    let id = its.clientId
    /** Once more, as an order of its own: the one before it was refused, so nothing was placed. */
    const again = () => {
      id = crypto.randomUUID()
      its.renamed(id)
    }
    for (;;) {
      // Neither of you ever adds to a position of the other's, nor you to your own from a second screen. Your order looks
      // again only when it took a while, or when another one went out about when the positions were read.
      if (who === 'agent' || now() - since > 5 || besides()) await stillFree()
      // The last thing before it goes, with nothing waited for after it.
      stillOn()
      try {
        // Turned away by a full window, yours goes once more if it can. Its own never does: it looks again in a minute.
        const res = await its.send(s, id, code, () => !switchedOff(wallet, who, ask, r))
        if (builder && !code) forgetBuilder(wallet)
        return res?.order_id ?? null
      } catch (e) {
        // Refused because of Nacvik's code (approved below its rate, or revoked elsewhere): nothing was placed,
        // so it goes once more without the code, as an order of its own, and the approval is asked for again.
        if (code && e instanceof PacificaError && builderRefused(e.status, e.reason)) {
          code = null
          again()
          continue
        }
        if (its.lighter?.(e)) {
          again()
          continue
        }
        // No answer isn't a no: Pacifica may still take it.
        throw timedOut(e) ? its.failed(its.silent, 'unknown') : refused(`The order didn’t go through: ${pacReason(e)}.`, e)
      }
    }
  })
}

async function sendOrder(wallet: string, who: 'you' | 'agent', ask: RealAsk, opts: { waitFill?: boolean; hold?: () => string | null }): Promise<{ orderId: number | null; fill: number | null; row: number; check: PriceCheck }> {
  const c = await checkedOrder(wallet, who, ask)
  const { o } = c
  const symbol = ask.symbol
  const alone = isAlone(who, ask)
  const testId = who === 'agent' ? (ask.testId ?? null) : null
  const { why, log } = whyOf(who, ask)
  // The id it goes out with, on the row before it's sent: every fill carries it, so an order nobody confirmed is found by it.
  const clientId = crypto.randomUUID()
  const insert = (state: 'sending' | 'failed', error: string | null, at = now()) =>
    Number(
      db()
        .prepare('INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, by, log, proposal_id, test_id, leave_by, state, error, client_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(wallet, who, symbol, o.side, o.amount, o.notional, o.leverage, o.stop, o.target, why, who === 'agent' ? (ask.by ?? null) : null, log, ask.proposal?.id ?? null, testId, who === 'agent' && ask.leave ? JSON.stringify(ask.leave) : null, state, error, state === 'sending' ? clientId : null, at).lastInsertRowid,
    )
  // The second price: refused orders are kept with their reason, and your agent waits 15 minutes on that market.
  const check = await checkPrice(symbol, c.mark)
  if (!passes(check, who)) {
    const reason = refusal(check)
    logCheck(wallet, who, check, o.side, insert('failed', reason))
    throw new Error(reason)
  }
  // The web app shares that window and may have spent it since: nothing is recorded or sent, and its yes stands.
  if (alone && !mayCall('view', 4)) throw new ExchangeBusyError(NO_ROOM)
  const at = now()
  const row = claim(wallet, symbol, who, true, () => {
    // Your agent on its own: its mode and its earned steps are read again in the same write as the order row,
    // so switching it to ask or off a moment ago stops an order its last look was about to send. A live test's order
    // is checked the same way: the test still running, no trade of its open, whichever test that one was in, and room
    // for this one inside its −$2.
    if (testId != null) {
      const test = runningTest(wallet)
      if (test?.id !== testId || !testMayOpen(test, now()) || testPastLoss(test, o.worstUsd) || openAgentTrades(wallet).length) throw new Error('My live test has no room for it any more, so nothing was sent.')
    }
    const off = switchedOff(wallet, who, ask) ?? opts.hold?.()
    if (off) throw new Error(off)
    // The same check once more, with what is on its way to other markets.
    c.fits(onTheirWay(wallet, c.positions, c.fee, c.since))
    return insert('sending', null, at)
  })
  logCheck(wallet, who, check, o.side, row)
  const failed = (error: string, state: 'failed' | 'unknown' = 'failed') => {
    // Unless the engine has found it filled meanwhile (./closes.ts, reconcileOrders): then it's the trade it is.
    db().prepare('UPDATE live_orders SET state = ?, error = ? WHERE id = ? AND order_id IS NULL').run(state, error.slice(0, 300), row)
    return new Error(error)
  }

  let orderId: number | null = null
  try {
    orderId = await goOut(wallet, who, ask, c, {
      row,
      newest: row,
      clientId,
      renamed: id => db().prepare('UPDATE live_orders SET client_id = ? WHERE id = ?').run(id, row),
      failed,
      // It may still fill, so the market waits two minutes (inFlight).
      silent: 'The exchange didn’t answer in time, so the order may or may not have gone through. Check your positions before trying again.',
      // One that waits at a price was put there meanwhile: this one had gone quiet for longer than a market stays taken.
      off: () => (waitingOn(wallet, symbol) ? `Another ${symbol} order went out while ${who === 'agent' ? 'mine' : 'this one'} was on its way, so nothing was sent.` : null),
      send: (s, id, code, still) => marketOrder(s, { symbol, side: o.pacSide, amount: o.amount, slippagePct: OPEN_SLIPPAGE, clientId: id, stopLoss: o.stop, takeProfit: o.target, builderCode: code }, who === 'agent' ? false : still),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'The order didn’t go through.'
    db().prepare("UPDATE live_orders SET state = 'failed', error = COALESCE(error, ?) WHERE id = ? AND state = 'sending'").run(msg.slice(0, 300), row)
    throw e instanceof Error ? e : new Error(msg)
  }
  db().prepare("UPDATE live_orders SET state = 'sent', order_id = COALESCE(?, order_id), error = NULL WHERE id = ?").run(orderId, row)
  const words = `${sideWord(o.side)} ${symbol} with real USDC: ${usd(o.marginUsd)} at ${o.leverage}×, stop $${o.stop}${o.target ? `, take profit $${o.target}` : ''}${orderId ? `. Order ${orderId}.` : '.'}`
  event(wallet, who === 'you' ? 'live_order_you' : 'live_order', who === 'you' ? `You went ${words}` : `Your agent went ${words}`)
  const inTest = testId != null ? ` Live test: trade ${lastTest(wallet)?.trades ?? 1} of ${TEST_TRADES}.` : ''
  if (who === 'agent') step(wallet, 'real', 'place', `${realPlaceText({ symbol, side: o.side, notional: o.notional, leverage: o.leverage, stop: o.stop, why })}${inTest}`, { key: `o:${row}`, ref: { orderId: row, symbol, ...(ask.proposal ? { proposalId: ask.proposal.id } : {}) }, by: ask.by ?? null })

  forgetReads(wallet)
  const fill = opts.waitFill ? await fillOf(wallet, { symbol, side: o.side, amount: o.amount, at }) : null
  if (fill != null) db().prepare('UPDATE live_orders SET fill = ? WHERE id = ?').run(fill, row)
  // Every trade your agent makes has a stop. None showing right after the fill can be the exchange's list running late, so
  // it's noted here, and the next look (./closes.ts, keepStop) closes the trade if there's still none.
  if (who === 'agent' && fill != null && (await stopMissing(wallet, symbol, o.pacSide))) db().prepare('UPDATE live_orders SET nostop_seen = ? WHERE id = ?').run(now(), row)
  // Your agent traded on its own: you hear about it. One you placed from its proposal, you already know.
  if (who === 'agent' && !ask.proposal) notify(wallet, fillNotice({ account: 'real', id: row, symbol, side: o.side, marginUsd: o.marginUsd, leverage: o.leverage, fill, stop: Number(o.stop) }))
  return { orderId, fill, row, check }
}

/**
 * An order of yours that waits at a price: every check an order that goes out now gets, at the price it waits for, and then
 * the exchange holds it, with its stop and take profit attached, until the market comes to it. Kept in a table of its own
 * (./atprice.ts) and followed by the engine (./atpricewatch.ts). No second price to check it against: this one is yours.
 */
export async function placeAtPrice(wallet: string, ask: RealAsk & { price: number }): Promise<{ id: number; orderId: number | null }> {
  if (!atPriceOpen()) throw new Error(AT_PRICE_CLOSED)
  return lookingFor(wallet, ask.symbol, async () => {
    const c = await checkedOrder(wallet, 'you', ask, ask.price)
    const { o } = c
    const price = c.price!
    const symbol = ask.symbol
    const { why, log } = whyOf('you', ask)
    const clientId = crypto.randomUUID()
    const expiresMs = waitUntilMs(Date.now())
    let newest = 0
    const id = claim(wallet, symbol, 'you', true, () => {
      const off = switchedOff(wallet, 'you', ask, c.r)
      if (off) throw new Error(off)
      c.fits(onTheirWay(wallet, c.positions, c.fee, c.since))
      newest = (db().prepare('SELECT MAX(id) AS id FROM live_orders').get() as { id: number | null }).id ?? 0
      return addAtPrice({ wallet, symbol, side: o.side, price, amount: o.amount, notional: o.notional, margin_usd: o.marginUsd, leverage: o.leverage, stop: o.stop, target: o.target, worst_usd: o.worstUsd, equity: c.equity, why, log, client_id: clientId, expires_at: Math.floor(expiresMs / 1000) })
    })
    const failed = (error: string, state: 'failed' | 'unknown' = 'failed') => {
      // Unless the engine has found it there meanwhile: then it waits, or has filled.
      if (state === 'unknown') nobodySaid(id)
      else if (atPriceById(id)?.order_id == null) endAtPrice(id, 'failed', error)
      return new Error(error)
    }
    // A take profit between the market's price and its own: nobody has seen whether the exchange takes that one with it (26 Dec).
    let target = o.target
    const between = target != null && (o.side === 'long' ? Number(target) <= c.mark : Number(target) >= c.mark)
    let orderId: number | null = null
    try {
      orderId = await goOut(wallet, 'you', ask, c, {
        row: 0,
        newest,
        clientId,
        renamed: () => {},
        failed,
        silent: 'The exchange didn’t answer in time, so your order may or may not be waiting there. Nacvik is looking it up.',
        // Put down as never having got there (./atpricewatch.ts): it mustn't go out after all.
        off: () => {
          const its = atPriceById(id)
          if (its?.back) return its.back === 'you' || its.back === 'close' ? 'You cancelled it before it went out, so nothing was sent.' : endingOf(its, 'cancelled').said
          return its?.state === 'sending' && its.done_at == null ? null : 'It took too long to get to the exchange, so nothing was sent.'
        },
        lighter: e => {
          if (target == null || !(e instanceof PacificaError) || timedOut(e) || turnedAway(e) || !(between || /profit|trigger|stop.?price/i.test(e.reason))) return false
          target = null
          withoutTarget(id)
          return true
        },
        send: (s, its, code, still) => {
          sentAs(id, its)
          return priceOrder(s, { symbol, side: o.pacSide, price, amount: o.amount, clientId: its, expiresMs, stopLoss: o.stop, takeProfit: target, builderCode: code }, still)
        },
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'The order didn’t go through.'
      const left = atPriceById(id)
      if (left?.state === 'sending' && left.order_id == null) endAtPrice(id, 'failed', msg)
      throw e instanceof Error ? e : new Error(msg)
    }
    // Taken with no number of its own: found by the id it went out with, like one that got no answer.
    if (orderId == null) nobodySaid(id)
    else itHas(id, orderId)
    event(wallet, 'live_at_price', `Your order waits: ${sideWord(o.side)} ${symbol} at $${price}, ${usd(o.marginUsd)} at ${o.leverage}×, stop $${o.stop}${o.target ? `, take profit $${o.target}` : ''}${orderId ? `. Order ${orderId}.` : '.'}`)
    forgetReads(wallet)
    return { id, orderId }
  })
}

/** Every price check is a line in the log; your agent's refusal is its place step for that order. */
function logCheck(wallet: string, who: 'you' | 'agent', c: PriceCheck, side: string, row: number) {
  const { text, skipped } = checkStep(c, who, side)
  const mine = who === 'agent' && !passes(c, who)
  step(wallet, 'real', mine ? 'place' : 'read', text, { key: mine ? `o:${row}` : `pc:${row}`, skipped, ref: { orderId: row, symbol: c.symbol } })
}

/** Why your agent closes a trade of its own, or an order of yours at a price what's past its stop, as its row says it. `rule`: the way out you gave it came true. */
export type CloseWhy = { words: string; rule?: boolean }

/** Nothing of the kind is open: it closed already, or it was never there. */
export class NoPositionError extends Error {}
/** Its own part has closed, or may have: its last close got no answer, and the position has changed since. */
export class NotItsError extends NoPositionError {}
/** What a close of your own says on its row. One Nacvik made for you says why instead. */
export const CLOSED_IT = 'Closed the whole position.'
/** You closed some of it or added to it since what's its own was worked out: nothing was sent, and it has to be worked out again. */
export class ItChangedError extends Error {}
/** You took the trading key back, so there's nothing to sign a close with. */
export class NoKeyError extends Error {}
/** A close went out, and nothing has shown yet that it did what it was sent to do. The engine looks it up. */
export class UnseenCloseError extends Error {}
/** One of our own sentences, ready for a screen. Anything else belongs in the server's log. */
export const ourWords = (e: unknown): e is Error => e instanceof Error && (e.constructor === Error || e instanceof NoPositionError || e instanceof NoKeyError || e instanceof UnseenCloseError || e instanceof ExchangeBusyError)
/** What a screen says when the exchange was the trouble and none of our own sentences came with it. Null when it was something else. */
export function itsTrouble(e: unknown): { words: string; status: number } | null {
  if (e instanceof BusyError || turnedAway(e)) return { words: 'The exchange is busy for a moment. Try again in a few seconds.', status: 503 }
  if (e instanceof PacificaError) return { words: `The exchange had a problem: ${pacReason(e)}. Try again in a moment.`, status: 502 }
  if (e instanceof MarketDataError) return { words: NOT_THERE, status: 503 }
  return e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /fetch failed/i.test(e.message)) ? { words: NOT_THERE, status: 504 } : null
}
const NOT_THERE = 'The exchange didn’t answer. Try again in a moment.'

/** Every open position, from the exchange itself. A list that leaves one out is no answer, like one that never came. */
export async function allPositions(wallet: string): Promise<PacPosition[]> {
  const [money, held] = await Promise.all([pacAccount(wallet, { fresh: true }), pacPositions(wallet, { strict: true })])
  if (leavesOut(money, held)) throw new Error('a list of positions that leaves one out')
  return held
}

/** Its own newest close on a market since then, unless the exchange refused it, or it left some of its own open (./closes.ts, leftSome). */
function itsLastClose(wallet: string, symbol: string, since: number, by: 'you' | 'agent' = 'agent'): (Pick<OrderRow, 'amount' | 'rest' | 'state' | 'at'> & { held: string }) | null {
  const last = db().prepare("SELECT amount, held, rest, state, at FROM live_orders WHERE wallet = ? AND symbol = ? AND who = ? AND reduce_only = 1 AND state != 'failed' AND at >= ? ORDER BY id DESC LIMIT 1").get(wallet, symbol, by, since) as Pick<OrderRow, 'amount' | 'held' | 'rest' | 'state' | 'at'> | undefined
  return last?.held != null ? { ...last, held: last.held } : null
}

/** How much of a position is still open once a close of `amount` was taken: read until that much has gone, for about two seconds. Null when no read answered. */
async function leftAfter(wallet: string, p: PacPosition, amount: string, before: PacPosition[]): Promise<{ still: number; toGo: number } | null> {
  const whole = Number(p.amount)
  const rest = whole - Number(amount)
  const names = (ps: PacPosition[]) => new Set(ps.map(x => `${x.symbol} ${x.side}`))
  const seen = names(before)
  let out: { still: number; toGo: number } | null = null
  for (let i = 0; i < 4; i++) {
    await sleep(i === 0 ? 300 : 600)
    const held = await allPositions(wallet).catch(() => null)
    if (!held) continue
    // One that opened just now is in the list: the account's count can be from before it, and agree with a list that leaves
    // the closed one out. The next look says.
    const news = [...names(held)].filter(x => !seen.has(x))
    for (const x of news) seen.add(x)
    if (news.length) continue
    const still = Number(held.find(x => x.symbol === p.symbol && x.side === p.side)?.amount ?? 0)
    out = { still, toGo: still - rest > whole * 1e-6 ? still - rest : 0 }
    if (!out.toGo) break
  }
  return out
}

/**
 * Closes a whole position with a reduce-only market order. Always allowed while a key exists: no limits on closing.
 * Your agent closes one of its own only (`its`, the order that opened it): the positions are read from the exchange
 * itself, it has to be the one that order opened, and never more of it than is still its own (./own.ts, leftToClose).
 * That was worked out for a position of the size `of`: when it has another one by now, nothing goes. `explained`: from a
 * history that explains that position as it stands.
 */
export async function closePosition(wallet: string, symbolIn: string, by: 'you' | 'agent' = 'you', its: (Pick<OrderRow, 'symbol' | 'side' | 'amount' | 'at' | 'pos_ms'> & { of?: string; explained?: boolean }) | null = null, because: CloseWhy | null = null): Promise<{ orderId: number | null }> {
  const symbol = typeof symbolIn === 'string' ? symbolIn.replace(/^pac-/, '') : ''
  if (!isSymbol(symbol)) throw new Error('Pick a position to close.')
  const r = accountRow(wallet)
  if (!isBound(r)) throw new NoKeyError('Approve trading again to close it here.')
  const wait = inFlight(wallet, symbol, false)
  if (wait) throw new Error(wait)
  if (by === 'agent' && !its) throw new Error('Your agent closes only a trade it opened.')
  // Nothing it can do without is read first: a close mustn't wait for it, or spend the room it needs itself. The price is only
  // written down with it. Waited for, it could be ten seconds, and the position another one by the time the close goes.
  const prices = pacPrices(3_000).catch(() => null)
  const positions = await pacPositions(wallet, by === 'agent' ? { strict: true } : { fresh: true })
  const p = positions.find(x => (its ? openedBy(its, x) : x.symbol === symbol))
  if (!p) {
    if (by === 'you') {
      // One list without it says nothing yet: it's gone when a list checked against the account's own count doesn't have it.
      const gone = await allPositions(wallet).then(ps => !ps.some(x => x.symbol === symbol), () => false)
      if (!gone) throw new Error('Your positions couldn’t be read in full just now, so nothing was sent. Try again in a moment.')
    }
    throw new NoPositionError(`There’s no open ${symbol} position any more.`)
  }
  if (its?.of != null && Number(its.of) !== Number(p.amount)) throw new ItChangedError(`The ${symbol} position has just changed, so nothing was sent.`)
  const amount = its ? leftToClose(its.amount, p.amount, itsLastClose(wallet, symbol, its.at, by), its.explained) : p.amount
  if (amount == null) throw new NotItsError(`My part of the ${symbol} position has closed.`)
  const side = p.side === 'bid' ? 'long' : 'short'
  const mark = (await Promise.race([prices, null]))?.get(symbol)?.mark ?? Number(p.entry_price)
  const leverage = openerOf(p, rowsOn(wallet, p))?.leverage ?? 0
  // Kept before it goes, as an order's is: a close nobody confirmed is found by it (./closes.ts, reconcileOrders).
  const clientId = crypto.randomUUID()
  const row = claim(wallet, symbol, by, false, () =>
    Number(
      db()
        .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, why, close_reason, reduce_only, state, held, client_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'sending', ?, ?, ?)")
        .run(wallet, by, symbol, side, amount, Number(amount) * mark, leverage, because?.words.slice(0, 300) ?? (by === 'agent' ? 'Closed by your agent.' : CLOSED_IT), because?.rule ? 'rule' : null, p.amount, clientId, now()).lastInsertRowid,
    ),
  )
  let orderId: number | null = null
  try {
    const builder = builderOf(wallet, r)
    orderId = await withSigner(wallet, r.agent_wallet, async s => {
      const send = (code: string | null, id: string) => marketOrder(s, { symbol, side: p.side === 'bid' ? 'ask' : 'bid', amount, slippagePct: CLOSE_SLIPPAGE, clientId: id, reduceOnly: true, builderCode: code })
      let res: { order_id: number } | null
      try {
        res = await send(builder?.code ?? null, clientId)
      } catch (e) {
        if (!builder || !(e instanceof PacificaError) || !builderRefused(e.status, e.reason)) throw e
        const again = crypto.randomUUID()
        db().prepare('UPDATE live_orders SET client_id = ? WHERE id = ?').run(again, row)
        res = await send(null, again)
        forgetBuilder(wallet)
      }
      return res?.order_id ?? null
    })
  } catch (e) {
    // No answer, or a gateway's, isn't a no: it may have closed, and the engine looks it up in the fills.
    const taken = e instanceof Error && /taken back/.test(e.message)
    const unsure = !taken && timedOut(e)
    const msg = taken ? (e as Error).message : unsure ? 'The exchange didn’t answer in time, so it may or may not be closed. Check your positions before trying again.' : `It didn’t close: ${pacReason(e)}.`
    db().prepare('UPDATE live_orders SET state = ?, error = ? WHERE id = ? AND order_id IS NULL').run(unsure ? 'unknown' : 'failed', msg.slice(0, 300), row)
    throw unsure ? new UnseenCloseError(msg) : taken ? new NoKeyError(msg) : new Error(msg)
  }
  // Taken isn't closed: in a fast market the exchange can fill part of it, or none. It's closed once the position says so;
  // until then the engine looks it up like one that got no answer.
  const left = await leftAfter(wallet, p, amount, positions)
  if (left) db().prepare('UPDATE live_orders SET rest = ? WHERE id = ?').run(left.toGo, row)
  if (!left || left.toGo) {
    const msg = !left
      ? 'The exchange took the close, but the positions couldn’t be read to see it through. Look again in a moment.'
      : left.still < Number(p.amount)
        ? `Only part of ${by === 'you' ? 'your' : 'my'} ${symbol} ${side} closed. Look again in a moment, then close the rest.`
        : 'The exchange took the close, but the position still shows as open. Look again in a moment before trying again.'
    db().prepare("UPDATE live_orders SET state = 'unknown', error = ? WHERE id = ? AND order_id IS NULL").run(msg, row)
    forgetReads(wallet)
    throw new UnseenCloseError(msg)
  }
  db().prepare("UPDATE live_orders SET state = 'sent', order_id = COALESCE(?, order_id), error = NULL WHERE id = ?").run(orderId, row)
  if (by === 'you') event(wallet, 'live_close', because ? `${because.words}${orderId ? ` Order ${orderId}.` : ''}` : `You closed your ${symbol} ${side}${orderId ? `. Order ${orderId}.` : '.'}`)
  forgetReads(wallet)
  return { orderId }
}

// ---- the stop and the take profit of an open trade ----

/** How long each look for a line just sent waits, in the exchange's own list of open orders: about three seconds in all. */
const LOOKS = [250, 350, 500, 800, 1_100]
/** Where a line stands since you moved it, as the exchange showed it. For a few seconds another list of its can still have the old one. */
const justMoved = new Map<string, { at: number; openedAt: number; price: number }>()
const JUST_MOVED_MS = 8_000

/** The stop or the take profit a position was given from here in the last seconds, a minute's worth by default, or null: its price as it was sent, and when. */
function justSent(wallet: string, p: PacPosition, part: Part, sec = JUST_OPENED_SEC): { price: string; at: number } | null {
  const opener = openerOf(p, rowsOn(wallet, p))
  const moved = lastMove(wallet, p.symbol, part, Math.floor(p.created_at / 1000) - 5)
  const last = moved ?? (opener?.[part] ? { price: opener[part], at: opener.at } : null)
  return last && now() - last.at < sec ? last : null
}

/**
 * A list of the account's open orders, with this trade's lines where they were last put from here. For a few seconds after
 * one is set, a list of the exchange's can still be from before it: a second move that took it at its word would put the
 * first one back. One you set on the exchange's own app since is newer than ours, and counts.
 */
function caughtUp(wallet: string, p: PacPosition, orders: PacOrder[]): PacOrder[] {
  let out = orders
  for (const part of ['stop', 'target'] as const) {
    const ours = justSent(wallet, p, part, JUST_MOVED_MS / 1000)
    if (!ours) continue
    const listed = linesOf(orders, p, part).filter(x => isWhole(x, p))
    if (listed.some(x => Number(x.stop_price) === Number(ours.price) || x.created_at > (ours.at + 1) * 1000)) continue
    const like: Omit<PacOrder, 'stop_price'> = listed[0] ?? { order_id: 0, symbol: p.symbol, side: p.side === 'bid' ? 'ask' : 'bid', price: '0', initial_amount: '0', order_type: `${part === 'stop' ? 'stop_loss' : 'take_profit'}_market`, reduce_only: true, created_at: ours.at * 1000 }
    out = [...out.filter(x => !listed.includes(x)), { ...like, stop_price: ours.price }]
  }
  return out
}

/**
 * Moves the stop or the take profit of an open trade of yours, or sets one it hasn't got: for the whole position, and never
 * on your agent's trade. A stop can always move closer. Further away the trade can lose more, so your limit a trade and
 * your day stop are checked again, as they were when it opened.
 *
 * The new one goes up first. Most often the exchange puts it in the old one's place; where the old one still stands beside
 * it, that one is cancelled once the exchange's own list shows the new one, never before. So a trade that had a stop has
 * one at every moment, whatever the exchange answers. Returns where both lines stand.
 */
export async function moveLine(wallet: string, symbolIn: string, part: Part, to: number): Promise<{ stop: number | null; target: number | null }> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to trade.')
  const symbol = typeof symbolIn === 'string' ? symbolIn.replace(/^pac-/, '') : ''
  if (!isSymbol(symbol)) throw new Error('Pick a trade to change.')
  const word = partWord(part)
  const r = accountRow(wallet)
  if (!isBound(r)) throw new Error(`Approve trading again to move your ${word} here. What you set before stays in place.`)
  // While part of an order at a price still waits, its lines are seen to here (./atpricewatch.ts): that's over in a minute.
  const waits = () => (moving(wallet, symbol) ? stillMoving(symbol) : (inFlight(wallet, symbol, false) ?? waitsThere(wallet, symbol, 'you')))
  const wait = waits()
  if (wait) throw new Error(wait)

  const since = now()
  const [{ spec, mark }, account, positions, first] = await Promise.all([marketAndMark(symbol), pacAccount(wallet, { fresh: true }), pacPositions(wallet, { strict: true }), pacOpenOrders(wallet)])
  const p = positions.find(x => x.symbol === symbol)
  if (!p) throw leavesOut(account, positions) ? new Error(LEFT_OUT.you) : new NoPositionError(`There’s no open ${symbol} position any more.`)
  const its = () => {
    if (holderOf(wallet, p) === 'agent') return 'That’s your agent’s trade, so its stop and take profit stay its own. You can close it any time.'
    // An order of its that nobody confirmed can have opened what's there: until the engine has looked it up, it may be its trade.
    const maybe = rowsOn(wallet, p).some(o => o.who === 'agent' && o.order_id == null && (o.state === 'unknown' || o.state === 'sending') && openedBy(o, p))
    return maybe ? `Your agent’s last ${symbol} order isn’t confirmed yet, so this trade may be its own. Look again in a minute.` : null
  }
  const mine = its()
  if (mine) throw new Error(mine)
  const side = p.side === 'bid' ? 'long' : 'short'
  const trade: OpenTrade = { side, entry: Number(p.entry_price), amount: Number(p.amount), price: mark, liquidation: Number(p.liquidation_price) || null }
  const line = lineOnTick(side, part, to, spec.tick)
  const at = Number(line)
  const wrong = lineProblem(trade, part, at)
  if (wrong) throw new Error(wrong)

  // The other one goes along as it stands, the way the exchange's own app sends them, so nothing rests on what happens to
  // one that isn't given. One this can't send as it stands is left to the app it was set on.
  const other = part === 'stop' ? 'target' : 'stop'
  let orders = caughtUp(wallet, p, first)
  // Now and then a list leaves one out, most of all one seconds old: a trade with no stop on it is looked at twice.
  if (!hasStop(orders, symbol, p.side)) {
    await sleep(1_000)
    orders = caughtUp(wallet, p, await pacOpenOrders(wallet))
  }
  const [lines, others] = [linesOf(orders, p, part), linesOf(orders, p, other)]
  if (![...lines, ...others].every(x => isWhole(x, p)) || others.some(x => x.order_type.endsWith('limit'))) {
    throw new Error('This trade has a stop or take profit from the exchange’s own app that covers only part of it, or is a limit order. Change it there.')
  }
  /** Where one stands now, as it's written there: by the list, or as it was put from here a moment ago when no list shows it yet. */
  const standing = (x: Part, listed: PacOrder[]) => {
    const first = firstToFill(side, x, listed)
    return first == null ? (justSent(wallet, p, x)?.price ?? null) : listed.find(o => Number(o.stop_price) === first)!.stop_price!
  }
  const [had, beside] = [standing(part, lines), standing(other, others)]
  const [was, rest] = [had, beside].map(x => (x == null ? null : Number(x)))
  const [stop, target] = part === 'stop' ? [at, rest] : [rest, at]
  if (lines.length && lines.every(x => Number(x.stop_price) === at)) return { stop, target }
  /** Each line as it has to stand afterwards. */
  const wants = [{ part, to: line, at }]
  if (beside != null && rest != null) wants.push({ part: other, to: beside, at: rest })

  const builder = builderOf(wallet, r)
  const fee = feeWith(account && Number(account.taker_fee) > 0 ? Number(account.taker_fee) : TAKER_FEE, builder)
  const away = part === 'stop' && !isCloser(side, was, at)
  // How far it would move can't be told from a stop the list doesn't show.
  if (away && !lines.length) throw new Error('The exchange doesn’t show the stop you just set yet. Try again in a moment.')
  const further = away ? await furtherAway(wallet, r, { ...trade, symbol }, line, { account, positions, orders, since }, fee) : null

  /** What you changed since you asked: a key you took back, or the limits a move further away was checked against. */
  const off = () => {
    const x = accountRow(wallet)
    if (!isBound(x) || x.agent_wallet !== r.agent_wallet) return 'Your trading key was taken back, so nothing was sent.'
    return further && x.mine !== r.mine ? 'Your limits changed on the way, so your stop stayed where it was.' : null
  }
  const row = db()
    .transaction(() => {
      const no = waits() ?? its() ?? off()
      if (no) throw new Error(no)
      further?.fits()
      return Number(db().prepare("INSERT INTO live_moves (wallet, symbol, part, was, price, beside, extra, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', ?)").run(wallet, symbol, part, was, line, beside, further?.extra ?? 0, now()).lastInsertRowid)
    })
    .immediate()
  // What the last move left showing says nothing about this one.
  const key = `${wallet}:${symbol}:${side}:${part}`
  justMoved.delete(key)
  const done = (state: 'sent' | 'failed' | 'unknown', error: string | null = null) => {
    db().prepare('UPDATE live_moves SET state = ?, error = ?, done_at = ? WHERE id = ?').run(state, error?.slice(0, 300) ?? null, now(), row)
    forgetReads(wallet)
  }
  /** Whether it's still open: false for sure when a list that has every other position hasn't got it, null when nobody says. */
  const isThere = async () => {
    const all = await allPositions(wallet).catch(() => null)
    return all && all.some(x => x.symbol === symbol && x.side === p.side && Math.abs(x.created_at - p.created_at) <= 10_000)
  }
  const itClosed = () => new NoPositionError(`Your ${symbol} ${side} has closed, so there’s no ${word} to move.`)
  const closed = async () => ((await isThere()) === false ? itClosed() : null)

  let answered = true
  try {
    await withSigner(wallet, r.agent_wallet, async s => {
      const set = (x: Part) => wants.find(w => w.part === x)?.to ?? null
      let code = builder?.code ?? null
      let closing = p.side === 'bid' ? ('ask' as const) : ('bid' as const)
      for (;;) {
        // The last thing before it goes, with nothing waited for after it.
        const no = off()
        if (no) throw new Error(no)
        try {
          await setPositionLines(s, { symbol, side: closing, stopLoss: set('stop'), takeProfit: set('target'), builderCode: code }, () => !off())
          if (builder && !code) forgetBuilder(wallet)
          return
        } catch (e) {
          // No answer isn't a no: its own list says, below.
          if (!(e instanceof PacificaError) || timedOut(e)) return void (answered = false)
          if (code && builderRefused(e.status, e.reason)) {
            code = null
            continue
          }
          if (!/position/i.test(e.reason)) throw e
          const open = (await isThere()) ?? (await sleep(700).then(isThere))
          if (open === false) throw itClosed()
          // Without a list that has it nothing more goes: the other way below is also the one of a trade the other way round.
          if (open == null) throw new Error(`Your ${word} didn’t move. The exchange can’t say right now whether your ${symbol} ${side} is still open. Try again in a moment.`)
          // It's there, and the exchange looks for one on the other side: its example names the side that closes a
          // position, its docs the position's own. Nothing happened, so it goes once more that way.
          if (closing === p.side) throw e
          closing = p.side
        }
      }
    })
  } catch (e) {
    const msg = e instanceof PacificaError ? `Your ${word} didn’t move: ${pacReason(e)}.` : e instanceof Error ? e.message : `Your ${word} didn’t move.`
    done('failed', msg)
    throw e instanceof NoPositionError ? e : new Error(`${msg}${tryIn(e)}`)
  }

  /** A list with every line where it has to stand. One without it leaves things out, so it says nothing about the old one either. */
  const shows = (got: PacOrder[]) => wants.every(w => linesOf(got, p, w.part).some(x => Number(x.stop_price) === w.at))
  let list: PacOrder[] | null = null
  for (const ms of LOOKS) {
    await sleep(ms)
    const got = await pacOpenOrders(wallet).catch(() => null)
    if (!got || !shows(got)) continue
    list = got
    break
  }
  if (!list) {
    const over = await closed()
    const msg = over?.message ?? (answered ? `The exchange took your new ${word} and doesn’t show it yet. Look again in a moment.` : `The exchange didn’t answer, so your ${word} may or may not have moved. Look again in a moment.`)
    done(over ? 'failed' : 'unknown', msg)
    throw over ?? new Error(msg)
  }

  /** The ones that still stand beside the new one and are older than it. One you set on the exchange's own app since is not. */
  const gone = new Set<number>()
  const older = (seen: PacOrder[]) =>
    wants.flatMap(w => {
      const here = linesOf(seen, p, w.part).filter(x => isWhole(x, p) && !gone.has(x.order_id))
      const keep = here.filter(x => Number(x.stop_price) === w.at).sort((a, b) => b.created_at - a.created_at)[0]
      return keep ? here.filter(x => x !== keep && x.created_at <= keep.created_at) : []
    })
  for (let i = 0; i < 3 && older(list).length; i++) {
    if (i) {
      await sleep(500)
      const got = await pacOpenOrders(wallet).catch(() => null)
      if (got && shows(got)) list = got
    }
    for (const x of older(list)) await withSigner(wallet, r.agent_wallet, s => cancelStopOrder(s, symbol, x.order_id)).then(() => gone.add(x.order_id), () => {})
  }
  done('sent')
  event(wallet, 'live_move', was == null ? `You set a ${word} on your ${symbol} ${side}, at $${line}.` : `You moved the ${word} of your ${symbol} ${side} from $${was} to $${line}.`)
  const left = older(list)[0]
  // Its stop can have filled meanwhile, and both lines gone with it.
  const over = left && (await closed())
  if (over) throw over
  if (left) throw new Error(`Your new ${partWord(left.order_type.startsWith('take_profit') ? 'target' : 'stop')} is set, but the old one at $${left.stop_price} is still there too, and the nearer one fills first. Try again in a moment.`)
  if (justMoved.size > 1_000) for (const [k, v] of justMoved) if (Date.now() - v.at > JUST_MOVED_MS) justMoved.delete(k)
  for (const w of wants) justMoved.set(`${wallet}:${symbol}:${side}:${w.part}`, { at: Date.now(), openedAt: Math.floor(p.created_at / 1000), price: w.at })
  return { stop, target }
}

/**
 * A stop further away: what it adds to what the open trades can still lose, and the day's check, once more in the write
 * that records the move (`fits`). Throws, in a sentence, when the trade could lose more than your limit there, or the day
 * end past its stop.
 */
async function furtherAway(
  wallet: string,
  r: AccountRow,
  trade: OpenTrade & { symbol: string },
  line: string,
  seen: { account: PacAccount | null; positions: PacPosition[]; orders: PacOrder[]; since: number },
  fee: number,
): Promise<{ extra: number; fits: () => void }> {
  const { account, positions, orders, since } = seen
  if (!account || leavesOut(account, positions)) throw new Error(LEFT_OUT.you)
  const equity = Number(account.account_equity)
  const today = await todayOf(wallet, r, equity, { fresh: true, ages: AN_ORDER })
  const stopUsd = today.stops.you
  if (today.mineStopped || (stopUsd != null && today.pnl != null && stoppedToday(today.pnl, stopUsd))) throw new Error('The account reached your day stop, so until 00:00 UTC a stop can move closer, not further away.')
  if (today.pnl == null && stopUsd != null) throw new Error('Today’s result couldn’t be read just now, so your day stop can’t be checked. Your stop stayed where it was. Try again in a moment.')
  const [loses, most] = [losesAt(trade, Number(line), fee), riskCapUsd(equity, today.mine)]
  if (loses > most + 0.005) throw new Error(`With its stop there, this trade could lose ${usd(loses)}. Your limit is ${usd(most)} a trade (${+(today.mine.riskPct * 100).toFixed(1)}% of your account).`)
  const marks = await pacPrices(2_000).catch(() => null)
  const risk = (os: PacOrder[]) => withWaits(wallet, positions, openRisk(positions, os, x => (x === trade.symbol ? trade.price : marks?.get(x)?.mark), fee))
  const mine = linesOf(orders, { symbol: trade.symbol, side: trade.side === 'long' ? 'bid' : 'ask' }, 'stop')
  const then = risk([...orders.filter(x => !mine.includes(x)), { ...mine[0], stop_price: line }])
  const fits = (sent: number) => {
    const end = pastDayStop({ pnl: today.pnl, open: { ...then, usd: then.usd + sent }, worstUsd: 0, stopUsd })
    if (end != null) throw new Error(`With its stop there, the day would be down ${usd(-end)} if every open trade ${then.waits ? `and ${waitsWords(then.waits)} hit their stops` : 'hit its stop'}, past your day stop of −${usd(stopUsd ?? 0)}.${noStopWords(then)}`)
  }
  fits(0)
  return { extra: Math.max(0, then.usd - risk(orders).usd), fits: () => fits(onTheirWay(wallet, positions, fee, since)) }
}

// ---- proposals: your agent asks first ----

/** Place it or Skip this one. Placing goes through the same checked order path, as your agent's order. */
export async function answerProposal(wallet: string, id: number, answer: 'place' | 'skip'): Promise<{ orderId: number | null; fill: number | null; row: number } | null> {
  ensure()
  const p = db().prepare('SELECT * FROM live_proposals WHERE id = ? AND wallet = ?').get(id, wallet) as ProposalRow | undefined
  if (!p) throw new Error('That question isn’t here anymore.')
  const t = now()
  if (p.status === 'pending' && p.expires_at <= t) {
    db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ?").run(id)
    throw new Error('That question ran out. Your agent asks again if the setup comes back.')
  }
  if (p.status !== 'pending') throw new Error(p.status === 'placed' || p.status === 'placing' ? 'You already placed this one.' : p.status === 'skipped' ? 'You skipped this one.' : 'That question ran out. Your agent asks again if the setup comes back.')
  if (answer === 'skip') {
    db().prepare("UPDATE live_proposals SET status = 'skipped', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id)
    event(wallet, 'live_skip', `You skipped your agent’s ${p.side} on ${p.symbol}. It won’t ask about ${p.symbol} again for an hour.`, { proposal: id, symbol: p.symbol, side: p.side })
    step(wallet, 'real', 'propose', `You skipped my ${p.symbol} ${p.side}.`, { key: `lp-skip:${id}`, at: t, skipped: true, ref: { proposalId: id, symbol: p.symbol } })
    return null
  }
  if (answer !== 'place') throw new Error('Place it or skip this one.')
  // What would close it has come true since it asked: the trade would only close again, so your yes comes too late.
  const over = await overAlready(p.symbol, leaveFrom(p.leave_by), p.side)
  if (over) {
    if (db().prepare("UPDATE live_proposals SET status = 'expired', expires_at = ? WHERE id = ? AND status = 'pending'").run(now(), id).changes === 1) step(wallet, 'real', 'propose', passedOver(p.symbol, over), { key: `lp-over:${id}`, skipped: true, ref: { proposalId: id, symbol: p.symbol } })
    throw new Error(`What closes this trade came true already (${over}), so nothing was sent. Your agent asks again if the setup comes back.`)
  }
  // Claim it first, so two taps can't place it twice.
  if (db().prepare("UPDATE live_proposals SET status = 'placing', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id).changes !== 1) throw new Error('You already answered this one.')
  try {
    const res = await placeOrder(wallet, 'agent', { symbol: p.symbol, side: p.side, marginUsd: p.margin_usd, leverage: p.leverage, stopPrice: p.stop, targetPrice: p.target, why: p.why, by: p.by ?? 'rules', leave: leaveFrom(p.leave_by), proposal: { id: p.id, worstUsd: p.worst_usd } }, { waitFill: true })
    db().prepare("UPDATE live_proposals SET status = 'placed', order_row = ? WHERE id = ?").run(res.row, id)
    return { orderId: res.orderId, fill: res.fill, row: res.row }
  } catch (e) {
    // It asks again, unless its order may still fill: then ./closes.ts (reconcileOrders) finds out which it was.
    if (!db().prepare("SELECT 1 FROM live_orders WHERE proposal_id = ? AND state IN ('sending', 'unknown') LIMIT 1").get(id)) {
      db().prepare("UPDATE live_proposals SET status = CASE WHEN expires_at > ? THEN 'pending' ELSE 'expired' END WHERE id = ? AND status = 'placing'").run(now(), id)
    }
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
  // A hair over, so 19.99 (1998.9999… cents to a computer) stays what you typed.
  const amount = Math.floor(Number(amountIn) * 100 + 1e-6) / 100
  if (!Number.isFinite(amount) || amount <= WITHDRAW_FEE_USD) throw new Error(`Withdrawals have a $${WITHDRAW_FEE_USD} fee, so withdraw more than $${WITHDRAW_FEE_USD}.`)
  const account = await pacAccount(wallet).catch(() => {
    throw new Error('The exchange didn’t answer. Try again in a moment.')
  })
  if (!account) throw new Error('There’s no USDC in your account yet.')
  const free = Number(account.available_to_withdraw)
  if (!(amount <= free + 1e-9)) {
    const holds = [...(account.positions_count > 0 ? ['open positions'] : []), ...(waitingFor(wallet).length ? ['the orders you have waiting'] : [])]
    throw new Error(`You can withdraw up to ${usd(Number.isFinite(free) ? Math.max(0, free) : 0)} right now${Number(account.account_equity) > free + 0.01 ? `: the rest is holding ${holds.length ? holds.join(' and ') : 'open positions'}` : ''}.`)
  }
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
  // Taken, with or without a number of its own: `ref` is null only for one it never answered.
  db().prepare('UPDATE live_activity SET ref = ?, updated_at = ? WHERE id = ?').run(String(res?.batch_nonce ?? ''), now(), row)
  forgetReads(wallet)
  const fee = Number(res?.fee_amount ?? WITHDRAW_FEE_USD)
  event(wallet, 'live_withdraw', `You asked to withdraw ${usd(Number(o.amount))} to your wallet. The fee is ${usd(Number.isFinite(fee) ? fee : WITHDRAW_FEE_USD)}.`)
  return { requested: o.amount, fee: Number.isFinite(fee) ? fee : WITHDRAW_FEE_USD }
}

const RPC = process.env.SOLANA_RPC ?? 'https://api.mainnet-beta.solana.com'

/** A deposit's status on Solana: confirmed, failed, or none there (`none`). `unknown` is no answer, or not settled yet. Read-only. */
async function txStatus(sig: string): Promise<'ok' | 'failed' | 'none' | 'unknown'> {
  try {
    const [ok, s] = await deadline(8_000, async signal => {
      const r = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignatureStatuses', params: [[sig], { searchTransactionHistory: true }] }),
        signal,
      })
      return [r.ok, ((await r.json()) as { result?: { value?: ({ err: unknown; confirmationStatus?: string } | null)[] } }).result?.value?.[0]] as const
    })
    if (!s) return ok && s === null ? 'none' : 'unknown'
    if (s.err) return 'failed'
    return s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized' ? 'ok' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** USDC went in from here at that moment or after it (ms). */
const paidIn = (wallet: string, since: number) => db().prepare("SELECT 1 FROM live_activity WHERE wallet = ? AND kind = 'deposit' AND updated_at >= ? LIMIT 1").get(wallet, Math.floor(since / 1000)) != null

/**
 * How long after one look for money on its way comes the next. It shows within minutes, and what hasn't in ten is looked
 * for now and then: each look is one of the exchange's costliest reads, out of the same window as an order.
 */
const nextLookMs = (ageSec: number) => (ageSec < 600 ? 8_000 : ageSec < 3_600 ? 60_000 : 600_000)

/** Pending deposits and withdrawals, matched against Pacifica's balance history. */
async function reconcile(wallet: string) {
  const pending = db().prepare("SELECT * FROM live_activity WHERE wallet = ? AND status = 'pending' ORDER BY at ASC").all(wallet) as ActivityRow[]
  if (!pending.length || Date.now() - (lastReconcile.get(wallet) ?? 0) < nextLookMs(now() - pending.at(-1)!.at)) return
  lastReconcile.set(wallet, Date.now())
  const history = await balanceHistory(wallet, 5_000).catch(() => null)
  // Each history entry matches one deposit or withdrawal at most, across passes too.
  const used = new Set((db().prepare('SELECT kind, matched FROM live_activity WHERE wallet = ? AND matched IS NOT NULL').all(wallet) as { kind: string; matched: string }[]).map(x => `${x.kind}:${x.matched}`))
  const t = now()
  // The newest entries first. A withdrawal's may be with its fee or without: the one with exactly its amount goes before.
  const entries = (history ?? []).slice().reverse()
  const done = new Set<number>()
  // One you sent again after no answer has a twin beside it. The one that's known to have gone (Pacifica took it, or Solana
  // has it) finds its entry first: the other would take it, and leave this one waiting for good.
  const onSolana = new Map<number, Awaited<ReturnType<typeof txStatus>>>()
  for (const a of pending) if (a.kind === 'deposit' && a.tx && pending.some(b => b.id !== a.id && b.kind === a.kind && Math.abs(b.amount - a.amount) < 0.011)) onSolana.set(a.id, await txStatus(a.tx))
  const went = (a: ActivityRow) => (a.kind === 'withdraw' ? a.ref != null : onSolana.get(a.id) === 'ok')
  const inTurn = [...pending.filter(went), ...pending.filter(a => !went(a))]
  for (const off of [0, WITHDRAW_FEE_USD]) {
    for (const a of inTurn) {
      if (done.has(a.id)) continue
      const hit = entries.find(
        h =>
          !used.has(`${a.kind}:${h.at}`) &&
          (a.kind === 'deposit'
            ? h.event === 'deposit' && Math.abs(h.amount - a.amount) < 0.011 && h.at >= (a.at - 300) * 1000
            : h.event === 'withdraw' && Math.abs(Math.abs(h.amount) - a.amount) <= off + 0.011 && h.at >= (a.at - 120) * 1000),
      )
      if (!hit) continue
      used.add(`${a.kind}:${hit.at}`)
      done.add(a.id)
      db().prepare("UPDATE live_activity SET status = 'done', matched = ?, updated_at = ? WHERE id = ?").run(`${hit.at}`, t, a.id)
    }
  }
  const ends = (a: ActivityRow, status: 'done' | 'failed', error: string | null = null) => db().prepare('UPDATE live_activity SET status = ?, error = ?, updated_at = ? WHERE id = ?').run(status, error, t, a.id)
  for (const a of pending) {
    if (done.has(a.id)) continue
    const aDay = t - a.at > 86_400
    // A day on. One Pacifica took has gone, under another amount than was asked for; one it never answered, and its
    // history doesn't show, never went.
    if (a.kind === 'withdraw' && aDay && a.ref != null) ends(a, 'done')
    else if (a.kind === 'withdraw' && aDay && history) ends(a, 'failed', 'Your account’s history doesn’t show it.')
    if (a.kind === 'deposit' && a.tx && t - a.at > 90) {
      const s = onSolana.get(a.id) ?? (await txStatus(a.tx))
      if (s === 'failed') ends(a, 'failed', 'The transaction failed on Solana.')
      // Only when both have answered: no answer isn't a no.
      else if (s === 'none' && history && t - a.at > 900) ends(a, 'failed', 'Solana has no record of it.')
      else if (s === 'ok' && aDay) ends(a, 'done')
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
  atPrice: [],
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
    error: o.error ?? (stale ? 'No answer was recorded. Check your positions.' : o.close_reason === 'unfilled' ? 'The exchange took it and never filled it.' : null),
    ...(stale || o.state === 'unknown' ? { unsure: true } : o.state === 'sending' ? { sending: true } : {}),
    at: o.at,
    kind: o.reduce_only ? 'close' : 'open',
    ...(o.closed_at != null && o.close_reason && o.close_reason !== 'unfilled' ? { closed: { at: o.closed_at, exit: o.exit, pnl: o.pnl, how: o.close_reason } } : {}),
  }
}

/** A stop or take profit as it shows, and whether the last list read left it out. */
type Held = { at: number | null; missed: boolean }
type Stops = { openedAt: number | null; row?: number; stop: Held; target: Held }
/** Each wallet's stops and take profits as they last showed, by position, and the list they were read from. */
const stopsKept = new Map<string, { list: PacOrder[]; at: number; by: Map<string, Stops> }>()
/** For this long after an order opened a position, what went out with it stands in until the exchange's list shows it. */
const JUST_OPENED_SEC = 60

const priceOf = (s: string | null): Held => ({ at: s == null ? null : Number(s), missed: false })
/** One that was there is gone once two lists in a row leave it out: right after a fill, or now and then, one does. */
const heldOn = (was: Held | undefined, shown: number | null): Held => (shown != null ? { at: shown, missed: false } : was?.at != null && !was.missed ? { at: was.at, missed: true } : { at: null, missed: true })

/** A trade of its own with a way out you gave it: how that says it closes, and what of it has just come true. */
function withItsWay(p: RealPosition, row: OrderRow | undefined): RealPosition {
  const leave = row?.who === 'agent' ? leaveFrom(row.leave_by) : null
  const closes = closesWords(leave, p.side)
  if (!closes) return p
  const closing = parseJson<{ words: string }>(row!.leave_now ?? null)?.words
  return { ...p, target: shownTarget(leave, p.entry, p.target), closes, ...(closing ? { closing } : {}) }
}

/** The open positions with the stops and take profits that stand, given one more list of open orders (null: it couldn't be read). `row`: the order of ours that opened it. */
function withStops(wallet: string, list: PacOrder[] | null, positions: { out: RealPosition; row?: OrderRow }[]): RealPosition[] {
  const last = stopsKept.get(wallet)
  const by = new Map<string, Stops>()
  const shown = positions.map(({ out: p, row }) => {
    const key = `${p.symbol}:${p.side}`
    const kept = last?.by.get(key)
    const same = kept && kept.row === row?.id && Math.abs((kept.openedAt ?? 0) - (p.openedAt ?? 0)) <= 10 ? kept : undefined
    const was = same ?? (row && now() - row.at < JUST_OPENED_SEC ? { openedAt: p.openedAt, row: row.id, stop: priceOf(row.stop), target: priceOf(row.target) } : undefined)
    // The list it was read from already, or none this time: it stays as it is.
    const is = list == null || (same && list === last?.list) ? was : { openedAt: p.openedAt, row: row?.id, stop: heldOn(was?.stop, p.stop), target: heldOn(was?.target, p.target) }
    const moved = (part: Part): Held | null => {
      const m = justMoved.get(`${wallet}:${key}:${part}`)
      return m && Date.now() - m.at < JUST_MOVED_MS && Math.abs(m.openedAt - (p.openedAt ?? 0)) <= 10 ? { at: m.price, missed: false } : null
    }
    const [stop, target] = [moved('stop') ?? is?.stop, moved('target') ?? is?.target]
    if (!is && !stop && !target) return withItsWay(p, row)
    const at = { openedAt: p.openedAt, row: row?.id, stop: stop ?? { at: p.stop, missed: false }, target: target ?? { at: p.target, missed: false } }
    by.set(key, at)
    return withItsWay({ ...p, stop: at.stop.at, target: at.target.at }, row)
  })
  const from = list ?? last?.list
  if (from) stopsKept.set(wallet, { list: from, at: Date.now(), by })
  if (stopsKept.size > 2_000) for (const [k, v] of stopsKept) if (Date.now() - v.at > 600_000) stopsKept.delete(k)
  return shown
}

/** The stop and take profit of a position as they last went out from here: with the order that opened it, or moved since. */
function ourLines(row: OrderRow | undefined): [number | null, number | null] {
  if (!row) return [null, null]
  const last = (part: Part) => lastMove(row.wallet, row.symbol, part, row.at)?.price ?? row[part]
  const price = (s: string | null) => (s ? Number(s) : null)
  return [price(last('stop')), price(last('target'))]
}

/** A list of positions on a screen can be from this long before a close. */
const LIST_LAGS_SEC = 20
/**
 * Whether your agent's own part of a position has closed while the position is still there: you had added to it, so what's
 * left is yours, with the lines on it, and yours to change. A list from just before its close still shows all of it, and
 * that's its trade closing: `lags` is how old the list can be, in seconds, and 0 for one the exchange gave just now.
 */
function itsPartClosed(o: Pick<OrderRow, 'wallet' | 'who' | 'symbol' | 'at' | 'closed_at'>, p: PacPosition, lags = LIST_LAGS_SEC): boolean {
  if (o.who !== 'agent') return false
  if (o.closed_at != null && now() - o.closed_at >= lags) return true
  // A close that went through is for all that was its own (closePosition), and is known before its end is read. The
  // position is smaller since, in a list that isn't from before it, unless you've added to it again.
  const last = itsLastClose(o.wallet, o.symbol, o.at)
  return last != null && (last.state === 'sent' || last.rest === 0) && Number(last.amount) < Number(last.held) && (Number(p.amount) < Number(last.held) || now() - last.at >= LIST_LAGS_SEC)
}

/** Our orders that can have opened a position, however many came after it: the ones of about when it opened, or the last few on its market when nobody has said when that was. */
const rowsOn = (wallet: string, p: PacPosition) =>
  (p.created_at
    ? db().prepare('SELECT * FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 0 AND ABS(at - ?) <= 300 ORDER BY id DESC').all(wallet, p.symbol, Math.floor(p.created_at / 1000))
    : db().prepare('SELECT * FROM live_orders WHERE wallet = ? AND symbol = ? AND reduce_only = 0 ORDER BY id DESC LIMIT 20').all(wallet, p.symbol)) as OrderRow[]

/**
 * The order of ours that opened a position (./own.ts), or undefined for one opened elsewhere. While nobody has said when it
 * opened, it's the newest of ours on its market and side that hasn't closed: a market holds one position at a time. One that
 * nobody has confirmed yet counts, after those that were: a position there as it went out is what it opened.
 */
const openerOf = (p: PacPosition, rows: OrderRow[], lags = LIST_LAGS_SEC) => {
  const opened = (x: OrderRow) => !x.reduce_only && x.close_reason !== 'unfilled' && !itsPartClosed(x, p, lags) && (p.created_at ? openedBy(x, p) : x.closed_at == null && x.symbol === p.symbol && (x.side === 'long') === (p.side === 'bid'))
  return rows.find(x => x.order_id != null && opened(x)) ?? rows.find(x => x.order_id == null && (x.state === 'sending' || x.state === 'unknown') && opened(x))
}

function positionOut(p: PacPosition, mark: number | null, leverage: number | null, orders: PacOrder[] | null, row: OrderRow | undefined): RealPosition {
  const side = p.side === 'bid' ? 'long' : 'short'
  const amount = Number(p.amount)
  const entry = Number(p.entry_price)
  const openedAt = p.created_at ? Math.floor(p.created_at / 1000) : null
  const lev = leverage ?? row?.leverage ?? null
  /** The one that fills first, of those still ahead of the price when there are any. */
  const line = (part: Part) => {
    const all = linesOf(orders ?? [], p, part)
    const ahead = mark == null ? [] : all.filter(o => lineAhead(side, part, Number(o.stop_price), mark))
    return firstToFill(side, part, ahead.length ? ahead : all)
  }
  // Pacifica's open orders are the truth for stops; our record stands in only when they couldn't be read.
  const [stop, target] = orders ? [line('stop'), line('target')] : ourLines(row)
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
  // Before the rows: an order that gets its row right now is in one of the two.
  const placing = lookedAt(wallet)
  if (placing.length) view.placing = placing
  const rows = db().prepare('SELECT * FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 50').all(wallet) as OrderRow[]
  view.key = { bound: isBound(r), boundAt: isBound(r) ? r.bound_at : null, agentWallet: isBound(r) ? r.agent_wallet : null }
  view.declaredAt = r?.declared_at ?? null
  // The mode it acts in: the one you set, once you unlocked it (an older row without an unlock reads as off).
  view.agentMode = r?.unlocked_at ? modeOf(r?.status) : 'off'
  view.test = lastTest(wallet)
  view.mayTest = mayTest(wallet)
  const w = waitingOf(wallet, view.test?.endedAt === null ? view.test.startedAt : (r?.unlocked_at ?? null))
  view.waiting = w ? { changes: w.changes, kept: w.kept, n: w.n, need: w.need, pnl: w.pnl } : null
  view.orders = rows.map(o => orderOut(o, t))
  // Every wallet's Pacifica account is read: an account opened on Pacifica's own app counts too. While someone
  // looks, the live stream follows it (balance, positions, fills); only open orders and leverage are asked for.
  followAccount(wallet)
  const live = streamAccount(wallet)
  // An order of the last ten minutes that the stream doesn't show has closed, or the stream missed it: a read tells, and
  // lets go of a stream that did (noteOpened).
  const missed = live?.positions && rows.some(o => o.state === 'sent' && !o.reduce_only && o.closed_at == null && t - o.at > 15 && t - o.at < 600 && !live.positions.some(p => p.symbol === o.symbol && (p.side === 'bid') === (o.side === 'long')))
  const said = live && (missed || needsOpened(wallet)) ? cached(`opened:${wallet}`, 60_000, () => pacPositions(wallet, { fresh: true })).catch(() => null) : null
  // One whose opening time nobody has said at all, not even an earlier read: that small read is worth a moment.
  if (said && live?.positions.some(p => !p.created_at)) await Promise.race([said, sleep(1_500)])
  const kept = lastGood.get(wallet)
  const fresh = Date.now() - (kept?.at ?? 0) < 180_000 ? kept : undefined
  // Nobody had put USDC in when Pacifica last said, and nothing has gone in from here since. While it doesn't answer that
  // still stands, and one small read says when it's over: an account that isn't there has no trades, orders or settings.
  const asked = live?.info ? pacAccount(wallet) : cached(`acct:${wallet}`, 5_000, () => pacAccount(wallet))
  const none = fresh != null && fresh.account == null && !live?.info && !live?.positions.length && !paidIn(wallet, fresh.at) && (await asked.catch(() => null)) == null
  const [account, positions, orders, leverages, prices] = await Promise.allSettled([
    asked,
    none ? [] : live ? pacPositions(wallet) : cached(`pos:${wallet}`, 4_000, () => pacPositions(wallet)),
    none ? [] : cached(`ord:${wallet}:${live?.fills ?? 0}`, live ? 10_000 : 4_000, () => pacOpenOrders(wallet)),
    // One of Pacifica's costliest reads, for something only an order changes: read again after each fill, or now and then.
    none ? new Map<string, { leverage: number; isolated: boolean }>() : cached(`lev:${wallet}:${live?.fills ?? 0}`, live ? 300_000 : 30_000, () => pacLeverages(wallet)),
    pacPrices(3_000),
  ])
  // A read that failed never shows as an empty account or a closed trade: the last good answer stands in,
  // marked stale, so the screen keeps what it had.
  let acct = settled(account)
  let pos = settled(positions)
  const ords = settled(orders)
  if (account.status === 'rejected') {
    acct = fresh?.account ?? null
    if (!none) view.stale = { ...view.stale, account: true }
  }
  // A list read out short, against the account's own count, isn't an answer either. (The stream counts a moment late, so
  // its list stands on its own.)
  const short = !live && account.status === 'fulfilled' && positions.status === 'fulfilled' && leavesOut(acct, pos ?? [])
  if (positions.status === 'rejected' || short) {
    pos = fresh?.positions ?? pos ?? []
    view.stale = { ...view.stale, positions: true }
  }
  if (account.status === 'fulfilled' && positions.status === 'fulfilled' && !short) lastGood.set(wallet, { account: acct, positions: pos ?? [], at: Date.now(), day: kept?.day })
  if (lastGood.size > 2_000) for (const [k, v] of lastGood) if (Date.now() - v.at > 600_000) lastGood.delete(k)
  if (acct) {
    view.account = { balance: Number(acct.balance), equity: Number(acct.account_equity), available: Number(acct.available_to_spend), withdrawable: Number(acct.available_to_withdraw), ...(Number(acct.taker_fee) > 0 ? { takerFee: Number(acct.taker_fee) } : {}) }
  }
  const markOf = (s: string) => settled(prices)?.get(s)?.mark ?? null
  const levs = settled(leverages)
  view.positions = withStops(
    wallet,
    ords,
    (pos ?? []).map(p => {
      const row = openerOf(p, rowsOn(wallet, p), view.stale?.positions ? Infinity : undefined)
      const out = positionOut(p, markOf(p.symbol), levs?.get(p.symbol)?.leverage ?? null, ords, row)
      // What an order of yours at a price has only just filled isn't among your orders yet: it's yours all the same.
      if (!row && waitingOn(wallet, p.symbol)?.side === out.side) out.who = 'you'
      return { out, row }
    }),
  )
  view.atPrice = atPriceView(wallet, isBound(r))

  await reconcile(wallet).catch(() => {})
  const today = await todayOf(wallet, r, acct ? Number(acct.account_equity) : null, { kept: account.status === 'rejected' })
  // A day that couldn't be read keeps its last reading, or says nothing: never $0.00 as if nothing had happened.
  const last = lastGood.get(wallet)
  if (last && today.pnl != null) last.day = { n: utcDay(t), pnl: today.pnl }
  const pnl = today.pnl ?? (last?.day?.n === utcDay(t) ? last.day.pnl : acct ? null : 0)
  view.today = { pnl: pnl == null ? null : Math.round(pnl * 100) / 100, stopped: today.stopped, mineStopped: today.mineStopped, stopUsd: today.stops.you, agentStopUsd: today.stops.agent }
  view.limits = { ...REAL_LIMITS, perTradeUsd: today.size.perTradeUsd, dailyLossUsd: today.size.dayStopUsd }
  view.builder = BUILDER ? { fee: BUILDER.fee, words: feeWords(BUILDER.fee), approved: Boolean(builderOf(wallet, r ?? null)) } : null
  view.size = sizeView(today.size)

  const proposals = db().prepare("SELECT * FROM live_proposals WHERE wallet = ? AND status = 'pending' AND expires_at > ? ORDER BY id DESC LIMIT 10").all(wallet, t) as ProposalRow[]
  view.proposals = proposals.map(
    (p): RealProposal => ({ id: p.id, symbol: p.symbol, side: p.side, marginUsd: p.margin_usd, leverage: p.leverage, stop: p.stop, target: p.target, worstUsd: p.worst_usd, why: p.why, at: p.at, expiresAt: p.expires_at }),
  )
  const activity = db().prepare('SELECT * FROM live_activity WHERE wallet = ? ORDER BY id DESC LIMIT 30').all(wallet) as ActivityRow[]
  view.activity = activity.map((a): RealActivity => ({ kind: a.kind, amount: a.amount, tx: a.tx, at: a.at, status: a.status, ...(a.kind === 'withdraw' && a.status === 'pending' ? { unsure: a.ref == null } : {}) }))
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

/** Its newest real loss, one its own rule closed only if that's waited after too (lib/agent/own.ts, onlyStops): as its practice and past prices wait. */
function lastRealLoss(wallet: string, ruled: boolean): { id: number; symbol: string; pnl: number; closedAt: number } | null {
  const r = db().prepare("SELECT id, symbol, pnl, closed_at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NOT NULL AND pnl IS NOT NULL AND close_reason != 'unfilled' AND pnl < 0 AND (? OR close_reason != 'rule') ORDER BY closed_at DESC, id DESC LIMIT 1").get(wallet, ruled ? 1 : 0) as { id: number; symbol: string; pnl: number; closed_at: number } | undefined
  return r ? { id: r.id, symbol: r.symbol, pnl: r.pnl, closedAt: r.closed_at } : null
}

/** How long an end nobody can read holds its next trade: the longest wait after a loss there is. After that it couldn't matter. */
const HOLD_SEC = (AGENT_LIMITS.cooldownMin[1] + 15) * 60
/** How long one put down as not filled holds it: until the look for its fill after GIVE_UP_SEC has been made. */
const NO_FILL_SEC = GIVE_UP_SEC + 90

/**
 * One of its real trades has closed, or may have, and how it went isn't written down yet (./closes.ts reads it): its
 * position is gone, or hasn't shown yet: a stop can fill within a second; or its own close went out, with what you had added
 * to it still open. 'changed': its position is there, and something changed in it that the history doesn't explain; or one
 * is there that may be yours, opened after its own had closed, and the fills haven't said yet whose it is.
 * 'unsure': all there is of that is an order nobody has confirmed, or one with no fill in a history that can still be late:
 * it may have opened and hit its stop within minutes. `row`: the order asking.
 */
function closingNow(wallet: string, open: PacPosition[], t: number, row = 0): 'closed' | 'changed' | 'unsure' | null {
  const rows = db()
    .prepare(
      `SELECT id, symbol, side, amount, at, pos_ms, state,
         EXISTS (SELECT 1 FROM live_orders c WHERE c.wallet = o.wallet AND c.symbol = o.symbol AND c.who = 'agent' AND c.reduce_only = 1 AND c.state != 'failed' AND c.held IS NOT NULL AND c.at >= o.at) AS closing
       FROM live_orders o WHERE wallet = ? AND id != ? AND who = 'agent' AND reduce_only = 0 AND closed_at IS NULL AND COALESCE(open_seen, at) > ?
         AND (state != 'failed' OR (order_id IS NULL AND error = ? AND at > ?))`,
    )
    .all(wallet, row, t - HOLD_SEC, NO_FILL, t - NO_FILL_SEC) as (Pick<OrderRow, 'id' | 'symbol' | 'side' | 'amount' | 'at' | 'pos_ms' | 'state'> & { closing: number })[]
  const there = (o: (typeof rows)[number]) => open.find(p => openedBy(o, p))
  const gone = (o: (typeof rows)[number]) => o.closing !== 0 || !there(o)
  const not = rows.filter(o => gone(o) || unread.has(o.id) || !surelyIts(o, there(o)!))
  if (!not.length) return null
  const taken = not.filter(o => o.state === 'sent')
  return !taken.length ? 'unsure' : taken.some(gone) ? 'closed' : 'changed'
}

/** An order of its failed on this market: it leaves it alone for 15 minutes, or two when the exchange was only busy. */
function recentlyFailed(wallet: string, symbol: string, t: number): boolean {
  return Boolean(
    db()
      .prepare("SELECT 1 FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'agent' AND error IS NOT NULL AND at > CASE WHEN error LIKE ? THEN ? ELSE ? END LIMIT 1")
      .get(wallet, symbol, `%${BUSY}%`, t - 120, t - 900),
  )
}

/** One account's look broke off: the engine's log keeps why, and a running test says it looks again. */
function lookFailed(wallet: string, e: unknown) {
  console.error('real look', e instanceof Error ? e.message : e)
  try {
    const test = runningTest(wallet)
    if (test) noteTest(test.id, { text: e instanceof BusyError || e instanceof ExchangeBusyError ? 'The exchange was busy, so it placed nothing. It looks again in a minute.' : 'Its last look didn’t finish. It looks again in a minute.' })
  } catch {
    // The database was busy too: the next look says how it went.
  }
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
  const leave = leaveFrom(p.leave_by)
  const closes = closesWords(leave, p.side)
  const far = onlyFar(leave, (p.best_usd ?? 0) / (p.margin_usd * p.leverage))
  return {
    id: p.id,
    account: 'real',
    symbol: p.symbol,
    marketId: p.market_id,
    side: p.side,
    marginUsd: p.margin_usd,
    leverage: p.leverage,
    stop: p.stop,
    target: far ? null : p.target,
    worstUsd: p.worst_usd,
    bestUsd: far ? null : (p.best_usd ?? null),
    ...(closes ? { closes } : {}),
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
  if (!p) throw new Error('That question isn’t here anymore.')
  if (p.status === 'pending' && p.expires_at <= now()) {
    db().prepare("UPDATE live_proposals SET status = 'expired' WHERE id = ? AND status = 'pending'").run(id)
    throw new Error('That question ran out. Your agent asks again if the setup comes back.')
  }
  if (p.status !== 'pending') throw new Error(p.status === 'skipped' ? 'You skipped this one.' : p.status === 'expired' ? 'That question ran out. Your agent asks again if the setup comes back.' : 'You already placed this one.')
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
  const open = account ? await Promise.all([pacPositions(wallet), pacOpenOrders(wallet), pacPrices(2_000)]).then(([ps, os, pr]) => withWaits(wallet, ps, openRisk(ps, os, x => pr.get(x)?.mark, fee))).catch(() => null) : null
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
 * Why a live test could place its order on none of these pairs now: the smallest one loses more at its stop than your
 * limits let a trade lose, it isn't covered by your free USDC, or it could take the day past its stop. Null when one fits.
 */
async function noRoom(
  symbols: string[],
  o: { markets: PacMarket[]; prices: Map<string, { mark: number }>; sizingOn: (info: PacMarket, mark: number) => Parameters<typeof agentSize>[0]; strategy: Strategy; fee: number; cap: ReturnType<typeof agentCap>; pnl: number; stopUsd: number; risk: () => Promise<DayRisk> },
): Promise<TestNote | null> {
  let first: TestNote | null = null
  for (const symbol of symbols) {
    const info = o.markets.find(x => x.symbol === symbol)
    const mark = o.prices.get(symbol)?.mark
    if (!info || !mark || !COINGECKO_ID[symbol]) continue
    const sizing = o.sizingOn(info, mark)
    const size = agentSize(sizing)
    if (!size) {
      const why = agentSizeWhy(sizing)
      // With no limits of yours it would fit: they are what holds it.
      if (why) first ??= { text: why.replace(/ (at|than) my /, ' $1 its ').replace(/ With more USDC, or a higher limit, I can take trades like this\.$/, ' It waits until one fits.'), ...(agentSize({ ...sizing, mine: undefined }) ? { limits: true } : {}) }
      continue
    }
    try {
      const { worstUsd } = buildOrder(info, mark, { side: o.strategy.sides[0] ?? 'long', ...size, stopPct: nearestStop(o.strategy), targetPct: o.strategy.targetPct }, o.fee, o.cap)
      const open = await o.risk()
      const past = (pnl: number) => pastDayStop({ pnl, open, worstUsd, stopUsd: o.stopUsd }) != null
      if (!past(o.pnl)) return null
      const stop = `its day stop of −${usd(o.stopUsd)}`
      first ??=
        open.usd > 0
          ? { text: `With ${andList([...(open.usd - (open.waits?.usd ?? 0) > 0.005 ? ['your open trades'] : []), ...(open.waits ? [waitsWords(open.waits)] : [])])}, one more could take today past ${stop}. It waits until there’s room.` }
          : past(0)
            ? { text: `One loss could be ${usd(worstUsd)}, past ${stop}. It waits until one fits.`, limits: true }
            : { text: `Done for today: another loss could pass ${stop}. It looks again at 00:00 UTC.` }
    } catch (e) {
      if (e instanceof Error) first ??= { text: e.message }
    }
  }
  return first
}

/** "14:05 UTC". */
const clock = (sec: number) => `${new Date(sec * 1000).toISOString().slice(11, 16)} UTC`

/**
 * One look for every account whose agent is on, or in a live test you started (./livetest.ts): then it makes the
 * smallest order each market takes, one at a time, on the pairs it practises, by the rules it had when you started it.
 * Your rules are laid over the strategy, and Claude says yes or no to each setup it finds (with CoinGecko's context; a
 * verdict stands while the setup lasts). A no is a step with Claude's reason. On its own (auto): it places the yes
 * through the checked order path. Ask me first: it writes a proposal instead (one waiting per market, gone after 10
 * minutes) and never orders. Off: nothing. No answer from Claude: nothing either, this time. A look that can't trade
 * says why on a running test.
 */
export async function liveTick(): Promise<{ placed: number; proposed: number }> {
  ensure()
  const t = now()
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(t)
  // A yes whose order went through is placed, also when the app restarted before it could say so.
  const itsOrder = "SELECT MAX(o.id) FROM live_orders o WHERE o.proposal_id = live_proposals.id AND o.reduce_only = 0 AND o.state = 'sent'"
  db().prepare(`UPDATE live_proposals SET status = 'placed', order_row = (${itsOrder}) WHERE status = 'placing' AND (${itsOrder}) IS NOT NULL`).run()
  // One that never became an order (the app restarted first): the market opens again after two minutes. One whose order
  // got no answer waits for lib/live/closes.ts to find out what became of it.
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE status = 'placing' AND answered_at IS NOT NULL AND answered_at <= ? AND NOT EXISTS (SELECT 1 FROM live_orders o WHERE o.proposal_id = live_proposals.id AND o.state IN ('sending', 'unknown'))").run(t - 120)
  const rows = db()
    .prepare("SELECT * FROM live_accounts WHERE (status IN ('auto', 'on', 'ask') OR wallet IN (SELECT wallet FROM live_tests WHERE ended_at IS NULL)) AND bound_at IS NOT NULL AND agent_sealed != ''")
    .all() as AccountRow[]
  if (!rows.length) return { placed: 0, proposed: 0 }
  const all = await Promise.all([pacMarkets(), pacPrices(3_000), busyPairs()]).catch((e: unknown) => {
    for (const r of rows) lookFailed(r.wallet, e)
    return null
  })
  if (!all) return { placed: 0, proposed: 0 }
  const [markets, prices, busy] = all
  let placed = 0
  let proposed = 0
  for (const r of rows) {
    try {
      const ag = agentOf(r.wallet)
      const learnedStrategy = ag?.learned?.strategy
      const test = runningTest(r.wallet)
      const over = test && testOver(test, t)
      if (over) {
        endTest(r.wallet, over, test.id)
        continue
      }
      if (!learnedStrategy || isGuest(r.wallet)) continue
      // What a running test is waiting on, shown on its panel while this look is its last one (./livetestof.ts).
      const waits = (text: string | null, limits = false) => {
        if (test) noteTest(test.id, text == null ? null : { text, ...(limits ? { limits } : {}) })
      }
      if (test) {
        // One at a time, whichever test its open trade was in. One the exchange hasn't confirmed counts as open.
        if (openAgentTrades(r.wallet).length || !testMayOpen(test, t)) {
          waits(null)
          continue
        }
      }
      // Only once you unlocked it (lib/agent/readiness.ts), checked on every look, whatever the stored mode says; or in
      // a live test you started.
      const mode = test ? 'auto' : allowedMode(r.wallet, modeOf(r.status))
      if (mode === 'off') continue
      const c = coached(r.wallet, learnedStrategy, 'real')
      // Real money trades only rules its practice has proved: a change joins after its practice holds up
      // (lib/agent/proven.ts). A live test keeps the rules it was started with the same way.
      const s = provenRules(r.wallet, c.strategy, test ? test.startedAt : (r.unlocked_at ?? 0)).strategy
      const { maxMarginUsd } = c
      // Of your rules and your edit, the ones these rules go by: one still waiting for its practice isn't one of them.
      const rules = c.rulesIn(s)
      // An agent that's on is followed on the live stream, so its looks read no balance or positions from the API.
      followAccount(r.wallet, 10 * 60_000)
      const acct = await pacAccount(r.wallet)
      if (!acct) {
        waits('There’s no USDC in the account.')
        continue
      }
      const equity = Number(acct.account_equity)
      const today = await todayOf(r.wallet, r, equity)
      if (today.stopped) {
        waits('Today’s loss limit is reached. It trades again at 00:00 UTC.')
        continue
      }
      // No reading of today: its day stop can't be checked, so it waits. Said once each half hour.
      if (today.pnl == null) {
        step(r.wallet, 'real', 'manage', 'I couldn’t read today’s result, so I can’t check my day stop. I’m waiting until I can.', { skipped: true, key: `noday:${Math.floor(t / 1800)}` })
        waits('It couldn’t read today’s result, so it can’t check its day stop. It waits until it can.')
        continue
      }
      // After a loss, its wait: the same rule its practice keeps. Said once for each loss.
      const ruled = !onlyStops(s)
      const lost = lastRealLoss(r.wallet, ruled)
      const waitUntil = (x: typeof lost) => (x ? x.closedAt + s.cooldownMin * 60 : 0)
      if (lost && t < waitUntil(lost)) {
        step(r.wallet, 'real', 'manage', `My ${lost.symbol} trade lost ${usd(-lost.pnl)}, so I wait ${s.cooldownMin} minutes before my next one, as my rules say: until ${clock(waitUntil(lost))}.`, { key: `wait:${lost.id}`, ref: { orderId: lost.id, symbol: lost.symbol } })
        waits(`Its last trade lost ${usd(-lost.pnl)}, so it waits ${s.cooldownMin} minutes: until ${clock(waitUntil(lost))}.`)
        continue
      }
      // The stream doesn't say when a position it found already open had opened; a read does.
      const open = await pacPositions(r.wallet, { fresh: needsOpened(r.wallet) })
      // A trade of its own whose position is gone but whose close isn't read yet: it waits for the close (and its
      // wait after a loss) before it looks for the next one.
      if (closingNow(r.wallet, open, t)) continue
      const dayStart = utcDay(t) * 86_400
      const usedToday = (db().prepare("SELECT COUNT(*) AS n FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND state IN ('sending', 'sent', 'unknown') AND at >= ?").get(r.wallet, dayStart) as { n: number }).n
      const waiting = (db().prepare("SELECT symbol FROM live_proposals WHERE wallet = ? AND status IN ('pending', 'placing')").all(r.wallet) as { symbol: string }[]).map(x => x.symbol)
      let room = Math.min(test ? 1 : Infinity, Math.max(0, s.maxPerDay - usedToday - waiting.length))
      if (room <= 0) waits(`${s.maxPerDay === 1 ? 'Its one trade for today is' : `Its ${s.maxPerDay} trades for today are`} done. It looks again at 00:00 UTC.`)
      const fee = feeWith(Number(acct.taker_fee) > 0 ? Number(acct.taker_fee) : TAKER_FEE, builderOf(r.wallet, r))
      // What the open positions could still lose at their stops: read once, the first time a setup needs it.
      let risk: DayRisk | null = null
      let book: PacOrder[] | null = null
      const ordersNow = async () => (book ??= await pacOpenOrders(r.wallet))
      const openNow = async () => (risk ??= withWaits(r.wallet, open, open.length ? openRisk(open, await ordersNow(), x => prices.get(x)?.mark, fee) : { usd: 0, noStop: [] }))
      const halfHour = Math.floor(now() / 1800)
      // Your pairs, then any pair where its practice of your strategy holds up (lib/agent/pairs.ts): same limits, same
      // size. A live test goes where this minute's practice looked, so it reads nothing more, and starts one pair
      // further on each look, so the first of them isn't always the one that trades. A strategy you kept to pairs you
      // named stays on them.
      const own = s.markets.filter(x => x.id.startsWith('pac-'))
      const more = s.only ? [] : busy
      const recs = pairRecords(r.wallet, { basics: false })
      const look = Math.floor(t / 60)
      const reach = test ? practicePairs(own, more, recs, look) : [...own, ...earnedPairs(own, more, recs)].map(pair => ({ pair, yours: true }))
      const k = test && reach.length ? look % reach.length : 0
      const zoneHalf = zoneHalfOf(styleFor(r.wallet))
      let unanswered = 0
      const available = Number(acct.available_to_spend)
      const cap = agentCap(equity, today.mine, today.size.perTradeUsd)
      /** What its order on a pair is sized by. Beyond your own pairs, a busy day there is what a bigger one needs. */
      const sizingOn = (info: PacMarket, mark: number) => {
        const lev = Math.max(1, Math.min(s.leverage, REAL_LIMITS.maxLeverage, today.mine.maxLeverage, info.maxLeverage))
        const thin = own.some(x => x.symbol === info.symbol) ? Infinity : beyondMargin(prices.get(info.symbol)?.volume24h, lev)
        const most = Math.min(maxMarginUsd ?? Infinity, thin)
        return { equity, available, marginPct: s.marginPct, leverage: s.leverage, market: info, mark, maxMarginUsd: Number.isFinite(most) ? most : null, mine: today.mine, stopPct: nearestStop(s), fee, perTradeUsd: today.size.perTradeUsd, smallest: Boolean(test) }
      }
      if (test && room > 0) {
        // Nothing it could place on this look: it says so on its panel, reads no charts and asks Claude nothing.
        const why = await noRoom(reach.map(x => x.pair.id.slice(4)), { markets, prices, sizingOn, strategy: s, fee, cap, pnl: today.pnl, stopUsd: today.stops.agent, risk: openNow })
        waits(why?.text ?? null, why?.limits)
        if (why) continue
      }
      for (const { pair: m, yours } of [...reach.slice(k), ...reach.slice(0, k)]) {
        if (room <= 0) break
        const symbol = m.id.slice(4)
        if (open.some(p => p.symbol === symbol) || waiting.includes(symbol) || recentlyFailed(r.wallet, symbol, t)) continue
        if (mode === 'ask' && recentlyAnswered(r.wallet, symbol, t)) continue
        const info = markets.find(x => x.symbol === symbol)
        const mark = prices.get(symbol)?.mark
        if (!info || !mark) continue
        // Its read of the market, with your marks there as the levels it trades at first.
        const marks = yourLevelsFor(r.wallet, symbol, mark)
        const read = await (yours ? readMarket(m.id, mark, marks, zoneHalf, s.own) : withPriority('background', () => readMarket(m.id, mark, marks, zoneHalf, s.own)))
        if (!read) continue
        const leave = goesWith(s.own, read)
        // Your own conditions coming true is one trade: an order it has sent since is that trade, whatever became of it.
        if (s.entry === 'own' && read.own && db().prepare("SELECT 1 FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'agent' AND reduce_only = 0 AND at >= ? LIMIT 1").get(r.wallet, symbol, Math.floor(read.own.at / 1000))) continue
        const call = decide(s, read)
        if (!call) continue
        readStep(r.wallet, 'real', symbol, call.side, call.why)
        // A pair of yours CoinGecko has no price for (a stock, gold, oil): every real order of its is checked against one,
        // so it only practises there. Said once a day, and Claude is asked nothing.
        if (!COINGECKO_ID[symbol]) {
          step(r.wallet, 'real', 'propose', `I passed on ${symbol}: CoinGecko has no price for it, and I check every real order against one. I only practise there.`, { skipped: true, key: `nocoin:${symbol}:${Math.floor(t / 86_400)}`, ref: { symbol } })
          continue
        }
        // Where its stop and its take profit go. A place on the chart one can't stand at is no trade, said once per setup each half hour.
        const noPlace = (no: string) => step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${no}`, { skipped: true, key: `nostop:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
        const planned = linesFor(s, read, call.side, mark)
        if ('no' in planned) {
          noPlace(planned.no)
          continue
        }
        const sizing = { ...sizingOn(info, mark), stopPct: planned.stopPct }
        const size = agentSize(sizing)
        if (!size) {
          // A setup it can't size inside the limits says why, once per setup each half hour, and asks Claude nothing.
          const why = agentSizeWhy(sizing)
          if (why) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${why}`, { skipped: true, private: true, key: `nosize:${symbol}:${call.side}:${Math.floor(now() / 1800)}`, ref: { symbol } })
          continue
        }
        const ask: OrderAsk = { side: call.side, marginUsd: size.marginUsd, leverage: size.leverage, stopPct: planned.stopPct, targetPct: planned.targetPct }
        let o: BuiltOrder
        try {
          o = buildOrder(info, mark, ask, fee, cap)
        } catch (e) {
          // An order the checks refuse is a step that says why, once per setup each half hour, and Claude is asked nothing.
          if (e instanceof Error) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${lowerFirst(e.message)}`, { skipped: true, private: true, key: `nobuild:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
          continue
        }
        // One more like this could take a live test past its −$2: that's its end, and Claude is asked nothing.
        if (test && testPastLoss(test, o.worstUsd)) {
          endTest(r.wallet, 'loss', test.id)
          break
        }
        // Where an order of yours waits to fill, it leaves the market alone (placeOrder), so Claude is asked nothing.
        if (waitingOn(r.wallet, symbol) || (await ordersNow()).some(x => x.symbol === symbol && !x.reduce_only)) {
          step(r.wallet, 'real', 'propose', `I passed on ${symbol}: you have an order waiting there, so I leave it alone.`, { skipped: true, private: true, key: `yourorder:${symbol}:${halfHour}`, ref: { symbol } })
          continue
        }
        // Room under the day stop for this one, with what the open positions could still lose.
        const openRiskNow = await openNow()
        const end = pastDayStop({ pnl: today.pnl, open: openRiskNow, worstUsd: o.worstUsd, stopUsd: today.stops.agent })
        if (end != null) {
          step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${dayStopWords(end, today.stops.agent, openRiskNow, 'agent')}`, { skipped: true, private: true, key: `daystop:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
          continue
        }
        // Claude's yes or no, with real money's limits and today's result in front of it.
        const verdict = await verdictFor({
          wallet: r.wallet,
          account: 'real',
          test: Boolean(test),
          marketId: m.id,
          symbol,
          side: call.side,
          found: call.why,
          strategy: s,
          rules,
          lines: planned,
          read,
          mark,
          recentTrades: (db().prepare("SELECT symbol, side, notional, leverage, why, error, at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 ORDER BY id DESC LIMIT 5").all(r.wallet) as unknown[]),
          money: { equity, available, openPositions: open.length, openRiskUsd: openRiskNow.usd, todayPnl: today.pnl, limits: { perTradeUsd: test ? 'a live test: always the smallest order this market takes' : (today.size.perTradeUsd ?? 'none of its own: only your limits'), maxLeverage: Math.min(REAL_LIMITS.maxLeverage, today.mine.maxLeverage), dailyStopUsd: today.stops.agent }, thisTrade: { marginUsd: o.marginUsd, leverage: o.leverage, worstUsd: o.worstUsd } },
        })
        if (!verdict) {
          waits(budgetLeft('test') ? 'Claude didn’t answer, so it placed nothing. It asks again in a minute.' : 'Today’s share of Claude for live tests is used up. It trades again at 00:00 UTC.')
          // It may not have liked this one question. Two in a row unanswered, and the rest wait for the next look.
          if (++unanswered >= 2) break
          continue
        }
        unanswered = 0
        if (!verdict.take) {
          if (verdict.fresh) passed(r.wallet, 'real', symbol, verdict.why)
          continue
        }
        // Its way out can come true while Claude thinks, on a candle that has just closed: the trade would only close again.
        const over = await overAlready(symbol, leave, call.side)
        if (over) {
          step(r.wallet, 'real', 'propose', passedOver(symbol, over), { skipped: true, key: `over:${symbol}:${call.side}:${leave!.from}`, ref: { symbol } })
          continue
        }
        let goes = ask
        if (mode === 'auto' && planned.fixed) {
          // A line at a price of the chart stays there while the price goes on: what it puts in goes by the way to its stop now, and
          // a little more, for the order is built at the price of a moment later.
          const here = (await pacPrices(1_000).catch(() => prices)).get(symbol)?.mark ?? mark
          const lines = linesFor(s, read, call.side, here)
          const its = 'no' in lines ? null : { ...sizing, mark: here, stopPct: lines.stopPct + A_MOMENT }
          const fits = its && agentSize(its)
          if ('no' in lines || !fits) {
            noPlace('no' in lines ? lines.no : (agentSizeWhy({ ...its!, stopPct: lines.stopPct }) ?? 'the price moved, and the smallest order would lose too much at its stop.'))
            continue
          }
          goes = { side: call.side, marginUsd: fits.marginUsd, leverage: fits.leverage, ...(lines.fixed ? { stopPrice: lines.stop, targetPrice: lines.target } : { stopPct: lines.stopPct, targetPct: lines.targetPct }) }
        }
        if (mode === 'auto') {
          try {
            // A trade of its own can close at a loss while Claude is thinking: its wait is read again as this one is recorded.
            const hold = () => (now() < waitUntil(lastRealLoss(r.wallet, ruled)) ? 'My last trade has just closed at a loss, so I wait as my rules say. Nothing was sent.' : null)
            await placeOrder(r.wallet, 'agent', { ...goes, symbol, why: verdict.why, by: verdict.by, leave, ...(test ? { testId: test.id } : {}) }, { waitFill: true, hold })
            placed++
            room--
            waits(null)
          } catch (e) {
            // Recorded on the order row when it got that far, and it waits 15 minutes before trying this market
            // again. Refused before then: a step that says why, once per setup each half hour.
            if (e instanceof Error && !recentlyFailed(r.wallet, symbol, now())) step(r.wallet, 'real', 'propose', `I passed on ${symbol}: ${lowerFirst(e.message)}`, { skipped: true, private: true, key: `nogo:${symbol}:${call.side}:${halfHour}`, ref: { symbol } })
            // Sent, and nobody knows yet what became of it: no other one goes before that's known.
            if (db().prepare("SELECT 1 FROM live_orders WHERE wallet = ? AND symbol = ? AND who = 'agent' AND reduce_only = 0 AND state = 'unknown' AND at >= ? LIMIT 1").get(r.wallet, symbol, t)) break
            // Claude's yes stands, and the next look tries again once there's room.
            if (e instanceof ExchangeBusyError) {
              waits('The exchange was busy, so it placed nothing. It looks again in a minute.')
              break
            }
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
                .prepare('INSERT INTO live_proposals (wallet, symbol, market_id, side, margin_usd, leverage, stop, target, worst_usd, best_usd, why, by, meters, rule, leave_by, read, at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(r.wallet, symbol, m.id, o.side, o.marginUsd, o.leverage, stopPx, targetPx, o.worstUsd, bestOf(o, fee), verdict.why, verdict.by, JSON.stringify(meters), rule, leave ? JSON.stringify(leave) : null, JSON.stringify(read), t, t + PROPOSAL_TTL_SEC).lastInsertRowid,
            )
          })
          .immediate()
        if (pid == null) continue
        step(r.wallet, 'real', 'propose', proposeText(o.side, symbol, o.marginUsd, o.leverage, o.worstUsd, true), { key: `lp:${pid}`, at: t, by: verdict.by, ref: { proposalId: pid, symbol } })
        notify(r.wallet, askNotice({ account: 'real', id: pid, symbol, side: o.side, marginUsd: o.marginUsd, leverage: o.leverage, worstUsd: o.worstUsd, expiresAt: t + PROPOSAL_TTL_SEC }))
        event(r.wallet, 'live_proposal', `Your agent asks: ${o.side} ${symbol} with ${usd(o.marginUsd)} at ${o.leverage}×, −${usd(o.worstUsd)} at its stop, $${o.stop}.`)
        proposed++
        room--
        waiting.push(symbol)
      }
    } catch (e) {
      // One account's trouble never stops the others.
      lookFailed(r.wallet, e)
    }
  }
  return { placed, proposed }
}
