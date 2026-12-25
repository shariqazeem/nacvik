'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Money, Pos } from '@/components/venue/store'
import { lineOnTick, lineProblem } from '@/lib/live/move'
import type { MyLimits } from '@/lib/live/limits'
import { boundsFor, type Trade } from './open'
import { keyOf } from './press'
import { createSent, useSent } from './sent'

/**
 * Moving the stop or the target of a trade of yours that's open. The line stays where you let go, dotted, until the
 * exchange shows it there; if it's refused it goes back to what the account says, and the reason is said, wherever you are
 * by then. Several quick drags are fine: they go one at a time, and the newest price wins.
 */

/** Real trades have handles. */
export const MOVE_REAL = true

type Part = 'stop' | 'target'
const PARTS = ['stop', 'target'] as const
const idOf = (of: string, part: Part) => `${of}:${part}`

/** Your lines on their way, each by its own trade. `to`: where it was let go. */
const moves = createSent<{ to: number }>()

export function useLines(o: {
  mine: Pos | null
  /** Everything open where it is: a line goes with its trade. */
  open: Pos[]
  price: number | null
  tick: number | null
  equity: number
  limits: MyLimits | null
  fee: number
  move: Money['move']
  /** Something lies over the page. */
  covered: boolean
}) {
  const { mine: p, open, price, tick } = o
  const of = p ? keyOf(p) : null
  const all = useSent(moves, of, o.covered)
  const sent = PARTS.map(k => (of ? all[idOf(of, k)] : undefined))
  /** Where each line was let go, until the exchange has it. */
  const [stop, target] = sent.map(s => (s?.is === 'going' ? s.to : undefined))
  const going = useMemo<Partial<Record<Part, number>>>(() => ({ stop, target }), [stop, target])
  /** Why they went back. Both say it, unless it's the same. */
  const back = [...new Set(sent.map(s => (s?.is === 'not' ? s.words : null)))].filter(w => w).join(' ')
  /** Why a line can't be where it was let go: said before anything is sent. */
  const [wrong, setWrong] = useState<string | null>(null)

  // A line that was on its way when its trade closed is nothing to the next trade on that market.
  useEffect(() => {
    for (const [id, s] of Object.entries(all)) if (!open.some(x => keyOf(x) === s.of)) moves.forget(id)
  }, [all, open])
  // Another trade: what was said about the last one is over.
  const [was, setWas] = useState(of)
  if (was !== of) {
    setWas(of)
    setWrong(null)
  }

  const trade: Trade | null = useMemo(() => p && { side: p.side, entry: p.entry, amount: p.real.amount, stop: going.stop ?? p.stop, target: going.target ?? p.target, liq: p.liq }, [p, going])
  const bounds = trade && price ? boundsFor({ ...trade, stop: p!.stop }, price, { equity: o.equity, mine: o.limits, fee: o.fee }) : null
  const can = MOVE_REAL && !!p && p.by === 'you' && !!price && !!tick
  const latest = useRef({ p, open, price, tick, trade, move: o.move })
  useLayoutEffect(() => {
    latest.current = { p, open, price, tick, trade, move: o.move }
  })

  const forgive = useCallback(() => {
    setWrong(null)
    if (of) for (const k of PARTS) moves.read(idOf(of, k))
  }, [of])
  const put = useCallback(async (part: Part, to: number) => {
    const { p, price, tick, trade, move } = latest.current
    if (!p || !price || !tick) return
    const at = Number(lineOnTick(p.side, part, to, tick))
    const wrong = lineProblem({ side: p.side, entry: p.entry, amount: p.real.amount, price, liquidation: p.liq }, part, at)
    if (wrong) return setWrong(wrong)
    // It's there, or on its way there. Back to where the account has it, while another price is on its way, is a new one.
    if (at === trade?.[part]) return
    setWrong(null)
    const of = keyOf(p)
    const id = idOf(of, part)
    // Its answer is its own: nothing of one that was moved again since, and nothing of the trade you're looking at by then.
    const mine = moves.send(id, { of, symbol: p.symbol, to: at })
    try {
      await move({ symbol: p.symbol, [part]: at })
      // The exchange has it, and the page hears so from its account one step after this. The line doesn't fall back for that step.
      await new Promise(r => setTimeout(r, 60))
      mine.done()
    } catch (e) {
      // Its trade has closed meanwhile: that's what the page says then, and there's no line left to speak of.
      if (!moves.all()[id] && !latest.current.open.some(x => keyOf(x) === of)) return
      mine.refused(e instanceof Error && e.message ? e.message : 'It didn’t move. Try again.')
    }
  }, [])

  return {
    /** The trade with its lines where you left them. */
    trade,
    /** What its lines may do, for the chart. */
    moves: can ? PARTS.filter(k => trade?.[k] != null) : [],
    moving: PARTS.filter(k => going[k] != null),
    bounds,
    can,
    /** Why it isn't where you let it go. */
    no: back || wrong,
    forgive,
    put,
  }
}
