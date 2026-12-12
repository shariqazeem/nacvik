'use client'

/**
 * What if: the replay, rebuilt as something you do. Your closed trade on its own candles, your path in ink.
 * Chips each change one move; tap one and your agent runs the trade again with only that move changed, the new
 * path tracing in magenta: "You −$0.43 → This way +$0.24", fees in, same candles, no money. Honest both ways.
 * Its pick shows after you try one. "Make it a rule" writes the move into your rules, from this trade.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { pathOf, type Pt } from '@/lib/course/beats'
import { whatIfsOf, type WhatIf as Move, type WhatIfKey } from '@/lib/course/whatif'
import { FRAME_MS, type Candle } from '@/lib/markets/types'
import type { ReplayTrade } from '@/lib/client/replay'
import { tell } from '@/components/venue/bits'
import { useHx } from './state'
import { Face } from './kit/Face'
import { Ring } from './bits'
import type { Ready } from './Replay'

const signed = (n: number) => `${n < -0.004 ? '−' : n > 0.004 ? '+' : ''}$${Math.abs(n).toFixed(2)}`
const cash = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)
const tone = (n: number) => (n > 0.004 ? 'var(--up)' : n < -0.004 ? 'var(--down)' : 'var(--ink)')
function axis(p: number) {
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 1 })
  if (p >= 10) return p.toFixed(2)
  if (p >= 1) return p.toFixed(3)
  return Number(p.toPrecision(4)).toString()
}

export function WhatIf({ d, onClose }: { d: Ready; onClose: () => void }) {
  const h = useHx()
  const t = d.t
  const w = useMemo(() => whatIfsOf(t, d.candles, d.tf), [t, d.candles, d.tf])
  const mine = useMemo(() => pathOf(t, d.candles, d.tf), [t, d.candles, d.tf])
  const [sel, setSel] = useState<WhatIfKey | null>(null)
  const [tried, setTried] = useState(false)
  const [kept, setKept] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const v = w.list.find(x => x.key === sel) ?? null

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const choose = (k: WhatIfKey) => {
    setSel(k)
    setTried(true)
    setKept(null)
  }
  const canKeep = v?.rule && t.id != null && !t.example && t.who === 'you'
  const keep = async () => {
    if (!v?.rule || t.id == null) return
    setBusy(true)
    const local = { key: v.rule.key, text: `${v.rule.text[0].toUpperCase()}${v.rule.text.slice(1)}.`, why: 'From What if, on this trade.', source: 'lesson' as const, at: Date.now(), active: true }
    const r = await h.makeRule(t.id, local, { key: v.rule.key, value: v.rule.value })
    setBusy(false)
    if (r) {
      setKept(v.key)
      tell(`Kept: ${r.text}`, 'ok')
    }
  }

  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain" style={{ background: 'var(--paper)' }} data-whatif>
      <div className="max-w-[640px] mx-auto px-4 pb-10" style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}>
        <div className="h-14 flex items-center gap-2">
          <button type="button" onClick={onClose} aria-label="Back" className="press -ml-2 w-11 h-11 rounded-full flex items-center justify-center" data-whatif-back>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
              <path d="M12.5 4.5L7 10l5.5 5.5" fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h1 className="text-[20px] font-bold tracking-[-0.01em]">What if…</h1>
          <span className="flex-1" />
          <span className="h-7 px-2.5 rounded-[8px] flex items-center text-[11px] font-bold tracking-[0.08em]" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink-3)' }}>
            NO MONEY
          </span>
        </div>
        <p className="mt-1 text-[12px] font-semibold tracking-[0.08em] uppercase num" style={{ color: 'var(--ink-3)' }}>
          {t.example ? 'Lesson' : t.who === 'you' ? 'Your trade' : 'Its trade'} · {t.side} {t.symbol} · {cash(t.margin)} at {t.leverage}×
        </p>
        <h2 className="mt-1 text-[27px] leading-[1.15] font-bold tracking-[-0.02em] text-balance">
          Change one move. Same candles.
        </h2>

        <Chart t={t} cs={d.candles} f={d.tf} mine={mine.pts} v={v} levels={w.levels.map(l => l.price)} />
        <p className="mt-1.5 text-[11.5px] num" style={{ color: 'var(--ink-3)' }} data-whatif-src>
          {mine.src} · fees in · no money
        </p>

        <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Change one move" data-whatif-chips>
          {w.list.map(x => {
            const on = x.key === sel
            const pick = tried && x.key === w.pick
            return (
              <button
                key={x.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => choose(x.key)}
                className="press h-11 px-4 rounded-full text-[15px] font-semibold flex items-center gap-2"
                style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--line)', color: 'var(--ink)' }}
                data-chip={x.key}
              >
                {pick && <Ring size={10} />}
                {x.chip}
              </button>
            )
          })}
        </div>

        <div className="mt-4 rounded-[20px] p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-whatif-compare>
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[11.5px] font-bold tracking-[0.08em]" style={{ color: 'var(--ink-3)' }}>
                {t.who === 'you' && !t.example ? 'YOU' : 'AS IT WAS'}
              </p>
              <p className="text-[30px] leading-none font-black num tracking-[-0.02em] mt-1.5 whitespace-nowrap" style={{ color: tone(t.pnl) }}>
                {signed(t.pnl)}
              </p>
            </div>
            <svg width="40" height="12" viewBox="0 0 40 12" aria-hidden className="mb-2.5 shrink">
              <path d="M2 6h34M30 1.5L36 6l-6 4.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="text-right">
              <p className="text-[11.5px] font-bold tracking-[0.08em]" style={{ color: 'var(--agent)' }}>
                THIS WAY
              </p>
              <p className="text-[30px] leading-none font-black num tracking-[-0.02em] mt-1.5 whitespace-nowrap" style={{ color: v ? 'var(--ink)' : 'var(--line)' }} data-whatif-result>
                {v ? signed(v.pnl) : '·  ·  ·'}
              </p>
            </div>
          </div>
          <div className="my-3.5 h-px" style={{ background: 'var(--line)' }} />
          <div className="flex gap-3 items-start">
            <Face eye={v ? 'learning' : 'watching'} size={22} blink={!v} />
            <div className="min-w-0">
              <p className="text-[11.5px] font-bold tracking-[0.08em]" style={{ color: 'var(--ink-3)' }}>
                <span style={{ color: 'var(--agent)' }}>YOUR AGENT</span> · {v ? 'COMPARES' : 'WAITS'}
              </p>
              <AnimatePresence mode="wait">
                <motion.p key={v?.key ?? 'none'} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="mt-1 text-[16px] leading-snug" data-whatif-line>
                  {v ? (
                    <>
                      {verdict(t.pnl, v)} {v.line}
                    </>
                  ) : (
                    'Tap a move. I’ll run your trade again with only that changed.'
                  )}
                </motion.p>
              </AnimatePresence>
              {tried && w.pick && v && v.key !== w.pick && (
                <button type="button" onClick={() => choose(w.pick!)} className="press mt-2 text-[13.5px] font-semibold underline underline-offset-[3px]" style={{ color: 'var(--agent)' }} data-whatif-pick>
                  My pick: {w.list.find(x => x.key === w.pick)?.chip}
                </button>
              )}
              {tried && w.pick && v && v.key === w.pick && (
                <p className="mt-2 text-[13.5px]" style={{ color: 'var(--ink-3)' }}>
                  My pick, from what was on the chart at your entry.
                </p>
              )}
            </div>
          </div>
        </div>

        {canKeep && (
          <button
            type="button"
            onClick={keep}
            disabled={busy || kept === v!.key}
            className="press mt-4 w-full min-h-[56px] px-5 rounded-full text-[16px] font-semibold flex items-center justify-center gap-2.5 text-center"
            style={{ boxShadow: 'inset 0 0 0 1.5px var(--agent)', color: 'var(--ink)', opacity: busy ? 0.6 : 1 }}
            data-whatif-rule
          >
            <Ring size={12} />
            {kept === v!.key ? `Kept in your rules: ${v!.rule!.text}` : `Make it a rule: ${v!.rule!.text}`}
          </button>
        )}
      </div>
    </div>
  )
}

/** Better, worse or the same, said first and in the same type either way. */
function verdict(yours: number, v: Move) {
  const diff = Math.round((v.pnl - yours) * 100) / 100
  if (Math.abs(diff) < 0.005) return 'The same result.'
  return diff > 0 ? `Better by $${diff.toFixed(2)}.` : `Worse by $${Math.abs(diff).toFixed(2)}.`
}

