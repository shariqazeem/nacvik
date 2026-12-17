'use client'

import Link from 'next/link'
import { useMemo, type ReactNode } from 'react'
import { pct, px } from '@/lib/client/format'
import { useWide } from '@/components/venue/lib'
import { Chart } from '../Chart'
import { tone } from '../bits'
import { useHx } from '../state'
import { agentLines } from './DeskView'
import { Lab, Rec } from './kit'
import { useStart } from '@/lib/client/start'
import { START_N } from '@/lib/course/start'

/**
 * The front door, signed out: the live desk. A real SOL chart with your agent's levels on it, its read in one
 * line, what you do here in three parts, and one way in. Nothing on it is an example.
 */

const PARTS: { t: string; s: string }[] = [
  { t: 'Learn', s: 'Five lessons, each on a trade of yours.' },
  { t: 'Teach', s: 'It writes your rules from your trades and marks.' },
  { t: 'Pass it on', s: 'Give its skill to a child or a student.' },
]

export function Visitor() {
  const start = useStart()
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const lines = useMemo(() => agentLines(h.read), [h.read])
  const chart = (height: string) => (
    <div style={{ height }}>
      <Chart market={v.marketId} tf="1h" live={v.price} agent={lines} agentKey={lines.map(l => l.price.toFixed(4)).join(',')} className="h-full" />
    </div>
  )
  const head = (
    <div className="flex items-baseline gap-2.5 px-4 lg:px-5 pt-3">
      <Lab>{v.market?.symbol ?? 'SOL'} · live</Lab>
      <span className="k-figl">{v.price != null ? px(v.price) : '…'}</span>
      {v.change != null && (
        <span className="k-num text-[13px] font-medium" style={{ color: tone(v.change) }}>
          {pct(v.change, { sign: true })}
        </span>
      )}
      <span className="flex-1" />
      <span className="k-small">1h · its levels</span>
    </div>
  )
  const read = (
    <Rec t="now" who="it">
      {h.readText || 'Reading the hourly chart.'}
    </Rec>
  )
  const ways = (
    <div className="flex gap-2.5">
      <button type="button" onClick={v.connect} className="k-btn flex-1 lg:flex-none lg:px-6" data-visitor-connect>
        Connect a wallet
      </button>
      <Link href="/agent?demo=auto" className="k-btn line flex-1 lg:flex-none lg:px-6" data-visitor-record>
        See an agent’s record
      </Link>
    </div>
  )
  // New to perps: Start here, the same strip as on Learn and the Desk, until it's done or skipped.
  const startStrip = (inset: boolean) =>
    start.done || start.skipped ? null : (
      <div className={inset ? 'k-next mt-6 max-w-[520px] rounded-[6px]' : 'k-next'} style={inset ? { border: '1px solid var(--line)' } : undefined} data-visitor-start>
        <div className="min-w-0 flex-1">
          <Lab>{start.begun ? `New to perps · step ${Math.min(start.step + 1, START_N)} of ${START_N}` : 'New to perps · Start here'}</Lab>
          <p className="mt-1 text-[14px] leading-[19px]">Long and short, leverage, the stop, size and costs, on the live chart with example money.</p>
        </div>
        <Link href="/trade?start" className="k-btn sm shrink-0" data-visitor-start-go>
          {start.begun ? 'Continue' : 'Start'}
        </Link>
      </div>
    )
  const limits = <p className="k-small">Your limits: 2% of the account a trade at its stop, 5× at most, −5% ends the day. A stop on every order. You can lose what you put in.</p>
  const headline = (
    <h1 className="k-disp">
      Train the <span style={{ color: 'var(--agent)' }}>agent</span> that trades for&nbsp;you.
    </h1>
  )
  const lead = <p className="k-body mt-3 max-w-[460px]" style={{ color: 'var(--ink-2)' }}>Real perps on Solana, in USDC. It learns from your trades and the levels you mark, practises with practice money, and tells you when it’s ready to trade for you.</p>

  if (!wide)
    return (
      <div className="k-page" data-visitor>
        <div className="px-4 pt-5 pb-4">
          {headline}
          {lead}
        </div>
        <div style={{ borderTop: '1px solid var(--line)' }}>
          {head}
          {chart('230px')}
          <div style={{ borderTop: '1px solid var(--line)' }}>{read}</div>
        </div>
        <Parts />
        {startStrip(false)}
        <div className="px-4 pt-4">{ways}</div>
        <div className="px-4 pt-3 pb-2">{limits}</div>
        <div className="px-4 pb-6 flex flex-col items-start gap-2">
          <Link href="/how" className="k-small underline underline-offset-2">
            See how it learns, played on a real trade
          </Link>
          <Link href="/read" className="k-small underline underline-offset-2" data-visitor-read>
            Already trade perps? Read your trades by address
          </Link>
        </div>
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'minmax(520px, 600px) minmax(0, 1fr)' }} data-visitor>
      <div className="flex flex-col px-10 pt-14 pb-8">
        {headline}
        {lead}
        <div className="mt-7">{ways}</div>
        <div className="mt-4 max-w-[420px]">{limits}</div>
        <Link href="/how" className="k-small underline underline-offset-2 mt-3 self-start">
          See how it learns, played on a real trade
        </Link>
        <Link href="/read" className="k-small underline underline-offset-2 mt-2 self-start" data-visitor-read>
          Already trade perps? Read your trades by address
        </Link>
        {startStrip(true)}
        <span className="flex-1 min-h-8" />
        <PassCard />
      </div>
      <div className="flex flex-col">
        {head}
        <div className="flex-1 min-h-[360px] px-1">{chart('100%')}</div>
        <div style={{ borderTop: '1px solid var(--line)' }}>{read}</div>
        <Parts wide />
      </div>
    </div>
  )
}

function Parts({ wide = false }: { wide?: boolean }) {
  return (
    <div className="k-cells" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderTop: wide ? '1px solid var(--line)' : undefined }}>
      {PARTS.map(p => (
        <div key={p.t} className={wide ? '!px-5 !py-4' : undefined}>
          <span className="block text-[14px] font-bold">{p.t}</span>
          <span className="k-small block mt-1">{p.s}</span>
        </div>
      ))}
    </div>
  )
}

/** The one place the object shows on the front door: an agent is made to be passed on. */
function PassCard({ children }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-4 p-3 rounded-[6px]" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-visitor-pass>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/object/pair.jpg" alt="Two agent objects: one learned from your trades, the other passed on" width={150} height={94} className="k-photo block w-[150px] h-[94px] object-cover rounded-[4px] shrink-0" style={{ background: 'var(--panel)' }} />
      <div className="min-w-0">
        <p className="text-[14px] font-bold leading-[19px]">An agent is made to be passed on.</p>
        <p className="k-small mt-1">A parent to a child, a teacher to a student. They get its rules and its record; their agent practises first, and says when it’s ready on their account.</p>
        {children}
      </div>
    </div>
  )
}
