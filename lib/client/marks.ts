'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { post, reach, useSession } from './hooks'

/**
 * Your marks on one market (app/api/marks): the levels you draw yourself, in ink. Signed in they are saved, and
 * every trade you open records which ones stood near its entry, stop and target. Signed out, or in an example,
 * they live on this screen only, so you can try marking before you connect.
 */

export type ChartMark = { id: number; symbol: string; price: number; at: number }
type Answer = { mark?: ChartMark; marks: ChartMark[] }

export function useMarks(symbol: string | null, local: boolean) {
  const wallet = useSession().data?.wallet ?? null
  const saved = Boolean(wallet) && !local
  const qc = useQueryClient()
  const key = ['marks', wallet, symbol]
  const q = useQuery({
    queryKey: key,
    enabled: saved && Boolean(symbol),
    queryFn: async () => {
      const r = await reach(`/api/marks?symbol=${encodeURIComponent(symbol!)}`, { cache: 'no-store' })
      if (!r.ok) return { marks: [] as ChartMark[] }
      return (await r.json()) as { marks: ChartMark[] }
    },
    staleTime: 30_000,
  })
  const write = useMutation({
    mutationFn: (b: Record<string, unknown>) => post<Answer>('/api/marks', b),
    onSuccess: j => qc.setQueryData(key, { marks: j.marks }),
  })
  // Marks on this screen only: signed out, or in an example.
  const [mine, setMine] = useState<ChartMark[]>([])
  const here = mine.filter(m => m.symbol === symbol)
  const marks = saved ? (q.data?.marks ?? []) : here
  const add = async (price: number): Promise<ChartMark> => {
    if (saved) return (await write.mutateAsync({ symbol, price })).mark!
    const m = { id: Date.now(), symbol: symbol ?? '', price, at: Date.now() }
    setMine(xs => [...xs, m])
    return m
  }
  const move = async (id: number, price: number): Promise<void> => {
    if (saved) await write.mutateAsync({ id, price, symbol })
    else setMine(xs => xs.map(m => (m.id === id ? { ...m, price } : m)))
  }
  const remove = async (id: number): Promise<void> => {
    if (saved) await write.mutateAsync({ id, remove: true, symbol })
    else setMine(xs => xs.filter(m => m.id !== id))
  }
  return { marks, saved, add, move, remove, busy: write.isPending }
}
