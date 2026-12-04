'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { px } from '@/lib/client/format'
import { TAKER_FEE } from '@/lib/practice/math'
import { TF_MS } from '@/lib/markets/types'
import { useWide } from '@/components/venue/lib'
import { Dot, Ex, Ring, signed, tone } from './bits'
import { frameAt, plan, ReplayChart, useLessons, useReducedMotion, useReplayData, type Ready } from './Replay'

/**
 * Lesson one, on the first screen: a long on real SOL candles plays to its stop in about five seconds
 * ("−$1.25, not your $20."), then the stop is yours to drag. Wherever you put it, the same real candles
 * say what would have happened: a tighter stop fills sooner for less, a wider one risks more, and one too
 * wide never fills in the window. Labelled Example: nobody's trade, no money.
 */

const r2 = (n: number) => Math.round(n * 100) / 100
const pc = (f: number) => `${(f * 100).toFixed(1).replace(/\.0$/, '')}%`
const MIN = 0.005
const MAX = 0.06

/** The same trade with its stop somewhere else, on the same candles: where it fills, if it does, and what that costs. */
function withStop(d: Ready, stop: number): { d: Ready; hit: boolean } {
  const t = d.t
  const fees = t.size * TAKER_FEE * 2
  for (let i = d.iIn; i < d.candles.length; i++)
    if (d.candles[i].l <= stop) {
      const pnl = r2((t.size * (stop - t.entry)) / t.entry - fees)
      return { hit: true, d: { ...d, iOut: i, held: null, t: { ...t, stop, exit: stop, pnl, reason: 'stop', closedAt: Math.floor((d.candles[i].ts + TF_MS[d.tf] / 2) / 1000) } } }
    }
  const last = d.candles[d.candles.length - 1]
  const pnl = r2((t.size * (last.c - t.entry)) / t.entry - fees)
  return { hit: false, d: { ...d, iOut: d.candles.length - 1, held: null, t: { ...t, stop, exit: null, pnl, reason: null } } }
}

export function LessonOne({ fallback }: { fallback: ReactNode }) {
  const { lessons, failed, loading } = useLessons(true)
  const t = lessons.find(l => l.key === 'ex-stop') ?? lessons.find(l => l.reason === 'stop') ?? null
  const d = useReplayData(t)
  if (d.ready) return <Play d={d} />
  if (failed || (!loading && !t)) return <>{fallback}</>
  return (
    <div className="mt-5 lg:mt-0 min-w-0" data-lesson-one>
      <span className="skel block h-[14px] w-[46%]" />
      <span className="skel block h-[230px] lg:h-[400px] w-full mt-3 rounded-[16px]" />
      <span className="skel block h-[26px] w-[62%] mt-3" />
    </div>
  )
}

