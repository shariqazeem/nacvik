'use client'

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { Inherited, PassTrade } from '@/lib/agent/inherit'
import type { PassGone, PassInfo, PassOut } from '@/lib/agent/pass'
import { post, reach, useSession } from './hooks'

/**
 * Passing your agent on, and taking one (lib/agent/pass.ts): the links you made, each for one person and once, and what a
 * link carries before it's taken. Reads fail when they fail, so a page can say so instead of showing you none.
 */

export type { Inherited, PassGone, PassInfo, PassOut, PassTrade }

const read = async <T,>(url: string): Promise<T> => {
  const r = await reach(url, { cache: 'no-store' })
  const body = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new Error(body.error ?? 'That didn’t load. Try again.')
  return body
}
const KEY = (wallet: string | null) => ['agent', 'passes', wallet]
const useWallet = () => {
  const s = useSession().data
  return s && !s.guest ? s.wallet : null
}

type Passes = { passes: PassOut[] }
/** Your links, newest first, and whether each was used. Nothing is asked signed out. */
export function usePasses(): UseQueryResult<Passes> {
  const wallet = useWallet()
  return useQuery({ queryKey: KEY(wallet), queryFn: () => read<Passes>('/api/agent/pass'), enabled: wallet != null, staleTime: 15_000, refetchInterval: 30_000 })
}

const put = (qc: QueryClient, wallet: string | null, passes: PassOut[]) => {
  // One that's on its way was asked for before this.
  void qc.cancelQueries({ queryKey: KEY(wallet) })
  qc.setQueryData<Passes>(KEY(wallet), old => ({ ...old, passes }))
}

/** Makes a link for one person. `name` is for an agent that has none yet; `follow`: they see the trades you close from now on, too. */
export function useMakePass(): UseMutationResult<Passes & { pass: PassOut }, Error, { name?: string; follow: boolean }> {
  const [qc, wallet] = [useQueryClient(), useWallet()]
  return useMutation({
    mutationFn: b => post('/api/agent/pass', b),
    onSuccess: j => {
      put(qc, wallet, j.passes)
      // It may have got its name just now.
      void qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
}

/** Takes back one nobody has used, or changes whether its person sees your later trades. */
export function useChangePass(): UseMutationResult<Passes, Error, { revoke: string } | { code: string; follow: boolean }> {
  const [qc, wallet] = [useQueryClient(), useWallet()]
  return useMutation({ mutationFn: b => post('/api/agent/pass', b), onSuccess: j => put(qc, wallet, j.passes), onError: () => qc.invalidateQueries({ queryKey: KEY(wallet) }) })
}

/** What a link carries. Null: there's no such link. */
export function usePass(code: string | null, first?: PassInfo | PassGone | null): UseQueryResult<PassInfo | PassGone | null> {
  return useQuery({
    queryKey: ['pass', code],
    queryFn: async () => {
      const r = await reach(`/api/pass/${encodeURIComponent(code ?? '')}`, { cache: 'no-store' })
      if (r.status === 404) return null
      const body = (await r.json().catch(() => ({}))) as { pass?: PassInfo | PassGone; error?: string }
      if (!r.ok || !body.pass) throw new Error(body.error ?? 'That didn’t load. Try again.')
      return body.pass
    },
    enabled: code != null,
    initialData: first,
    staleTime: 60_000,
  })
}

/** Takes it: your agent goes by what it carries, and starts practising it. */
export function useTakePass(code: string): UseMutationResult<{ inherited: Inherited }, Error, void> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => post<{ inherited: Inherited }>(`/api/pass/${encodeURIComponent(code)}`, {}),
    onSettled: () => Promise.all([['agent'], ['me'], ['real'], ['pass', code]].map(queryKey => qc.invalidateQueries({ queryKey }))),
  })
}

/** Someone's trades that came with the agent they passed to you: the ones their link carried, and the ones they've closed since, while they share them. Newest first. */
export type Lessons = { inherited: Inherited | null; lessons: PassTrade[]; later: PassTrade[]; follows: boolean }
/** `on`: only for an agent that was passed on. */
export function useLessons(on = true): UseQueryResult<Lessons> {
  const wallet = useWallet()
  return useQuery({ queryKey: ['agent', 'inherited', wallet], queryFn: () => read<Lessons>('/api/agent/inherited'), enabled: on && wallet != null, staleTime: 60_000, refetchInterval: q => (q.state.status === 'error' ? 8_000 : 60_000) })
}
