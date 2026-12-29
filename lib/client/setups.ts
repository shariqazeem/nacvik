'use client'

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { ChartKey } from '@/lib/agent/chartsetup'
import type { SetupKey, SetupView } from '@/lib/agent/setups'
import { refreshAll, soft, useWallet, type Given, type WordsRun } from './agent'
import { post, reach } from './hooks'

/** The setups your agent comes with, and what each did on the last 30 days: the same for everyone, so a visitor has them too. */
export function useSetups(): UseQueryResult<SetupView[]> {
  return useQuery({
    queryKey: ['setups'],
    queryFn: async () => (await soft<{ setups: SetupView[] }>('/api/agent/setups', { setups: [] })).setups,
    staleTime: 60_000,
    // One that's still being tried is there within seconds, or not for a while. After that they're tried again once an hour.
    refetchInterval: q => (q.state.data?.length && q.state.data.every(s => s.run) ? 10 * 60_000 : q.state.dataUpdateCount < 12 ? 4_000 : 30_000),
  })
}

/** One from an indicator on a chart, and what it did there: tried now when nobody has lately, so it can take some seconds. `ask`: not before then; what's known of it already is there all the same. */
export function useSetup(key: ChartKey | null, ask = true): UseQueryResult<SetupView & { reading?: true }> {
  return useQuery({
    queryKey: ['setups', key],
    queryFn: async () => {
      const r = await reach(`/api/agent/setups?one=${encodeURIComponent(key!)}`)
      if (!r.ok) throw new Error(String(r.status))
      return ((await r.json()) as { setup: SetupView & { reading?: true } }).setup
    },
    enabled: key != null && ask,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    // It waits for prices from further back, or couldn't be tried just now.
    refetchInterval: q => (q.state.data && !q.state.data.run ? (q.state.data.reading ? 5_000 : 60_000) : false),
  })
}

/** You pick one of them: it practises that from now. */
export function useGiveSetup(): UseMutationResult<{ taught: Given }, Error, SetupKey> {
  const qc = useQueryClient()
  const wallet = useWallet()
  return useMutation({
    mutationFn: (setup: SetupKey) => post<{ taught: Given }>('/api/agent/teach', { setup }),
    onSuccess: r => qc.setQueryData(['agent', 'teach', wallet], r.taught),
    onSettled: () => refreshAll(qc),
  })
}

/** What the strategy from your trades, or the one passed on to you, did there while it goes by another; and what it says of itself. */
export function useTestOther(of: 'trades' | 'theirs' | null): UseQueryResult<{ run: WordsRun | null; says: string | null }> {
  const wallet = useWallet()
  return useQuery({
    queryKey: ['agent', 'teach-test', wallet, of],
    queryFn: () => post<{ run: WordsRun | null; says: string | null }>('/api/agent/teach', { test: of }),
    enabled: Boolean(wallet && of),
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  })
}
