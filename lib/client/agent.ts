'use client'

import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { Change } from '@/lib/agent/adapt'
import type { PastRun } from '@/lib/agent/backtest'
import { post, reach, useSession } from './hooks'
import type { PastState } from '@/lib/agent/past'
import type { Taken } from '@/lib/agent/change'
import type { Drift } from '@/lib/agent/edit'

/**
 * Your agent, for the screens: what it did (the step log), what it asks (proposals, practice and real, one
 * card for both), your coaching (corrections and the Playbook's rules), the practice mode, the daily summary
 * and "Would you have taken it?". Times are Unix seconds. Every query is safe signed out and before its
 * endpoint exists: it returns empty data and never throws. Every action refreshes the agent's queries,
 * useMe and useReal, and its errors are Errors whose message is a plain sentence to show as it is.
 */

export type JobKey = 'read' | 'notice' | 'learn' | 'propose' | 'place' | 'manage' | 'close' | 'debrief'
export type Account = 'practice' | 'real'

/** One thing your agent did, in its voice, with numbers in dollars. Newest first. */
export type Step = {
  id: string
  /** Unix seconds. */
  at: number
  account: Account
  job: JobKey
  text: string
  /** Realised PnL on close steps. */
  money?: number
  /** A setup it passed on, or a proposal you skipped (or that expired). */
  skipped?: boolean
  /** Who made the call (propose and pass steps): Claude, or the strategy's fixed rules. */
  by?: 'claude' | 'rules'
  ref?: { positionId?: number; orderId?: number; proposalId?: number; symbol?: string }
}
/** The log, and the engine's heartbeat: when it last looked for you, and when it looks next (null when your agent is off on both accounts, or the engine isn't running). */
export type Steps = { steps: Step[]; lastLookAt: number | null; nextLookAt: number | null }

export type Meter = { label: string; used: number; max: number; unit: 'usd' | 'x' | 'pct' }

export type Proposal = {
  id: number
  account: Account
  symbol: string
  marketId: string
  side: 'long' | 'short'
  marginUsd: number
  leverage: number
  stop: number
  target: number | null
  /** Loss if the stop fills, fees included. */
  worstUsd: number
  /** Gain at the target, fees included. */
  bestUsd: number | null
  /** Claude's own reason when Claude made the call; the strategy's reason otherwise. */
  why: string
  by: 'claude' | 'rules'
  at: number
  expiresAt: number
  /** Before your last correction. */
  was: { marginUsd: number; leverage: number } | null
  /** Every limit it must fit, computed by the server. */
  meters: Meter[]
  /** The rule of yours it keeps, in words: "Your rule, from trade 3: go in at a level price has respected." */
  rule?: string | null
}
export type Answer = 'place' | 'skip' | 'smaller' | 'less-leverage' | 'wait-trend'
export type AnswerResult = {
  /** Resized and still waiting (smaller, less-leverage); null once placed or skipped. */
  proposal: Proposal | null
  /** The rule your correction wrote. */
  rule: CoachRule | null
  /** The agent's one-line answer, in its voice. */
  reply: string
  placed: { positionId?: number; orderId?: number } | null
}

export type CoachRule = {
  /** 'size' | 'leverage' | 'trend' | 'wait-after-loss' | … */
  key: string
  /** "$12 a trade." */
  text: string
  /** "From your correction, today." or "6 trades like this made $11.40." */
  why: string
  /** From a trade's debrief ('lesson'), from a correction, or from your trades through the strategy. */
  source: 'trades' | 'correction' | 'lesson'
  at: number
  active: boolean
  /** What the habit it removes cost (negative) or what it made (positive), in USD. */
  impact?: number
  /** True for a rule that can't be switched off (a stop on every trade). */
  locked?: boolean
  /** The rule's number: 3 (×), 60 (minutes), 0.02 (a 2% stop or run). */
  value?: number | null
  /** "From trade 3": which of your trades it came from, counted from your first. */
  fromTrade?: number | null
  /** A rule from your trades: "from your SOL trades, 11–13 Dec". */
  from?: string
  /** That trade's id, for its replay. */
  tradeId?: number | null
  /** The trades it applied to since it was made, and how many kept it (waiting at the ticket counts). */
  kept?: { kept: number; of: number } | null
}

