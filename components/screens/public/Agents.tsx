'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { ringOfStrands, useStage } from '@/components/stage'
import { Btn, Do, Go, Main, Money, Page, Side, Who } from '@/components/ui/kit'
import { usePublicAgent, usePublicAgents, type PublicAgent, type PublicAgentCard } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { dayIn } from '../past/words'
import { useLasting } from '../trade/press'
import { Alone } from './Alone'
import { Nobody } from './Nobody'
import { SmallRing } from './SmallRing'
import { itsOf } from './theirs'
import './public.css'

/**
 * Agents their traders made public, each as its own ring: thick with trades or thin, dark with its trader's or bright
 * with its own, slack while it learns and tight once it's ready. Newest first, and never by what they made. One alone has
 * the whole picture, drawn as its own page is, and while there's nobody the example has it. `none` and `one`: the server
 * saw nobody, or only this one, so the page needn't wait to know.
 */
export function Agents({ none = false, one = null }: { none?: boolean; one?: PublicAgent | null }) {
  const { v } = useHx()
  const qc = useQueryClient()
  useState(() => one && (qc.getQueryData(['public', 'agent', one.name]) ?? qc.setQueryData(['public', 'agent', one.name], one)))
  const q = usePublicAgents()
  const here = q.data && !q.isPlaceholderData ? q.data.agents : null
  const name = here ? (here.length === 1 ? here[0].name : null) : (one?.name ?? null)
  const all = usePublicAgent(name)
  const lost = all.data === null || failed(all)
  const mine = v.me?.public?.on ? v.me.public.name : null
  if (here ? !here.length : none) return <Nobody column={sub => <Column sub={sub} />} />
  // Where the whole of it didn't load, what the list knows is enough for a small one.
  if (name && !lost) return <Alone name={name} card={here?.[0] ?? null} a={all.data ?? null} column={<Column mine={mine} />} />
  return <Many agents={here} mine={mine} lost={failed(q)} />
}

function Many({ agents, mine, lost }: { agents: PublicAgentCard[] | null; mine: string | null; lost: boolean }) {
  useStage({ place: 'corner', ring: null })
  const loading = !agents && !lost
  const long = useLasting(loading, 300)
  return (
    <Page flow className="agents">
      <section className="many" aria-label="Agents in public" aria-busy={loading}>
        {agents ? (
          <ul>
            {agents.map(a => (
              <One key={a.name} a={a} mine={a.name === mine} />
            ))}
          </ul>
        ) : lost ? (
          <p className="lead">The list didn’t load. Trying again.</p>
        ) : (
          long && (
            <ul aria-hidden>
              {Array.from({ length: 8 }, (_, i) => (
                <li key={i}>
                  <i className="blank-ring" />
                </li>
              ))}
            </ul>
          )
        )}
      </section>
      <Column mine={mine} newest={agents?.length !== 1} />
    </Page>
  )
}

/** What this page is, and what there is to do on it. `sub`: what a phone says under that. */
function Column({ mine, newest, sub }: { mine?: string | null; newest?: boolean; sub?: ReactNode }) {
  const { v } = useHx()
  const account = v.signedIn && !v.guest
  return (
    <Side>
      <Who>
        <h1>In public</h1>
        <p className="lead">Agents whose traders chose to show them: every trade, every loss, and the rules they go by.</p>
        {sub}
      </Who>
      <Do>
        <p className="aside left">{newest && 'Newest first. '}Past trades, not advice.</p>
        <Main>{mine ? <Btn href={`/r/${mine}`}>Yours in public</Btn> : account ? <Btn href="/agent/share">Make yours public</Btn> : <Btn href="/trade">Train your own</Btn>}</Main>
      </Do>
    </Side>
  )
}

function One({ a, mine }: { a: PublicAgentCard; mine: boolean }) {
  const its = itsOf({ agent: a })
  const ring = useMemo(() => ringOfStrands(a.name, a.ring, a.climb.pot, its === 'Trading'), [a, its])
  const real = a.real.agent
  return (
    <li>
      <Go href={`/r/${encodeURIComponent(a.name)}`}>
        <SmallRing ring={ring} />
        <b>{a.name}</b>
        <span>
          {its}
          {mine && ', and yours'}
        </span>
        {real.trades > 0 && (
          <span className="num">
            {real.trades} real, <Money n={real.pnl} />
          </span>
        )}
        <span className="num">
          {a.calls.trades ? (
            <>
              {a.calls.trades} in practice, <Money n={a.calls.pnl} />
            </>
          ) : (
            'No practice yet'
          )}
        </span>
        <small>Public since {dayIn(a.publicSince)}</small>
      </Go>
    </li>
  )
}