/**
 * The trade's candles from a little before your entry to a little after the last exit; your path in ink, its
 * version in magenta, tracing in when you choose it. The agent's head sits on the rail over its exit.
 */
function Chart({ t, cs, f, mine, v, levels }: { t: ReplayTrade; cs: Candle[]; f: keyof typeof FRAME_MS; mine: Pt[]; v: Move | null; levels: number[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = W < 520 ? 300 : 360
  const bar = FRAME_MS[f]
  const open = t.openedAt * 1000
  const idx = (ms: number) => {
    for (let i = 0; i < cs.length; i++) if (cs[i].ts + bar > ms) return i
    return cs.length - 1
  }
  const iIn = idx(open)
  const ends = [t.closedAt * 1000, v?.exit?.ms ?? 0, v?.fill?.ms ?? 0]
  const i0 = Math.max(0, iIn - 26)
  const i1 = Math.min(cs.length - 1, Math.max(...ends.map(idx)) + 8)
  const seen = cs.slice(i0, i1 + 1)
  const padL = 6
  const padR = 62
  const top = 58
  const bot = H - 18
  const step = W > 0 ? (W - padL - padR) / Math.max(1, seen.length) : 0
  const prices = [...seen.flatMap(c => [c.h, c.l]), t.entry, t.exit ?? t.entry, ...(t.stop != null ? [t.stop] : []), ...(v?.mark ? [v.mark.p] : []), ...(v?.exit ? [v.exit.p] : []), ...levels.filter(p => p > 0)]
  let lo = Math.min(...prices)
  let hi = Math.max(...prices)
  const pad = (hi - lo || hi * 0.01) * 0.08
  lo -= pad
  hi += pad
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * (bot - top)
  const xi = (i: number) => padL + (i - i0 + 0.5) * step
  const xm = (ms: number) => padL + ((ms - cs[i0].ts) / bar) * step
  const lastIn = idx(Math.max(t.closedAt * 1000, v?.exit?.ms ?? 0))
  const poly = (pts: Pt[]) => pts.map((p, k) => `${k ? 'L' : 'M'}${xm(p.ms).toFixed(1)} ${y(p.p).toFixed(1)}`).join(' ')
  const yourExit = mine[mine.length - 1]
  // Its head sits over this way's exit (or its fill), over your entry for no trade, over your exit before you choose.
  const head = v?.exit ? { x: xm(v.exit.ms), y: y(v.exit.p) } : v?.fill ? { x: xm(v.fill.ms), y: y(v.fill.p) } : v?.key === 'skip' ? { x: xm(open), y: y(t.entry) } : { x: xm(yourExit.ms), y: y(yourExit.p) }
  const ticks = [0, 1, 2, 3].map(k => lo + ((hi - lo) * (k + 0.5)) / 4)
  return (
    <div ref={box} className="relative mt-3 select-none" style={{ height: H }} data-whatif-chart>
      {W > 0 && (
        <svg width={W} height={H} className="absolute inset-0 overflow-visible" role="img" aria-label="Your trade on its candles, and this way beside it">
          {ticks.map(p => (
            <g key={p}>
              <line x1={0} x2={W - padR + 4} y1={y(p)} y2={y(p)} stroke="var(--line-2)" />
              <text x={W - padR + 10} y={y(p) + 4} fontSize={11} fill="var(--ink-3)" className="num">
                {axis(p)}
              </text>
            </g>
          ))}
          {/* the rail, and its head over this way's exit */}
          <line x1={0} x2={W - padR + 4} y1={12} y2={12} stroke="var(--ink)" />
          <rect x={head.x - 7} y={9} width={14} height={6} rx={2} fill="var(--ink)" />
          <foreignObject x={head.x - 17} y={16} width={34} height={26}>
            <Face eye={v ? 'drawing' : 'watching'} size={24} blink={!v} />
          </foreignObject>
          {v && v.key !== 'skip' && <line x1={head.x} x2={head.x} y1={41} y2={Math.max(41, head.y - 7)} stroke="var(--ink-3)" />}
          {levels.map(p => (
            <g key={p}>
              <line x1={0} x2={W - padR + 4} y1={y(p)} y2={y(p)} stroke="var(--agent)" strokeWidth={1.4} strokeDasharray="5 4" />
              <text x={4} y={y(p) - 6} fontSize={11.5} fontWeight={700} fill="var(--agent)" style={{ paintOrder: 'stroke', stroke: 'var(--paper)', strokeWidth: 4 }}>
                level
              </text>
            </g>
          ))}
          {seen.map((c, k) => {
            const i = i0 + k
            const x = xi(i)
            const up = c.c >= c.o
            const bw = Math.max(1, step * 0.62)
            const after = i > lastIn
            return (
              <g key={c.ts} opacity={after ? 0.28 : 1}>
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke="var(--ink)" strokeWidth={1} />
                <rect x={x - bw / 2} y={y(Math.max(c.o, c.c))} width={bw} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} fill={up ? 'var(--paper)' : 'var(--ink)'} stroke="var(--ink)" strokeWidth={1} />
              </g>
            )
          })}
          {/* your stop, and this way's line */}
          {t.stop != null && <line x1={xm(open)} x2={W - padR + 4} y1={y(t.stop)} y2={y(t.stop)} stroke="var(--down)" strokeWidth={1.2} strokeDasharray="4 4" opacity={0.7} />}
          {v?.mark && (
            <g>
              <line x1={xm(open)} x2={W - padR + 4} y1={y(v.mark.p)} y2={y(v.mark.p)} stroke="var(--agent)" strokeWidth={1.6} strokeDasharray="2 3" />
              <text x={W - padR - 2} y={y(v.mark.p) - 6} textAnchor="end" fontSize={11.5} fontWeight={700} fill="var(--agent)" className="num" style={{ paintOrder: 'stroke', stroke: 'var(--paper)', strokeWidth: 4 }}>
                {v.mark.label}
              </text>
            </g>
          )}
          {/* your path, in ink */}
          <path d={poly(mine)} fill="none" stroke="var(--ink)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={xm(mine[0].ms)} cy={y(mine[0].p)} r={4.5} fill="var(--ink)" stroke="var(--paper)" strokeWidth={1.5} />
          <Tag x={xm(mine[0].ms) - 8} y={y(mine[0].p)} text="In" align="end" color="var(--ink)" />
          <circle cx={xm(yourExit.ms)} cy={y(yourExit.p)} r={4.5} fill={tone(t.pnl)} stroke="var(--paper)" strokeWidth={1.5} />
          <Tag x={xm(yourExit.ms)} y={y(yourExit.p) + 20} text={`You ${signed(t.pnl)}`} align="middle" color={tone(t.pnl)} />
          {/* this way, in magenta, traced in */}
          {v && v.path.length > 1 && (
            <motion.path key={v.key} d={poly(v.path)} fill="none" stroke="var(--agent)" strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: 'easeInOut' }} />
          )}
          {v?.fill && v.key !== 'lev' && <circle cx={xm(v.fill.ms)} cy={y(v.fill.p)} r={4.5} fill="var(--paper)" stroke="var(--agent)" strokeWidth={2.2} />}
          {v?.exit && v.key !== 'lev' && Math.hypot(xm(v.exit.ms) - xm(yourExit.ms), y(v.exit.p) - y(yourExit.p)) > 30 && (
            <motion.g key={`${v.key}-out`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.0, duration: 0.2 }}>
              <circle cx={xm(v.exit.ms)} cy={y(v.exit.p)} r={5} fill="var(--agent)" stroke="var(--paper)" strokeWidth={1.5} />
              <Tag x={xm(v.exit.ms)} y={y(v.exit.p) - 16} text={`Out ${signed(v.pnl)}`} align="middle" color="var(--agent)" />
            </motion.g>
          )}
        </svg>
      )}
    </div>
  )
}

function Tag({ x, y, text, align, color }: { x: number; y: number; text: string; align: 'start' | 'middle' | 'end'; color: string }) {
  const w = text.length * 7 + 16
  const bx = align === 'middle' ? x - w / 2 : align === 'end' ? x - w : x
  return (
    <g>
      <rect x={bx} y={y - 12} width={w} height={22} rx={8} fill="var(--paper)" stroke="var(--line)" />
      <text x={bx + w / 2} y={y + 3.5} textAnchor="middle" fontSize={12.5} fontWeight={700} fill={color} className="num">
        {text}
      </text>
    </g>
  )
}
