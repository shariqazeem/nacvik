'use client'

import { useQuery } from '@tanstack/react-query'
import type { Act, DayResult, DayView, Lanes, Mode } from '@/lib/days/days'
import { post } from './hooks'

export type { Act, DayResult, DayView, Lanes, Mode }
export type DayPreview = { candles: DayView['candles']; before: number; hours: number; maxLeverage: number; balance: number }

/** The blind hours before your first Hard Day, for the first screen, before anything is saved for you. */
export function useDayPreview(enabled = true) {
  return useQuery({
    queryKey: ['day-preview'],
    queryFn: async () => {
      const r = await fetch('/api/days/preview', { cache: 'no-store' })
      if (!r.ok) throw new Error('No Hard Day to show')
      return (await r.json()) as DayPreview
    },
    enabled,
    staleTime: 10 * 60_000,
  })
}

export const startDay = (mode: Mode, kind: 'crash' | 'pump' | 'quiet' | null = null) => post<DayView>('/api/days/start', { mode, kind })
export const stepDay = (id: number, act: Act | null, n: number) => post<DayView>('/api/days/step', { id, act, n })
