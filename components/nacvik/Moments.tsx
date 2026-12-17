'use client'

import { motion } from 'framer-motion'
import { useState } from 'react'
import { Limits } from './Desk'
import { Ex, signed, tone } from './bits'
import { useHx } from './state'
import { Cells, ItsLine, Lab, Words } from './desk/kit'

/**
 * Coming back, and the end of the day, on the example (17 Dec): three figures (placed, skipped, the day), the day's
 * limit, its words behind a tap, and every step it took as a short row that opens.
 */
export function DayView() {
  const h = useHx()
  const night = h.demo === 'night'
  const [gone, setGone] = useState(false)
  if (gone && night) return null
  const steps = [...h.steps].reverse()
  const placed = h.steps.filter(s => s.job === 'place').length
  const skipped = h.steps.filter(s => s.skipped).length
  const close = () => (night ? setGone(true) : h.endBack())
  const said = night ? 'Three trades today, all at levels you’d have picked. I skipped one that was yours to lose. Tomorrow the −⁠$10 limit starts again.' : (h.steps[0]?.text ?? '')
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[65] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-day>
      <div className="mx-auto max-w-[1100px] px-5 lg:px-10 pt-7 pb-10 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:items-start lg:pt-16">
        <div>
          <div className="k-lab flex items-center gap-2">
            {night ? 'The end of the day' : 'Since you left · 9h 12m'} <Ex />
          </div>
          {/* The example's steps are priced off the live mark: until it's in, a placeholder, never a row of zeros. */}
          {h.steps.length ? (
            <div className="mt-3 rounded-[6px] overflow-hidden" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-day-figs>
              <Cells
                className="big"
                items={[
                  { key: 'placed', l: 'It placed', v: String(placed) },
                  { key: 'skipped', l: 'It skipped', v: String(skipped) },
                  { key: 'pnl', l: 'Today', v: signed(h.today), tone: tone(h.today) },
                ]}
              />
            </div>
          ) : (
            <span className="skel block h-[74px] w-full mt-3 rounded-[6px]" />
          )}
          <span className="sr-only" data-day-pnl>
            {signed(h.today)}
          </span>

          <div className="mt-4">
            <Limits today={h.today} />
          </div>

          {said && (
            <Words className="mt-3">
              {said} <span data-day-discipline>Every trade it placed had its stop on the order, inside your limits and its own.</span>
            </Words>
          )}
        </div>

        <div className="mt-7 lg:mt-0">
          <Lab>Every step it took</Lab>
          <div className="mt-1.5 -mx-4">
            {steps.map((s, i) => (
              <ItsLine key={i} at={s.at} text={s.text} v={s.money != null ? signed(s.money) : undefined} tone={s.money != null ? tone(s.money) : undefined} skipped={s.skipped} />
            ))}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2 mt-5 sticky bottom-4 pt-2" style={{ background: 'var(--paper)' }}>
            <button data-day-close onClick={close} className="k-btn">
              {night ? 'Leave it running' : 'Done'}
            </button>
            <button onClick={() => (h.setSeat('you'), close())} className="k-btn line px-5">
              Take it back
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  )
}
