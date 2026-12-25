'use client'

import { useMemo } from 'react'
import { useMine, type Mine } from '@/components/screens/agent/mine'
import { useWinding } from '@/components/screens/money/counted'
import { dayRing } from '@/components/screens/past/day'
import { lineTo } from '@/lib/agent/path'
import { useKept } from '@/lib/client/kept'
import type { AgentPaths } from '@/lib/client/paths'
import type { PositionView } from '@/lib/views'
import type { ClimbIn } from './climb'
import type { By, LoopIn, RingIn } from './ring/ring'
import { byClose, idOf, type Kind } from './strands'

const NO_PATHS: AgentPaths = { you: {}, agent: {}, real: {}, climb: null }

/**
 * Your agent's ring and its climb, or the example's while there's none of yours. Null until it's here. While your past
 * trades are being read, right after you connect, only the ones counted so far are on it (screens/money/counted.ts).
 *
 * Until a trade of your own has closed, it goes by the ones you made with practice money (screens/trade/useDay.ts), and
 * those stay on it: the same wire as before you connected.
 */
export function useRing(): { mine: Mine; ring: RingIn | null; climb: ClimbIn | null } {
  const mine = useMine()
  const { me, its } = mine
  const trading = its === 'Trading'
  // Nothing has closed: there's no path to wait for. Its paths didn't come: each trade is a straight line until they do.
  const none = me != null && !me.you.closed.length && !me.agent.closed.length && !me.agent.real.closed?.length
  const paths = mine.paths ?? (none || mine.lost ? NO_PATHS : undefined)
  const all = useMemo(() => {
    if (!me || !paths) return { mine, ring: null, climb: null }
    const loops = (l: PositionView[], known: Record<string, number[]>, kind: Kind, by: By) =>
      l.filter(p => p.closed_at != null && p.exit != null).map((p): LoopIn => ({ id: idOf(kind, p.id), by, path: known[p.id] ?? lineTo({ side: p.side, entry: p.entry, exit: p.exit!, stop: p.stop }), opened: p.opened_at * 1000, closed: p.closed_at! * 1000 }))
    const you = loops(me.you.closed, paths.you, 'y', 'you').sort(byClose)
    // Once it has rules of its own, only the practice its climb counts is on it (lib/agent/path.ts, onRing).
    const counts = paths.climb && me.agent.learned?.strategy ? new Set(paths.climb.steps.map(s => s.id)) : null
    const agent = [...loops(counts ? me.agent.closed.filter(p => counts.has(p.id)) : me.agent.closed, paths.agent, 'p', 'agent'), ...loops(me.agent.real.closed ?? [], paths.real, 'r', 'agent')].sort(byClose)
    const { steps, pot } = paths.climb ?? { steps: [], pot: 1 }
    return {
      mine,
      ring: { key: me.wallet, loops: [...you, ...agent].sort(byClose), pot, trading },
      climb: { yours: you.map(l => l.id), steps: steps.map(s => ({ ...s, id: s.id == null ? null : idOf('p', s.id) })) },
    }
  }, [mine.state, me, paths, trading, mine.name]) // eslint-disable-line react-hooks/exhaustive-deps
  const kept = useKept()
  const nothing = !mine.example && all.ring != null && !all.climb?.yours.length && !me?.agent.learned?.strategy
  const day = useMemo(() => (nothing && kept?.length && all.ring ? { ...dayRing(kept), loops: [...dayRing(kept).loops, ...all.ring.loops] } : null), [nothing, kept, all.ring])
  const ring = useWinding(all.ring)
  if (day) return { ...all, ring: day }
  if (ring === all.ring || !ring || !all.climb) return all
  const on = new Set(ring.loops.map(l => l.id))
  return { ...all, ring, climb: { ...all.climb, yours: all.climb.yours.filter(id => id != null && on.has(id)) } }
}
