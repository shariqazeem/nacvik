'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChartEvent, Mark, Tool } from '@/components/stage/chart'
import { tell } from '@/components/ui/kit'
import type { Bar } from '@/lib/agent/held'
import { alertOn, placeOf } from '@/lib/alertplace'
import type { Alerts } from '@/lib/client/alerts'
import { useMarks, type ChartMark, type MarkMove, type Whose } from '@/lib/client/marks'
import type { Line } from './line'
import { aboutMark, markPrices, TOOLS, type Drawn } from './marks'
import { shapeOf, Undo, type Hands } from './undo'

export const NOTE_MAX = 140
const say = (e: unknown, or: string) => tell(e instanceof Error && e.message ? e.message : or, 'error')

/**
 * Drawing on the chart: what you hold, what you've drawn, and what your agent says about it. A mark is kept the moment
 * it's whole, and stays chosen, so it can be moved or taken away at once, and every step can be taken back. Only a note
 * waits for its words.
 */
export function useMarking({ symbol, whose, its, hourly, tol, now, price, made, alerts, want }: {
  symbol: string
  /** Where they're kept: your account, this browser, or nowhere. */
  whose: Whose
  its: number[]
  hourly: readonly Bar[]
  tol: number
  /** The moment the chart stands at, in seconds, by the minute. */
  now: number
  price: number | null
  /** What your trades at your own marks have made, once there are two of them. */
  made: number | null
  /** The ones that tell you when price gets somewhere (lib/client/alerts.ts). */
  alerts: Alerts
  /** A price of a line of yours that the address names: a notice brought you here, and it's chosen. */
  want: number | null
}) {
  // An alert goes where its mark goes, also when a step is taken back.
  const kept = useMarks(symbol, whose, alerts)
  const { add, move, remove, saved } = kept
  const [tool, setTool] = useState<Tool | null>(null)
  const [chosen, setChosen] = useState<number | string | null>(null)
  /** Being moved, or moved and not saved yet. */
  const [moved, setMoved] = useState<Record<string, MarkMove>>({})
  const [note, setNote] = useState<(Drawn & { text: string }) | null>(null)
  /** A line has its first point and waits for the second. */
  const [half, setHalf] = useState(false)

  // ---- taking it back ----
  const hands = useRef<Hands>(null!)
  hands.current = { add: m => add(m, true), move, remove }
  const [, setSteps] = useState(0)
  const [undo] = useState(() => new Undo(() => hands.current, () => setSteps(n => n + 1)))

  const pick = useCallback((k: Tool | null) => {
    setTool(k)
    setChosen(null)
    setNote(null)
    setHalf(false)
  }, [])
  /** The line a notice named, once it was found and chosen. */
  const brought = useRef<number | null>(null)
  // On another market, or in another account, there's nothing begun.
  useEffect(() => {
    pick(null)
    undo.clear()
    brought.current = null
  }, [symbol, saved, pick, undo])

  const all = useMemo(() => kept.marks.map(m => ({ ...m, ...moved[String(m.id)] })), [kept.marks, moved])
  const marks: Mark[] = useMemo(() => {
    // While it's moved, its bell goes along.
    const seen = kept.marks.map((m, i): Mark => {
      const a = alertOn(alerts.list, m)
      const now = all[i]
      return !a ? now : { ...now, bell: a.kind === 'trend' ? true : a.kind === 'zone' && m.price2 != null && Math.abs(a.price / m.price2 - 1) < 1e-7 ? now.price2! : now.price }
    })
    return note ? [...seen, { id: 'note', ...note, pending: true }] : seen
  }, [all, kept.marks, alerts.list, note])

  // A notice brought you here: the line it was about is chosen, once.
  useEffect(() => {
    if (want == null || brought.current === want) return
    const off = (m: ChartMark) => Math.min(Infinity, ...markPrices([m], now).map(p => Math.abs(p / want - 1)))
    const [m] = kept.marks.filter(m => m.kind !== 'fib' && off(m) < 0.01).sort((a, b) => off(a) - off(b))
    if (!m) return
    brought.current = want
    setChosen(m.id)
  }, [want, kept.marks, now])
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
        if (here.current === symbol) {
          setChosen(made.id)
          undo.did({ id: made.id, was: null, now: shapeOf(made) })
        }
        return true
      } catch (e) {
        say(e, 'That mark didn’t save. Try again.')
        return false
      }
    },
    [add, symbol, undo],
  )
  const drop = useCallback(
    async (id: ChartMark['id']) => {
      const was = kept.marks.find(m => m.id === id)
      setChosen(null)
      try {
        await remove(id)
        if (was && here.current === symbol) undo.did({ id, was: shapeOf(was), now: null })
      } catch (e) {
        say(e, 'That mark is still there. Try again.')
      }
    },
    [remove, kept.marks, symbol, undo],
  )
  /** True when it was about a mark. */
  const onChart = (e: ChartEvent): boolean => {
    if (e.what === 'choose') setChosen(e.id)
    else if (e.what === 'draw') {
      setHalf(e.phase !== 'end' && e.phase !== 'cancel' && (e.mark.kind === 'trend' || e.mark.kind === 'fib') && e.mark.t2 == null)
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
        const was = kept.marks.find(m => String(m.id) === id)
        const to = { ...moved[id], ...e.to }
        if (e.phase === 'end')
          move(Number(e.id), to)
            .then(now => {
              setChosen(c => (String(c) === id ? now : c))
              if (!was || here.current !== symbol) return
              undo.renamed(was.id, now)
              undo.did({ id: now, was: shapeOf(was), now: shapeOf({ ...was, ...to }) })
            })
            .catch(x => say(x, 'That mark didn’t move. Try again.'))
            .finally(forget)
      }
    } else return false
    return true
  }
  const step = useCallback(
    (back: boolean) => {
      setChosen(null)
      return (back ? undo.undo() : undo.redo()).catch(e => say(e, back ? 'That can’t be taken back right now. Try again.' : 'That didn’t work. Try again.'))
    },
    [undo],
  )

  // By where the line is kept: while it's moved, its alert still stands where it was.
  const stands = kept.marks.find(m => m.id === chosen)
  const alert = stands ? alertOn(alerts.list, stands) : null
  const at = one?.kind === 'fib' ? price : null
  const line: Line | null = useMemo(() => {
    if (note) return { title: TOOLS.note.title, why: TOOLS.note.why, still: true }
    if (one) return { ...aboutMark(one, { its, hourly, tol, now, price: at }), ...(alert ? { why: `You’ll hear when ${symbol} gets here` } : {}), still: true }
    if (!tool) return null
    return made != null && tool !== 'note' && tool !== 'measure' ? { title: TOOLS[tool].title, made, why: 'at your own marks so far', still: true } : { title: TOOLS[tool].title, why: TOOLS[tool].why, still: true }
  }, [note, one, tool, made, its, hourly, tol, now, at, alert, symbol])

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
    /** What a tap can do about hearing of the one you chose: set it, or take it back. null where there's nothing to wait for. */
    alert: whose === 'screen' || !one || !found ? null : alert ? { on: true as const, tap: () => alerts.off(stands!).catch(e => say(e, 'It’s still on. Try again.')) } : placeOf(one, price) ? { on: false as const, tap: () => alerts.set(one).catch(e => say(e, 'That alert didn’t save. Try again.')) } : null,
    onChart,
    remove: drop,
    /** What you did last, taken back, or done again. null when there's nothing of it. */
    undo: undo.back ? () => step(true) : null,
    redo: undo.again ? () => step(false) : null,
    how: tool ? (half ? 'Now the second point' : TOOLS[tool].how) : '',
    whose: saved ? ('account' as const) : whose === 'browser' ? whose : ('screen' as const),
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
      const gone: ChartMark[] = []
      try {
        for (const m of kept.marks) {
          await remove(m.id)
          gone.push(m)
        }
      } catch (e) {
        say(e, 'Some are still there. Try again.')
      }
      if (here.current === symbol) undo.did(...gone.map(m => ({ id: m.id, was: shapeOf(m), now: null })))
    },
  }
}
export type Marking = ReturnType<typeof useMarking>
