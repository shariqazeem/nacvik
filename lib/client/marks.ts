'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { MarksHeld } from '@/lib/agent/marks'
import { post, reach, useSession } from './hooks'

/**
 * Your marks on one market (app/api/marks), drawn in ink: levels, zones, lines and notes. Signed in they are saved,
 * every trade you open records which ones stood near its entry, stop and target, and your agent trades at your
 * levels, zones and lines first. Signed out, or in an example, they live on this screen only, so you can try
 * marking before you connect.
 */

export type MarkKind = 'level' | 'zone' | 'trend' | 'note'
/**
 * `price` is a level, a zone's low edge, a line's first point or a note's price; `price2` a zone's high edge or a
 * line's second point; `t1`/`t2` a line's two moments, `t1` a note's candle (seconds).
 */
export type ChartMark = { id: number; symbol: string; kind: MarkKind; price: number; price2: number | null; t1: number | null; t2: number | null; text: string | null; at: number }
export type MarkInput = { kind?: MarkKind; price: number; price2?: number | null; t1?: number | null; t2?: number | null; text?: string | null }
export type MarkMove = { price?: number; price2?: number; t1?: number; t2?: number }
type Answer = { mark?: ChartMark; marks: ChartMark[] }

/** A line's price at a moment (seconds), on and past its two points. */
export function lineAt(m: { price: number; price2?: number | null; t1?: number | null; t2?: number | null }, sec: number): number | null {
  if (m.price2 == null || m.t1 == null || m.t2 == null || m.t2 === m.t1) return null
  const p = m.price + ((m.price2 - m.price) * (sec - m.t1)) / (m.t2 - m.t1)
  return p > 0 ? p : null
}

/** The same shape the server keeps (lib/agent/marks.ts): a zone low edge first, a line in time order. */
function shaped(m: ChartMark): ChartMark {
  if (m.kind === 'zone' && m.price2 != null && m.price2 < m.price) return { ...m, price: m.price2, price2: m.price }
  if (m.kind === 'trend' && m.t1 != null && m.t2 != null && m.t2 < m.t1) return { ...m, price: m.price2!, price2: m.price, t1: m.t2, t2: m.t1 }
  return m
}

/** Whether your marks hold after you draw them (app/api/marks/held): read when How you analyse has marks to read. */
export function useMarksHeld(on: boolean) {
  const wallet = useSession().data?.wallet ?? null
  return useQuery({
    queryKey: ['marks', 'held', wallet],
    enabled: on && Boolean(wallet),
    queryFn: async () => {
      const r = await reach('/api/marks/held', { cache: 'no-store' })
      if (!r.ok) return null
      return ((await r.json()) as { held: MarksHeld | null }).held
    },
    staleTime: 5 * 60_000,
  })
}

export function useMarks(symbol: string | null, local: boolean) {
  const wallet = useSession().data?.wallet ?? null
  const saved = Boolean(wallet) && !local
  const qc = useQueryClient()
  const key = (of: unknown) => ['marks', wallet, of]
  const q = useQuery({
    queryKey: key(symbol),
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
    // The marks of the market it was drawn on, whichever one is on the page by the time it's saved.
    onSuccess: (j, b) => qc.setQueryData(key(b.symbol), { marks: j.marks }),
  })
  // Marks on this screen only: signed out, or in an example.
  const [mine, setMine] = useState<ChartMark[]>([])
  const here = mine.filter(m => m.symbol === symbol)
  const marks = saved ? (q.data?.marks ?? []) : here
  const add = async (input: number | MarkInput): Promise<ChartMark> => {
    const m: MarkInput = typeof input === 'number' ? { price: input } : input
    if (saved) return (await write.mutateAsync({ symbol, ...m, kind: m.kind ?? 'level' })).mark!
    const made = shaped({ id: Date.now(), symbol: symbol ?? '', kind: m.kind ?? 'level', price: m.price, price2: m.price2 ?? null, t1: m.t1 ?? null, t2: m.t2 ?? null, text: m.text?.replace(/\s+/g, ' ').trim() || null, at: Date.now() })
    setMine(xs => [...xs, made])
    return made
  }
  /** Gives back its id: a mark that was moved is a new one on the server, so trades taken before still know the old. */
  const move = async (id: number, to: number | MarkMove): Promise<number> => {
    const patch: MarkMove = typeof to === 'number' ? { price: to } : to
    if (saved) return (await write.mutateAsync({ id, symbol, ...patch })).mark?.id ?? id
    setMine(xs => xs.map(m => (m.id === id ? shaped({ ...m, ...patch }) : m)))
    return id
  }
  const remove = async (id: number): Promise<void> => {
    if (saved) await write.mutateAsync({ id, remove: true, symbol })
    else setMine(xs => xs.filter(m => m.id !== id))
  }
  return { marks, saved, add, move, remove, busy: write.isPending }
}
