'use client'

import { useMemo, type ReactNode } from 'react'
import { idOf, useStage, type By, type ClimbIn, type Kind, type LoopIn, type RingIn } from '@/components/stage'
import { byClose } from '@/components/stage/strands'
import { Go, Page } from '@/components/ui/kit'
import { useExample } from '@/lib/client/example'
import type { Example } from '@/lib/example'
import type { PositionView } from '@/lib/views'
import { Names } from './Names'

/**
 * Nobody's agent is public yet: the example stands there as one would, its climb and its ring as an agent's own page has
 * them (./Someone.tsx). It says it's an example, and all of the picture opens it. `column`: the page's own words.
 */
export function Nobody({ column }: { column: (sub: ReactNode) => ReactNode }) {
  const ex = useExample('ready')
  const its = useMemo(() => ex && picture(ex), [ex])
  useStage({ place: 'agent', ring: its?.ring ?? null, climb: its?.climb ?? null })
  const words = 'None yet. One looks like this.'
  return (
    <Page data-page="agent" className="pictured">
      <Go className="opens" href="/agent?demo=ready" aria-label="Example, nobody’s agent">
        {null}
      </Go>
      <p className="lead wide">{words}</p>
      {its && <Names you={its.you} practice={its.practice} rules ring="Example" note="nobody’s agent" />}
      {column(<p className="lead tall">{words}</p>)}
    </Page>
  )
}

/** Its ring and its climb under the names its own page gives them (components/stage/useRing.ts), so they stay as they are when it opens. */
function picture({ me, paths }: Example) {
  const closed = (l: PositionView[]) => l.map(p => ({ side: p.side, pnl: p.pnl ?? 0 }))
  const loops = (kind: Kind, by: By, l: PositionView[], path: Record<string, number[]>) => l.map((p): LoopIn => ({ id: idOf(kind, p.id), by, path: path[p.id], opened: p.opened_at * 1000, closed: p.closed_at! * 1000 })).sort(byClose)
  const you = loops('y', 'you', me.you.closed, paths.you)
  const { pot, steps } = paths.climb!
  const ring: RingIn = { key: me.wallet, loops: [...you, ...loops('p', 'agent', me.agent.closed, paths.agent)].sort(byClose), pot }
  const climb: ClimbIn = { yours: you.map(l => l.id), steps: steps.map(s => ({ id: s.id == null ? null : idOf('p', s.id), pot: s.pot })) }
  return { ring, climb, you: closed(me.you.closed), practice: closed(me.agent.closed) }
}