function Play({ d }: { d: Ready }) {
  const wide = useWide()
  const reduced = useReducedMotion()
  const p = useMemo(() => plan(d, true), [d])
  const [ms, setMs] = useState(0)
  const [run, setRun] = useState(0)
  const [stop, setStop] = useState<number | null>(null)
  useEffect(() => {
    if (reduced) return setMs(p.lights + 1)
    let raf = 0
    let t0 = 0
    // A beat to read the headline first, then it plays once.
    const start = setTimeout(() => {
      t0 = performance.now()
      const tick = () => {
        const e = performance.now() - t0
        setMs(e)
        if (e < p.lights) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }, run ? 0 : 700)
    return () => {
      clearTimeout(start)
      cancelAnimationFrame(raf)
    }
  }, [p, reduced, run])
  const t = d.t
  const done = ms >= p.lights
  const f = frameAt(d, p, ms)
  const entryStop = t.stop ?? t.entry * 0.98
  const lo0 = Math.min(...d.candles.map(c => c.l), t.entry * (1 - MAX))
  const hi0 = Math.max(...d.candles.map(c => c.h), t.target ?? t.entry)
  const range = { lo: lo0, hi: hi0 }
  const drill = done && stop != null ? withStop(d, stop) : null
  const shown = drill ? drill.d : d
  const stopPct = (t.entry - (drill?.d.t.stop ?? entryStop)) / t.entry
  const pnl = drill ? drill.d.t.pnl : f.exited ? t.pnl : (f.riding ?? 0)
  const drag = (price: number) => setStop(t.entry * (1 - Math.max(MIN, Math.min(MAX, Math.round(((t.entry - price) / t.entry) * 1000) / 1000))))
  const moved = drill != null && Math.abs(stopPct - (t.entry - entryStop) / t.entry) > 0.0005
  const line = !f.entered ? null : drill && !drill.hit ? 'now, still open.' : f.exited ? ', not your $20.' : ''
  const sub = !f.exited
    ? `Long ${t.symbol} with $20 at 3×, stop ${pc((t.entry - entryStop) / t.entry)}.`
    : !drill || !moved
      ? `The stop filled at ${px(entryStop)}. ${done ? 'Your turn: drag the stop.' : ''}`
      : !drill.hit
        ? `A ${pc(stopPct)} stop never filled here. ${t.symbol} is still under your entry, and nothing caps the loss.`
        : stopPct < (t.entry - entryStop) / t.entry
          ? `A ${pc(stopPct)} stop fills sooner, for less.`
          : `A ${pc(stopPct)} stop fills later, for more.`
  return (
    <div className="mt-5 lg:mt-0 min-w-0" data-lesson-one>
      <div className="flex items-center justify-between gap-3 h-9">
        <span className="text-[14px] lg:text-[16px] font-semibold flex items-center gap-2 min-w-0">
          <Dot size={8} />
          <span className="whitespace-nowrap">Lesson one</span>
          <span className="font-medium truncate" style={{ color: 'var(--ink-3)' }}>
            · real {t.symbol} candles, {new Date(t.openedAt * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
          </span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <Ex />
          <button
            type="button"
            onClick={() => (setStop(null), setMs(0), setRun(x => x + 1))}
            aria-label="Play lesson one again"
            className="press w-9 h-9 -mr-2 flex items-center justify-center"
            style={{ opacity: done ? 1 : 0, pointerEvents: done ? 'auto' : 'none', transition: 'opacity .2s ease' }}
            data-lesson-again
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.75" fill="none" stroke="var(--ink)" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M12.4 1.6v3.1H9.3" fill="none" stroke="var(--ink)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </span>
      </div>
      <div className="mt-2">
        <ReplayChart
          d={shown}
          until={drill ? shown.candles.length - 1 : f.until}
          height={wide ? 400 : 196}
          variant="play"
          bare
          range={range}
          stage={drill ? { entered: true, exited: drill.hit } : { entered: f.entered, exited: f.exited }}
          live={drill ? null : f.live}
          onStopDrag={done ? drag : undefined}
        />
      </div>
      <div className="min-h-[64px] lg:min-h-[104px]">
        <p className="wide num text-[23px] lg:text-[36px] leading-[1.1] mt-1.5" style={{ opacity: f.entered ? 1 : 0, transition: 'opacity .2s ease' }} data-lesson-line>
          <span style={{ color: tone(pnl) }}>{signed(pnl)}</span>
          {line && (line.startsWith(',') ? line : ` ${line}`)}
        </p>
        <p className="text-[14.5px] lg:text-[17px] leading-snug mt-1 num" style={{ color: 'var(--ink-2)' }} data-lesson-sub>
          {sub}
        </p>
      </div>
      <AnimatePresence>
        {(
          <motion.div initial={false} animate={{ opacity: f.exited ? 1 : 0, y: f.exited ? 0 : 8 }} transition={{ duration: 0.3 }} aria-hidden={!f.exited} className="mt-2.5 pt-3 grid grid-cols-2 gap-4 lg:gap-8" style={{ borderTop: '1px solid var(--line)' }} data-lesson-two>
            <div className="min-w-0">
              <div className="text-[13px] lg:text-[14px] font-semibold flex items-center gap-2">
                <Dot size={8} /> You learned
              </div>
              <p className="text-[15px] lg:text-[19px] font-semibold leading-snug mt-1 [text-wrap:pretty]">A stop ends a losing trade at a loss you chose.</p>
            </div>
            <div className="min-w-0">
              <div className="text-[13px] lg:text-[14px] font-semibold flex items-center gap-2" style={{ color: 'var(--agent-ink)' }}>
                <Ring size={10} /> Your agent would learn
              </div>
              <p className="text-[15px] lg:text-[19px] font-semibold leading-snug mt-1 [text-wrap:pretty]">Set the stop with the trade, and leave it.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
