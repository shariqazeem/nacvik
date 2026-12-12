'use client'

/**
 * How it moves: a year of a market's daily closes (CoinGecko's, across venues) as a normal day, a rough day
 * (1 in 20) and the worst day, laid next to your leverage in dollars and against where that leverage
 * liquidates you. One line on every ticket; the whole ruler when you open it (and when leverage is the word
 * in focus). Data by CoinGecko API, wherever it shows.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { pct, usd } from '@/lib/client/format'
import { dollarsAt, worstFor, wouldLiquidate, type Moves } from '@/lib/markets/moves'
import { cx, Ring } from '../bits'

type Res = { symbol: string; none?: true; error?: true } & Partial<Moves>

export function useMoves(sym: string) {
  return useQuery({
    queryKey: ['moves', sym],
    queryFn: async () => {
      const r = await fetch(`/api/moves?symbol=${encodeURIComponent(sym)}`, { signal: AbortSignal.timeout(15_000) })
      if (!r.ok) throw new Error('No moves')
      return (await r.json()) as Res
    },
    staleTime: 3_600_000,
    gcTime: 6 * 3_600_000,
    retry: 1,
    enabled: !!sym,
  })
}

const has = (m: Res | undefined): m is Res & Moves => !!m && !m.none && !m.error && m.normal != null && m.rough != null && m.worstDown != null && m.worstUp != null && m.days != null

const signed = (f: number) => `${f < 0 ? '−' : '+'}${pct(Math.abs(f), { dp: 1 })}`
/** Whole dollars without cents, as the ticket's sentence says them. */
const cash = (x: number) => (Math.abs(x - Math.round(x)) < 1e-9 ? '$' + Math.round(x).toLocaleString('en-US') : usd(x))

