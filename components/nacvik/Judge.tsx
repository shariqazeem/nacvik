'use client'

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { px } from '@/lib/client/format'
import { useWouldYou } from '@/lib/client/agent'
import { fromView, type ReplayTrade } from '@/lib/client/replay'
import { pathOf } from '@/lib/course/beats'
import { FRAME_MS } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import { TAKER_FEE } from '@/lib/practice/math'
import { lossAtStop } from '@/lib/live/limits'
import { awaiting, JUDGED_FROM, verdictOf, type Verdict } from '@/lib/agent/judge'
import { useLessons, useReplayData, type Ready } from './Replay'
import { Face } from './kit/Face'
import { useCandles } from '@/components/venue/Chart'
import { cx, Ex, Ring, signed, tone, Voice } from './bits'
import { useHx, type ReplayRef } from './state'
import { Safe } from './Safe'

/**
 * It calls. You judge. Shadow mode's practice, with no money and no practice account: your agent's call, from
 * your own strategy, shown the way it would have asked you (the side, the size, its stop and target in dollars,
 * its reason) with the result hidden. One question, "Would you have taken it?". Then the result, and its
 * replay once it closes. A closed call you judged inks a ring on its rail (lib/agent/judge.ts). In an example,
 * the answers stay on this screen.
 */

export type JudgeItem = {
  key: string
  /** The call's id; null in an example. */
  positionId: number | null
  symbol: string
  side: 'long' | 'short'
  margin: number
  leverage: number
  size: number
  entry: number
  stop: number | null
  target: number | null
  why: string
  open: boolean
  /** The result when closed, or the live result while open. */
  pnl: number
  how: 'manual' | 'stop' | 'target' | 'liquidated' | null
  openedAt: number
  replay: ReplayRef | null
  verdict: Verdict | null
  /** Waiting for your judgement (open, or closed since judging began, and not judged yet). */
  waiting: boolean
  example: boolean
  /** The call on its candles: the lesson's own for an example, else read from the record. */
  trade: ReplayTrade | null
}

// ---- an example's answers, kept on this screen for the visit -------------------------------------------
const exVerdicts = new Map<string, Verdict>()
const listeners = new Set<() => void>()
let exVersion = 0
const exStore = {
  subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
  snap: () => exVersion,
  set(key: string, v: Verdict) {
    exVerdicts.set(key, v)
    exVersion++
    listeners.forEach(f => f())
  },
}
export const useExampleVerdicts = () => useSyncExternalStore(exStore.subscribe, exStore.snap, () => 0)
/** An example call's answer on this screen, or null. */
export const exampleVerdict = (key: string): Verdict | null => exVerdicts.get(key) ?? null

/** An example's call: a lesson on real SOL candles, in its own words, the way it would have asked. */
function fromLesson(l: ReplayTrade): JudgeItem {
  const stopPct = l.stop != null ? `${((Math.abs(l.entry - l.stop) / l.entry) * 100).toFixed(1).replace(/\.0$/, '')}%` : null
  const level = l.example?.level ?? null
  const v = exVerdicts.get(l.key) ?? null
  return {
    key: l.key,
    positionId: null,
    symbol: l.symbol,
    side: l.side,
    margin: l.margin,
    leverage: l.leverage,
    size: l.size,
    entry: l.entry,
    stop: l.stop,
    target: l.target,
    why: level != null && l.atLevel ? `${l.symbol} is back near ${px(level)}, a level it has held. My stop goes just past it.` : `${l.symbol} fits your strategy here: small size, ${l.leverage}×${stopPct ? `, a stop ${stopPct} away` : ''}.`,
    open: false,
    pnl: l.pnl,
    how: l.reason,
    openedAt: l.openedAt,
    replay: { kind: 'lesson', key: l.key, call: true },
    verdict: v,
    waiting: v == null,
    example: true,
    trade: l,
  }
}

