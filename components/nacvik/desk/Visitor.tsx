'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { pct, px } from '@/lib/client/format'
import { useWide } from '@/components/venue/lib'
import { Chart } from '../Chart'
import { tone } from '../bits'
import { useHx } from '../state'
import { agentLines } from './DeskView'
import { Lab, States } from './kit'
import { useStart } from '@/lib/client/start'
import { START_N } from '@/lib/course/start'
import { COURSE_N } from '@/lib/course/debrief'
import { PRACTICE_TO_READY } from '@/lib/agent/readiness'
import { SIZE_STEPS } from '@/lib/live/earned'
import { MY_DEFAULTS } from '@/lib/live/limits'

/**
 * The front door, signed out (17 Dec): the live SOL chart with your agent's levels on it, its three states stepping
 * on their own with one line and one figure each, two ways in, and your limits as three figures. Nothing on it is an
 * example.
 */

const STATES = ['learning', 'ready', 'trading'] as const
const STEPS: { line: string; fig: string; href?: string }[] = [
  { line: 'It learns from your trades and marks', fig: `${COURSE_N} trades`, href: '/how' },
  { line: 'It practises, then says it’s ready', fig: `${PRACTICE_TO_READY} practice trades` },
  { line: 'You unlock it. One tap takes it back', fig: `$${SIZE_STEPS[0]} a trade to start` },
]
const LIMITS = [
  { v: `${Math.round(MY_DEFAULTS.riskPct * 100)}%`, s: 'a trade, at most' },
  { v: `${MY_DEFAULTS.maxLeverage}×`, s: 'at most' },
  { v: `−${Math.round(MY_DEFAULTS.dailyPct * 100)}%`, s: 'ends your day' },
]

/** The states take turns every 2.4 s until you pick one; with reduced motion they hold on Learning. */
function useTurns(n: number, ms: number) {
  const reduce = useReducedMotion()
  const [i, setI] = useState(0)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (held || reduce) return
    const t = window.setInterval(() => setI(k => (k + 1) % n), ms)
    return () => window.clearInterval(t)
  }, [held, reduce, n, ms])
  return {
    i,
    pick: (k: number) => {
      setHeld(true)
      setI(k)
    },
  }
}

export function Visitor() {
  const start = useStart()
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const turns = useTurns(STATES.length, 2400)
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
  const step = STEPS[turns.i]
  const said = (
    <>
      <span className="min-w-0 flex-1 text-[15px] leading-[20px] font-[640] [text-wrap:balance]">{step.line}</span>
      <span className="k-num text-[14px] leading-[20px] whitespace-nowrap" style={{ color: 'var(--ink-3)' }}>
        {step.fig}
      </span>
      {step.href && <i className="k-chev r shrink-0" aria-hidden />}
    </>
  )
  const strip = (
    <div data-visitor-states>
      <States state={STATES[turns.i]} onPick={turns.pick} />
      <div className="min-h-[56px] flex items-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={turns.i}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5 }}
            transition={{ duration: 0.16, ease: [0.3, 0.7, 0.2, 1] }}
            className="w-full"
          >
            {step.href ? (
              <Link href={step.href} className="flex items-center gap-3 py-2 press" aria-label={`${step.line}: see it, played on a real trade`} data-visitor-how>
                {said}
              </Link>
            ) : (
              <div className="flex items-center gap-3 py-2">{said}</div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
  const ways = (
    <>
      <div className="flex gap-2.5">
        <button type="button" onClick={v.connect} className="k-btn flex-1 lg:flex-none lg:px-6" data-visitor-connect>
          Connect a wallet
        </button>
        <Link href="/read" className="k-btn line flex-1 lg:flex-none lg:px-6" data-visitor-read>
          Read my trades
        </Link>
      </div>
      <div className="flex flex-wrap gap-2 mt-2.5">
        {!(start.done || start.skipped) && (
          <Link href="/trade?start" className="k-chip k-hit press" data-visitor-start>
            {start.begun ? `Start here · step ${Math.min(start.step + 1, START_N)} of ${START_N}` : 'New to perps? Start here'}
          </Link>
        )}
        <Link href="/agent?demo=auto" className="k-chip k-hit press" data-visitor-record>
          See an agent’s record
        </Link>
      </div>
    </>
  )
  const limits = (boxed: boolean) => (
    <div className={boxed ? 'rounded-[6px] overflow-hidden' : undefined} style={boxed ? { boxShadow: 'inset 0 0 0 1px var(--line)' } : { borderTop: '1px solid var(--line)' }} data-visitor-limits>
      <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2.5">
        <span className="inline-flex items-center gap-2">
          <i className="k-you" aria-hidden />
          <Lab>Your limits</Lab>
        </span>
        <span className="k-small">a stop on every order</span>
      </div>
      <div className="k-cells" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderTop: '1px solid var(--line)', borderBottom: boxed ? 'none' : undefined }}>
        {LIMITS.map(c => (
          <div key={c.s}>
            <span className="v">{c.v}</span>
            <span className="k-small block">{c.s}</span>
          </div>
        ))}
      </div>
    </div>
  )
  const foot = <p className="k-small">Real perps on Solana, in USDC. You can lose what you put in.</p>
  const headline = (
    <h1 className="k-disp">
      Train the <span style={{ color: 'var(--agent)' }}>agent</span> that trades for&nbsp;you.
    </h1>
  )

  if (!wide)
    return (
      <div className="k-page" data-visitor>
        <div className="px-4 pt-5 pb-4">{headline}</div>
        <div style={{ borderTop: '1px solid var(--line)' }}>
          {head}
          {chart('230px')}
        </div>
        <div className="px-4 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
          {strip}
        </div>
        <div className="px-4 pt-3 pb-4" style={{ borderTop: '1px solid var(--line)' }}>
          {ways}
        </div>
        {limits(false)}
        <div className="px-4 pt-3 pb-6">{foot}</div>
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'minmax(520px, 600px) minmax(0, 1fr)' }} data-visitor>
      <div className="flex flex-col px-10 pt-14 pb-8">
        {headline}
        <div className="mt-8 max-w-[460px]">{strip}</div>
        <div className="mt-5">{ways}</div>
        <div className="mt-8 max-w-[460px]">{limits(true)}</div>
        <div className="mt-3">{foot}</div>
        <span className="flex-1 min-h-8" />
        <PassCard />
      </div>
      <div className="flex flex-col">
        {head}
        <div className="flex-1 min-h-[360px] px-1 pb-4">{chart('100%')}</div>
      </div>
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
        <p className="k-small mt-1">A parent to a child, a teacher to a student. Theirs starts from its rules and its record, and practises first.</p>
        {children}
      </div>
    </div>
  )
}
