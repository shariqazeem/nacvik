'use client'

import Link from 'next/link'
import { usePublicAgents } from '@/lib/client/agent'
import { signed, tone } from '../bits'
import { useHx } from '../state'
import { Hd, Lab, WhoMark } from './kit'

/**
 * Agents their traders made public, newest first. Never ranked by profit: a list ordered by money teaches the
 * wrong thing. Each row is the agent's practice with practice money, and its trader's real trades, as they are.
 */

const ago = (sec: number) => {
  const d = Math.max(0, Date.now() / 1000 - sec)
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} min ago`
  if (d < 86400) return `${Math.round(d / 3600)} h ago`
  const n = Math.round(d / 86400)
  return n === 1 ? 'yesterday' : `${n} days ago`
}

export function AgentsView() {
  const h = useHx()
  const q = usePublicAgents()
  const list = q.data?.agents ?? []
  return (
    <div className="k-page lg:max-w-[760px] lg:mx-auto lg:pt-6" data-agents>
      <div className="px-4 pt-5 pb-3">
        <h1 className="k-title">Agents</h1>
        <p className="k-small mt-1">Agents their traders made public. Newest first. Their practice uses practice money; their traders’ trades are real.</p>
      </div>
      <Hd l={q.isLoading ? 'Loading' : `${list.length} public`} r={<Lab>practice · real trades</Lab>} />
      {list.length === 0 && !q.isLoading ? (
        <div className="px-4 pb-6">
          <p className="text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
            No agent is public yet. Yours can be the first: make it public from the Agent page, and it gets a page of its own with its record as it is.
          </p>
          <div className="mt-3 flex gap-2.5">
            <button type="button" className="k-btn sm" onClick={() => h.go('agent')}>
              Your agent
            </button>
            <Link href="/agent?demo=auto" className="k-btn sm line">
              See an example
            </Link>
          </div>
        </div>
      ) : (
        <div role="list">
          {list.map(a => (
            <Link key={a.name} href={`/r/${encodeURIComponent(a.name)}`} role="listitem" className="block px-4 py-3.5 press" style={{ borderBottom: '1px solid var(--line)' }} data-agent-row>
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2 min-w-0">
                  <WhoMark who="it" />
                  <span className="text-[15px] font-bold truncate">{a.name}’s agent</span>
                </span>
                <span className="k-small whitespace-nowrap">public {ago(a.publicSince)}</span>
              </span>
              {a.headline && <span className="block mt-1 pl-[18px] text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>“{a.headline}”</span>}
              <span className="mt-2 pl-[18px] grid grid-cols-2 gap-3">
                <span className="block">
                  <Lab>Its practice</Lab>
                  <span className="block k-num text-[14px] font-semibold mt-0.5">
                    {a.calls.trades ? (
                      <>
                        {a.calls.trades} for <span style={{ color: tone(a.calls.pnl) }}>{signed(a.calls.pnl)}</span>
                      </>
                    ) : (
                      'none closed yet'
                    )}
                  </span>
                </span>
                <span className="block">
                  <Lab>Real trades</Lab>
                  <span className="block k-num text-[14px] font-semibold mt-0.5">
                    {a.real.you.trades + a.real.agent.trades ? (
                      <>
                        {a.real.you.trades + a.real.agent.trades} for <span style={{ color: tone(a.real.you.pnl + a.real.agent.pnl) }}>{signed(a.real.you.pnl + a.real.agent.pnl)}</span>
                      </>
                    ) : (
                      'none yet'
                    )}
                  </span>
                </span>
              </span>
            </Link>
          ))}
          <p className="px-4 py-4 k-small">Past trades, shown with their losses. Not advice, and not a promise.</p>
        </div>
      )}
    </div>
  )
}
