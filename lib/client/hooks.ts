'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Learned } from '@/lib/agent/learn'
import type { Market } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import type { RealPath } from '@/lib/path'
import type { PublicSetting } from './agent'

export type Book = {
  balance: number
  equity: number
  inPositions: number
  start: number
  open: PositionView[]
  closed: PositionView[]
  stats: { trades: number; wins: number; pnl: number }
}
export type AgentStatus = 'learning' | 'ready' | 'trading' | 'asking' | 'paused'
export type Me = {
  wallet: string
  you: Book
  agent: Book & {
    status: AgentStatus
    /** Practice: off, ask you first, or on its own (from status: trading is auto, asking is ask). */
    mode: 'off' | 'ask' | 'auto'
    learned: Learned | null
    startedAt: number | null
    version: number
  }
  events: { at: number; kind: string; text: string }[]
  /** Your road to real money: clean practice trades so far, out of the few it takes. */
  path: RealPath
  /** Whether your agent's AI (Claude) is switched on for this server. */
  ai: boolean
  /**
   * While today's Claude budget is spent: when it's back (the next 00:00 UTC, Unix seconds); null otherwise.
   * Until then no agent trades or asks, practice or real, and Ask answers from your record.
   */
  aiPausedUntil: number | null
  /** Your agent in public (opt-in, /r/<name>): null until you choose. Change it with useSetPublic. */
  public: PublicSetting | null
}
export type Prices = Record<string, { price: number; change24h: number | null; funding: number | null }>

/** What a request says when it never got an answer (offline, or the connection dropped): plain words, never the browser's own. */
export const NO_ANSWER = 'Nacvik didn’t answer. Check your connection and try again.'

/** fetch, with a dropped connection turned into NO_ANSWER. An abort you asked for stays an abort. */
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new Error(NO_ANSWER)
  }
}

async function getJson<T>(url: string): Promise<T> {
  const r = await reach(url, { cache: 'no-store' })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${r.status})`)
  return body as T
}

export async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await reach(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((out as { error?: string }).error ?? `Request failed (${r.status})`)
  return out as T
}

export type Session = { wallet: string | null; guest: boolean }
export function useSession() {
  return useQuery({ queryKey: ['session'], queryFn: () => getJson<Session>('/api/auth/me'), staleTime: 60_000 })
}

/** Start practising with no wallet (a guest session); a wallet sign-in later keeps everything. */
export function useGuest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post<{ wallet: string; guest: boolean }>('/api/auth/guest', {}),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['session'] })
      await qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
}

/** You and your agent, refreshed every few seconds while signed in. */
export function useMe() {
  const session = useSession()
  return useQuery({
    queryKey: ['me', session.data?.wallet],
    queryFn: () => getJson<Me>('/api/me'),
    enabled: Boolean(session.data?.wallet),
    refetchInterval: 4_000,
  })
}

export function useMarkets() {
  return useQuery({ queryKey: ['markets'], queryFn: () => getJson<{ perps: Market[]; trending: Market[] }>('/api/markets'), staleTime: 30_000, refetchInterval: 30_000 })
}

export function useSearch(q: string) {
  return useQuery({
    queryKey: ['search', q],
    queryFn: () => getJson<{ results: Market[] }>(`/api/markets?q=${encodeURIComponent(q)}`).then(r => r.results),
    enabled: q.trim().length > 0,
    staleTime: 60_000,
  })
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

export function useTrade() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => post<{ position: PositionView }>('/api/trade', body),
    // After an error too: if the connection dropped after the trade reached the server, it shows up.
    onSettled: () => qc.invalidateQueries({ queryKey: ['me'] }),
  })
}

export function useAgentAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (action: 'start' | 'pause') => post<{ ok: boolean }>('/api/agent', { action }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  })
}
