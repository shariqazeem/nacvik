'use client'

import { motion, useReducedMotion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { cx, Dot, signed, tone } from './bits'
import { MODE_LINES, MODES, useHx, type StepN } from './state'
import { asDebriefTrade, brokeRule } from '@/lib/course/debrief'
import { REAL_LIMITS } from '@/lib/live/limits'
import { counts, JUDGED_FROM } from '@/lib/agent/judge'

/**
 * How ready your agent is, as one object on every screen: thirteen marks in three groups, drawn with the two
 * marks the brand owns. An ink dot is one of your closed trades (your history counts), a magenta ring one of its
 * closed calls (no money), and the two together, the logo, a closed real trade you said yes to. Beside them, the
 * mode it is in: Watching, Shadow mode, Supervised, On its own. When the mode changes, a hairline box sits around
 * the word for five seconds, the way a flight deck shows a mode change. Every mark is something that closed:
 * no percentage, no timer, no score, and 13 is the fastest path, never a promise.
 */

/** An empty mark: a real stroke that still reads at feed size, quieter than any filled one. */
const EMPTY = '#A3A39E'

type Size = 'sm' | 'md' | 'lg'
const DIM: Record<Size, { dot: number; ring: number; gap: number; bar: number; stroke: number }> = {
  sm: { dot: 7, ring: 9, gap: 4.5, bar: 10, stroke: 1.3 },
  md: { dot: 10, ring: 12, gap: 8, bar: 14, stroke: 1.5 },
  lg: { dot: 13, ring: 16, gap: 11, bar: 19, stroke: 1.7 },
}

function DotMark({ on, d, w }: { on: boolean; d: number; w: number }) {
  return (
    <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden className="block shrink-0">
      {on ? <circle cx={d / 2} cy={d / 2} r={d / 2} fill="var(--ink)" /> : <circle cx={d / 2} cy={d / 2} r={d / 2 - w / 2} fill="none" stroke={EMPTY} strokeWidth={w} />}
    </svg>
  )
}

function RingMark({ on, d, w }: { on: boolean; d: number; w: number }) {
  const sw = on ? Math.max(2, d * 0.22) : w
  return (
    <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden className="block shrink-0">
      <circle cx={d / 2} cy={d / 2} r={d / 2 - sw / 2} fill="none" stroke={on ? 'var(--agent)' : EMPTY} strokeWidth={sw} strokeDasharray={on ? undefined : `${w * 0.9} ${w * 1.55}`} strokeLinecap={on ? undefined : 'round'} />
    </svg>
  )
}

/** You and it together: the logo, small. One real trade you said yes to, closed. */
function PairMark({ on, dot, ring, w }: { on: boolean; dot: number; ring: number; w: number }) {
  return (
    <span className="flex items-center shrink-0" style={{ gap: Math.max(1.5, dot * 0.18) }}>
      <DotMark on={on} d={Math.round(dot * 0.82)} w={w} />
      <RingMark on={on} d={Math.round(ring * 0.86)} w={w} />
    </span>
  )
}

/** Which marks just landed: the ones past the counts it showed before. Null on first sight. */
function useFresh(r: { you: number; calls: number; yes: number }) {
  const prev = useRef<{ you: number; calls: number; yes: number } | null>(null)
  const [fresh, setFresh] = useState<{ you: number; calls: number; yes: number } | null>(null)
  useEffect(() => {
    const p = prev.current
    prev.current = { you: r.you, calls: r.calls, yes: r.yes }
    if (!p || (r.you <= p.you && r.calls <= p.calls && r.yes <= p.yes)) return
    setFresh({ you: r.you > p.you ? p.you : 99, calls: r.calls > p.calls ? p.calls : 99, yes: r.yes > p.yes ? p.yes : 99 })
    const t = setTimeout(() => setFresh(null), 1400)
    return () => clearTimeout(t)
  }, [r.you, r.calls, r.yes])
  return fresh
}

/** The thirteen marks, in three groups: 5 of your trades, 5 of its calls, 3 of your yeses. A mark that just landed drops in. */
export function Marks({ r, size = 'md', className = '' }: { r: { you: number; calls: number; yes: number }; size?: Size; className?: string }) {
  const d = DIM[size]
  const fresh = useFresh(r)
  const still = useReducedMotion()
  const wrap = (key: string, isFresh: boolean, el: React.ReactNode) =>
    isFresh && !still ? (
      <motion.span key={key + '-in'} className="flex shrink-0" initial={{ scale: 2.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }} data-mark-fresh>
        {el}
      </motion.span>
    ) : (
      <span key={key} className="flex shrink-0">
        {el}
      </span>
    )
  const bar = (k: string) => <span key={k} aria-hidden className="shrink-0" style={{ width: 1, height: d.bar, background: 'var(--line)', margin: `0 ${Math.round(d.gap * 0.35)}px` }} />
  return (
    <span className={cx('inline-flex items-center', className)} style={{ gap: d.gap }} role="img" aria-label={`${r.you} of 5 of your trades, ${r.calls} of 5 of its calls, ${r.yes} of 3 of your yeses`} data-marks={`${r.you}-${r.calls}-${r.yes}`}>
      {Array.from({ length: 5 }, (_, i) => wrap(`t${i}`, Boolean(fresh && i < r.you && i >= fresh.you), <DotMark on={i < r.you} d={d.dot} w={d.stroke} />))}
      {bar('b1')}
      {Array.from({ length: 5 }, (_, i) => wrap(`c${i}`, Boolean(fresh && i < r.calls && i >= fresh.calls), <RingMark on={i < r.calls} d={d.ring} w={d.stroke} />))}
      {bar('b2')}
      {Array.from({ length: 3 }, (_, i) => wrap(`y${i}`, Boolean(fresh && i < r.yes && i >= fresh.yes), <PairMark on={i < r.yes} dot={d.dot} ring={d.ring} w={d.stroke} />))}
    </span>
  )
}

/** The mode word. When it changes, a hairline box sits around it for five seconds, then lifts. */
export function ModeWord({ step, className = '' }: { step: StepN; className?: string }) {
  const prev = useRef<StepN | null>(null)
  const [boxed, setBoxed] = useState(false)
  useEffect(() => {
    const p = prev.current
    prev.current = step
    if (p == null || p === step) return
    setBoxed(true)
    const t = setTimeout(() => setBoxed(false), 5000)
    return () => clearTimeout(t)
  }, [step])
  return <Boxed on={boxed} className={className} data-mode-word>{MODES[step]}</Boxed>
}

function Boxed({ on, className = '', children, ...rest }: { on: boolean; className?: string; children: React.ReactNode } & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <span className={cx('inline-block rounded-[6px] whitespace-nowrap', className)} style={{ padding: '2px 7px', margin: '-2px -7px', boxShadow: `inset 0 0 0 1.5px ${on ? 'var(--ink)' : 'transparent'}`, transition: 'box-shadow .25s ease' }} data-boxed={on ? '1' : undefined} {...rest}>
      {children}
    </span>
  )
}

