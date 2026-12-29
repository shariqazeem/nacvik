'use client'

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { MarksHeld } from '@/lib/agent/marks'
import type { PriceAlert } from '@/lib/alertplace'
import { zoneWrong } from '@/lib/markrule'
import type { Standing } from './alerts'
import { post, reach, refused, surely, useSession } from './hooks'
import { tellHere } from './push'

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
/** Saved, an answer has the alerts on them too, and what there is to say about those (app/api/marks). */
type Answer = { mark?: ChartMark; marks: ChartMark[]; alerts?: PriceAlert[]; said?: string }
/** The price alerts, which go where a mark goes (lib/client/alerts.ts): told of one that this browser keeps, and of what the server said of a saved one. */
export type Hears = { changed: (was: ChartMark | null, is: ChartMark | null) => void; say: (words: string) => void }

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

/** What an account wouldn't take isn't kept in a browser either: its lines go along to one later. */
function fits(m: ChartMark) {
  const wrong = m.kind === 'zone' && m.price2 != null ? zoneWrong(m.price, m.price2) : null
  if (wrong) throw new Error(wrong)
}

// ================================================================ in this browser

const KEY = 'nacvik:marks'
/** When anything here was last drawn, moved or taken away (ms). */
const WHEN = 'nacvik:marks:at'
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
    localStorage.setItem(WHEN, String(Date.now()))
  } catch {
    alone = true
  }
  subs.forEach(f => f())
}
/** What this browser keeps, on one market or on all of them, this very moment: also between two renders. */
export const marksHere = (symbol?: string): ChartMark[] => (symbol ? kept().filter(m => m.symbol === symbol) : kept())
/** How long nothing was drawn, moved or taken away in this browser, in any of its tabs (ms). */
export function quietFor(): number {
  try {
    return Date.now() - Number(localStorage.getItem(WHEN) ?? 0)
  } catch {
    return 0
  }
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

/** What the server answers to a change of yours stands on the chart at once. */
async function settled(qc: QueryClient, wallet: string | null, symbol: unknown, j: Answer) {
  const [marks, alerts] = [['marks', wallet, symbol], ['alerts', wallet]]
  const asking = qc.isFetching({ queryKey: alerts }) > 0
  // A reading that was asked for before this knows nothing of it.
  await Promise.all([marks, alerts].map(queryKey => qc.cancelQueries({ queryKey })))
  qc.setQueryData(marks, { marks: j.marks })
  if (j.alerts) qc.setQueryData<Standing>(alerts, s => s && { ...s, alerts: j.alerts! })
  // The first one after you connect also brings along what this browser asked for before: it's asked again.
  if (asking) void qc.invalidateQueries({ queryKey: alerts })
}

/** The market on the page, whose lines go along first. */
let looked: string | null = null
export const looksAt = (symbol: string | null) => void (looked = symbol)
/** What the account didn't take, until this page is opened anew. */
const stays = new Set<number>()
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
/** One line after another to the account, as long as `on` says so. Each leaves the browser once it's there: said twice, it's still one (app/api/marks). */
export async function bringLines(on: () => boolean, there: (symbol: string, j: Answer) => unknown, rest = pause): Promise<void> {
  let misses = 0
  while (on()) {
    const left = kept().filter(m => !stays.has(m.id))
    const one = left.find(m => m.symbol === looked) ?? left[0]
    if (!one) return
    const { id, at, ...m } = one // eslint-disable-line @typescript-eslint/no-unused-vars
    try {
      await there(m.symbol, await post<Answer>('/api/marks', { ...m, along: true }))
      keep(xs => xs.filter(x => x.id !== id))
    } catch (e) {
      if (refused(e) || ++misses > 5) stays.add(id)
      else await rest(2_000 * misses)
    }
  }
}
/**
 * What you drew here before you connected comes along to your account, on whatever page you are (components/app/Along.tsx):
 * the alerts on it first, so each finds its line there, but nothing waits long for them. They have a day (lib/alerts.ts).
 */
export function useAlong() {
  const wallet = useSession().data?.wallet ?? null
  const qc = useQueryClient()
  useEffect(() => {
    if (!wallet) return
    let on = true
    const heard = surely(async () => {
      if (!(await tellHere(wallet))) throw new Error('not heard')
    }).catch(() => null)
    void Promise.race([heard, pause(4_000)]).then(() => bringLines(() => on, (symbol, j) => settled(qc, wallet, symbol, j)))
    return () => {
      on = false
    }
  }, [wallet, qc])
}

/** Whose they are: your account's, this browser's, or only this screen's. */
export type Whose = 'account' | 'browser' | 'screen'

export function useMarks(symbol: string | null, whose: Whose, hears?: Hears) {
  const wallet = useSession().data?.wallet ?? null
  const saved = Boolean(wallet) && whose === 'account'
  const qc = useQueryClient()
  useEffect(() => looksAt(symbol), [symbol])
  const q = useQuery({
    queryKey: ['marks', wallet, symbol],
    enabled: saved && Boolean(symbol),
    queryFn: async () => {
      const r = await reach(`/api/marks?symbol=${encodeURIComponent(symbol!)}`, { cache: 'no-store' })
      // What's on the chart stays there: no answer doesn't mean that you've drawn nothing.
      if (!r.ok) throw new Error('marks')
      return (await r.json()) as { marks: ChartMark[] }
    },
    staleTime: 30_000,
    // Another of your devices can have drawn or moved one.
    refetchOnWindowFocus: true,
    refetchInterval: x => (x.state.error ? 10_000 : false),
  })
  const write = useMutation({
    mutationFn: (b: Record<string, unknown>) => post<Answer>('/api/marks', b),
    // The marks of the market it was drawn on, whichever one is on the page by the time it's saved.
    onSuccess: async (j, b) => {
      await settled(qc, wallet, b.symbol, j)
      if (j.said) hears?.say(j.said)
    },
  })
  const browser = useSyncExternalStore(listen, kept, () => NONE)
  const [screen, setScreen] = useState<ChartMark[]>(NONE)
  const [mine, setMine] = whose === 'browser' ? [browser, keep] : [screen, setScreen]
  const here = mine.filter(m => m.symbol === symbol)
  const marks = saved ? (q.data?.marks ?? NONE) : here

  /** `back`: an undo brings it back, and its alert with it. */
  const add = async (input: number | MarkInput, back = false): Promise<ChartMark> => {
    const m: MarkInput = typeof input === 'number' ? { price: input } : input
    if (saved) return (await write.mutateAsync({ symbol, ...m, kind: m.kind ?? 'level', ...(back ? { back } : {}) })).mark!
    if (here.length >= MOST) throw new Error(`${MOST} marks on one market at most. Remove one first.`)
    const made = shaped({ id: newId(), symbol: symbol ?? '', kind: m.kind ?? 'level', price: m.price, price2: m.price2 ?? null, t1: m.t1 ?? null, t2: m.t2 ?? null, text: m.text?.replace(/\s+/g, ' ').trim() || null, at: Date.now() })
    fits(made)
    setMine(xs => [...xs, made])
    if (back && whose === 'browser') hears?.changed(null, made)
    return made
  }
  /** Gives back its id: a mark that was moved is a new one on the server, so trades taken before still know the old. */
  const move = async (id: number, to: number | MarkMove): Promise<number> => {
    const patch: MarkMove = typeof to === 'number' ? { price: to } : to
    if (saved) return (await write.mutateAsync({ id, symbol, ...patch })).mark?.id ?? id
    const find = () => (whose === 'browser' ? kept().find(m => m.id === id) : undefined)
    const was = find()
    if (was) fits({ ...was, ...patch })
    setMine(xs => xs.map(m => (m.id === id ? shaped({ ...m, ...patch }) : m)))
    if (was) hears?.changed(was, find() ?? null)
    return id
  }
  const remove = async (id: number): Promise<void> => {
    if (saved) return void (await write.mutateAsync({ id, remove: true, symbol }))
    const was = whose === 'browser' ? kept().find(m => m.id === id) : undefined
    setMine(xs => xs.filter(m => m.id !== id))
    if (was) hears?.changed(was, null)
  }
  return { marks, saved, add, move, remove, busy: write.isPending }
}