/** One of its calls from your record. */
function fromCall(p: PositionView, from: number): JudgeItem {
  const v = verdictOf(p.context)
  return {
    key: `t${p.id}`,
    positionId: p.id,
    symbol: p.symbol,
    side: p.side,
    margin: p.margin,
    leverage: p.leverage,
    size: p.size,
    entry: p.entry,
    stop: p.stop,
    target: p.target,
    why: p.why ?? 'From your strategy and the market at the time.',
    open: p.status === 'open',
    pnl: p.status === 'open' ? (p.upnl ?? 0) : (p.pnl ?? 0),
    how: p.reason,
    openedAt: p.opened_at,
    replay: p.status === 'closed' ? { kind: 'trade', id: p.id } : null,
    verdict: v,
    waiting: awaiting(p, from),
    example: false,
    trade: p.status === 'closed' ? fromView(p) : openCall(p),
  }
}

/** An open call, for its chart: the set-up before the entry is all it shows, so its window is fixed at an hour. */
function openCall(p: PositionView): ReplayTrade | null {
  const t = fromView({ ...p, closed_at: p.opened_at + 3600, exit: p.entry, pnl: 0 })
  return t && { ...t, exit: null, reason: null }
}

/** Its calls to judge, closed first (they ink a ring the moment you answer), newest first; and the one on screen. */
export function useJudge() {
  const h = useHx()
  const { v } = h
  const ex = h.example
  const L = useLessons(ex)
  const ver = useExampleVerdicts()
  const from = h.gates?.judgedFrom ?? JUDGED_FROM
  const items: JudgeItem[] = useMemo(() => {
    void ver
    // The example's calls are the handover page's: the disciplined lessons, never the chase.
    if (ex) return L.lessons.filter(l => !l.key.startsWith('ex-chase')).slice(0, 5).map(fromLesson)
    const closed = (v.me?.agent.closed ?? []).map(p => fromCall(p, from))
    const open = [...(v.me?.agent.open ?? [])].sort((a, b) => b.opened_at - a.opened_at).map(p => fromCall(p, from))
    return [...closed, ...open]
  }, [ex, L.lessons, v.me, from, ver])
  const waiting = items.filter(i => i.waiting)
  const [cur, setCur] = useState<string | null>(null)
  // The one you just judged stays on screen, result showing, until you move on.
  const shown = (cur ? items.find(i => i.key === cur) : null) ?? waiting[0] ?? null
  const rest = waiting.filter(i => i.key !== shown?.key)
  return { items, waiting, shown, rest, next: rest.length ? () => setCur(rest[0].key) : null, hold: (k: string) => setCur(k) }
}

const HOW: Record<NonNullable<JudgeItem['how']>, string> = { stop: 'Its stop filled', target: 'Its take profit filled', manual: 'It closed it', liquidated: 'Liquidated' }

/** Kept apart: if a call can't be drawn, the rest of the Agent tab works as before. */
export function JudgeCard(p: Parameters<typeof JudgeInner>[0]) {
  return (
    <Safe reset={p.item.key}>
      <JudgeInner {...p} />
    </Safe>
  )
}

