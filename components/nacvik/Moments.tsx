'use client'

import { motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { Limits } from './Desk'
import { clock, Dot, Ex, Ring, signed, SOFT, tone, Voice, Wire } from './bits'
import { JOBS, useHx } from './state'

/**
 * Graduation. First the evidence, on paper: your five clean trades, one row at a time. Then the page
 * turns over to ink, "You earned your real account.", and on the ink the five dots become one and your
 * agent's ring arrives beside it: the mark, you and your agent, on a real account.
 */
const EX_ROWS = ['Long SOL 5× · stop set · 2% at risk', 'Long SOL 5× · stop set · 2% at risk', 'Short ETH 3× · stop set · 1% at risk', 'Long SOL 5× · stop set · 2% at risk', 'Long SOL 3× · stop set · 1% at risk']
export function Grad() {
  const h = useHx()
  const { v } = h
  const live = v.path.recent.filter(x => x.clean).slice(-5)
  const rows: { label: string; pnl: number | null }[] = h.example || live.length === 0 ? EX_ROWS.map(label => ({ label, pnl: null })) : live.map(x => ({ label: x.label, pnl: x.pnl }))
  const N = rows.length
  // 0..N rows in, then: N+1 the page turns, N+2 the dots merge, N+3 the ring, N+4 the rest.
  const [ph, setPh] = useState(0)
  useEffect(() => {
    const at = [...rows.map((_, i) => 600 + i * 460), 600 + N * 460 + 500, 600 + N * 460 + 2100, 600 + N * 460 + 3000, 600 + N * 460 + 3800]
    const t = at.map((ms, i) => setTimeout(() => setPh(i + 1), ms))
    return () => t.forEach(clearTimeout)
  }, [N]) // eslint-disable-line react-hooks/exhaustive-deps
  const over = ph > N
  const merged = ph >= N + 2
  const ring = ph >= N + 3
  const rest = ph >= N + 4
  const S = 84
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -30 }} transition={{ duration: 0.3 }} className="fixed inset-0 z-[90] overflow-hidden" style={{ background: 'var(--paper)' }} data-grad>
      {/* the evidence, on paper */}
      <div className="mx-auto max-w-[620px] px-6 pt-[84px] lg:pt-[120px]">
        <div className="text-[13px] font-medium flex items-center gap-2 num" style={{ color: 'var(--ink-3)' }}>
          Clean trade {Math.max(1, Math.min(N, ph))} of {N} {(h.example || live.length === 0) && <Ex />}
        </div>
        <ol className="mt-5 grid gap-3">
          {rows.map((x, i) => (
            <motion.li key={i} initial={false} animate={{ opacity: i < ph ? 1 : 0.16, x: i < ph ? 0 : -8 }} transition={SOFT} className="flex items-center gap-3.5 text-[16px] lg:text-[18px] font-medium" data-grad-row>
              <motion.span initial={false} animate={{ scale: i < ph ? [0.4, 1.3, 1] : 0.6 }} transition={{ duration: 0.4 }} className="block w-[16px] h-[16px] rounded-full shrink-0" style={{ background: 'var(--ink)' }} />
              <span className="num flex-1 min-w-0 truncate">{x.label}</span>
              <span className="text-[13.5px]" style={{ color: 'var(--ink-3)' }}>
                clean
              </span>
            </motion.li>
          ))}
        </ol>
      </div>

      {/* the page turns over to ink */}
      <motion.div className="hx-ink absolute inset-0 overflow-y-auto no-sb" initial={false} animate={{ clipPath: over ? 'inset(0% 0% 0% 0%)' : 'inset(100% 0% 0% 0%)' }} transition={{ duration: 0.75, ease: [0.7, 0, 0.2, 1] }} aria-hidden={!over} data-grad-ink>
        <div className="min-h-full mx-auto max-w-[620px] px-6 py-10 flex flex-col justify-center">
          <div className="relative h-[104px]">
            {[0, 1, 2, 3, 4].map(i => (
              <motion.span key={i} className="absolute left-0 top-1/2 rounded-full" style={{ background: 'var(--ink)' }} initial={false} animate={merged ? { x: 0, y: -S / 2, width: S, height: S, opacity: 1 } : { x: i * 36, y: -11, width: 22, height: 22, opacity: over ? 1 : 0 }} transition={merged ? { delay: (4 - i) * 0.05, type: 'spring', stiffness: 160, damping: 20 } : { delay: 0.5 + i * 0.07, duration: 0.25 }} />
            ))}
            <motion.span className="absolute top-1/2 rounded-full" style={{ left: S + 20, width: S, height: S, marginTop: -S / 2, border: `${Math.max(4, S * 0.11)}px solid var(--agent)` }} initial={false} animate={ring ? { scale: 1, opacity: 1 } : { scale: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 14 }} />
          </div>
          <motion.h1 initial={false} animate={{ opacity: over ? 1 : 0, y: over ? 0 : 18 }} transition={{ delay: over ? 0.55 : 0, duration: 0.5 }} className="wide text-[40px] lg:text-[60px] leading-[1.0] mt-7" data-grad-title>
            You earned your real account.
          </motion.h1>
          <motion.div initial={false} animate={{ opacity: rest ? 1 : 0, y: rest ? 0 : 14 }} transition={SOFT} className="grid gap-4 mt-5">
            <Voice size={20}>I watched all five: a stop every time, small risk, 5× or less. Next I trade practice USDC beside you, so you can compare us before you hand me anything.</Voice>
            <p className="text-[14.5px] leading-snug" style={{ color: 'var(--ink-2)' }}>
              Real USDC: only what you put in is at risk, and you can lose it.
            </p>
            <Limits />
            <div className="grid grid-cols-[1fr_auto] gap-2 mt-1">
              <button data-grad-go onClick={() => (h.endGrad(), h.go('pass'))} className="press h-[56px] rounded-[18px] text-[16.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                Set up your real account
              </button>
              <button onClick={h.endGrad} className="press h-[56px] px-5 rounded-[18px] text-[15.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
                Keep practising
              </button>
            </div>
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  )
}

