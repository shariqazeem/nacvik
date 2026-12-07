'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState, type ReactNode } from 'react'
import { held, px, usd } from '@/lib/client/format'
import { feeRate } from '@/lib/client/real'
import { factsOf, HABIT_TRADES } from '@/lib/client/facts'
import { breakEven } from '@/lib/client/runback'
import type { PositionView } from '@/lib/views'
import { useNow } from '@/components/kit'
import { tell } from '@/components/venue/bits'
import type { Closed, Pos } from '@/components/venue/store'
import { cx, Dot, Ex, HoldButton, Ring, signed, SPRING, tone } from '../bits'
import { useHx } from '../state'

/**
 * The panel under the chart changes job: the open trade (its result live, what closing now leaves after fees,
 * its stop, take profit and liquidation, and Close), then the result once it closes (an estimate with its fees
 * first, replaced by the fill in place: price, fees, funding, and one thing you learned), with what your agent
 * took from that trade.
 */

/** Money to the cent, or to a tenth of a cent while it is under a cent, so a half-cent loss never shows as $0.00. */
export function fine(n: number, sign = true) {
  const a = Math.abs(n)
  if (a < 0.0005) return usd(0) // never "−$0.000"
  if (a < 0.01) return `${sign ? (n > 0 ? '+' : '−') : n < 0 ? '−' : ''}$${a.toFixed(3)}`
  return sign ? signed(n) : usd(n)
}

export function livePnl(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number }, mark: number | null) {
  if (mark == null) return 0
  return ((p.side === 'long' ? 1 : -1) * (p.margin * p.lev * (mark - p.entry))) / p.entry
}

type Marks = { prices?: Record<string, { price?: number | null } | undefined>; price: number | null; marketId: string }
/** The price an open trade is marked at now: the live feed first, so its result ticks with the chart; the last account read only when there is no live price. */
export function markOf(v: Marks, p: Pos): number | null {
  return v.prices?.[p.marketId]?.price ?? (p.marketId === v.marketId ? v.price : null) ?? p.real.mark ?? null
}
/** Its result at that price, before fees. */
export function pnlNow(v: Marks, p: Pos): number {
  const mark = markOf(v, p)
  return mark != null ? livePnl(p, mark) : (p.real.upnl ?? 0)
}

function Cell({ k, children, color }: { k: string; children: ReactNode; color?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] font-medium" style={{ color: 'var(--ink-3)' }}>
        {k}
      </div>
      <div className="num text-[15px] font-semibold mt-0.5 truncate" style={{ color }}>
        {children}
      </div>
    </div>
  )
}

/** An open trade on your account, yours or your agent's. */
export function PositionCard({ p, onClose }: { p: Pos; onClose: () => void }) {
  const { v } = useHx()
  const now = useNow()
  const pnl = pnlNow(v, p)
  const size = p.margin * p.lev
  // Both fees: the opening one is already paid; closing pays the other. Funding so far is in Pacifica's result.
  const fees = size * feeRate(v.real) * 2
  const ifClose = pnl - fees
  const its = p.by === 'agent'
  const worst = p.stop == null ? -p.margin : Math.max(-p.margin, livePnl(p, p.stop) - fees)
  // On a small account the result moves in fractions of a cent: it shows them, and takes its colour from the first one.
  const shade = Math.abs(pnl) < 0.0005 ? 'var(--ink)' : pnl > 0 ? 'var(--up)' : 'var(--down)'
  return (
    <div data-position className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold flex items-center gap-2 min-w-0">
          {its ? <Ring size={11} /> : <Dot size={9} />}
          <span className="truncate">
            {its ? 'Your agent’s trade' : 'Your trade'} <span style={{ color: 'var(--ink-3)', fontWeight: 500 }}>· {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.lev}×</span>
          </span>
          {(v.money.example || p.key.startsWith('ex-')) && <Ex />}
        </span>
        <span className="text-[12.5px] num font-medium shrink-0" style={{ color: 'var(--ink-3)' }}>
          open {p.openedAt ? held(Math.max(0, now - p.openedAt)) : ''}
        </span>
      </div>
      <div className="flex items-baseline gap-3 mt-1">
        <span className="wide num text-[46px] leading-[1.02]" style={{ color: shade }} data-pnl>
          {fine(pnl)}
        </span>
        <span className="num text-[15px] font-semibold" style={{ color: shade }}>
          {p.margin > 0 ? `${pnl >= 0 ? '+' : '−'}${Math.abs((pnl / p.margin) * 100).toFixed(2)}%` : ''}
        </span>
      </div>
      <p className="text-[14px] num mt-1" style={{ color: 'var(--ink-2)' }} data-if-close>
        If you close now, after fees: <b className="font-semibold" style={{ color: tone(ifClose) }}>{fine(ifClose)}</b>
      </p>
      <div className="grid grid-cols-4 gap-2 mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
        <Cell k="Size">{usd(size)}</Cell>
        <Cell k="Entry">{px(p.entry).replace('$', '')}</Cell>
        <Cell k="Stop" color="var(--down)">
          {p.stop != null ? px(p.stop).replace('$', '') : 'none'}
        </Cell>
        <Cell k="Take profit" color={p.target != null ? 'var(--up)' : 'var(--ink-3)'}>
          {p.target != null ? px(p.target).replace('$', '') : 'none'}
        </Cell>
      </div>
      <p className="text-[13.5px] leading-snug num mt-2.5" style={{ color: 'var(--ink-2)' }} data-worst>
        Worst case from here <b className="font-semibold" style={{ color: 'var(--down)' }}>{fine(worst)}</b>
        {p.stop != null ? <>, if the stop at {px(p.stop)} fills.</> : <>: no stop, so only liquidation closes it.</>}
        {p.liq != null && <> Liquidation {px(p.liq)}.</>}
      </p>
      <button data-close onClick={onClose} className="press mt-3 w-full h-[54px] rounded-[18px] text-[16.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
        {its ? 'Close its trade' : 'Close position'}
      </button>
    </div>
  )
}