export function HowItMoves({
  sym,
  lev,
  margin,
  side,
  liqDist,
  focus = false,
  compact = false,
}: {
  sym: string
  lev: number
  margin: number
  side: 'long' | 'short'
  liqDist: number | null
  focus?: boolean
  /** On a phone's sheet: one line until you open it, so the chart above keeps its room. */
  compact?: boolean
}) {
  const q = useMoves(sym)
  const [open, setOpen] = useState(false)
  const m = q.data
  if (!m || m.error) return <div className={compact ? 'min-h-[34px] mt-2.5' : 'min-h-[58px] mt-3'} aria-hidden />
  if (!has(m))
    return (
      <p className={cx(compact ? 'mt-2.5 text-[12.5px]' : 'mt-3 text-[13px]', 'leading-snug')} style={{ color: 'var(--ink-3)' }} data-moves="none">
        CoinGecko has no daily history for {sym}, so there’s no normal day to show here.
      </p>
    )
  const shown = open || focus
  const worst = worstFor(m, side)
  const year = m.days >= 300 ? 'this year' : `in ${m.days} days`
  if (compact && !shown)
    return (
      <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="press mt-2.5 w-full flex items-center gap-2.5 text-left" data-moves data-moves-toggle>
        <Ring size={11} />
        <span className="flex-1 min-w-0 num">
          <span className="block text-[13.5px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            Normal {sym} day <B>±{pct(m.normal, { dp: 1 })}</B> · about <B>±{usd(dollarsAt(m.normal, margin, lev))}</B> at {lev}×
          </span>
          <span className="block text-[11px]" style={{ color: 'var(--ink-3)' }}>
            How it moves · Data by CoinGecko API
          </span>
        </span>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="shrink-0">
          <path d="M4 6l4 4 4-4" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    )
  return (
    <div className="mt-3 rounded-[16px] px-3.5 py-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-moves>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={shown} className="press w-full flex items-start gap-3 text-left" data-moves-toggle>
        <span className="mt-[3px]">
          <Ring size={13} />
        </span>
        <span className="flex-1 min-w-0 text-[14px] leading-snug num" style={{ color: 'var(--ink-2)' }}>
          A normal {sym} day moves <B>{pct(m.normal, { dp: 1 })}</B>. At {lev}×, that’s about <B>{usd(dollarsAt(m.normal, margin, lev))}</B> of your {cash(margin)}, up or down.
        </span>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="mt-[2px] shrink-0 transition-transform duration-200" style={{ transform: shown ? 'rotate(180deg)' : undefined }}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {shown && (
          <motion.div key="ruler" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            <Ruler m={m} worst={worst} liqDist={liqDist} lev={lev} side={side} />
            <dl className="mt-3 grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1.5 text-[13.5px] num" data-moves-rows>
              <Row k="Normal day" move={`±${pct(m.normal, { dp: 1 })}`} usd={`±${usd(dollarsAt(m.normal, margin, lev))}`} />
              <Row k="Rough day, 1 in 20" move={`±${pct(m.rough, { dp: 1 })}`} usd={`±${usd(dollarsAt(m.rough, margin, lev))}`} />
              <Row
                k={`Worst day ${year}`}
                move={signed(worst)}
                usd={liqDist != null && wouldLiquidate(worst, liqDist) ? 'all of it' : `−${usd(dollarsAt(worst, margin, lev))}`}
                tone="var(--down)"
              />
              {liqDist != null && <Row k={`Liquidation at ${lev}×`} move={signed(side === 'long' ? -liqDist : liqDist)} usd={'all ' + cash(margin)} tone="var(--down)" />}
            </dl>
            {liqDist != null && (
              <p className="mt-2.5 text-[13.5px] leading-snug" style={{ color: wouldLiquidate(m.rough, liqDist) ? 'var(--down)' : 'var(--ink-2)' }} data-moves-verdict>
                {wouldLiquidate(m.rough, liqDist)
                  ? `1 day in 20 moves far enough to liquidate you at ${lev}×. Your stop is set to close it before that.`
                  : wouldLiquidate(worst, liqDist)
                    ? `Its worst day ${year} would have liquidated ${lev}×. Your stop is set to close it before that.`
                    : `Even its worst day ${year} stops short of where ${lev}× liquidates.`}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      <p className="mt-2 text-[11.5px] num" style={{ color: 'var(--ink-3)' }} data-moves-source>
        How far it {side === 'long' ? 'fell' : 'rose'} in a day, over {m.days} days · Data by CoinGecko API
      </p>
    </div>
  )
}

function B({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-semibold" style={{ color: 'var(--ink)' }}>
      {children}
    </span>
  )
}

function Row({ k, move, usd: d, tone }: { k: string; move: string; usd: string; tone?: string }) {
  return (
    <>
      <dt style={{ color: 'var(--ink-2)' }}>{k}</dt>
      <dd className="text-right font-semibold" style={{ color: tone ?? 'var(--ink)' }}>
        {move}
      </dd>
      <dd className="text-right font-semibold" style={{ color: tone ?? 'var(--ink)' }}>
        {d}
      </dd>
    </>
  )
}

/**
 * One ruler from no move to past where your leverage liquidates: a normal day, a rough day and the worst day
 * as ticks, liquidation as a dotted red line. Labels that would touch move down a row.
 */
function Ruler({ m, worst, liqDist, lev, side }: { m: Moves; worst: number; liqDist: number | null; lev: number; side: 'long' | 'short' }) {
  const max = Math.max(Math.abs(worst), m.rough, liqDist ?? 0) * 1.08
  const at = (f: number) => (Math.abs(f) / max) * 100
  const marks = [
    { k: 'normal', x: at(m.normal), label: 'Normal', tone: 'var(--ink)' },
    { k: 'rough', x: at(m.rough), label: 'Rough', tone: 'var(--ink-2)' },
    { k: 'worst', x: at(worst), label: 'Worst', tone: 'var(--down)' },
  ].sort((a, b) => a.x - b.x)
  let row = 0
  const laid = marks.map((mk, i) => {
    row = i > 0 && mk.x - marks[i - 1].x < 24 ? row + 1 : 0
    return { ...mk, row }
  })
  const rows = Math.max(...laid.map(l => l.row)) + 1
  return (
    <div className="relative mt-3.5" style={{ height: 30 + rows * 15 }} data-moves-ruler aria-hidden>
      <div className="absolute left-0 right-0 top-[14px] h-[2px] rounded-full" style={{ background: 'var(--line)' }} />
      {liqDist != null && (
        <>
          <div className="absolute top-[4px] h-[22px] w-0" style={{ left: `${at(liqDist)}%`, borderLeft: '1.6px dotted var(--down)' }} />
          <span className="absolute top-0 text-[11px] font-bold num whitespace-nowrap" style={{ right: `${100 - at(liqDist)}%`, paddingRight: 5, color: 'var(--down)' }}>
            {lev}× liquidates
          </span>
        </>
      )}
      {laid.map(mk => (
        <span key={mk.k}>
          <span className="absolute top-[9px] w-[2px] h-[12px] rounded-full" style={{ left: `calc(${mk.x}% - 1px)`, background: mk.tone }} />
          <span
            className="absolute text-[11px] font-semibold num whitespace-nowrap"
            style={{ top: 25 + mk.row * 15, left: `${mk.x}%`, transform: mk.x > 85 ? 'translateX(-100%)' : mk.x < 8 ? undefined : 'translateX(-50%)', color: mk.tone }}
          >
            {mk.label}
          </span>
        </span>
      ))}
    </div>
  )
}
