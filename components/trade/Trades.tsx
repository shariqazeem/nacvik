'use client'

import { useState } from 'react'
import toast from 'react-hot-toast'
import type { PositionView } from '@/lib/views'
import { held, pct, px, usd } from '@/lib/client/format'
import { useTrade, type Me, type Prices } from '@/lib/client/hooks'
import Link from 'next/link'
import { MIN_TRADES } from '@/lib/agent/learn'
import { AgentRing, LearningRing } from '../agent/AgentMarks'
import { Sheet, useNow } from '../kit'
import { cx } from '../ui'

/**
 * Your trades in plain sentences: what's open (with the money it's making or losing right now), what
 * your agent has open beside you, and your last few closed trades with your agent's one-line take.
 * Everything else is one tap away.
 */

const REASON: Record<string, string> = { manual: 'you closed it', stop: 'its stop loss closed it', target: 'its take profit closed it', liquidated: 'liquidated' }

export function livePnl(p: PositionView, price: number | null | undefined): number | null {
  if (price == null) return null
  return (p.side === 'long' ? p.qty * (price - p.entry) : p.qty * (p.entry - price)) - p.funding
}

export function Trades({ me, prices, onPick }: { me: Me | undefined; prices: Prices | undefined; onPick: (id: string) => void }) {
  const [all, setAll] = useState(false)
  if (!me) return null
  const open = me.you.open
  const agentOpen = me.agent.open
  const closed = me.you.closed
  if (!open.length && !agentOpen.length && !closed.length) return null
  const learning = me.agent.status === 'learning' || !me.agent.learned?.strategy
  const done = Math.min(MIN_TRADES, me.agent.learned?.trades ?? closed.length)
  return (
    <section className="grid gap-6">
      {learning && (
        <Link href="/agent" className="flex items-center gap-4 rounded-[20px] bg-paper-2 px-4 py-3.5 press">
          <LearningRing done={done} size={40} />
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-[15px]">Your agent is learning you</div>
            <div className="text-[13.5px] text-ink-2 leading-snug">
              {done} of {MIN_TRADES} closed trades. {done < MIN_TRADES ? 'It learns from each trade you close, wins and losses.' : 'It’s writing your strategy.'}
            </div>
          </div>
          <span className="text-ink-3 text-[18px]">→</span>
        </Link>
      )}
      {open.length > 0 && (
        <div className="grid gap-2.5">
          <h3 className="text-[13px] font-semibold text-ink-3">Open now</h3>
          {open.map(p => (
            <OpenTrade key={p.id} p={p} price={prices?.[p.market_id]?.price ?? p.mark} onPick={onPick} />
          ))}
        </div>
      )}
      {agentOpen.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-[13px] font-semibold text-ink-3">Your agent has open</h3>
          {agentOpen.map(p => {
            const pnl = livePnl(p, prices?.[p.market_id]?.price ?? p.mark)
            return (
              <div key={p.id} className="flex gap-3 items-start">
                <AgentRing size={16} className="mt-[3px]" />
                <p className="text-[15px] leading-snug">
                  <button onClick={() => onPick(p.market_id)} className="font-semibold hover:underline">
                    {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
                  </button>{' '}
                  from {px(p.entry)}
                  {pnl != null && <span className={cx('num font-semibold', pnl >= 0 ? 'text-up' : 'text-down')}>, {pnl >= 0 ? 'up' : 'down'} {usd(Math.abs(pnl))}</span>}.{' '}
                  {p.why && <span className="text-ink-2">“{plain(p.why)}”</span>}
                </p>
              </div>
            )
          })}
        </div>
      )}
      {closed.length > 0 && (
        <div className="grid gap-2.5">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[13px] font-semibold text-ink-3">Your last trades</h3>
            {closed.length > 3 && (
              <button onClick={() => setAll(true)} className="text-[13px] font-semibold text-ink-2 hover:text-ink">
                All {closed.length} →
              </button>
            )}
          </div>
          {closed.slice(0, 3).map(p => (
            <ClosedTrade key={p.id} p={p} onPick={onPick} />
          ))}
        </div>
      )}
      <Sheet open={all} onClose={() => setAll(false)} title="Your trades" wide>
        <div className="grid gap-2.5">
          {closed.map(p => (
            <ClosedTrade key={p.id} p={p} onPick={id => (setAll(false), onPick(id))} />
          ))}
        </div>
      </Sheet>
    </section>
  )
}

/** "Support" and "resistance" become what they mean. */
export function plain(s: string): string {
  return s.replace(/dipped to support at (\$[\d.,]+)/g, 'dipped to $1, a level it bounced off before,').replace(/pushed into resistance at (\$[\d.,]+)/g, 'pushed into $1, a level it turned down from before,')
}

