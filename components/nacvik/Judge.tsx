'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { px } from '@/lib/client/format'
import { useWouldYou } from '@/lib/client/agent'
import type { ReplayTrade } from '@/lib/client/replay'
import type { PositionView } from '@/lib/views'
import { TAKER_FEE } from '@/lib/practice/math'
import { lossAtStop } from '@/lib/live/limits'
import { awaiting, JUDGED_FROM, verdictOf, type Verdict } from '@/lib/agent/judge'
import { useLessons } from './Replay'
import { cx, Ex, Ring, signed, SPRING, tone, Voice } from './bits'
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
  }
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

      <h2 className="sent text-[23px] lg:text-[25px] leading-[1.18] mt-2" style={{ color: 'var(--ink)' }} data-judge-sentence>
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

      <AnimatePresence mode="wait" initial={false}>
        {verdict == null ? (
          <motion.div key="ask" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} className="mt-4">
            <div className="rounded-[14px] px-3.5 py-3 flex items-center gap-2.5 text-[13.5px]" style={{ border: '1.5px dashed var(--line)', color: 'var(--ink-2)' }} data-judge-hidden>
              <Ring size={11} color="var(--ink-3)" /> Its result is hidden until you judge it.
            </div>
            <div className="sent text-[20px] lg:text-[22px] leading-tight mt-4">Would you have taken it?</div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              {([true, false] as const).map(w => (
                <button key={String(w)} type="button" onClick={() => answer(w)} disabled={wy.isPending} data-judge-answer={w ? 'yes' : 'no'} className="press h-12 rounded-[16px] text-[15.5px] font-semibold disabled:opacity-50" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
                  {w ? 'Yes, I would' : 'No, I wouldn’t'}
                </button>
              ))}
            </div>
            <p className="text-[13px] mt-2.5 min-h-[18px]" style={{ color: err ? 'var(--down)' : 'var(--ink-3)' }}>
              {err ?? (t.open ? 'It counts once it closes and you’ve judged it.' : 'Judged and closed, it inks a ring on its rail.')}
            </p>
          </motion.div>
        ) : (
          <motion.div key="seen" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mt-4" data-judge-result>
            <div className="text-[13.5px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-2)' }}>
              <span className="w-[9px] h-[9px] rounded-full inline-block" style={{ background: 'var(--ink)' }} />
              {verdict === 'yes' ? 'You said you’d have taken it.' : 'You said you’d have skipped it.'}
            </div>
            <div className="flex items-end justify-between gap-3 mt-2.5 rounded-[14px] px-3.5 py-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
                  {t.open ? 'Still open, so far' : t.how ? HOW[t.how] : 'Closed'} · no money
                </div>
                <div className="wide num text-[26px] leading-none mt-1.5" style={{ color: tone(t.pnl) }}>
                  {signed(t.pnl)}
                </div>
              </div>
              {t.replay && (
                <button type="button" onClick={() => h.setReplay(t.replay)} className="press shrink-0 h-10 px-4 rounded-[12px] text-[14px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-judge-replay>
                  Replay
                </button>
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
              <button type="button" onClick={onNext} className="press mt-3 h-11 px-4 rounded-[14px] text-[14.5px] font-semibold flex items-center gap-2" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-judge-next>
                Next call · {rest} to judge
              </button>
            )}
            {onDone && rest === 0 && (
              <button type="button" onClick={onDone} className="press mt-3 h-11 px-4 rounded-[14px] text-[14.5px] font-semibold flex items-center gap-2" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-judge-done>
                All judged · see the evidence
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