/** The call, the way it would have asked: result hidden until you say whether you'd have taken it. */
function JudgeInner({ item: t, rest = 0, onNext, onAnswer, onDone, className = '' }: { item: JudgeItem; rest?: number; onNext?: (() => void) | null; onAnswer?: () => void; onDone?: () => void; className?: string }) {
  const h = useHx()
  const wy = useWouldYou()
  const d = useReplayData(t.trade)
  const [mine, setMine] = useState<Verdict | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const verdict = mine ?? t.verdict
  const fee = t.size * TAKER_FEE * 2
  // The same worst case the ticket, its proposals and the replay show: the move to the stop, the slippage allowed, fees.
  const worst = t.stop != null ? lossAtStop(t.size, Math.abs(t.entry - t.stop) / t.entry, TAKER_FEE) : null
  const best = t.target != null ? (t.size * Math.abs(t.target - t.entry)) / t.entry - fee : null
  const answer = (w: boolean) => {
    if (verdict != null || wy.isPending) return
    const v: Verdict = w ? 'yes' : 'no'
    setErr(null)
    setMine(v)
    onAnswer?.()
    if (t.example) return exStore.set(t.key, v)
    if (t.positionId == null) return
    wy.mutate({ positionId: t.positionId, would: w }, { onError: e => (setMine(null), setErr(e.message || 'That answer didn’t save. Try again.')) })
  }
  const inks = verdict != null && !t.open && !t.example
  const chart = d.ready ? <CallChart d={d} hidden={verdict == null || t.open} /> : t.trade && !d.failed ? <div className="skel mt-3 rounded-[14px]" style={{ height: 210 }} /> : null
  return (
    <div className={cx('min-w-0', className)} data-judge={t.key} data-judged={verdict ?? 'no'}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] font-medium" style={{ color: 'var(--agent)' }}>
        <span className="flex items-center gap-2 whitespace-nowrap font-semibold">
          <Ring size={12} /> Its call {t.example && <Ex />}
        </span>
        <span className="num whitespace-nowrap" style={{ color: 'var(--ink-3)' }}>
          no money · {t.open ? 'open' : 'closed'}
        </span>
      </div>

      {chart}

      <h2 className="sent text-[23px] lg:text-[25px] leading-[1.18] mt-3" style={{ color: 'var(--ink)' }} data-judge-sentence>
        {t.side === 'long' ? 'Long' : 'Short'} {t.symbol} with ${Math.round(t.margin)} at {t.leverage}×.
      </h2>

      <div className="grid grid-cols-2 gap-3 mt-3">
        <div>
          <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
            {t.stop != null ? `If the stop fills · ${px(t.stop)}` : 'No stop'}
          </div>
          <div className="wide num text-[22px] leading-none mt-1" style={{ color: worst != null ? 'var(--down)' : 'var(--ink-3)' }}>
            {worst != null ? signed(-worst) : 'none'}
          </div>
        </div>
        <div>
          <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
            {t.target != null ? `At the target · ${px(t.target)}` : 'No target'}
          </div>
          <div className="wide num text-[22px] leading-none mt-1" style={{ color: best != null ? 'var(--up)' : 'var(--ink-3)' }}>
            {best != null ? signed(best) : 'it closes it'}
          </div>
        </div>
      </div>

      <div className="mt-3">
        <Voice size={17}>{t.why}</Voice>
        <p className="text-[12.5px] mt-1" style={{ color: 'var(--ink-3)' }}>
          In at {px(t.entry)}. It made this call from your strategy, with no money on it.
        </p>
      </div>

      {verdict == null ? (
        <div key="ask" className="mt-4" style={{ animation: 'rise .24s cubic-bezier(.2,.7,.2,1)' }}>
          {!d.ready && (
            <div className="rounded-[14px] px-3.5 py-3 mb-4 flex items-center gap-2.5 text-[13.5px]" style={{ border: '1.5px dashed var(--line)', color: 'var(--ink-2)' }} data-judge-hidden>
              <Ring size={11} color="var(--ink-3)" /> Its result is hidden until you judge it.
            </div>
          )}
          <div className="sent text-[20px] lg:text-[22px] leading-tight">Would you have taken it?</div>
          <div className="grid grid-cols-2 gap-2 mt-3">
            {([false, true] as const).map(w => (
              <button key={String(w)} type="button" onClick={() => answer(w)} disabled={wy.isPending} data-judge-answer={w ? 'yes' : 'no'} className="press h-12 rounded-[16px] text-[15.5px] font-semibold disabled:opacity-50" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
                {w ? 'Yes, I would' : 'No, I wouldn’t'}
              </button>
            ))}
          </div>
          <p className="text-[13px] mt-2.5 min-h-[18px]" style={{ color: err ? 'var(--down)' : 'var(--ink-3)' }}>
            {err ?? (t.open ? 'It counts once it closes and you’ve judged it.' : d.ready ? 'Its result stays hidden until you judge it.' : 'Judged and closed, it inks a ring on its rail.')}
          </p>
        </div>
      ) : (
        <div key="seen" className="mt-4" style={{ animation: 'rise .3s cubic-bezier(.2,.7,.2,1)' }} data-judge-result>
          <div className="rounded-[16px] px-3.5 py-3" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            <div className="text-[11.5px] font-semibold uppercase tracking-[0.08em]" style={{ color: 'var(--ink-3)' }}>
              {verdict === 'yes' ? 'You said you’d take it' : 'You said you’d skip it'}
            </div>
            <div className="flex items-center justify-between gap-3 mt-1.5">
              {t.open ? (
                <div className="sent text-[18px] leading-snug min-w-0" style={{ color: 'var(--ink)' }}>
                  Judged. I’ll show you when it closes.
                </div>
              ) : (
                <div className="wide num text-[28px] leading-none min-w-0" style={{ color: tone(t.pnl) }}>
                  {signed(t.pnl)}
                </div>
              )}
              {t.replay && (
                <button type="button" onClick={() => h.setReplay(t.replay)} className="press shrink-0 h-10 px-4 rounded-[12px] text-[14px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-judge-replay>
                  Replay
                </button>
              )}
            </div>
            {!t.open && (
              <div className="text-[12.5px] mt-2" style={{ color: 'var(--ink-3)' }}>
                {t.how ? HOW[t.how] : 'Closed'}
                {t.trade ? `, ${ranFor(t.trade.closedAt - t.trade.openedAt)} after it went in` : ''} · no money
              </div>
            )}
          </div>
          <p className="text-[13px] mt-2.5 flex items-center gap-2" style={{ color: 'var(--ink-2)' }}>
            {inks ? (
              <>
                <span className="hx-inkmark inline-flex">
                  <Ring size={11} />
                </span>
                Judged and closed: one more ring on its rail.
              </>
            ) : t.example ? (
              'In the example only, on this screen.'
            ) : (
              'It counts once it closes.'
            )}
          </p>
          {onNext && rest > 0 && (
            <button type="button" onClick={onNext} className="press mt-3 h-12 w-full rounded-[16px] text-[15px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-judge-next>
              Next call · {rest} to judge
            </button>
          )}
          {onDone && rest === 0 && (
            <button type="button" onClick={onDone} className="press mt-3 h-12 w-full rounded-[16px] text-[15px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-judge-done>
              All judged · see the evidence
            </button>
          )}
        </div>
      )}
    </div>
  )
}