/** Coming back, and the end of the day: what your agent did while you weren't looking, step by step. */
export function DayView() {
  const h = useHx()
  const night = h.demo === 'night'
  const [gone, setGone] = useState(false)
  if (gone && night) return null
  const steps = [...h.steps].reverse()
  const worst = Math.min(0, ...h.steps.filter(s => (s.money ?? 0) < 0).map(s => s.money as number))
  const placed = h.steps.filter(s => s.job === 'place').length
  const skipped = h.steps.filter(s => s.skipped).length
  const close = () => (night ? setGone(true) : h.endBack())
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[65] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-day>
      <div className="mx-auto max-w-[1100px] px-5 lg:px-10 pt-7 pb-10 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:items-start lg:pt-16">
        <div>
          <div className="cap flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
            {night ? 'The end of the day' : 'Since you left · 9h 12m'} <Ex />
          </div>
          <div className="wide num text-[68px] lg:text-[104px] leading-[0.98] mt-2" style={{ color: tone(h.today) }} data-day-pnl>
            {signed(h.today)}
          </div>
          <p className="text-[15px] font-semibold mt-1 num">Real USDC · {placed} trades placed · {skipped} skipped · worst point {signed(worst)}</p>

          <div className="mt-5">
            <Voice size={21}>{night ? 'Three trades today, all at levels you’d have picked. I skipped one that was yours to lose. Tomorrow the −$10 limit starts again.' : (h.steps[0]?.text ?? '')}</Voice>
          </div>

          <div className="mt-6 flex items-center gap-3">
            <Dot size={20} style={{ transform: 'scale(.7)' }} />
            <Wire jobs={h.jobs} bead={12} gap={6} className="flex-1" />
            <Ring size={26} live />
          </div>
          <p className="text-[13.5px] font-semibold mt-2.5" style={{ color: 'var(--ink-2)' }}>
            All 8 jobs were your agent’s. It stayed inside the limits. Withdrawals go to your own wallet.
          </p>

          <div className="mt-5">
            <Limits today={h.today} />
          </div>
        </div>

        <div className="mt-7 lg:mt-0">
          <h3 className="cap mb-1" style={{ color: 'var(--ink-3)' }}>
            Every step it took
          </h3>
          {steps.map((s, i) => (
            <motion.div key={i} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.35 + i * 0.09 }} className="flex gap-3 py-2.5 text-[14.5px] leading-snug" style={{ borderTop: '1px solid var(--line)' }}>
              <span className="num w-10 shrink-0 font-bold" style={{ color: 'var(--ink-3)' }}>
                {clock(s.at)}
              </span>
              <span className="pt-[3px]">{s.skipped ? <span className="block w-[11px] h-[11px] rounded-full" style={{ border: '2px dashed var(--agent)' }} /> : <Ring size={11} />}</span>
              <span className="flex-1 min-w-0">
                <b className="font-bold" style={{ color: 'var(--agent-ink)' }}>
                  {s.skipped ? 'Skips' : JOBS.find(j => j.key === s.job)?.verb}.
                </b>{' '}
                <span style={{ color: 'var(--ink-2)' }}>{s.text}</span>
              </span>
              {s.money != null && (
                <span className="num font-bold" style={{ color: tone(s.money) }}>
                  {signed(s.money)}
                </span>
              )}
            </motion.div>
          ))}
          <div className="grid grid-cols-[1fr_auto] gap-2 mt-5 sticky bottom-4 pt-2" style={{ background: 'var(--paper)' }}>
            <button data-day-close onClick={close} className="press h-[56px] rounded-[18px] text-[16.5px] font-bold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              {night ? 'Leave it running' : 'Back to the desk'}
            </button>
            <button onClick={() => (h.setSeat('you'), close())} className="press h-[56px] px-5 rounded-[18px] text-[15.5px] font-bold flex items-center gap-2" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
              <Dot size={10} /> Take it back
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  )
}