export type Summary = {
  since: number
  trades: number
  pnl: number
  /** "Your agent made 3 trades while you were away. +$1.84" */
  headline: string
  /** Claude's one sentence (cached daily), or a plain fallback. */
  sentence: string | null
  /** The worst trade against the daily limit. */
  worst: { usd: number; limitUsd: number } | null
  steps: Step[]
  /** Its latest trade (any time), for "Would you have taken it?": `would` is your answer so far, null before you answer. */
  latest?: { account: Account; positionId?: number; orderId?: number; symbol: string; side: 'long' | 'short'; pnl: number | null; open: boolean; would: boolean | null } | null
}


// ---- your agent in public (opt-in): /r/<name> ----

/** Your choice: whether your agent is public, its short name, its page, and whether your wallet shows on it. */
export type PublicSetting = { on: boolean; name: string; url: string; showWallet: boolean }

/** One side of a record: closed trades, wins, result, best and worst trade, and the running result after each close. */
export type PublicSide = { trades: number; wins: number; pnl: number; best: number | null; worst: number | null; curve: { at: number; pnl: number }[] }

/** A real order on Pacifica, as the public page shows it: who placed it, its stop and take profit, the fill, how it ended. */
export type PublicOrder = {
  who: 'you' | 'agent'
  symbol: string
  side: 'long' | 'short'
  marginUsd: number
  leverage: number
  stop: number | null
  target: number | null
  /** The entry fill; null until Pacifica showed it. */
  fill: number | null
  exit: number | null
  /** Fees included; null while open. */
  pnl: number | null
  /** How it ended: 'stop' | 'target' | 'liquidated' | 'you' | 'settled' | …; null while open. */
  how: string | null
  why: string | null
  at: number
  closedAt: number | null
}

/**
 * A public agent's page (GET /api/r/<name>): its calls beside its trader's real trades, both real records,
 * its Playbook (each rule with where it came from), its steps with their times, its real orders, and the
 * deposits behind them. `wallet` and each deposit's `tx` (a Solscan link names the wallet) are there only
 * when the owner chose to show the wallet. Any other address in its words is taken out.
 */
export type PublicAgent = {
  name: string
  url: string
  wallet: string | null
  publicSince: number
  /** `mode` is what it may do with real USDC: nothing yet (it makes calls), ask its trader first, or trade on its own. */
  agent: { status: 'learning' | 'ready' | 'asking' | 'trading' | string; mode: 'off' | 'ask' | 'auto'; startedAt: number | null; headline: string | null; by: 'claude' | 'rules' | null }
  /** Its calls: trades with no money on live prices, sized like its real trades (its earned size, 3× at most), closed like real ones. */
  calls: PublicSide
  /** Real USDC on Pacifica, placed through Nacvik: its trades and its trader's. */
  real: { agent: PublicSide; you: PublicSide }
  playbook: CoachRule[]
  steps: Step[]
  orders: PublicOrder[]
  deposits: { amount: number; at: number; tx: string | null }[]
}

/** One public agent in the list (GET /api/r), newest first. */
export type PublicAgentCard = {
  name: string
  url: string
  publicSince: number
  headline: string | null
  calls: Pick<PublicSide, 'trades' | 'wins' | 'pnl'>
  real: { agent: Pick<PublicSide, 'trades' | 'wins' | 'pnl'>; you: Pick<PublicSide, 'trades' | 'wins' | 'pnl'> }
}

// ---- plumbing ----

const EMPTY_STEPS: Steps = { steps: [], lastLookAt: null, nextLookAt: null }
const EMPTY_PROPOSALS: { proposals: Proposal[] } = { proposals: [] }
const EMPTY_RULES: { rules: CoachRule[]; waits: Record<string, number> } = { rules: [], waits: {} }

/** A GET that answers `empty` when you're signed out or the endpoint isn't there yet. */
async function soft<T>(url: string, empty: T): Promise<T> {
  const r = await reach(url, { cache: 'no-store' })
  if (r.status === 401 || r.status === 403 || r.status === 404) return empty
  const body = (await r.json().catch(() => undefined)) as unknown
  if (!r.ok) throw new Error((body as { error?: string } | undefined)?.error ?? 'Your agent didn’t load. Try again.')
  return (body ?? empty) as T
}

function refreshAll(qc: QueryClient) {
  return Promise.all([qc.invalidateQueries({ queryKey: ['agent'] }), qc.invalidateQueries({ queryKey: ['real'] }), qc.invalidateQueries({ queryKey: ['me'] })])
}

function useWallet(): string | null {
  return useSession().data?.wallet ?? null
}