const axisPx = (p: number) => (p >= 1000 ? p.toLocaleString('en-US', { maximumFractionDigits: 0 }) : p >= 10 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : Number(p.toPrecision(4)).toString())

/** How long the call ran: "40 min", "5 h", "3 days". */
export function ranFor(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60))
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`
}

/**
 * Its call on its candles. Before you judge: the set-up up to its entry, its stop and its target, and everything
 * after the entry under a hatched cover. After: the cover prints away left to right, its path traces from the
 * entry to the exit, and the result lands where it closed. An open call keeps its cover until it closes.
 */
export function CallChart({ d, hidden }: { d: Ready; hidden: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  const pid = `hatch${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { t, candles: cs, iIn, iOut, tf } = d
  const open = t.exit == null
  const H = W >= 520 ? 250 : 210
  const bar = FRAME_MS[tf]
  const i1 = open ? Math.min(cs.length - 1, iIn + 6) : Math.min(cs.length - 1, iOut + 3)
  // The set-up gets about twice the call's own width, so a short call still has room to be seen.
  const i0 = Math.max(0, iIn - Math.min(30, Math.max(12, Math.round((i1 - iIn + 1) * 1.8))))
  const seen = cs.slice(i0, i1 + 1)
  const padL = 4
  const padR = 54
  const top = 46
  const bot = H - 14
  const right = W - padR + 4
  const step = W > 0 ? (W - padL - padR) / Math.max(1, seen.length) : 0
  // The scale holds the whole window, hidden part included, so nothing jumps when the cover lifts.
  const prices = [...seen.flatMap(c => [c.h, c.l]), t.entry, ...(t.stop != null ? [t.stop] : []), ...(t.target != null ? [t.target] : []), ...(t.exit != null ? [t.exit] : [])]
  let lo = Math.min(...prices)
  let hi = Math.max(...prices)
  const pad = (hi - lo || hi * 0.01) * 0.1
  lo -= pad
  hi += pad
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
  const xi = (i: number) => padL + (i - i0 + 0.5) * step
  const xm = (ms: number) => padL + ((ms - cs[i0].ts) / bar) * step
  const cut = xi(iIn) - step / 2
  const xIn = Math.max(cut + 2, xm(t.openedAt * 1000))
  const path = open ? [] : pathOf(t, cs, tf).pts
  const xOut = open ? xIn : Math.min(right - 6, xm(t.closedAt * 1000))
  const yOut = t.exit != null ? y(t.exit) : y(t.entry)
  const headX = hidden ? cut : xOut
  const ticks = [0.2, 0.5, 0.8].map(k => lo + (hi - lo) * k)
  const candle = (c: (typeof cs)[number], i: number) => {
    const x = xi(i)
    const bw = Math.max(1, step * 0.62)
    return (
      <g key={c.ts}>
        <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke="var(--ink)" strokeWidth={1} />
        <rect x={x - bw / 2} y={y(Math.max(c.o, c.c))} width={bw} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={c.c >= c.o ? 'var(--paper)' : 'var(--ink)'} stroke="var(--ink)" strokeWidth={1} />
      </g>
    )
  }
  const before = seen.map((c, k) => ({ c, i: i0 + k })).filter(x => x.i < iIn)
  const after = seen.map((c, k) => ({ c, i: i0 + k })).filter(x => x.i >= iIn)
  return (
    <div ref={box} className="relative select-none mt-3" style={{ height: H }} data-judge-chart={hidden ? 'hidden' : 'shown'}>
      {W > 0 && step > 0 && (
        <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label={hidden ? 'Its call on the chart, with what came after hidden' : 'Its call on the chart, and how it went'}>
          <defs>
            <pattern id={pid} width={7} height={7} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width={7} height={7} fill="var(--paper)" />
              <line x1={0} y1={0} x2={0} y2={7} stroke="var(--line)" strokeWidth={2} />
            </pattern>
          </defs>
          {ticks.map(p => (
            <g key={p}>
              <line x1={0} x2={right} y1={y(p)} y2={y(p)} stroke="var(--line-2)" />
              <text x={right + 6} y={y(p) + 4} fontSize={10.5} fill="var(--ink-3)" className="num">
                {axisPx(p)}
              </text>
            </g>
          ))}
          {/* the rail, and its head: over the entry while it waits for you, over the exit once you've judged */}
          <line x1={0} x2={right} y1={10} y2={10} stroke="var(--ink)" />
          <g style={{ transform: `translateX(${headX}px)`, transition: 'transform .9s cubic-bezier(.2,.7,.2,1)' }}>
            <rect x={-7} y={7} width={14} height={6} rx={2} fill="var(--ink)" />
            <foreignObject x={-16} y={14} width={32} height={26}>
              <Face eye={hidden ? 'asking' : 'learning'} size={22} blink={hidden} />
            </foreignObject>
          </g>
          {before.map(x => candle(x.c, x.i))}
          {hidden ? (
            <g data-judge-cover>
              <rect x={cut} y={top - 8} width={Math.max(0, right - cut)} height={bot - top + 14} fill={`url(#${pid})`} />
              <line x1={cut} x2={cut} y1={40} y2={bot + 6} stroke="var(--ink)" strokeWidth={1.5} />
              <text x={right - 8} y={top + 8} textAnchor="end" fontSize={10.5} fontWeight={700} letterSpacing="0.12em" fill="var(--ink-3)" style={{ paintOrder: 'stroke', stroke: 'var(--paper)', strokeWidth: 4 }}>
                {open ? 'STILL OPEN' : 'HIDDEN'}
              </text>
            </g>
          ) : (
            <g className="hx-print">{after.map(x => candle(x.c, x.i))}</g>
          )}
          {/* its stop and its target, from the entry on */}
          {t.target != null && (
            <g>
              <line x1={0} x2={right} y1={y(t.target)} y2={y(t.target)} stroke="var(--agent)" strokeWidth={1.3} strokeDasharray="5 4" />
              <text x={4} y={y(t.target) - 6} fontSize={11} fontWeight={700} fill="var(--agent)" style={{ paintOrder: 'stroke', stroke: 'var(--paper)', strokeWidth: 4 }}>
                its target
              </text>
            </g>
          )}
          {t.stop != null && (
            <g>
              <line x1={0} x2={right} y1={y(t.stop)} y2={y(t.stop)} stroke="var(--down)" strokeWidth={1.3} strokeDasharray="4 4" />
              <text x={4} y={y(t.stop) + 15} fontSize={11} fontWeight={700} fill="var(--down)" style={{ paintOrder: 'stroke', stroke: 'var(--paper)', strokeWidth: 4 }}>
                its stop
              </text>
            </g>
          )}
          {!hidden && path.length > 1 && (
            <path className="hx-draw" pathLength={1} d={path.map((p, k) => `${k ? 'L' : 'M'}${Math.min(right - 6, xm(p.ms)).toFixed(1)} ${y(p.p).toFixed(1)}`).join(' ')} fill="none" stroke="var(--agent)" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" style={{ animationDelay: '.45s' }} />
          )}
          <circle cx={xIn} cy={y(t.entry)} r={4.5} fill="var(--paper)" stroke="var(--agent)" strokeWidth={2.2} />
          <Tag x={xIn - 9} y={y(t.entry)} text={`In ${axisPx(t.entry)}`} align="end" color="var(--agent)" />
          {!hidden && !open && (
            <g className="hx-pop" style={{ animationDelay: '1.5s' }}>
              <circle cx={xOut} cy={yOut} r={5} fill={tone(t.pnl)} stroke="var(--paper)" strokeWidth={1.5} />
              {/* away from the entry: under an exit below it, over one above it, and inside the chart either way */}
              <Tag x={Math.min(xOut, right - 46)} y={(yOut >= y(t.entry) && yOut + 22 < bot + 8) || yOut - 18 < top ? yOut + 22 : yOut - 18} text={`Out ${signed(t.pnl)}`} align="middle" color={tone(t.pnl)} />
            </g>
          )}
        </svg>
      )}
    </div>
  )
}

