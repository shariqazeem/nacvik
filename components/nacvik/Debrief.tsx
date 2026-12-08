'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useMemo, useState, type ReactNode } from 'react'
import type { PositionView } from '@/lib/views'
import type { CoachRule } from '@/lib/client/agent'
import { feeRate } from '@/lib/client/real'
import { asDebriefTrade, debriefOf, numbered, type Debrief, type DebriefTrade } from '@/lib/course/debrief'
import { sourceWords } from '@/lib/course/rules'
import { cx, Dot, Ring } from './bits'
import { Safe } from './Safe'
import { useHx } from './state'

/**
 * The debrief: every close ends in the same three lines, each one sentence with one dollar figure.
 *
 *   LESSON 3 OF 5 · COST
 *   ●  You learned   the move that decided the trade, in your dollars
 *   ○  I learned     what your agent will copy, or never copy
 *   ◉  Next time     what the machine does at your next ticket: Make it a rule · Not yet
 *
 * Make it a rule writes the lesson into the playbook, "from trade 3", switched on; the dot inks into the ring.
 * A rule already in the playbook comes back here as kept or broken, with its count. The same block sits on
 * the result card, the replay's end card and each mark's sheet.
 */

/** The rule you both keep: your ink dot inside its magenta ring. Hollow until the rule is written. */
export function RuleMark({ size = 14, inked = true, fresh = false, className = '' }: { size?: number; inked?: boolean; fresh?: boolean; className?: string }) {
  const r = size / 2
  const sw = Math.max(1.6, size * 0.13)
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cx('shrink-0', className)}>
      <circle cx={r} cy={r} r={r - sw / 2} fill="none" stroke="var(--agent)" strokeWidth={sw} />
      {inked ? (
        <circle key={fresh ? 'fresh' : 'set'} className={fresh ? 'hx-inkmark' : undefined} cx={r} cy={r} r={size * 0.2} fill="var(--ink)" />
      ) : (
        <circle cx={r} cy={r} r={size * 0.2} fill="none" stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="1.6 1.4" />
      )}
    </svg>
  )
}

/** The debrief of a closed trade of yours, counted from your first, against the playbook. */
export function useDebrief(lesson: PositionView | null, opts: { example?: boolean } = {}): { d: Debrief; n: number; t: DebriefTrade } | null {
  const h = useHx()
  const yours = opts.example ? null : h.v.me?.you.closed
  const rules = h.rules
  const waits = h.waits
  const rate = feeRate(h.v.real)
  return useMemo(() => {
    if (!lesson || lesson.pnl == null) return null
    try {
      const all = [lesson, ...(yours ?? []).filter(x => x.id !== lesson.id)].map(asDebriefTrade)
      const book = numbered(all)
      const me = book.find(x => x.t.id === lesson.id)
      if (!me) return null
      const d = debriefOf(me.t, { n: me.n, earlier: book.filter(x => x.n < me.n).map(x => x.t), all, rules, waits, feeRate: rate })
      return { d, n: me.n, t: me.t }
    } catch {
      // A lesson that can't be worked out is left off; the result card still shows the result.
      return null
    }
  }, [lesson, yours, rules, waits, rate])
}

const NOT_YET = 'nv-notyet'
const notYetOf = (id: number): boolean => {
  try {
    return (JSON.parse(localStorage.getItem(NOT_YET) ?? '[]') as number[]).includes(id)
  } catch {
    return false
  }
}
const saveNotYet = (id: number) => {
  try {
    const ids = (JSON.parse(localStorage.getItem(NOT_YET) ?? '[]') as number[]).filter(x => x !== id)
    localStorage.setItem(NOT_YET, JSON.stringify([id, ...ids].slice(0, 60)))
  } catch {}
}

/** Red on the dollar figure only, because that is money. */
function Cost({ text }: { text: string }) {
  const m = text.match(/^(.*?It cost )(\$[\d.,]+)(\..*)$/)
  if (!m) return <>{text}</>
  return (
    <>
      {m[1]}
      <span className="font-semibold" style={{ color: 'var(--down)' }}>
        {m[2]}
      </span>
      {m[3]}
    </>
  )
}

function Line({ mark, k, kColor, children, delay = 0 }: { mark: ReactNode; k: string; kColor?: string; children: ReactNode; delay?: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, delay }} className="grid grid-cols-[20px_1fr] gap-x-1.5 items-start">
      <span className="h-[20px] flex items-center justify-center">{mark}</span>
      <p className="text-[14.5px] leading-[1.38] num" style={{ color: 'var(--ink-2)' }}>
        <b className="font-semibold" style={{ color: kColor ?? 'var(--ink)' }}>
          {k}
        </b>{' '}
        {children}
      </p>
    </motion.div>
  )
}

/**
 * The block itself. `onMade` runs once the rule is written (the strip says so). `stagger` plays the three lines
 * in one after another, for the replay's end card.
 */
