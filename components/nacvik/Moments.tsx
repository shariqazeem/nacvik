'use client'

import { motion } from 'framer-motion'
import { useState } from 'react'
import { Limits } from './Desk'
import { clock, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { JOBS, useHx } from './state'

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
          {/* The example's steps are priced off the live mark: until it's in, a placeholder, never a row of zeros. */}
          {h.steps.length ? <p className="text-[15px] font-semibold mt-1 num">Real USDC · {placed} trades placed · {skipped} skipped · worst point {signed(worst)}</p> : <span className="skel block h-[18px] w-[60%] mt-2" />}

          <div className="mt-5">
            <Voice size={21}>{night ? 'Three trades today, all at levels you’d have picked. I skipped one that was yours to lose. Tomorrow the −⁠$10 limit starts again.' : (h.steps[0]?.text ?? '')}</Voice>
          </div>

          <p className="text-[15px] font-semibold mt-6 flex items-start gap-2.5 leading-snug" style={{ color: 'var(--ink-2)' }} data-day-discipline>
            <Ring size={12} live className="mt-[4px]" /> Every trade it placed had its stop on the order. It stayed inside your limits and its own.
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
