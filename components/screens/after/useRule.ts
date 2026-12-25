'use client'

import { useMemo, useState } from 'react'
import { useHx } from '@/components/app/state'
import { feeRate } from '@/lib/client/real'
import { asDebriefTrade, debriefOf, numbered } from '@/lib/course/debrief'
import type { PositionView } from '@/lib/views'

/** The trades you said "Not yet" to, newest first. The same list the pages before this one kept. */
const KEY = 'nv-notyet'
function put(): number[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter(x => typeof x === 'number') : []
  } catch {
    return []
  }
}
function putOff(id: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...put().filter(x => x !== id)].slice(0, 60)))
  } catch {
    // Private mode: it's forgotten with the page.
  }
}

/**
 * The rule this trade could leave behind, and what became of one of yours that stood already: the lesson its own page tells
 * (lib/course/debrief.ts). Nothing until its fill has been read, because the lesson is on its numbers.
 */
export function useRule(lesson: PositionView | null) {
  const h = useHx()
  const yours = h.v.me?.you.closed
  const rate = feeRate(h.v.real)
  const found = useMemo(() => {
    if (lesson?.pnl == null) return null
    try {
      const all = [lesson, ...(yours ?? []).filter(x => x.id !== lesson.id)].map(asDebriefTrade)
      const book = numbered(all)
      const me = book.find(x => x.t.id === lesson.id)
      return me ? { n: me.n, id: me.t.id, d: debriefOf(me.t, { n: me.n, earlier: book.filter(x => x.n < me.n).map(x => x.t), all, rules: h.rules, waits: h.waits, feeRate: rate }) } : null
    } catch {
      // One that can't be worked out is left off: what the trade made still stands.
      return null
    }
  }, [lesson, yours, h.rules, h.waits, rate])
  const { id, n, d } = found ?? {}
  /** The one you made it from, and whether its practice counts from there. */
  const [made, setMade] = useState<{ id: number; again: boolean } | null>(null)
  const [later, setLater] = useState<number | null>(null)
  const off = useMemo(() => id != null && put().includes(id), [id])
  const mine = made?.id === id ? made : null
  const isMade = id != null && (mine != null || d?.state === 'made')
  return {
    /** One to decide on: its words, and what in this trade it comes from. The levels at its entry may still be read. */
    offer: d?.state === 'new' && !isMade && !off && later !== id ? { words: d.rule.text, from: d.pending && d.rule.key === 'level' ? null : d.you } : null,
    made: isMade,
    /** Making it started its practice count again. */
    again: mine?.again ?? false,
    /** A rule of yours that this trade kept or broke, how often it has held, and what breaking it cost. */
    stood: d && (d.state === 'kept' || d.state === 'broken') ? d.stateLine : null,
    keep: async () => {
      if (id == null || !d) return
      const { key, text, value } = d.rule
      const rule = await h.makeRule(id, { key, text, why: `From trade ${n}, today.`, source: 'lesson', at: Math.floor(Date.now() / 1000), active: true, value, fromTrade: n, tradeId: id })
      if (rule) setMade({ id, again: rule.count === 'again' })
    },
    notYet: () => {
      if (id == null) return
      putOff(id)
      setLater(id)
    },
  }
}