function Tag({ x, y, text, align, color }: { x: number; y: number; text: string; align: 'start' | 'middle' | 'end'; color: string }) {
  const w = text.length * 6.6 + 14
  const bx = Math.max(0, align === 'middle' ? x - w / 2 : align === 'end' ? x - w : x)
  return (
    <g>
      <rect x={bx} y={y - 11} width={w} height={21} rx={8} fill="var(--paper)" stroke="var(--line)" />
      <text x={bx + w / 2} y={y + 3.5} textAnchor="middle" fontSize={12} fontWeight={700} fill={color} className="num">
        {text}
      </text>
    </g>
  )
}

/**
 * Its plan on the live chart, for a call it asks you about: the last nine hours of 15-minute candles, where it
 * would go in (now, at the right edge of the candles), and its stop and target drawn ahead of now, with the
 * distance to the stop marked: what saying yes risks.
 */
export function PlanChart({ marketId, stop, target }: { marketId: string; stop: number; target: number | null }) {
  const q = useCandles(marketId, '15m')
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  const cs = (q.data ?? []).slice(-36)
  const ready = cs.length >= 8
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready])
  if (!ready && q.isError) return null
  const H = W >= 520 ? 230 : 190
  if (!ready) return <div className="skel mt-3 rounded-[14px]" style={{ height: H }} />
  const padL = 4
  const padR = 54
  const top = 46
  const bot = H - 14
  const right = W - padR + 4
  const ahead = Math.max(52, (right - padL) * 0.22)
  const step = W > 0 ? (right - padL - ahead) / cs.length : 0
  const entry = cs[cs.length - 1].c
  const prices = [...cs.flatMap(c => [c.h, c.l]), stop, ...(target != null ? [target] : [])]
  let lo = Math.min(...prices)
  let hi = Math.max(...prices)
  const pad = (hi - lo || hi * 0.01) * 0.1
  lo -= pad
  hi += pad
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
  const xi = (i: number) => padL + (i + 0.5) * step
  const xNow = xi(cs.length - 1) + step / 2
  const xRisk = xNow + ahead * 0.55
  const ticks = [0.2, 0.5, 0.8].map(k => lo + (hi - lo) * k)
  const halo = { paintOrder: 'stroke' as const, stroke: 'var(--paper)', strokeWidth: 4 }
  return (
    <div ref={box} className="relative select-none mt-3" style={{ height: H }} data-plan-chart>
      {W > 0 && step > 0 && (
        <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label="Its plan on the live chart: where it goes in, its stop and its target">
          {ticks.map(p => (
            <g key={p}>
              <line x1={0} x2={right} y1={y(p)} y2={y(p)} stroke="var(--line-2)" />
              <text x={right + 6} y={y(p) + 4} fontSize={10.5} fill="var(--ink-3)" className="num">
                {axisPx(p)}
              </text>
            </g>
          ))}
          <line x1={0} x2={right} y1={10} y2={10} stroke="var(--ink)" />
          <rect x={xNow - 7} y={7} width={14} height={6} rx={2} fill="var(--ink)" />
          <foreignObject x={xNow - 16} y={14} width={32} height={26}>
            <Face eye="asking" size={22} blink />
          </foreignObject>
          <line x1={xNow} x2={xNow} y1={41} y2={Math.max(41, y(entry) - 7)} stroke="var(--ink-3)" />
          {cs.map((c, i) => {
            const x = xi(i)
            const bw = Math.max(1, step * 0.62)
            return (
              <g key={c.ts}>
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke="var(--ink)" strokeWidth={1} />
                <rect x={x - bw / 2} y={y(Math.max(c.o, c.c))} width={bw} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={c.c >= c.o ? 'var(--paper)' : 'var(--ink)'} stroke="var(--ink)" strokeWidth={1} />
              </g>
            )
          })}
          {/* its plan, ahead of now */}
          <line x1={xNow} x2={right} y1={y(entry)} y2={y(entry)} stroke="var(--ink)" strokeWidth={1.2} strokeDasharray="1.5 3" />
          {target != null && (
            <g>
              <line x1={xNow} x2={right} y1={y(target)} y2={y(target)} stroke="var(--agent)" strokeWidth={1.4} strokeDasharray="5 4" />
              <text x={right - 2} y={y(target) - 6} textAnchor="end" fontSize={11} fontWeight={700} fill="var(--agent)" style={halo}>
                its target
              </text>
            </g>
          )}
          <line x1={xNow} x2={right} y1={y(stop)} y2={y(stop)} stroke="var(--down)" strokeWidth={1.4} strokeDasharray="4 4" />
          <text x={right - 2} y={y(stop) + 15} textAnchor="end" fontSize={11} fontWeight={700} fill="var(--down)" style={halo}>
            its stop
          </text>
          {/* what a yes risks: the drop from in to its stop */}
          <line x1={xRisk} x2={xRisk} y1={y(entry)} y2={y(stop)} stroke="var(--down)" strokeWidth={1.6} />
          <line x1={xRisk - 4} x2={xRisk + 4} y1={y(stop)} y2={y(stop)} stroke="var(--down)" strokeWidth={1.6} />
          <circle cx={xNow} cy={y(entry)} r={4.5} fill="var(--paper)" stroke="var(--agent)" strokeWidth={2.2} />
        </svg>
      )}
    </div>
  )
}
