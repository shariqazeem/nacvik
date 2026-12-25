'use client'

import { useMemo, type ReactNode } from 'react'
import { ringOfStrands, useStage } from '@/components/stage'
import { Go, Money, Page } from '@/components/ui/kit'
import type { PublicAgent, PublicAgentCard } from '@/lib/client/agent'
import { sumOf } from '../past/trades'
import { count } from '../past/words'
import { useLasting } from '../trade/press'
import { Names } from './Names'
import { toldOf } from './rules'
import { itsOf, publicOf } from './theirs'

/**
 * There's one agent in public. It has the whole picture: its climb and its ring as its own page has them (./Someone.tsx),
 * under the same names, so they stay as they are when it opens, and all of the picture opens it. At the ring stand its
 * name, where it is and what it made. `a`: all of it. Until that's here, `card` is what the list knows, and its ring is
 * wound from its newest trades alone. `column`: the page's own words.
 */
export function Alone({ name, card, a, column }: { name: string; card: PublicAgentCard | null; a: PublicAgent | null; column: ReactNode }) {
  const t = useMemo(() => a && { ...publicOf(a), rules: toldOf(a.strategy, a).n > 0 }, [a])
  const its = t?.its ?? (card ? itsOf({ agent: card }) : '')
  const trading = its === 'Trading'
  const late = useLasting(!t, 400)
  const few = useMemo(() => card && ringOfStrands(card.name, card.ring, card.climb.pot, trading), [card, trading])
  useStage({ place: 'agent', ring: t?.ring ?? (late ? few : null), climb: t?.climb ?? null, inside: trading })

  const real = sumOf(t?.real ?? [])
  const practice = sumOf(t ? (t.practice.length ? t.practice : t.before) : [])
  const made = real.n ? (
    <>
      <Money n={real.pnl} /> in {count(real.n, 'real trade')}
    </>
  ) : practice.n ? (
    <>
      <Money n={practice.pnl} /> in practice
    </>
  ) : null
  return (
    <Page data-page="agent" className="pictured lone">
      <Go className="opens" href={`/r/${encodeURIComponent(name)}`} aria-label={[name, its.toLowerCase()].filter(Boolean).join(', ')}>
        {null}
      </Go>
      <Names
        you={t?.you ?? []}
        practice={t?.practice ?? []}
        rules={t?.rules ?? false}
        trading={trading}
        ring={name}
        note={
          <>
            {its}
            {made && <span className="wide">, {made}</span>}
          </>
        }
        // A phone has room for it on a line of its own, but not low on the climb: how many it practised stands right there.
        more={
          real.n ? (
            <>
              {real.n} real, <Money n={real.pnl} />
            </>
          ) : (
            a && a.climb.pot >= 3 && made
          )
        }
      />
      {column}
    </Page>
  )
}