// ---- the hooks ----

/** The step log, newest first, with the engine's heartbeat for "Next look in". */
export function useSteps(opts?: { since?: number; limit?: number }): UseQueryResult<Steps> {
  const wallet = useWallet()
  const q = new URLSearchParams()
  if (opts?.since != null) q.set('since', String(Math.floor(opts.since)))
  if (opts?.limit != null) q.set('limit', String(Math.floor(opts.limit)))
  const qs = q.toString()
  return useQuery({
    queryKey: ['agent', 'steps', wallet, opts?.since ?? null, opts?.limit ?? null],
    queryFn: () => soft<Steps>(`/api/agent/log${qs ? `?${qs}` : ''}`, EMPTY_STEPS),
    enabled: Boolean(wallet),
    placeholderData: EMPTY_STEPS,
    staleTime: 5_000,
    refetchInterval: 15_000,
  })
}

/** What your agent asks right now, practice and real, newest first. */
export function useProposals(): UseQueryResult<{ proposals: Proposal[] }> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'proposals', wallet],
    queryFn: () => soft('/api/agent/proposals', EMPTY_PROPOSALS),
    enabled: Boolean(wallet),
    placeholderData: EMPTY_PROPOSALS,
    staleTime: 3_000,
    refetchInterval: 10_000,
  })
}

/** Place it, skip it, or correct it (smaller, less leverage, wait for the trend). */
export function useAnswer(): UseMutationResult<AnswerResult, Error, { id: number; account: Account; answer: Answer }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { id: number; account: Account; answer: Answer }) => post<AnswerResult>('/api/agent/proposal', b),
    onSettled: () => refreshAll(qc),
  })
}

/** The Playbook's rules: from your trades and from your corrections, each with its source. */
export function useCoach(): UseQueryResult<{ rules: CoachRule[]; waits: Record<string, number> }> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'coach', wallet],
    queryFn: () => soft('/api/agent/coach', EMPTY_RULES),
    enabled: Boolean(wallet),
    placeholderData: EMPTY_RULES,
    staleTime: 10_000,
    refetchInterval: 60_000,
  })
}

/** Its rules on past prices: the last test of the rules it trades now (lib/agent/past.ts), checked often while it's testing. */
type PastView = PastState & { taken?: Taken | null; now?: Change | null; drift?: Drift | null }

export function usePast(): UseQueryResult<PastView | null> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'past', wallet],
    queryFn: () => soft<PastView | null>('/api/agent/past', null),
    enabled: Boolean(wallet),
    staleTime: 15_000,
    refetchInterval: q => (q.state.data?.state === 'testing' ? 15_000 : 120_000),
  })
}

/** Your answer to the change it found on past prices: take it, keep yours, or go back to yours. */
export function useAnswerChange(): UseMutationResult<{ ok: true; said: string }, Error, { answer: 'take' | 'keep' | 'back' }> {
  const qc = useQueryClient()
  const wallet = useWallet()
  return useMutation({
    mutationFn: (b: { answer: 'take' | 'keep' | 'back' }) => post<{ ok: true; said: string }>('/api/agent/past', b),
    // Back to yours shows at once; the test that follows lands with the refresh.
    onSuccess: (_r, b) => {
      if (b.answer === 'back') qc.setQueryData<(PastState & { taken?: Taken | null }) | null>(['agent', 'past', wallet], d => (d ? { ...d, taken: null } : d))
    },
    onSettled: () => refreshAll(qc),
  })
}

export type EditRun = Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'days' | 'markets' | 'from' | 'to' | 'worstDay' | 'curve'>

/** Your edit to its rules tested on past prices as you make it: asked again on every change, the last answer kept on screen meanwhile. */
export function useTryEdit(c: Change | null): UseQueryResult<{ run: EditRun | null; words?: string }> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'edit', wallet, c],
    queryFn: () => post<{ run: EditRun | null; words?: string }>('/api/agent/edit', { change: c }),
    enabled: Boolean(wallet && c),
    staleTime: 10 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  })
}

/** Keeps your edit: it practises it, and tests it again. */
/** Keep my edit, after it told you what your trades changed under it: the notice goes at once. */
export function useStayEdit(): UseMutationResult<{ ok: true; said: string; taken: Taken | null }, Error, void> {
  const qc = useQueryClient()
  const wallet = useWallet()
  return useMutation({
    mutationFn: () => post<{ ok: true; said: string; taken: Taken | null }>('/api/agent/edit', { stay: true }),
    onSuccess: r => qc.setQueryData<PastView | null>(['agent', 'past', wallet], d => (d ? { ...d, taken: r.taken, drift: null } : d)),
    onSettled: () => refreshAll(qc),
  })
}