function OpenTrade({ p, price, onPick }: { p: PositionView; price: number | null; onPick: (id: string) => void }) {
  const trade = useTrade()
  const [edit, setEdit] = useState(false)
  const pnl = livePnl(p, price)
  const toLiq = price != null ? Math.abs(price - p.liq) / price : null
  return (
    <div className="rounded-[20px] border border-line p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <button onClick={() => onPick(p.market_id)} className="font-heading font-extrabold text-[18px] tight hover:underline text-left">
            {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}× · {usd(p.margin).replace('.00', '')}
          </button>
          <div className="text-[13px] text-ink-3 mt-0.5 num">
            from {px(p.entry)} · {p.stop ? `stop loss ${px(p.stop)}` : <span className="text-down">no stop loss</span>}
            {p.target ? ` · take profit ${px(p.target)}` : ''}
          </div>
        </div>
        <div className={cx('num text-[22px] font-extrabold tracking-[-0.01em] text-right', pnl == null ? 'text-ink-3' : pnl >= 0 ? 'text-up' : 'text-down')}>
          {pnl == null ? '…' : usd(pnl, { sign: true })}
          {pnl != null && <div className="text-[12px] font-semibold">{pct(pnl / p.margin, { sign: true, dp: 1 })}</div>}
        </div>
      </div>
      {toLiq != null && <p className="text-[13px] text-ink-2 mt-2">Liquidated at {px(p.liq)}, {pct(toLiq, { dp: 1 })} away.</p>}
      <div className="mt-3 flex gap-2">
        <button onClick={() => setEdit(true)} className="h-10 px-3.5 rounded-[12px] border border-line text-[14px] font-semibold press hover:border-ink">
          Stop loss and take profit
        </button>
        <button
          onClick={() =>
            trade.mutate(
              { action: 'close', id: p.id },
              {
                onSuccess: r => toast.success(`Closed ${p.symbol}: ${usd(r.position.pnl ?? 0, { sign: true })}. Your agent read this trade.`),
                onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t close it.'),
              },
            )
          }
          disabled={trade.isPending}
          className="h-10 px-4 rounded-[12px] bg-ink text-white text-[14px] font-semibold press disabled:opacity-50 ml-auto"
        >
          {trade.isPending ? 'Closing…' : 'Close'}
        </button>
      </div>
      <StopsSheet open={edit} onClose={() => setEdit(false)} p={p} />
    </div>
  )
}

function ClosedTrade({ p, onPick }: { p: PositionView; onPick: (id: string) => void }) {
  const now = useNow(60_000)
  const pnl = p.pnl ?? 0
  const note = p.note
  const line = note ? (note.bad[0] ?? note.good[0] ?? null) : null
  return (
    <div className="rounded-[18px] bg-paper-2 px-4 py-3">
      <div className="flex items-baseline gap-3">
        <button onClick={() => onPick(p.market_id)} className="font-semibold text-[15px] hover:underline text-left min-w-0 truncate">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×{' '}
          <span className="font-normal text-ink-3">
            · {REASON[p.reason ?? 'manual']} · {held((p.closed_at ?? now) - p.opened_at)}
          </span>
        </button>
        <span className={cx('num ml-auto font-bold text-[15px] shrink-0', pnl >= 0 ? 'text-up' : 'text-down')}>{usd(pnl, { sign: true })}</span>
      </div>
      {line && (
        <p className="mt-1.5 flex gap-2 text-[13.5px] text-ink-2 leading-snug">
          <AgentRing size={12} className="mt-[4px]" />
          {line}
        </p>
      )}
    </div>
  )
}

function StopsSheet({ open, onClose, p }: { open: boolean; onClose: () => void; p: PositionView }) {
  const trade = useTrade()
  const [stop, setStop] = useState(p.stop ? String(Number(p.stop.toPrecision(6))) : '')
  const [target, setTarget] = useState(p.target ? String(Number(p.target.toPrecision(6))) : '')
  const save = () =>
    trade.mutate(
      { action: 'stops', id: p.id, stop: stop ? Number(stop) : null, target: target ? Number(target) : null },
      {
        onSuccess: () => {
          toast.success('Saved.')
          onClose()
        },
        onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t save.'),
      },
    )
  return (
    <Sheet open={open} onClose={onClose} title={`${p.symbol}: stop loss and take profit`}>
      <p className="text-[14px] text-ink-2 leading-snug">
        You’re {p.side} from {px(p.entry)}, liquidated at {px(p.liq)}. A stop loss goes {p.side === 'long' ? 'below' : 'above'} your entry and before liquidation; a take profit goes {p.side === 'long' ? 'above' : 'below'} it.
      </p>
      <div className="grid grid-cols-2 gap-3 mt-4">
        <label className="grid gap-1.5 text-[13px] font-semibold text-ink-2">
          Stop loss price
          <input inputMode="decimal" value={stop} onChange={e => setStop(e.target.value.replace(/[^\d.]/g, ''))} placeholder="none" className="num h-12 rounded-[12px] border border-line px-3 text-[16px] outline-none focus:border-ink" />
        </label>
        <label className="grid gap-1.5 text-[13px] font-semibold text-ink-2">
          Take profit price
          <input inputMode="decimal" value={target} onChange={e => setTarget(e.target.value.replace(/[^\d.]/g, ''))} placeholder="none" className="num h-12 rounded-[12px] border border-line px-3 text-[16px] outline-none focus:border-ink" />
        </label>
      </div>
      <button onClick={save} disabled={trade.isPending} className="mt-5 w-full h-12 rounded-[14px] bg-ink text-white font-semibold press disabled:opacity-50">
        {trade.isPending ? 'Saving…' : 'Save'}
      </button>
    </Sheet>
  )
}
