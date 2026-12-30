'use client'

import { useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { Tried } from '@/lib/agent/tryout'
import type { TypedKey } from '@/lib/alertplace'
import { askAgain, type Given, type Trying } from './agent'
import { around } from './around'
import { post } from './hooks'
import { subscriptionOf } from './leave'

/**
 * Telling it how you trade with no wallet (app/api/try): it reads your words and tries them on the last 30 days, and
 * nothing is stored. Connect one within half an hour, and what you tried becomes your agent's draft.
 */
export function useTryWords(): UseMutationResult<{ tried: Tried } | { ask: string }, Error, string> {
  return useMutation({ mutationFn: (words: string) => post<{ tried: Tried } | { ask: string }>('/api/try', { words, ...around() }) })
}

/** What they did there. Null when there are no prices to try them on. */
export function useTryRun(id: string | null): UseQueryResult<Trying> {
  return useQuery({
    queryKey: ['try', id],
    queryFn: () => post<Trying>('/api/try', { run: id }),
    enabled: id != null,
    staleTime: Infinity,
    refetchInterval: askAgain,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

/** An alert on what you typed led back to it: your words again and all that was read in them, as your draft or as what you tried. */
export function useOpenWords(): UseMutationResult<{ draft: Given } | { tried: Tried & { words: string } }, Error, TypedKey> {
  return useMutation({
    mutationFn: async (setup: TypedKey) => {
      const sub = 'serviceWorker' in navigator ? await subscriptionOf().catch(() => null) : null
      return post<{ draft: Given } | { tried: Tried & { words: string } }>('/api/alerts', { action: 'open', setup, endpoint: sub?.endpoint })
    },
  })
}

/** You connected: it's your agent's draft now, to give it or not. */
export function useClaimTry(): UseMutationResult<{ draft: Given }, Error, string> {
  return useMutation({ mutationFn: (id: string) => post<{ draft: Given }>('/api/agent/teach', { claim: id }) })
}
