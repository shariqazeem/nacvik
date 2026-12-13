'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useRef, useState } from 'react'
import type { Answer, CoachRule, Meter, Proposal } from '@/lib/client/agent'
import { px, usd } from '@/lib/client/format'
import { useNow } from '@/components/kit'
import { tell } from '@/components/venue/bits'
import { cx, Dot, Ex, HoldButton, Ring, signed, SPRING, Voice } from './bits'
import { useHx } from './state'
import { RuleMark } from './Debrief'
import { sourceWords } from '@/lib/course/rules'
import { PlanChart } from './Judge'

/**
 * The proposal you can coach. Your agent shows the trade it wants, what the stop costs, what the target
 * makes, and a meter for every limit the trade must fit. You answer it: place it, skip it, or correct it.
 * A correction resizes the trade in front of you, the agent answers in its own voice, and the rule it
 * wrote lands first in the Playbook.
 */

const money = (n: number) => usd(n).replace('.00', '')
const meterText = (m: Meter) => (m.unit === 'usd' ? `${money(m.used)} of ${money(m.max)}` : m.unit === 'x' ? `${m.used}× of ${m.max}×` : `${m.used}% of ${m.max}%`)
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`

export type Coaching = { busy: Answer | null; reply: string | null; replyKey: string | null; fresh: string | null; wrote: { key: string; text: string; for: string } | null; act: (p: Proposal, a: Answer) => void }
export const keyOf = (p: Proposal) => `${p.account}:${p.id}`

/** One conversation with your agent about what it asks: who is answering, and what it last said back. */
export function useCoaching(): Coaching {
  const h = useHx()
  const [busy, setBusy] = useState<Answer | null>(null)
  const [said, setSaid] = useState<{ text: string; key: string } | null>(null)
  const gone = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [wrote, setWrote] = useState<{ key: string; text: string; for: string } | null>(null)
  const respond = h.respond
  const act = useCallback(
    (p: Proposal, a: Answer) => {
      if (busy) return
      setBusy(a)
      respond(p, a)
        .then(r => {
          setSaid({ text: r.reply, key: keyOf(p) })
          if (gone.current) clearTimeout(gone.current)
          // Once the question is settled, its last word stays a while, then the band goes back to work.
          if (!r.proposal || a === 'place' || a === 'skip') gone.current = setTimeout(() => setSaid(null), 20000)
          if (r.rule) {
            setFresh(r.rule.key)
            setWrote({ key: r.rule.key, text: r.rule.text, for: keyOf(p) })
            setTimeout(() => setFresh(null), 9000)
          }
        })
        // A refused correction comes back as a plain sentence; the card stays as it was.
        .catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
        .finally(() => setBusy(null))
    },
    [busy, respond],
  )
  return { busy, reply: said?.text ?? null, replyKey: said?.key ?? null, fresh, wrote, act }
}

const CORRECTIONS: { a: Answer; label: string }[] = [
  { a: 'smaller', label: 'Too big' },
  { a: 'wait-trend', label: 'Wait for the trend' },
  { a: 'less-leverage', label: 'Too much leverage' },
]

/** A number that was corrected: the old one struck through, the new one landing beside it. */
function Fixed({ was, now, k }: { was: string | null; now: string; k: string }) {
  return (
    <span className="whitespace-nowrap">
      {was && was !== now && (
        <span className="relative inline-block mr-[0.28em] ml-[0.05em]" style={{ color: 'var(--ink-3)' }}>
          {was}
          <motion.span aria-hidden className="absolute left-[-2px] right-[-2px] top-[52%] h-[3px] rounded-full origin-left" style={{ background: 'var(--ink)' }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.35 }} />
        </span>
      )}
      <motion.span key={`${k}${now}`} className="inline-block num" initial={was && was !== now ? { y: 10, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }} transition={{ ...SPRING, delay: 0.3 }} data-fixed={k}>
        {now}
      </motion.span>
    </span>
  )
}

export function ProposalCard({ p, c, actions = true, className = '' }: { p: Proposal; c: Coaching; actions?: boolean; className?: string }) {
  const h = useHx()
  const now = useNow()
  const left = Math.max(0, p.expiresAt - now)
  const real = p.account === 'real'
  const reply = c.replyKey === keyOf(p) ? c.reply : null
  return (
    <div className={cx('min-w-0', className)} data-proposal={keyOf(p)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] font-medium" style={{ color: 'var(--agent)' }}>
        <span className="flex items-center gap-2 whitespace-nowrap font-semibold">
          <Ring size={12} live /> Your agent asks {h.example && <Ex />}
        </span>
        <span className="num whitespace-nowrap" style={{ color: 'var(--ink-3)' }}>
          {real ? 'real USDC' : 'no money'}
          {left > 0 && left < 3600 ? ` · waits ${mmss(left)}` : ''}
        </span>
      </div>

      <PlanChart marketId={p.marketId} stop={p.stop} target={p.target} />

      <h2 className="sent text-[23px] lg:text-[25px] leading-[1.18] mt-3" style={{ color: 'var(--ink)' }} data-proposal-sentence>
        {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} with{' '}
        <Fixed k="size" was={p.was ? `$${p.was.marginUsd}` : null} now={`$${p.marginUsd}`} />{' '}
        at{' '}
        <Fixed k="lev" was={p.was ? `${p.was.leverage}×` : null} now={`${p.leverage}×`} />.
      </h2>

      <div className="grid grid-cols-2 gap-3 mt-3">
        <div>
          <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
            If the stop fills · {px(p.stop)}
          </div>
          <motion.div key={p.worstUsd.toFixed(2)} initial={{ scale: 1.12 }} animate={{ scale: 1 }} transition={SPRING} className="wide num text-[22px] leading-none mt-1 origin-left" style={{ color: 'var(--down)' }} data-worst>
            {signed(-p.worstUsd)}
          </motion.div>
        </div>
        <div>
          <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
            {p.target != null ? `At the target · ${px(p.target)}` : 'No target'}
          </div>
          <div className="wide num text-[22px] leading-none mt-1" style={{ color: p.bestUsd != null ? 'var(--up)' : 'var(--ink-3)' }}>
            {p.bestUsd != null ? signed(p.bestUsd) : 'you close it'}
          </div>
        </div>
      </div>

      <div className="mt-3 min-h-[46px]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={reply ?? p.why} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} data-reply={reply ? '1' : '0'}>
            <Voice size={18}>{reply ?? p.why}</Voice>
            {!reply && p.rule && (
              <div className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium leading-snug" style={{ color: 'var(--ink)' }} data-proposal-rule>
                <Dot size={7} className="mt-[6px]" />
                <span>{p.rule}</span>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        <div className="text-[12px] mt-1" style={{ color: 'var(--ink-3)' }}>
          {c.wrote && c.wrote.for === keyOf(p) && reply ? (
            <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--ink-2)' }} data-wrote>
              <Dot size={7} /> New rule in the Playbook: {c.wrote.text}
            </span>
          ) : p.by === 'claude' ? (
            'Claude made this call, from your strategy and the market now.'
          ) : (
            'From your strategy’s own rules.'
          )}
        </div>
      </div>

      {/* every limit it must fit */}
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5" data-meters>
        {p.meters.map(m => {
          const k = Math.max(0, Math.min(1, m.used / (m.max || 1)))
          // Past its limit (a size rule under Pacifica's smallest order, or a day that moved since it asked): said as over.
          const over = m.used > m.max + (m.unit === 'x' ? 1e-9 : 0.005)
          const [usedText, maxText] = meterText(m).split(' of ')
          return (
            <div key={m.label} className="min-w-0">
              <div className="text-[12px] font-medium" style={{ color: 'var(--ink-2)' }}>
                {m.label}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="flex-1 h-[6px] rounded-full overflow-hidden" style={{ background: 'var(--agent-line)' }}>
                  <motion.div className="h-full rounded-full" style={{ background: 'var(--ink)' }} initial={false} animate={{ width: `${k * 100}%` }} transition={SPRING} />
                </div>
                <span className="num text-[12px] whitespace-nowrap" style={{ color: k > 0.96 ? 'var(--ink)' : 'var(--ink-3)', fontWeight: k > 0.96 ? 600 : 400 }} data-over={over ? '1' : undefined}>
                  {over ? `${usedText}, over ${maxText}` : k > 0.96 ? `${usedText}, at the limit` : meterText(m)}
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {/* the coach row */}
      <div className="mt-3.5 flex flex-wrap gap-1.5" role="group" aria-label="Correct it">
        {CORRECTIONS.map(x => (
          <button key={x.a} type="button" data-correct={x.a} disabled={c.busy != null} onClick={() => c.act(p, x.a)} className="press h-10 px-3 rounded-full text-[13.5px] font-medium shrink-0 disabled:opacity-50" style={{ background: 'var(--raised)', boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' }}>
            {c.busy === x.a ? 'Telling it…' : x.label}
          </button>
        ))}
      </div>

      {actions && <ProposalActions p={p} c={c} className="mt-3" />}
    </div>
  )
}

/**
 * Say yes, or not this one. Real money only goes on a hold, and the number on the button is the worst case.
 * On a phone the yes stands full width over Not this one; with room they sit side by side, yes on the right.
 */
export function ProposalActions({ p, c, className = '' }: { p: Proposal; c: Coaching; className?: string }) {
  const real = p.account === 'real'
  const worst = usd(p.worstUsd)
  const label = c.busy === 'place' ? 'Placing…' : real ? `Hold to say yes · ${worst}` : `Yes · risk ${worst}`
  return (
    <div className={className}>
      <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-2">
        <div className="sm:order-2">
          {real ? (
            <HoldButton data-answer="place" onDone={() => c.act(p, 'place')} busy={c.busy != null} hint="Keep holding to say yes" label={label} />
          ) : (
            <button type="button" data-answer="place" onClick={() => c.act(p, 'place')} disabled={c.busy != null} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold num flex items-center justify-center gap-2.5 disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} />
              {label}
            </button>
          )}
        </div>
        <button type="button" data-answer="skip" onClick={() => c.act(p, 'skip')} disabled={c.busy != null} className="press sm:order-1 h-12 sm:h-[56px] px-6 rounded-[18px] text-[16px] font-semibold disabled:opacity-50" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
          {c.busy === 'skip' ? '…' : 'Not this one'}
        </button>
      </div>
      {real && (
        <p className="text-[12.5px] mt-2 text-center sm:text-left" style={{ color: 'var(--ink-3)' }}>
          Nothing is placed until you say yes. {worst} is the worst case, fees in.
        </p>
      )}
    </div>
  )
}

/** The Playbook's rules: each with where it came from, and a switch unless it is locked. */
/** A rule's own line, after its source: "From trade 1, today." reads "today." beside "from trade 1". */
export const whyAfterSource = (why: string | null | undefined) => (why ? (/^from\b/i.test(why) ? why.replace(/^from[^,.]*[,.]?\s*/i, '') : why) : '')

export function Rules({ rules, fresh, onSet }: { rules: CoachRule[]; fresh?: string | null; onSet: (key: string, active: boolean) => void }) {
  if (!rules.length)
    return (
      <p className="text-[14.5px] leading-snug mt-2" style={{ color: 'var(--ink-2)' }}>
        No rules yet. Close a trade and tap Make it a rule, and its lesson lands here. After five trades your agent adds the ones your trades priced, and each correction you give adds one.
      </p>
    )
  return (
    <div className="mt-1" data-rules>
      <AnimatePresence initial={false}>
        {rules.map(r => (
          <motion.div key={r.key} layout initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="flex items-start gap-3 py-3 px-2.5 -mx-2.5 rounded-[14px]" style={{ boxShadow: 'inset 0 1px 0 var(--line)', background: fresh === r.key ? 'var(--line-2)' : undefined, opacity: r.active ? 1 : 0.55, transition: 'background .6s ease' }} data-rule={r.key} data-source={r.source}>
            <span className="mt-[3px]">
              <RuleMark size={14} inked={r.active} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[15.5px] font-medium leading-snug" style={{ textDecoration: r.active ? undefined : 'line-through' }}>
                {r.text}
              </span>
              <span className="block text-[13px] leading-snug mt-0.5" style={{ color: 'var(--ink-3)' }}>
                <span className="font-semibold" style={{ color: 'var(--ink-2)' }} data-rule-source>
                  {sourceWords(r)}
                </span>
                {whyAfterSource(r.why) ? ` · ${whyAfterSource(r.why)}` : ''}
              </span>
            </span>
            {r.impact != null && (
              <span className="num text-[14.5px] font-semibold whitespace-nowrap mt-[1px]" style={{ color: r.impact >= 0 ? 'var(--up)' : 'var(--down)' }}>
                {signed(r.impact)}
              </span>
            )}
            <span className="shrink-0 flex flex-col items-end gap-1">
              {r.locked ? (
                <span className="text-[12px] font-medium whitespace-nowrap mt-[3px]" style={{ color: 'var(--ink-3)' }}>
                  always on
                </span>
              ) : (
                <button type="button" role="switch" aria-checked={r.active} aria-label={`${r.text} ${r.active ? 'On' : 'Off'}`} data-rule-switch={r.key} onClick={() => onSet(r.key, !r.active)} className="press shrink-0 h-8 px-3 rounded-full text-[12.5px] font-medium" style={r.active ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--ink-3)', color: 'var(--ink-2)' }}>
                  {r.active ? 'On' : 'Off'}
                </button>
              )}
              {r.kept && r.kept.of > 0 && (
                <span className="text-[11.5px] num font-medium whitespace-nowrap" style={{ color: 'var(--ink-3)' }} data-rule-kept>
                  you kept {r.kept.kept} of {r.kept.of}
                </span>
              )}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
