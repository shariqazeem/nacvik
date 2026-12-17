'use client'

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { PositionView } from '@/lib/views'
import type { CoachRule } from '@/lib/client/agent'
import { feeRate } from '@/lib/client/real'
import { asDebriefTrade, cents, debriefOf, numbered, offerOf, type Debrief, type DebriefTrade } from '@/lib/course/debrief'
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

function Line({ mark, k, kColor, children, delay = 0, markRef }: { mark: ReactNode; k: string; kColor?: string; children: ReactNode; delay?: number; markRef?: RefObject<HTMLSpanElement | null> }) {
  return (
    <motion.div initial={{ y: -6 }} animate={{ y: 0 }} transition={{ duration: 0.18, ease: 'easeOut', delay }} className="grid grid-cols-[20px_1fr] gap-x-1.5 items-start">
      <span ref={markRef} className="h-[20px] flex items-center justify-center">{mark}</span>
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
function DebriefInner({ d, n, t, example = false, onMade, stagger = false, offer: canOffer = true, className = '', land = false, lead = null }: { d: Debrief; n: number; t: DebriefTrade; example?: boolean; onMade?: (r: CoachRule) => void; land?: boolean; stagger?: boolean; /** False on a lesson with no trade behind it: the third line, without Make it a rule. */ offer?: boolean; className?: string; /** The lesson in full, under its label (Learn shows it). */ lead?: ReactNode }) {
  const h = useHx()
  // The lesson lands: what you learned first; a dot carries it into its eye; then what it learned.
  const reduced = useReducedMotion()
  const flies = land && !reduced && !LANDED.has(t.id)
  const [landed, setLanded] = useState(!flies)
  const youMark = useRef<HTMLSpanElement | null>(null)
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
      {lead}
      <Line mark={<Dot size={9} />} k="You learned" delay={0} markRef={youMark}>
        {d.you}
      </Line>
      {flies && !landed && (
        <LandDot
          from={youMark}
          onLanded={() => {
            LANDED.add(t.id)
            setLanded(true)
          }}
        />
      )}
      {landed ? (
        <>
          <Line mark={<Ring size={10} />} k="I learned" kColor="var(--agent)" delay={flies ? 0.05 : gap}>
            {d.agent}
          </Line>
          <Line mark={<RuleMark size={14} inked={state !== 'new'} fresh={Boolean(made)} />} k={state === 'new' ? 'Next time' : 'Your rule'} delay={flies ? 0.45 : gap * 2}>
            {third}
          </Line>
        </>
      ) : (
        <div className="h-[64px]" aria-hidden />
      )}
      <AnimatePresence initial={false}>
        {offer && landed && (
          <motion.div key="offer" initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.22 }} className="pl-[26px] overflow-hidden">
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

/**
 * Learn's lesson, cut down (17 Dec): the rule this lesson offers, in a box with its mark. Make it a rule and the box
 * takes an ink edge, its mark fills and its switch appears; a rule this trade kept or broke shows its count. Not yet
 * folds it away. The three lines it came from sit behind "Its words" (DebriefWords).
 */
export function RuleOffer({ d, n, t, example = false, offer: canOffer = true, onMade }: { d: Debrief; n: number; t: DebriefTrade; example?: boolean; /** False on a lesson with no trade behind it: the line, without the buttons. */ offer?: boolean; onMade?: (r: CoachRule) => void }) {
  const h = useHx()
  const [made, setMade] = useState<CoachRule | null>(null)
  const [busy, setBusy] = useState(false)
  const [later, setLater] = useState(() => (typeof window === 'undefined' ? false : notYetOf(t.id)))
  const state = made ? 'made' : d.state
  const rule = made ?? d.existing
  const live = rule ? h.rules.find(r => r.key === rule.key) : undefined
  const on = live ? live.active : true
  const fresh = state === 'new'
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
  const c = d.count
  const status: ReactNode =
    state === 'kept' && c ? (
      `Kept here · ${c.kept} of ${c.of}`
    ) : state === 'broken' && c ? (
      <>
        Broken here
        {c.cost != null && (
          <>
            {' · cost '}
            <b className="font-semibold" style={{ color: 'var(--down)' }}>
              {cents(c.cost)}
            </b>
          </>
        )}
        {` · kept ${c.kept} of ${c.of}`}
      </>
    ) : made ? (
      example ? 'A rule · in this example only' : `A rule · from trade ${n}`
    ) : rule?.fromTrade ? (
      `A rule · from trade ${rule.fromTrade}`
    ) : (
      'A rule'
    )
  return (
    <AnimatePresence initial={false}>
      {(!fresh || !later) && (
        <motion.div key="offer" exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
          <div className={cx('k-offer', !fresh && 'on')} data-offer={state}>
            {d.what.kind === 'habit' && <span className="k-lab block mb-2">{d.label}</span>}
            <div className="flex items-start gap-2.5">
              <RuleMark size={17} inked={!fresh} fresh={Boolean(made)} className="mt-[2px]" />
              <div className="min-w-0 flex-1">
                <p className="k-offer-l">{fresh ? offerOf(d.next) : (rule?.text ?? d.rule.text)}</p>
                {!fresh && <p className="k-small mt-0.5">{status}</p>}
              </div>
              {!fresh && rule && (
                <button type="button" role="switch" aria-checked={on} aria-label={`${rule.text} ${on ? 'On' : 'Off'}`} className="k-chip k-hit press shrink-0" style={on ? { boxShadow: 'inset 0 0 0 1px var(--ink)', color: 'var(--ink)', fontWeight: 660 } : {}} onClick={() => h.setRule(rule.key, !on)} data-rule-switch={rule.key}>
                  {on ? 'On' : 'Off'}
                </button>
              )}
            </div>
            {fresh && canOffer && (
              <div className="flex gap-2 mt-3 pl-[27px]">
                <button type="button" data-make-rule onClick={make} disabled={busy} className="k-btn md press">
                  {busy ? 'Writing it' : 'Make it a rule'}
                </button>
                <button
                  type="button"
                  data-not-yet
                  onClick={() => {
                    saveNotYet(t.id)
                    setLater(true)
                  }}
                  className="k-btn md line press"
                >
                  Not yet
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** The three lines behind "Its words": what you learned, what it learned, and next time (or the rule that stands). */
export function DebriefWords({ d }: { d: Debrief }) {
  const third = d.state === 'new' ? d.next.replace(/^Next time,? /, '').replace(/^i’ll/, 'I’ll') : <Cost text={d.stateLine ?? ''} />
  return (
    <div className="grid gap-1.5" data-debrief-words>
      <Line mark={<Dot size={9} />} k="You learned">
        {d.you}
      </Line>
      <Line mark={<Ring size={10} />} k="I learned" kColor="var(--agent)">
        {d.agent}
      </Line>
      <Line mark={<RuleMark size={14} inked={d.state !== 'new'} />} k={d.state === 'new' ? 'Next time' : 'Your rule'}>
        {third}
      </Line>
    </div>
  )
}

/** While the fill is on its way: the shape of the three lines, in ink, so the card never jumps. */
/** The block, kept apart: if it can't be drawn, the card it sits on still works. */
/** Trades whose lesson has landed on this page: the dot flies once per trade. */
const LANDED = new Set<number>()

/**
 * A dot leaves "You learned", arcs across the screen and lands in your agent's eye in the header; the ring
 * gains its dot. About a second. If either end can't be found, the lesson simply lands.
 */
function LandDot({ from, onLanded }: { from: RefObject<HTMLSpanElement | null>; onLanded: () => void }) {
  const [path, setPath] = useState<{ x: number[]; y: number[] } | null>(null)
  const done = useRef(onLanded)
  done.current = onLanded
  useEffect(() => {
    // It flies when you can see where it leaves from: the card is often under the chart on a phone.
    let t: ReturnType<typeof setTimeout> | undefined
    const el = from.current
    const giveUp = setTimeout(() => done.current(), 20_000)
    const fly = () => {
      clearTimeout(giveUp)
      const a = from.current?.getBoundingClientRect()
      const face = document.querySelector('header [data-face]')
      const b = face?.getBoundingClientRect()
      if (!a || !b || !b.width) return done.current()
      const x0 = a.left + a.width / 2
      const y0 = a.top + a.height / 2
      const x1 = b.left + (b.width * 23.8) / 36
      const y1 = b.top + (b.height * 13) / 26
      // A quadratic arc, bowed toward the open side of the screen.
      const cx = Math.min(window.innerWidth - 24, Math.max(x0, x1) + 90)
      const cy = (y0 + y1) / 2
      const x: number[] = []
      const y: number[] = []
      for (let i = 0; i <= 14; i++) {
        const k = i / 14
        x.push((1 - k) * (1 - k) * x0 + 2 * (1 - k) * k * cx + k * k * x1)
        y.push((1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * cy + k * k * y1)
      }
      setPath({ x, y })
    }
    if (!el || typeof IntersectionObserver === 'undefined') {
      t = setTimeout(fly, 650)
      return () => (clearTimeout(t), clearTimeout(giveUp))
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return
        io.disconnect()
        t = setTimeout(fly, 650)
      },
      { threshold: 1, rootMargin: '-60px 0px -80px 0px' },
    )
    io.observe(el)
    return () => (io.disconnect(), clearTimeout(t), clearTimeout(giveUp))
  }, [from])
  if (!path || typeof document === 'undefined') return null
  return createPortal(
    <motion.span
      aria-hidden
      className="fixed left-0 top-0 z-[95] block w-[10px] h-[10px] -ml-[5px] -mt-[5px] rounded-full pointer-events-none"
      style={{ background: 'var(--ink)' }}
      initial={{ x: path.x[0], y: path.y[0], scale: 1 }}
      animate={{ x: path.x, y: path.y, scale: [1, 1.25, 0.55] }}
      transition={{ duration: 1.05, ease: [0.45, 0, 0.25, 1], scale: { duration: 1.05, times: [0, 0.4, 1] } }}
      onAnimationComplete={() => {
        window.dispatchEvent(new CustomEvent('nacvik:landed'))
        done.current()
      }}
    />,
    document.body,
  )
}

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