/** The width of an element, kept in step with it, so a drawing made in pixels keeps its text sharp. */
export function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null)
  const [w, setW] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(es => {
      const cw = Math.round(es[0]?.contentRect.width ?? 0)
      if (cw > 0) setW(cw)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

const TRACK_H = 138

/**
 * Your agent on its track: the rail and carriage from the chart, parked. Under the rail, its thirteen
 * graduations in three groups (5 of your trades, 5 of its calls, 3 of your yeses) and, at the end, the place
 * where it trades on its own. The carriage stands over the next graduation it needs, its ring hanging over it;
 * when one lands, the ring presses, the mark inks, and the carriage moves on. The rail is inked up to it, and
 * the four modes are named under their groups, the one it is in, in ink.
 */
export function Track({ r, dock, className = '' }: { r: { you: number; calls: number; yes: number; step: StepN }; dock?: string; className?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(343)
  const still = useReducedMotion()
  const fresh = useFresh(r)
  const [stamp, setStamp] = useState(false)
  useEffect(() => {
    if (!fresh || still) return
    setStamp(true)
    const t = setTimeout(() => setStamp(false), 650)
    return () => clearTimeout(t)
  }, [fresh, still])
  const small = w < 560
  // The rail starts in a little, so the carriage parked at the first graduation still sits on it. Each group
  // gets the room its name needs; the last holds only the place it trades on its own.
  const x0 = 12
  const x1 = w - 2
  const span = x1 - x0
  const FR = [0.26, 0.29, 0.25, 0.2]
  const zs = FR.map((_, k) => x0 + span * FR.slice(0, k).reduce((a, b) => a + b, 0))
  const zw = FR.map(f => span * f)
  const RAIL = 16
  const HEAD = 43
  const MARK = 70
  const NAME = 99
  // Under each name, both halves of the mode: yours in ink, its in magenta.
  const ROLE = [116, 132]
  const dotR = small ? 5.5 : 6.5
  const ringR = small ? 6.5 : 7.5
  const at = (i: number) => {
    if (i >= 13) return zs[3] + zw[3] / 2
    const k = i < 5 ? 0 : i < 10 ? 1 : 2
    const j = k === 0 ? i : k === 1 ? i - 5 : i - 10
    return zs[k] + (zw[k] * (j + 0.5)) / (k === 2 ? 3 : 5)
  }
  const got = (i: number) => (i < 5 ? i < r.you : i < 10 ? i - 5 < r.calls : i - 10 < r.yes)
  let next = 13
  if (r.step < 3)
    for (let i = 0; i < 13; i++)
      if (!got(i)) {
        next = i
        break
      }
  const hx = at(next)
  const head = r.step === 3 ? MARK : HEAD
  const isFresh = (i: number) => Boolean(fresh && !still && (i < 5 ? i < r.you && i >= fresh.you : i < 10 ? i - 5 < r.calls && i - 5 >= fresh.calls : i - 10 < r.yes && i - 10 >= fresh.yes))
  const ticks: number[] = []
  for (let x = x0 + 8; x < x1 - 4; x += 12) ticks.push(Math.round(x) + 0.5)
  const move = { duration: still ? 0 : 0.9, ease: [0.2, 0.8, 0.2, 1] as const, delay: fresh && !still ? 0.65 : 0.15 }
  const mark = (i: number) => {
    const on = got(i)
    const up = i === next
    const x = at(i)
    const sw = up ? 1.7 : 1.4
    const off = up ? 'var(--ink-2)' : EMPTY
    const k = i < 5 ? 0 : i < 10 ? 1 : 2
    if (k === 0) return on ? <circle cx={x} cy={MARK} r={dotR} fill="var(--ink)" /> : <circle cx={x} cy={MARK} r={dotR - sw / 2} fill="none" stroke={off} strokeWidth={sw} />
    if (k === 1) {
      const s = on ? Math.max(2, ringR * 0.44) : sw
      return <circle cx={x} cy={MARK} r={ringR - s / 2} fill="none" stroke={on ? 'var(--agent)' : off} strokeWidth={s} strokeDasharray={on ? undefined : `${sw * 0.9} ${sw * 1.55}`} strokeLinecap={on ? undefined : 'round'} />
    }
    const pd = dotR * 0.82
    const pr = ringR * 0.86
    const left = x - (2 * pd + 2 + 2 * pr) / 2
    const s = on ? Math.max(1.8, pr * 0.44) : sw
    return (
      <>
        {on ? <circle cx={left + pd} cy={MARK} r={pd} fill="var(--ink)" /> : <circle cx={left + pd} cy={MARK} r={pd - sw / 2} fill="none" stroke={off} strokeWidth={sw} />}
        <circle cx={left + 2 * pd + 2 + pr} cy={MARK} r={pr - s / 2} fill="none" stroke={on ? 'var(--agent)' : off} strokeWidth={s} strokeDasharray={on ? undefined : `${sw * 0.9} ${sw * 1.55}`} strokeLinecap={on ? undefined : 'round'} />
      </>
    )
  }
  const said = `${MODES[r.step]}: ${MODE_LINES[r.step].join(' ')} ${r.you} of 5 of your trades, ${r.calls} of 5 of its calls, ${r.yes} of 3 of your yeses.${dock ? ` On its own: ${dock}.` : ''}`
  return (
    <div ref={ref} className={cx('min-w-0', className)} data-track data-step={r.step} data-next={next}>
      <svg width={w} height={TRACK_H} viewBox={`0 0 ${w} ${TRACK_H}`} role="img" aria-label={said} className="block overflow-visible">
        {ticks.map(x => (
          <line key={x} x1={x} x2={x} y1={RAIL - 3.5} y2={RAIL} stroke="var(--ink)" strokeWidth={1} opacity={0.2} />
        ))}
        <line x1={x0} x2={x1} y1={RAIL} y2={RAIL} stroke="var(--ink)" strokeWidth={1} opacity={0.4} />
        <motion.line x1={x0} y1={RAIL} y2={RAIL} stroke="var(--ink)" strokeWidth={2.2} initial={{ x2: still ? hx : x0 }} animate={{ x2: hx }} transition={move} data-rail-inked />
        <line x1={x0 + 0.5} x2={x0 + 0.5} y1={RAIL - 5} y2={RAIL + 5} stroke="var(--ink)" strokeWidth={1.5} />
        <line x1={x1 - 0.5} x2={x1 - 0.5} y1={RAIL - 5} y2={RAIL + 5} stroke="var(--ink)" strokeWidth={1.5} />
        {[1, 2, 3].map(k => (
          <line key={k} x1={Math.round(zs[k]) + 0.5} x2={Math.round(zs[k]) + 0.5} y1={MARK - 15} y2={ROLE[1] + 4} stroke="var(--line)" strokeWidth={1} />
        ))}
        {Array.from({ length: 13 }, (_, i) =>
          isFresh(i) ? (
            <motion.g key={`${i}-in`} initial={{ scale: 2.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} data-mark-fresh>
              {mark(i)}
            </motion.g>
          ) : (
            <g key={i} data-grad={got(i) ? 'ink' : 'pencil'}>
              {mark(i)}
            </g>
          ),
        )}
        {r.step < 3 && <circle cx={at(13)} cy={MARK} r={9.4} fill="none" stroke={next === 13 ? 'var(--ink-2)' : EMPTY} strokeWidth={1.4} strokeDasharray="1.6 2.6" strokeLinecap="round" data-dock />}
        {MODES.map((m, k) => {
          const live = k === r.step
          const x = zs[k] + zw[k] / 2
          return (
            <g key={m} data-track-mode={k} aria-hidden>
              <text x={x} y={NAME} textAnchor="middle" fontSize={small ? 12 : 14.5} fontWeight={live ? 760 : 600} fill={k > r.step ? 'var(--ink-3)' : 'var(--ink)'}>
                {m}
              </text>
              {MODE_LINES[k].map((half, j) => (
                <text key={j} x={x} y={ROLE[j]} textAnchor="middle" fontSize={small ? 11 : 13} fontWeight={live ? 700 : 600} fill={half.startsWith('It') ? 'var(--agent)' : 'var(--ink)'} opacity={k > r.step ? 0.5 : 1} data-role-line>
                  {half}
                </text>
              ))}
            </g>
          )
        })}
        <motion.g initial={{ x: still ? hx : x0 + 18 }} animate={{ x: hx }} transition={move} data-carriage>
          <rect x={-17} y={RAIL - 7} width={34} height={14} rx={3} fill="var(--ink)" />
          <rect x={-10} y={RAIL - 1.5} width={20} height={3} rx={1.5} fill="var(--paper)" opacity={0.9} />
          <rect x={-3.2} y={RAIL + 7} width={6.4} height={6.5} fill="var(--ink)" />
          {/* On its own, the arm reaches all the way down: the ring sits in its place, pen down. */}
          <motion.line x1={0} x2={0} y1={RAIL + 13.5} initial={false} animate={{ y2: head - 9.5 }} transition={{ duration: still ? 0 : 0.5, ease: [0.2, 0.8, 0.2, 1] }} stroke="var(--ink-3)" strokeWidth={1.2} />
          <motion.circle cx={0} r={8.6} initial={false} animate={{ cy: head }} transition={{ duration: still ? 0 : 0.5, ease: [0.2, 0.8, 0.2, 1] }} fill="var(--paper)" stroke="var(--agent)" strokeWidth={stamp || r.step === 3 ? 5 : 3.6} style={{ transition: 'stroke-width .18s ease' }} />
          {(stamp || r.step === 3) && <motion.circle cx={0} r={2.6} initial={false} animate={{ cy: head }} transition={{ duration: still ? 0 : 0.5 }} fill="var(--agent)" />}
        </motion.g>
      </svg>
    </div>
  )
}

/** The track on any screen: your agent's marks from the shared state, and its size at the place it trades on its own. */
export function AgentTrack({ className = '' }: { className?: string }) {
  const h = useHx()
  const { v } = h
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  const per = stranger || h.example ? REAL_LIMITS.perTradeUsd : v.real.size.perTradeUsd
  const lev = Math.min(v.real.limits.maxLeverage, v.real.mine.now.maxLeverage)
  return <Track r={h.ready} dock={`${per != null ? `$${per}` : 'Your size'} · ${lev}×`} className={className} />
}

/** One tap switches your agent off, from any screen. It only shows while your agent holds some of the trading. */
export function TakeBack({ big = false }: { big?: boolean }) {
  const h = useHx()
  if (h.seat === 'you') return null
  return (
    <button
      type="button"
      data-takeback-top
      onClick={() => h.setSeat('you')}
      className={cx('press shrink-0 rounded-full font-semibold flex items-center gap-1.5 whitespace-nowrap', big ? 'h-[48px] px-5 text-[15.5px] justify-center' : 'h-[28px] px-2.5 text-[12.5px]')}
      style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}
    >
      <Dot size={big ? 9 : 7} /> Take it back
    </button>
  )
}

/**
 * The line, trade by trade: every inked mark is a real trade (yours, or its no-money call), and each one opens
 * its replay. It's a record, not a score.
 */
export function MarkList({ className = '' }: { className?: string }) {
  const h = useHx()
  const { v } = h
  const r = h.ready
  if (h.example) return null
  const stranger = !v.preview && (!v.signedIn || v.guest)
  const yours = [...(v.me?.you.closed ?? [])].reverse().slice(0, r.you)
  // A ring is a call that closed and that you judged (or one that closed before judging began).
  const calls = [...(v.me?.agent.closed ?? [])].reverse().filter(p => counts(p, h.gates?.judgedFrom ?? JUDGED_FROM)).slice(0, r.calls)
  const rows = [...yours.map((p, i) => ({ n: i + 1, who: 'Your trade', p })), ...calls.map((p, i) => ({ n: 6 + i, who: 'Its call · no money', p }))]
  const day = (s: number | null | undefined) => (s ? new Date(s * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')
  return (
    <section className={cx('min-w-0', className)} data-mark-list>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] strong">The line, trade by trade</span>
        <span className="text-[12.5px] num" style={{ color: 'var(--ink-3)' }}>
          {rows.length ? `${rows.length} of 13 inked` : '13 to ink'}
        </span>
      </div>
      {rows.length ? (
        <ol className="mt-1.5">
          {rows.map(row => (
            <li key={`${row.n}-${row.p.id}`}>
              <button type="button" onClick={() => h.setReplay({ kind: 'trade', id: row.p.id })} className="press w-full flex items-center gap-3 py-2.5 text-left" style={{ borderTop: '1px solid var(--line)' }} data-mark-row={row.n}>
                <span className="w-6 shrink-0 num text-[13px] font-semibold" style={{ color: 'var(--ink-3)' }}>
                  {row.n}
                </span>
                <span className="min-w-0 flex-1 leading-snug">
                  <span className="block text-[14px] font-semibold truncate">
                    {row.p.side === 'long' ? 'Long' : 'Short'} {row.p.symbol} {row.p.leverage}×
                  </span>
                  <span className="block text-[12.5px]" style={{ color: 'var(--ink-3)' }}>
                    {row.who} · {day(row.p.closed_at)}
                    {row.n <= 5 && brokeRule(asDebriefTrade(row.p), h.rules) && (
                      <span className="font-semibold" style={{ color: 'var(--ink-2)' }} data-mark-broke>
                        {' '}
                        · against your rule
                      </span>
                    )}
                  </span>
                </span>
                <span className="num text-[14px] font-semibold shrink-0" style={{ color: tone(row.p.pnl ?? 0) }}>
                  {signed(row.p.pnl ?? 0)}
                </span>
                <span className="text-[13px] font-semibold shrink-0 flex items-center gap-1" style={{ color: 'var(--ink-2)' }}>
                  Replay
                  <svg width="7" height="11" viewBox="0 0 8 12" aria-hidden>
                    <path d="M2 1.5 6.5 6 2 10.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1.5 text-[13px] leading-snug" style={{ color: 'var(--ink-3)' }}>
          {stranger ? 'Each mark is a real trade. Connect, and your first closed trade inks mark 1.' : 'Each mark is a real trade. Your next closed trade inks mark 1, and its replay opens from here.'}
        </p>
      )}
    </section>
  )
}
