'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import type { Check } from '@/lib/course/check'
import { RuleMark } from '../Debrief'
import type { Machine } from './machine'
import { useMachineState } from './Strip'
import { Safe } from '../Safe'

/**
 * Two quiet controls under the machine's line when the ticket remembers something: watch the trade that taught
 * it, or wait (the ticket closes and the rule counts as kept). No block: the hold button stays as it is.
 */
function RememberInner({ check, machine, onWatch, onWait, className = '', withLine = false }: { check: Check | null; machine: Machine; onWatch: (id: number) => void; onWait: () => void; className?: string; withLine?: boolean }) {
  // The controls come in once the machine has said the line they answer. The line carries the minutes since the
  // loss, which can tick over between being queued and being said, so it is matched without its numbers; and if
  // the line was already said on this page (a ticket opened again), the controls come in after a few seconds.
  const m = useMachineState(machine)
  const said = useRef(new Set<string>())
  const [late, setLate] = useState<string | null>(null)
  const kind = check?.kind ?? null
  useEffect(() => {
    if (!kind) return
    const t = setTimeout(() => setLate(kind), 4000)
    return () => clearTimeout(t)
  }, [kind])
  if (check && bare(m.line) === bare(check.line)) said.current.add(check.kind)
  const show = check != null && (said.current.has(check.kind) || late === check.kind)
  return (
    <AnimatePresence initial={false}>
      {show && check && (
        <motion.div key={check.kind} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className={`overflow-hidden ${className}`} data-remember={check.kind}>
          {withLine && (
            <p className="text-[13.5px] leading-[19px] num mb-0.5" style={{ color: 'var(--ink-2)' }} data-remember-line>
              {check.line}
            </p>
          )}
          <div className="flex items-center gap-4 text-[13.5px] font-semibold num">
            <RuleMark size={13} inked={Boolean(check.rule)} />
            {check.watch && (
              <button type="button" onClick={() => onWatch(check.watch!.id)} className="press h-8 flex items-center gap-1.5 whitespace-nowrap" style={{ color: 'var(--ink)' }} data-remember-watch>
                <svg width="9" height="10" viewBox="0 0 11 12" aria-hidden>
                  <path d="M1 1.2v9.6L10 6z" fill="var(--ink)" />
                </svg>
                Watch trade {check.watch.n}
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

/** A line without its numbers or minute words, so that 2 minutes and 3 minutes read as the same line. */
const bare = (s: string | null | undefined) => (s ?? '').replace(/\b(a minute|\d+ minutes?)\b/g, '#').replace(/[\d.,\u2212+%]+/g, '#')

/** Kept apart: if the row can't be drawn, the ticket and its hold button work as before. */
export function RememberRow(p: Parameters<typeof RememberInner>[0]) {
  return (
    <Safe reset={p.check?.kind ?? null}>
      <RememberInner {...p} />
    </Safe>
  )
}
