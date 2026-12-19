'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNow } from '@/components/kit'
import { cx, Ring } from '../bits'
import { useHx } from '../state'
import { Open } from '../desk/kit'
import { IDLE, type Machine, type MState, type Verb } from './machine'

/**
 * The strip under the chart: your agent's ring, its state (Learning, Ready, Trading) with where that stands, and one line about what it
 * just did on the chart, on your numbers. A line stays at least two seconds; with nothing true to say, the
 * last one stays with its time. Tap it for your agent.
 */

const DONE: Record<Verb, string> = { Reads: 'Read', Draws: 'Drew', Measures: 'Measured', Checks: 'Checked', Notes: 'Noted', 'Runs it back': 'Ran it back' }
const DOING: Record<Verb, string> = { Reads: 'Reading', Draws: 'Drawing', Measures: 'Measuring', Checks: 'Checking', Notes: 'Noting', 'Runs it back': 'Running it back' }

/** A line's first sentence: "56.50 turned price down twice." from "56.50 turned price down twice. I marked it." */
export function firstSentence(line: string): string {
  const m = /^(.+?[.!?])\s+(?=[A-Z0-9“"(])/.exec(line)
  return m ? m[1] : line
}

const NONE = () => () => {}
export function useMachineState(m: Machine | null): MState {
  return useSyncExternalStore(m ? fn => m.subscribe(fn) : NONE, () => (m ? m.s : IDLE), () => IDLE)
}

const ago = (s: number) => (s < 5 ? 'now' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`)

export function Strip({ machine, onOpen, className = '', wide = false }: { machine: Machine; onOpen: () => void; className?: string; wide?: boolean }) {
  const h = useHx()
  const m = useMachineState(machine)
  const now = useNow()
  // A line stays up at least two seconds; a faster one waits its turn.
  const [shown, setShown] = useState<{ line: string; at: number; verb: Verb | null } | null>(null)
  const shownAt = useRef(0)
  useEffect(() => {
    if (!m.line) return
    if (shown && shown.line === m.line) return
    const wait = Math.max(0, shownAt.current + 2000 - Date.now())
    const t = setTimeout(() => {
      shownAt.current = Date.now()
      setShown({ line: m.line!, at: m.lineAt, verb: m.verb })
    }, wait)
    return () => clearTimeout(t)
  }, [m.line]) // eslint-disable-line react-hooks/exhaustive-deps
  const r = h.ready
  const stranger = !h.example && !h.v.preview && (!h.v.signedIn || h.v.guest)
  const count = stranger ? 'connect to start' : r.count.charAt(0).toLowerCase() + r.count.slice(1)
  const verbWord = m.busy && m.verb ? DOING[m.verb] : shown?.verb ? DONE[shown.verb] : null
  const since = shown ? Math.max(0, Math.floor((Date.now() - shown.at) / 1000)) : 0
  void now
  return (
    <button type="button" onClick={onOpen} className={cx('press block w-full text-left', className)} aria-label="Your agent. Open it" data-strip>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 min-w-0 text-[13.5px]">
          <Ring size={13} />
          <span className="font-semibold" style={{ color: 'var(--agent)' }}>
            {r.mode}
          </span>
          <span className="num truncate" style={{ color: 'var(--ink-3)' }}>
            · {count}
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-[12px] num font-medium shrink-0" style={{ color: 'var(--ink-3)' }}>
          {verbWord && <span className="cap tracking-[.05em]">{verbWord}</span>}
          {shown && !m.busy && <span>· {ago(since)}</span>}
          <svg width="7" height="11" viewBox="0 0 8 12" aria-hidden className="ml-0.5">
            <path d="M2 1.5 6.5 6 2 10.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </div>
      <div className={cx('mt-1 relative', wide ? 'min-h-[44px]' : 'min-h-[40px]')}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={shown?.line ?? 'none'} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }} transition={{ duration: 0.18 }} className={cx('leading-snug num [text-wrap:pretty]', wide ? 'text-[15.5px]' : 'text-[14.5px]')} style={{ color: 'var(--ink)' }} data-strip-line>
            {shown?.line ?? (m.busy && m.line ? m.line : <span className="skel inline-block h-[14px] w-[78%] align-middle" />)}
          </motion.p>
        </AnimatePresence>
      </div>
    </button>
  )
}

/** The machine's log, newest first: every line is something it drew, measured or checked, with the time. */
export function ArmLog({ machine, limit = 8 }: { machine: Machine; limit?: number }) {
  const m = useMachineState(machine)
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' })
  return (
    <div data-arm-log>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold flex items-center gap-2">
          <Ring size={11} /> What your agent is doing
        </span>
        <span className="text-[11.5px]" style={{ color: 'var(--ink-3)' }}>
          each a move on the chart
        </span>
      </div>
      {/* One column that never grows past the panel: a long line ends in an ellipsis instead of running off the edge. */}
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)] -mx-4">
        {m.log.length ? (
          m.log.slice(0, limit).map(l => {
            const short = firstSentence(l.line)
            return (
              <Open
                key={`${l.at}-${l.line}`}
                data="arm"
                hClassName="gap-2.5 text-[13px]"
                head={
                  <>
                    <span className="num w-[38px] shrink-0" style={{ color: 'var(--ink-3)' }}>
                      {clock(l.at)}
                    </span>
                    <span className="font-semibold w-[70px] shrink-0" style={{ color: 'var(--agent)' }}>
                      {DONE[l.verb]}
                    </span>
                    <span className="num flex-1 min-w-0 truncate" style={{ color: 'var(--ink-2)' }}>
                      {short}
                    </span>
                  </>
                }
                words={short === l.line ? undefined : l.line}
              />
            )
          })
        ) : (
          <p className="text-[13px] py-1.5" style={{ color: 'var(--ink-3)' }}>
            It starts by reading this chart.
          </p>
        )}
      </div>
    </div>
  )
}

/** The machine's last line, small, for where the strip is covered (the ticket sheet on a phone). */
export function MachineLine({ machine, className = '' }: { machine: Machine; className?: string }) {
  const m = useMachineState(machine)
  if (!m.line) return null
  return (
    <div className={cx('flex items-start gap-2 text-[13.5px] leading-snug num', className)} data-machine-line>
      <Ring size={11} className="mt-[3px] shrink-0" />
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={m.line} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} style={{ color: 'var(--ink-2)' }}>
          {m.line}
        </motion.span>
      </AnimatePresence>
    </div>
  )
}

/**
 * The desk's line under the chart: "now", your agent's ring, and the one thing it just said about this chart
 * on your numbers (its read when it has nothing newer). A line stays at least two seconds. Tap for your agent.
 */
export function NowLine({ machine, onOpen }: { machine: Machine; onOpen: () => void }) {
  const h = useHx()
  const m = useMachineState(machine)
  const [shown, setShown] = useState<string | null>(null)
  const shownAt = useRef(0)
  useEffect(() => {
    if (!m.line || m.line === shown) return
    const wait = Math.max(0, shownAt.current + 2000 - Date.now())
    const t = setTimeout(() => {
      shownAt.current = Date.now()
      setShown(m.line!)
    }, wait)
    return () => clearTimeout(t)
  }, [m.line]) // eslint-disable-line react-hooks/exhaustive-deps
  const text = shown ?? h.readText
  return (
    <button type="button" onClick={onOpen} className="k-rec w-full text-left press" aria-label="Your agent. Open it" data-strip>
      <span className="t">now</span>
      <span className="w">
        <i className="k-its" />
      </span>
      <span className="x min-h-[38px]" data-strip-line>
        {text || 'Reading the chart.'}
      </span>
    </button>
  )
}
