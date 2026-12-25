'use client'

import { useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { Tried } from '@/lib/agent/tryout'
import type { Given, WordsRun } from './agent'
import { post } from './hooks'

/**
 * Telling it how you trade with no wallet (app/api/try): it reads your words and tries them on the last 30 days, and
 * nothing is stored. Connect one within half an hour, and what you tried becomes your agent's draft.
 */
export function useTryWords(): UseMutationResult<{ tried: Tried } | { ask: string }, Error, string> {
  return useMutation({ mutationFn: (words: string) => post<{ tried: Tried } | { ask: string }>('/api/try', { words }) })
}

/** What they did there. Null when there are no prices to try them on. */
export function useTryRun(id: string | null): UseQueryResult<WordsRun | null> {
  return useQuery({
    queryKey: ['try', id],
    queryFn: () => post<{ run: WordsRun | null }>('/api/try', { run: id }).then(r => r.run),
    enabled: id != null,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

/** You connected: it's your agent's draft now, to give it or not. */
export function useClaimTry(): UseMutationResult<{ draft: Given }, Error, string> {
  return useMutation({ mutationFn: (id: string) => post<{ draft: Given }>('/api/agent/teach', { claim: id }) })
}
