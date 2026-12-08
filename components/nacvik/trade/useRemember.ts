'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Candle, Tf } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import type { CoachRule } from '@/lib/client/agent'
import { readCandles, tradeContext } from '@/lib/agent/market-read'
import { asDebriefTrade, basicFor, courseLine, numbered, type Basic, type DebriefTrade } from '@/lib/course/debrief'
import { checkOf, lessonLead, type Check, type CheckDraft, type CheckLevel, type Ruler } from '@/lib/course/check'

/**
 * The ticket remembers. While you write an order (each change, after 400 ms of quiet), it works out the
 * context the trade would open with, from the same candles and the same function a real trade's context
 * comes from, and checks it against your own closed trades and the rules you made. The first pattern that
 * matches gives the machine one ruler and one line; the ticket shows two quiet controls. It never refuses.
 *
 * And the course: before each of your first five trades, the lesson it is about, and its first measure.
 */

function useCandles(id: string | null, tf: Tf) {
  return useQuery({
    queryKey: ['remember-candles', id, tf],
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(id!)}&tf=${tf}`, { signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    enabled: id != null,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  })
}

/**
 * What the machine does first when the ticket opens, or when a new pattern shows up, in order: the course's
 * lesson named, its measure, then what your draft repeats. Each part plays once on a page.
 */
export type LeadPart = { id: string; ruler: Ruler | null; line: string; /** Measure where the leverage liquidates you. */ liq?: boolean }
export type Lead = { id: string; parts: LeadPart[] }

export function useRemember(o: {
  /** Off while there's no ticket to write, or nobody's trades to remember. */
  on: boolean
  marketId: string
  draft: CheckDraft | null
  levels: CheckLevel[]
  closed: PositionView[]
  rules: CoachRule[]
  fmt: (p: number) => string
}): { check: Check | null; lead: Lead | null; course: { line: string; basic: Basic; n: number } | null; history: { t: DebriefTrade; n: number }[] } {
  const history = useMemo(() => {
    try {
      return numbered(o.closed.map(asDebriefTrade))
    } catch {
      return []
    }
  }, [o.closed])
  const m15 = useCandles(o.on ? o.marketId : null, '15m')
  const h1 = useCandles(o.on ? o.marketId : null, '1h')

  // The draft after 400 ms without a change.
  const key = o.draft ? `${o.marketId}:${o.draft.side}:${o.draft.lev}:${o.draft.margin}:${o.draft.stop.toPrecision(6)}:${o.draft.target?.toPrecision(6) ?? '-'}` : ''
  const [settled, setSettled] = useState<{ key: string; d: CheckDraft } | null>(null)
  const draftNow = o.draft
  useEffect(() => {
    if (!o.on || !draftNow) return void setSettled(null)
    const id = setTimeout(() => setSettled({ key, d: draftNow }), 400)
    return () => clearTimeout(id)
  }, [key, o.on]) // eslint-disable-line react-hooks/exhaustive-deps

  // The stop and price follow the live mark, so the draft changes on every tick. The last check stands until the
  // next one is worked out; only a different market or side clears it at once, so the row never blinks.
  const ident = o.draft ? `${o.marketId}:${o.draft.side}:` : null
  const check = useMemo(() => {
    if (!o.on || !settled || ident == null || !settled.key.startsWith(ident)) return null
    const d = settled.d
    const prevT = history[history.length - 1]?.t
    const nowSec = Math.floor(Date.now() / 1000)
    const prev = prevT && prevT.closed_at != null && prevT.closed_at <= nowSec ? { closedAt: prevT.closed_at, pnl: prevT.pnl ?? 0, margin: prevT.margin } : null
    // A check that can't be worked out says nothing: the ticket never depends on it.
    try {
      const read = m15.data && h1.data && m15.data.length >= 20 && h1.data.length >= 20 ? readCandles(m15.data, h1.data, d.price, 15) : null
      const ctx = tradeContext(read, { side: d.side, leverage: d.lev, margin: d.margin, equity: 0, entry: d.price, stop: d.stop, target: d.target }, prev, nowSec)
      return checkOf(d, ctx, history, o.rules, o.levels)
    } catch {
      return null
    }
  }, [o.on, settled, ident, history, o.rules, o.levels, m15.data, h1.data])

  const n = history.length
  const basic = basicFor(n + 1)
  const line = courseLine(n)
  const course = basic && line ? { line, basic, n: n + 1 } : null

  const lead = useMemo<Lead | null>(() => {
    if (!o.on || !o.draft) return null
    const parts: LeadPart[] = []
    if (course) {
      parts.push({ id: `course:${course.n}`, ruler: null, line: course.line })
      let l: ReturnType<typeof lessonLead> | 'none' = 'none'
      try {
        l = lessonLead(course.basic, o.draft, o.levels, o.fmt)
      } catch {
        l = 'none'
      }
      if (l === 'none') {
        // The lesson's measure couldn't be worked out: the course line alone.
      } else if (!l) parts.push({ id: `lesson:${course.n}`, ruler: null, line: '', liq: true })
      else if ('say' in l) parts.push({ id: `lesson:${course.n}`, ruler: null, line: l.say })
      else parts.push({ id: `lesson:${course.n}`, ruler: l.ruler, line: l.line })
    }
    if (check) parts.push({ id: `check:${o.marketId}:${o.draft.side}:${check.kind}`, ruler: check.ruler, line: check.line })
    return parts.length ? { id: parts.map(x => x.id).join('|'), parts } : null
  }, [o.on, o.draft, check, course?.n, course?.basic, o.levels, o.marketId]) // eslint-disable-line react-hooks/exhaustive-deps

  return { check, lead, course, history }
}