/** Close, as a sheet: at market, the whole position, about what it leaves before and after fees, then a hold. */
export function CloseSheet({ p, open, onDone, onCancel }: { p: Pos | null; open: boolean; onDone: () => void; onCancel: () => void }) {
  const { v } = useHx()
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onCancel])
  const pnl = p ? pnlNow(v, p) : 0
  const fees = p ? p.margin * p.lev * feeRate(v.real) * 2 : 0
  const close = async () => {
    if (!p) return
    setClosing(true)
    try {
      await v.money.close(p.symbol)
      onDone()
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close the trade.', 'error')
    } finally {
      setClosing(false)
    }
  }
  return (
    <AnimatePresence>
      {open && p && (
        <motion.div key="close" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[70] flex items-end lg:items-center justify-center" style={{ background: 'rgba(11,11,12,.32)' }} onClick={() => !closing && onCancel()}>
          <motion.div initial={{ y: 60 }} animate={{ y: 0 }} exit={{ y: 60 }} transition={SPRING} onClick={e => e.stopPropagation()} role="dialog" aria-modal aria-label="Close the trade" className="w-full lg:w-[420px] rounded-t-[26px] lg:rounded-[24px] p-5 pb-[max(18px,env(safe-area-inset-bottom))]" style={{ background: 'var(--paper)' }} data-close-sheet>
            <h2 className="text-[20px] strong">
              Close {p.side} {p.symbol}
            </h2>
            <p className="text-[15px] leading-snug num mt-2" style={{ color: 'var(--ink-2)' }}>
              At market, the whole position. About <b style={{ color: tone(pnl) }}>{fine(pnl)}</b> before fees, <b style={{ color: tone(pnl - fees) }}>{fine(pnl - fees)}</b> after.
            </p>
            <div className="mt-4">
              <HoldButton data-close-hold onDone={close} busy={closing} ms={900} hint="Hold to close" label={closing ? 'Closing…' : 'Hold to close'} />
            </div>
            <button type="button" onClick={onCancel} disabled={closing} className="press mt-2 w-full h-11 rounded-[14px] text-[15px] font-medium" style={{ color: 'var(--ink-2)' }}>
              Keep it open
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * The result of a trade you just closed. From the first frame it is the price move less both fees, labelled
 * an estimate; when the fill is read it is replaced in place by the fill's own numbers. Under it, one thing
 * you learned, on your numbers, and what your agent took from this trade.
 */
/** `example`: the close shown under ?demo=closed, on real prices with no money; never mixed with your own trades. */
export function ResultCard({ c, lesson, onNext, onReplay, line, example = false }: { c: Closed; lesson: PositionView | null; onNext: () => void; onReplay: (() => void) | null; line: string | null; example?: boolean }) {
  const h = useHx()
  const { v } = h
  const now = useNow()
  const size = (lesson?.size ?? c.margin * c.lev) || c.margin * c.lev
  const feeOpen = lesson?.fee_open ?? size * feeRate(v.real)
  const feeClose = lesson?.fee_close ?? size * feeRate(v.real)
  const fees = feeOpen + feeClose
  const funding = lesson ? -(lesson.funding ?? 0) : 0
  const final = Boolean(lesson && lesson.pnl != null)
  const exit = lesson?.exit ?? null
  // The estimate already counts both fees (the store's close), so the price move is the estimate plus them.
  const move = final ? lesson!.pnl! + fees + (lesson!.funding ?? 0) : c.pnl + fees
  const result = final ? lesson!.pnl! : c.pnl
  const late = !final && now - c.at > 25
  const heldS = lesson ? Math.max(0, (lesson.closed_at ?? lesson.opened_at) - lesson.opened_at) : null
  const how = lesson ? (lesson.reason === 'stop' ? 'Stop filled' : lesson.reason === 'target' ? 'Take profit filled' : lesson.reason === 'liquidated' ? 'Liquidated' : 'Closed by hand') : c.how === 'you' ? 'Closed by hand' : 'Closed'
  const be = breakEven({ side: c.side, symbol: c.symbol, size, fees })
  const yours = example ? [] : (v.me?.you.closed ?? [])
  const all = lesson ? [lesson, ...yours.filter(x => x.id !== lesson.id)] : yours
  const facts = lesson ? factsOf(lesson, all).filter(f => f.key === 'entries' || f.key === 'size' || f.key === 'exits') : []
  const n = all.length
  const learnedLine = `${fine(-fees, false).replace('−', '')} in fees on ${usd(size)} of ${c.symbol}. ${be.line}`
  return (
    <div data-result className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13.5px] font-semibold flex items-center gap-2">
          <Dot size={9} /> {how} <span style={{ color: 'var(--ink-3)', fontWeight: 500 }}>· {c.side} {c.symbol} {c.lev}×{heldS != null ? ` · ${held(heldS)}` : ''}</span>
        </span>
        {example && <Ex />}
      </div>
      <div className="flex items-baseline gap-3 mt-1 flex-wrap">
        <motion.span key={final ? 'f' : 'e'} initial={{ opacity: 0.4, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="wide num text-[46px] leading-[1.02]" style={{ color: tone(result) }} data-result-usd>
          {final ? '' : '≈ '}
          {fine(result)}
        </motion.span>
        <span className="text-[13.5px] font-medium" style={{ color: 'var(--ink-3)' }} data-result-label>
          {final ? (example ? 'after fees · an example, no money' : 'after fees · from the fill') : late ? 'estimate, fees in · the fill is on its way' : 'estimate, fees in'}
        </span>
      </div>
      <div className="mt-2.5 grid gap-1.5 text-[14px] num" data-fee-rows>
        <Row k={`${c.symbol} ${px(lesson?.entry ?? c.entry)} → ${exit != null ? px(exit) : c.exit != null ? `about ${px(c.exit)}` : 'the fill'}`} v={fine(move)} color={tone(move)} />
        <Row k="Fees, open and close" v={fine(-fees)} color="var(--down)" />
        <Row k={`Funding${heldS != null ? `, ${held(heldS)}` : ''}`} v={final ? (Math.abs(funding) < 0.001 ? 'under $0.001' : fine(funding)) : 'with the fill'} color={final && Math.abs(funding) >= 0.001 ? tone(funding) : 'var(--ink-3)'} />
      </div>
      <p className="mt-2.5 text-[14px] leading-snug num" style={{ color: 'var(--ink-2)' }} data-learned>
        <b className="font-semibold" style={{ color: 'var(--ink)' }}>You learned</b> {learnedLine}
      </p>
      <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }} data-took>
        <div className="text-[13.5px] font-semibold flex items-center gap-2">
          <Ring size={11} /> <span style={{ color: 'var(--agent)' }}>What your agent took from this trade</span>
        </div>
        {line && (
          <p className="text-[14px] leading-snug mt-1.5 num" style={{ color: 'var(--ink)' }}>
            {line}
          </p>
        )}
        {facts.length ? (
          <div className="mt-1.5 grid gap-1">
            {facts.map(f => (
              <div key={f.key} className="grid grid-cols-[64px_1fr] gap-2 text-[13.5px] leading-snug num">
                <span style={{ color: 'var(--ink-3)' }}>{f.name}</span>
                <span style={{ color: f.known ? 'var(--ink)' : 'var(--ink-3)' }}>
                  <b className="font-semibold">{f.value}.</b> {f.line}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[13.5px] leading-snug mt-1.5" style={{ color: 'var(--ink-3)' }}>
            It reads the entry, the size and the exit from the fill, the moment it lands.
          </p>
        )}
        <p className="text-[13.5px] leading-snug mt-2" style={{ color: 'var(--ink-2)' }}>
          {example || n >= HABIT_TRADES ? 'Habits come from all your trades together, on its page.' : n <= 1 ? `One trade isn’t a habit. ${HABIT_TRADES - 1} more, then it writes your strategy.` : `${n} trades isn’t a habit yet. ${HABIT_TRADES - n} more, then it writes your strategy.`}
        </p>
      </div>
      <div className={cx('mt-3 grid gap-2', onReplay ? 'grid-cols-[1fr_auto]' : 'grid-cols-1')}>
        <button data-next onClick={onNext} className="press h-[54px] rounded-[18px] text-[16.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          Next trade
        </button>
        {onReplay && (
          <button data-replay onClick={onReplay} className="press h-[54px] px-5 rounded-[18px] text-[16px] font-semibold flex items-center gap-2" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
            <svg width="10" height="11" viewBox="0 0 11 12" aria-hidden>
              <path d="M1 1.2v9.6L10 6z" fill="var(--ink)" />
            </svg>
            Replay
          </button>
        )}
      </div>
    </div>
  )
}

function Row({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="truncate" style={{ color: 'var(--ink-2)' }}>
        {k}
      </span>
      <span className="font-semibold shrink-0" style={{ color }}>
        {v}
      </span>
    </div>
  )
}