export function useKeepEdit(): UseMutationResult<{ ok: true; said: string; taken: Taken | null }, Error, Change> {
  const qc = useQueryClient()
  const wallet = useWallet()
  return useMutation({
    mutationFn: (c: Change) => post<{ ok: true; said: string; taken: Taken | null }>('/api/agent/edit', { change: c, keep: true }),
    // Your edit shows at once, on top of its result; the test on it lands with the refresh.
    onSuccess: r => qc.setQueryData<(PastState & { taken?: Taken | null }) | null>(['agent', 'past', wallet], d => (d ? { ...d, taken: r.taken } : d)),
    onSettled: () => refreshAll(qc),
  })
}

/** Switches one of the Playbook's rules on or off. */
export function useSetRule(): UseMutationResult<{ ok: true }, Error, { key: string; active: boolean }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { key: string; active: boolean }) => post<{ ok: true }>('/api/agent/coach', b),
    onSettled: () => refreshAll(qc),
  })
}

/** Writes the lesson of one of your closed trades into the playbook ("from trade N"). */
export function useMakeRule(): UseMutationResult<{ rule: CoachRule }, Error, { tradeId: number; key?: string; value?: number | null }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { tradeId: number; key?: string; value?: number | null }) => post<{ rule: CoachRule }>('/api/agent/coach', b.key ? { make: b.tradeId, key: b.key, value: b.value ?? null } : { make: b.tradeId }),
    onSettled: () => refreshAll(qc),
  })
}

/** You waited at the ticket because of a rule: it counts as keeping it. */
export function useWaited(): UseMutationResult<{ ok: true; counted: boolean }, Error, { key: string; context?: unknown }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { key: string; context?: unknown }) => post<{ ok: true; counted: boolean }>('/api/course/wait', b),
    onSettled: () => qc.invalidateQueries({ queryKey: ['agent', 'coach'] }),
  })
}

/** Since you left: what your agent did after `since` (Unix seconds), with its one sentence. Null until there's a `since`. */
export function useSummary(since: number | null): UseQueryResult<Summary | null> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'summary', wallet, since],
    queryFn: () => soft<Summary | null>(`/api/agent/summary?since=${Math.floor(since ?? 0)}`, null),
    enabled: Boolean(wallet) && since != null,
    staleTime: 60_000,
  })
}

/** "Would you have taken it?" on one of your agent's trades: a practice position or a real order. */
export function useWouldYou(): UseMutationResult<{ ok: true }, Error, { positionId?: number; orderId?: number; would: boolean }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { positionId?: number; orderId?: number; would: boolean }) => post<{ ok: true }>('/api/agent/would', b),
    onSettled: () => refreshAll(qc),
  })
}

/** A public agent's page by its name; null when there's no such public agent (a 200 with null). Works signed out. */
export function usePublicAgent(name: string | null): UseQueryResult<PublicAgent | null> {
  return useQuery({
    queryKey: ['public', 'agent', name],
    queryFn: () => soft<PublicAgent | null>(`/api/r/${encodeURIComponent(name ?? '')}`, null),
    enabled: Boolean(name),
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}

/** The newest public agents. Works signed out; empty until there's one. */
export function usePublicAgents(): UseQueryResult<{ agents: PublicAgentCard[] }> {
  return useQuery({
    queryKey: ['public', 'agents'],
    queryFn: () => soft('/api/r', { agents: [] as PublicAgentCard[] }),
    placeholderData: { agents: [] },
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
}

/**
 * Makes your agent public or private again. `name` (3 to 24 letters, digits or dashes) is its page's
 * address; without one the first time, it gets one you can change. `showWallet` puts your wallet and your
 * deposits' transactions on the page. Your setting is also `public` on useMe.
 */
export function useSetPublic(): UseMutationResult<{ public: PublicSetting }, Error, { on: boolean; name?: string; showWallet?: boolean }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { on: boolean; name?: string; showWallet?: boolean }) => post<{ public: PublicSetting }>('/api/agent/public', b),
    onSettled: () => Promise.all([refreshAll(qc), qc.invalidateQueries({ queryKey: ['public'] })]),
  })
}
