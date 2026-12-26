'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MarksHeld } from '@/lib/agent/marks'
import { post, reach, useSession } from './hooks'

/**
 * Your marks on one market (app/api/marks), drawn in ink: levels, zones, lines, Fibs and notes. Signed in they are saved,
 * every trade you open records which ones stood near its entry, stop and target, and your agent trades at them first.
 * Without a wallet they're kept in this browser, and come along to your account once you connect. In an example they
 * live on this screen only.
 */

export type MarkKind = 'level' | 'zone' | 'trend' | 'fib' | 'note'
/**
 * `price` is a level, a zone's low edge, the first point of a line or a Fib, or a note's price; `price2` a zone's high
 * edge or the second point; `t1`/`t2` the moments of the two points, `t1` a note's candle (seconds).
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

// ================================================================ in this browser

const KEY = 'nacvik:marks'
/** As many as an account keeps on one market (lib/agent/marks.ts), and in all of them together. */
const MOST = 50
const ALL = 500
const NONE: ChartMark[] = []
const KINDS: readonly MarkKind[] = ['level', 'zone', 'trend', 'fib', 'note']
const some = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** What this browser kept, as far as it still makes sense. */
export function cleanMarks(v: unknown): ChartMark[] {
  if (!Array.isArray(v)) return NONE
  const ids = new Set<number>()
  return v
    .flatMap((m: Partial<ChartMark> | null): ChartMark[] => {
      if (!m || !some(m.id) || ids.has(m.id) || typeof m.symbol !== 'string' || !m.symbol || !KINDS.includes(m.kind!) || !some(m.price)) return []
      const two = m.kind === 'zone' || m.kind === 'trend' || m.kind === 'fib'
      const text = typeof m.text === 'string' ? m.text.slice(0, 140) : ''
      if ((two && !some(m.price2)) || ((m.kind === 'trend' || m.kind === 'fib') && !(some(m.t1) && some(m.t2))) || (m.kind === 'note' && !(some(m.t1) && text))) return []
      ids.add(m.id)
      return [{ id: m.id, symbol: m.symbol, kind: m.kind!, price: m.price, price2: two ? m.price2! : null, t1: some(m.t1) ? m.t1 : null, t2: some(m.t2) ? m.t2 : null, text: text || null, at: some(m.at) ? m.at : m.id }]
    })
    .slice(-ALL)
}

const subs = new Set<() => void>()
let had: string | null | undefined
let list = NONE
/** A browser that keeps nothing: they last as long as this page. */
let alone = false
function kept(): ChartMark[] {
  if (alone) return list
  try {
    const raw = localStorage.getItem(KEY)
    if (raw !== had) {
      had = raw
      list = raw ? cleanMarks(JSON.parse(raw)) : NONE
    }
  } catch {
    if (had === undefined) alone = true
    list = NONE
  }
  return list
}
function keep(change: (was: ChartMark[]) => ChartMark[]) {
  list = change(kept()).slice(-ALL)
  try {
    had = JSON.stringify(list)
    localStorage.setItem(KEY, had)
  } catch {
    alone = true
  }
  subs.forEach(f => f())
}
const listen = (fn: () => void) => {
  subs.add(fn)
  window.addEventListener('storage', fn)
  return () => {
    subs.delete(fn)
    window.removeEventListener('storage', fn)
  }
}
let last = 0
/** Two of them can be made in the same moment. */
const newId = () => (last = Math.max(Date.now(), last + 1))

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

/** Whose they are: your account's, this browser's, or only this screen's. */
export type Whose = 'account' | 'browser' | 'screen'

export function useMarks(symbol: string | null, whose: Whose) {
  const wallet = useSession().data?.wallet ?? null
  const saved = Boolean(wallet) && whose === 'account'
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
  const browser = useSyncExternalStore(listen, kept, () => NONE)
  const [screen, setScreen] = useState<ChartMark[]>(NONE)
  const [mine, setMine] = whose === 'browser' ? [browser, keep] : [screen, setScreen]
  const here = mine.filter(m => m.symbol === symbol)
  const marks = saved ? (q.data?.marks ?? NONE) : here

  // What you drew here before you connected comes along, each once: it's taken out of the browser before it goes. This
  // market's first, then the others': none of it is left here for whoever comes next.
  const stays = useRef(new Set<number>())
  const waits = saved && q.data ? browser.filter(m => !stays.current.has(m.id)) : NONE
  const first = waits.find(m => m.symbol === symbol) ?? waits[0]
  const { mutateAsync } = write
  useEffect(() => {
    if (!first) return
    const { id, at, ...m } = first // eslint-disable-line @typescript-eslint/no-unused-vars
    stays.current.add(id)
    keep(xs => xs.filter(x => x.id !== id))
    mutateAsync(m).catch(() => keep(xs => [...xs, first]))
  }, [first, mutateAsync])

  const add = async (input: number | MarkInput): Promise<ChartMark> => {
    const m: MarkInput = typeof input === 'number' ? { price: input } : input
    if (saved) return (await write.mutateAsync({ symbol, ...m, kind: m.kind ?? 'level' })).mark!
    if (here.length >= MOST) throw new Error(`${MOST} marks on one market at most. Remove one first.`)
    const made = shaped({ id: newId(), symbol: symbol ?? '', kind: m.kind ?? 'level', price: m.price, price2: m.price2 ?? null, t1: m.t1 ?? null, t2: m.t2 ?? null, text: m.text?.replace(/\s+/g, ' ').trim() || null, at: Date.now() })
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
