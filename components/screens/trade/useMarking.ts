'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChartEvent, Mark } from '@/components/stage/chart'
import { tell } from '@/components/ui/kit'
import type { Bar } from '@/lib/agent/held'
import { useMarks, type ChartMark, type MarkKind, type MarkMove } from '@/lib/client/marks'
import type { Line } from './line'
import { aboutMark, TOOLS, type Drawn } from './marks'

export const NOTE_MAX = 140
const say = (e: unknown, or: string) => tell(e instanceof Error && e.message ? e.message : or, 'error')

/**
 * Drawing on the chart: what you hold, what you've drawn, and what your agent says about it. A mark is kept the moment
 * it's whole, and stays chosen, so it can be moved or taken away at once. Only a note waits for its words.
 */
export function useMarking({ symbol, local, its, hourly, tol, now, made }: {
  symbol: string
  /** Nobody's account to keep them in: they live on this screen. */
  local: boolean
  its: number[]
  hourly: readonly Bar[]
  tol: number
  /** The moment the chart stands at, in seconds, by the minute. */
  now: number
  /** What your trades at your own marks have made, once there are two of them. */
  made: number | null
}) {
  const kept = useMarks(symbol, local)
  const { add, move, remove, saved } = kept
  const [tool, setTool] = useState<MarkKind | null>(null)
  const [chosen, setChosen] = useState<number | string | null>(null)
  /** Being moved, or moved and not saved yet. */
  const [moved, setMoved] = useState<Record<string, MarkMove>>({})
  const [note, setNote] = useState<(Drawn & { text: string }) | null>(null)
  /** A line has its first point and waits for the second. */
  const [half, setHalf] = useState(false)

  const pick = useCallback((k: MarkKind | null) => {
    setTool(k)
    setChosen(null)
    setNote(null)
    setHalf(false)
  }, [])
  // On another market there's nothing begun.
  useEffect(() => pick(null), [symbol, pick])

  const all = useMemo(() => kept.marks.map(m => ({ ...m, ...moved[String(m.id)] })), [kept.marks, moved])
  const marks: Mark[] = useMemo(() => (note ? [...all, { id: 'note', ...note, pending: true }] : all), [all, note])
  // A moved mark comes back as a new one: for the moment in between it's the one it was.
  const last = useRef<ChartMark | null>(null)
  const found = chosen == null ? null : (all.find(m => m.id === chosen) ?? null)
  if (found) last.current = found
  const one = chosen == null ? null : (found ?? last.current)

  const here = useRef(symbol)
  useLayoutEffect(() => {
    here.current = symbol
  }, [symbol])
  const save = useCallback(
    async (m: Drawn, text: string | null = null) => {
      try {
        const made = await add({ kind: m.kind, price: m.price, price2: m.price2, t1: m.t1, t2: m.t2, text })
        // It can be saved after you've gone to another market, where nothing of this one is chosen.
        if (here.current === symbol) setChosen(made.id)
        return true
      } catch (e) {
        say(e, 'That mark didn’t save. Try again.')
        return false
      }
    },
    [add, symbol],
  )
  const drop = useCallback(
    async (id: ChartMark['id']) => {
      setChosen(null)
      try {
        await remove(id)
      } catch (e) {
        say(e, 'That mark is still there. Try again.')
      }
    },
    [remove],
  )
  /** True when it was about a mark. */
  const onChart = (e: ChartEvent): boolean => {
    if (e.what === 'choose') setChosen(e.id)
    else if (e.what === 'draw') {
      setHalf(e.phase !== 'end' && e.phase !== 'cancel' && e.mark.kind === 'trend' && e.mark.t2 == null)
      if (e.phase === 'start') setChosen(null)
      if (e.phase === 'end') {
        if (e.mark.kind === 'note') setNote({ ...e.mark, text: note?.text ?? '' })
        else void save(e.mark)
      }
    } else if (e.what === 'mark') {
      const id = String(e.id)
      const forget = () => setMoved(({ [id]: _, ...rest }) => rest) // eslint-disable-line @typescript-eslint/no-unused-vars
      if (e.id === 'note') setNote(n => n && { ...n, ...e.to })
      else if (e.phase === 'cancel') forget()
      else {
        setMoved(all => ({ ...all, [id]: { ...all[id], ...e.to } }))
        if (e.phase === 'end')
          move(Number(e.id), { ...moved[id], ...e.to })
            .then(now => setChosen(c => (String(c) === id ? now : c)))
            .catch(x => say(x, 'That mark didn’t move. Try again.'))
            .finally(forget)
      }
    } else return false
    return true
  }

  const line: Line | null = useMemo(() => {
    if (note) return { title: TOOLS.note.title, why: TOOLS.note.why, still: true }
    if (one) return { ...aboutMark(one, { its, hourly, tol, now }), still: true }
    if (!tool) return null
    return made != null && tool !== 'note' ? { title: TOOLS[tool].title, made, why: 'at your own marks so far', still: true } : { title: TOOLS[tool].title, why: TOOLS[tool].why, still: true }
  }, [note, one, tool, made, its, hourly, tol, now])

  return {
    tool,
    pick,
    /** For the chart. */
    marks,
    /** What stands: for the lines of an order and for its read. A note says nothing about price. */
    all,
    chosen: note ? 'note' : chosen,
    one,
    line,
    onChart,
    remove: drop,
    how: tool ? (half ? 'Now the second point' : TOOLS[tool].how) : '',
    saved,
    note: note && {
      text: note.text,
      write: (text: string) => setNote(n => n && { ...n, text: text.slice(0, NOTE_MAX) }),
      leave: () => setNote(null),
      keep: async () => {
        if (note.text.trim() && (await save(note, note.text))) setNote(null)
      },
    },
    /** All of them, one after another. */
    clear: async () => {
      setChosen(null)
      try {
        for (const m of all) await remove(m.id)
      } catch (e) {
        say(e, 'Some are still there. Try again.')
      }
    },
  }
}
export type Marking = ReturnType<typeof useMarking>
