'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Change } from '@/lib/agent/adapt'
import type { Learned } from '@/lib/agent/learn'
import type { CountsFor } from '@/lib/agent/since'
import type { Market } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import type { HistoryState } from '@/lib/live/learnreal'
import type { Readiness } from '@/lib/agent/readiness'
import type { PublicSetting } from './agent'
import type { PairRecord } from '@/lib/agent/pairrecord'
import type { MarkStyle } from '@/lib/agent/style'
import { limit } from './limit'

/** One of its real trades, closed: what the handover shows as evidence. Times in ms. */
export type RealYes = { key: string; symbol: string; side: 'long' | 'short'; pnl: number; reason: 'stop' | 'target' | 'manual' | 'rule' | 'liquidated'; stop: boolean; widened?: boolean; closedAt: number }

export type Book = {
  open: PositionView[]
  closed: PositionView[]
  stats: { trades: number; wins: number; pnl: number }
}
export type AgentStatus = 'learning' | 'ready' | 'trading' | 'asking' | 'paused'
export type Me = {
  wallet: string
  /** An old practice session with no wallet: it trades nothing. */
  guest: boolean
  /** Your closed real trades on Pacifica, newest first, as your agent learns them (open ones are in useReal). */
  you: Book
  /** Its practice: trades with practice money on live prices, sized like its real ones, and what it learned from you. */
  agent: Book & {
    /** Its real trades on your account: the ones you said yes to, then the ones it took on its own. `list` is the newest ten closed; `closed` up to a hundred, in the shape its practice has. */
    real: { trades: number; wins: number; pnl: number; list?: RealYes[]; closed?: PositionView[] }
    status: AgentStatus
    learned: Learned | null
    startedAt: number | null
    version: number
    /** Its practice by pair: on the basics before your strategy, then on your strategy. */
    pairs?: PairRecord[]
    /** How you analyse, from your marks: its levels are drawn the same way. */
    style?: MarkStyle | null
    /** The rules its practice counts for: what changing them does to it (lib/agent/edit.ts, countAfter). */
    counts?: CountsFor<Change> | null
  }
  /** Whether your agent is ready to trade your balance, check by check (lib/agent/readiness.ts). Null for an old practice session. */
  readiness: Readiness | null
  events: { at: number; kind: string; text: string }[]
  /** How far your agent has read your Pacifica history; null for an old practice session. */
  history: HistoryState | null
  /** Whether your agent's AI (Claude) is switched on for this server. */
  ai: boolean
  /**
   * While the calls' share of today's Claude budget is spent: when it's back (the next 00:00 UTC, Unix
   * seconds); null otherwise. Real money keeps the rest of the day.
   */
  aiPausedUntil: number | null
  /** Your agent in public (opt-in, /r/<name>): null until you choose. Change it with useSetPublic. */
  public: PublicSetting | null
}
export type Prices = Record<string, { price: number; change24h: number | null; funding: number | null }>

/** What a request says when it never got an answer (offline, or the connection dropped): plain words, never the browser's own. */
export const NO_ANSWER = 'Nacvik didn’t answer. Check your connection and try again.'

/**
 * fetch, with a dropped connection turned into NO_ANSWER, and one that says nothing for `ms`: by a minute the server in
 * front has given up as well. With a signal of your own nothing else ends it, and an abort you asked for stays an abort.
 */
export async function reach(url: string, init?: RequestInit, ms = 65_000): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: init?.signal ?? limit(ms) })
  } catch (e) {
    if (init?.signal && e instanceof DOMException && e.name === 'AbortError') throw e
    throw new Error(NO_ANSWER)
  }
}

async function getJson<T>(url: string): Promise<T> {
  const r = await reach(url, { cache: 'no-store' }, 20_000)
  const body = await r.json().catch(() => null)
  if (!r.ok) throw new Error((body as { error?: string } | null)?.error ?? `Request failed (${r.status})`)
  // The connection went in the middle of it: that's no answer, and not one that says nothing.
  if (body == null) throw new Error(NO_ANSWER)
  return body as T
}

/** `last`: it goes out even if you close the page this moment. */
export async function post<T>(url: string, body: unknown, { ms, last }: { ms?: number; last?: boolean } = {}): Promise<T> {
  const r = await reach(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(last ? { keepalive: true } : {}) }, ms)
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error((out as { error?: string }).error ?? `Request failed (${r.status})`), { status: r.status })
  return out as T
}

/** The server answered, and said no: asking again changes nothing. */
export function refused(e: unknown): boolean {
  const { status = 0 } = (e ?? {}) as { status?: number }
  return status >= 400 && status < 500
}

/** Without an answer it's tried again after a moment, and once more: for what does no harm when it's said twice. */
export async function surely<T>(work: () => Promise<T>, pauses: readonly number[] = [1_500, 5_000]): Promise<T> {
  for (const ms of pauses)
    try {
      return await work()
    } catch (e) {
      if (refused(e)) throw e
      await new Promise(r => setTimeout(r, ms))
    }
  return work()
}

export type Session = { wallet: string | null; guest: boolean }
export function useSession() {
  return useQuery({ queryKey: ['session'], queryFn: () => getJson<Session>('/api/auth/me'), staleTime: 60_000 })
}

/** You and your agent, refreshed every few seconds while signed in. */
export function useMe() {
  const session = useSession()
  const qc = useQueryClient()
  const wallet = session.data?.wallet
  return useQuery({
    queryKey: ['me', wallet],
    queryFn: async () => {
      const me = await getJson<Me>('/api/me')
      if (me.wallet === wallet) return me
      // Signed in with another wallet, in another tab: what it says is about that one.
      void qc.invalidateQueries({ queryKey: ['session'] })
      throw new Error('Somebody else is signed in now.')
    },
    enabled: Boolean(session.data?.wallet),
    refetchInterval: 4_000,
  })
}

export function useMarkets() {
  return useQuery({ queryKey: ['markets'], queryFn: () => getJson<{ perps: Market[] }>('/api/markets'), staleTime: 30_000, refetchInterval: 30_000 })
}

export function useMarket(id: string) {
  return useQuery({ queryKey: ['market', id], queryFn: () => getJson<{ market: Market }>(`/api/market?id=${encodeURIComponent(id)}`).then(r => r.market), staleTime: 15_000, refetchInterval: 30_000 })
}

/** Live prices for the markets on screen, every two seconds. */
export function usePrices(ids: string[]) {
  const key = [...new Set(ids)].sort().join(',')
  return useQuery({
    queryKey: ['prices', key],
    queryFn: () => getJson<{ prices: Prices }>(`/api/prices?ids=${encodeURIComponent(key)}`).then(r => r.prices),
    enabled: key.length > 0,
    refetchInterval: 2_000,
  })
}

/** Asks the server to read your newest Pacifica fills now (after a close), instead of at its next round. */
export async function readFillsNow(): Promise<void> {
  await reach('/api/agent/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined)
}