function DebriefInner({ d, n, t, example = false, onMade, stagger = false, offer: canOffer = true, className = '' }: { d: Debrief; n: number; t: DebriefTrade; example?: boolean; onMade?: (r: CoachRule) => void; stagger?: boolean; /** False on a lesson with no trade behind it: the third line, without Make it a rule. */ offer?: boolean; className?: string }) {
  const h = useHx()
  const [made, setMade] = useState<CoachRule | null>(null)
  const [busy, setBusy] = useState(false)
  const [later, setLater] = useState(() => (typeof window === 'undefined' ? false : notYetOf(t.id)))
  const state = made ? 'made' : d.state
  const offer = canOffer && state === 'new' && !later
  const gap = stagger ? 0.35 : 0.06

  const make = async () => {
    if (busy) return
    setBusy(true)
    const local: CoachRule = { key: d.rule.key, text: d.rule.text, why: `From trade ${n}, today.`, source: 'lesson', at: Math.floor(Date.now() / 1000), active: true, value: d.rule.value, fromTrade: n, tradeId: t.id }
    const r = await h.makeRule(t.id, local)
    setBusy(false)
    if (!r) return
    setMade(r)
    onMade?.(r)
  }

  const rule = made ?? d.existing
  const third =
    state === 'made' ? (
      <>
        {(made ?? rule)?.text ?? d.rule.text} <span style={{ color: 'var(--ink-3)' }}>{example ? 'In the example’s playbook, on this screen only.' : `In the playbook, ${sourceWords({ source: 'lesson', fromTrade: (made ?? rule)?.fromTrade ?? n })}.`}</span>
      </>
    ) : state === 'new' ? (
      d.next.replace(/^Next time,? /, '').replace(/^i’ll/, 'I’ll')
    ) : (
      <Cost text={d.stateLine ?? ''} />
    )

  return (
    <div data-debrief data-state={state} className={cx('grid gap-1.5', className)}>
      <div className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }} data-debrief-label>
        {d.label}
      </div>
      <Line mark={<Dot size={9} />} k="You learned" delay={0}>
        {d.you}
      </Line>
      <Line mark={<Ring size={10} />} k="I learned" kColor="var(--agent)" delay={gap}>
        {d.agent}
      </Line>
      <Line mark={<RuleMark size={14} inked={state !== 'new'} fresh={Boolean(made)} />} k={state === 'new' ? 'Next time' : 'Your rule'} delay={gap * 2}>
        {third}
      </Line>
      <AnimatePresence initial={false}>
        {offer && (
          <motion.div key="offer" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22 }} className="pl-[26px] overflow-hidden">
            <div className="flex items-center gap-3 pt-1">
              <button data-make-rule onClick={make} disabled={busy} className="press h-9 pl-2.5 pr-3.5 rounded-full text-[14px] font-semibold flex items-center gap-2 whitespace-nowrap" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', opacity: busy ? 0.6 : 1 }}>
                <RuleMark size={13} inked={false} /> {busy ? 'Writing it' : 'Make it a rule'}
              </button>
              <button
                data-not-yet
                onClick={() => {
                  saveNotYet(t.id)
                  setLater(true)
                }}
                className="press h-9 px-1 text-[14px] font-medium whitespace-nowrap"
                style={{ color: 'var(--ink-3)' }}
              >
                Not yet
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** While the fill is on its way: the shape of the three lines, in ink, so the card never jumps. */
/** The block, kept apart: if it can't be drawn, the card it sits on still works. */
export function DebriefBlock(p: Parameters<typeof DebriefInner>[0]) {
  return (
    <Safe reset={p.t.id}>
      <DebriefInner {...p} />
    </Safe>
  )
}

export function DebriefPending({ late = false }: { late?: boolean }) {
  return (
    <div data-debrief-pending className="grid gap-1.5">
      <div className="cap text-[11.5px] font-semibold" style={{ letterSpacing: '.08em', color: 'var(--ink-3)' }}>
        The lesson
      </div>
      <div className="grid grid-cols-[20px_1fr] gap-x-1.5 items-center">
        <span className="h-[20px] flex items-center justify-center">
          <Dot size={9} />
        </span>
        <p className="text-[14.5px] leading-[1.38]" style={{ color: 'var(--ink-3)' }}>
          {late ? 'The fill is on its way. The lesson is on its numbers.' : 'Reading the fill. The lesson is on its numbers.'}
        </p>
      </div>
      {[0.72, 0.58].map((w, i) => (
        <div key={i} className="grid grid-cols-[20px_1fr] gap-x-1.5 items-center">
          <span className="h-[20px] flex items-center justify-center">{i === 0 ? <Ring size={10} /> : <RuleMark size={14} inked={false} />}</span>
          <span className="hx-skel-q h-[10px] rounded-full" style={{ width: `${w * 100}%`, background: 'var(--line)' }} />
        </div>
      ))}
    </div>
  )
}
