'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useRef } from 'react'
import type { Check } from '@/lib/course/check'
import { RuleMark } from '../Debrief'
import type { Machine } from './machine'
import { useMachineState } from './Strip'
import { Safe } from '../Safe'

/**
 * Two quiet controls under the machine's line when the ticket remembers something: watch the trade that taught
 * it, or wait (the ticket closes and the rule counts as kept). No block: the hold button stays as it is.
 */
function RememberInner({ check, machine, onWatch, onWait, className = '' }: { check: Check | null; machine: Machine; onWatch: (id: number) => void; onWait: () => void; className?: string }) {
  // The controls come in once the machine has said the line they answer.
  const m = useMachineState(machine)
  const said = useRef(new Set<string>())
  if (check && m.line === check.line) said.current.add(check.kind)
  const show = check != null && said.current.has(check.kind)
  return (
    <AnimatePresence initial={false}>
      {show && check && (
        <motion.div key={check.kind} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className={`overflow-hidden ${className}`} data-remember={check.kind}>
          <div className="flex items-center gap-4 text-[13.5px] font-semibold num">
            <RuleMark size={13} inked={Boolean(check.rule)} />
            {check.watch && (
              <button type="button" onClick={() => onWatch(check.watch!.id)} className="press h-8 flex items-center gap-1.5 whitespace-nowrap" style={{ color: 'var(--ink)' }} data-remember-watch>
                <svg width="9" height="10" viewBox="0 0 11 12" aria-hidden>
                  <path d="M1 1.2v9.6L10 6z" fill="var(--ink)" />
                </svg>
                Watch trade {check.watch.n} <span style={{ color: 'var(--ink-3)', fontWeight: 500 }}>· 9 s</span>
              </button>
            )}
            <button type="button" onClick={onWait} className="press h-8 whitespace-nowrap underline underline-offset-[3px] decoration-[1.5px]" style={{ color: 'var(--ink)' }} data-remember-wait>
              Wait
            </button>
            {check.rule && (
              <span className="truncate text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
                your rule
              </span>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Kept apart: if the row can't be drawn, the ticket and its hold button work as before. */
export function RememberRow(p: Parameters<typeof RememberInner>[0]) {
  return (
    <Safe reset={p.check?.kind ?? null}>
      <RememberInner {...p} />
    </Safe>
  )
}
