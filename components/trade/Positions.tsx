'use client'

import Link from 'next/link'
import { useState } from 'react'
import toast from 'react-hot-toast'
import type { PositionView } from '@/lib/views'
import { held, pct, px, usd } from '@/lib/client/format'
import { useTrade, type Me, type Prices } from '@/lib/client/hooks'
import { IconCheck, IconX } from '../icons'
import { Sheet, useNow } from '../kit'
import { cx } from '../ui'

/** Your open trades marked live, your history with the agent's take on each, and your agent's trades. */

const REASON: Record<string, string> = { manual: 'Closed', stop: 'Stop loss', target: 'Take profit', liquidated: 'Liquidated' }

export function Positions({ me, prices, onPick }: { me: Me | undefined; prices: Prices | undefined; onPick: (id: string) => void }) {
  const [tab, setTab] = useState<'open' | 'history' | 'agent'>('open')
  const open = me?.you.open ?? []
  const closed = me?.you.closed ?? []
  const agentAll = [...(me?.agent.open ?? []), ...(me?.agent.closed ?? [])]
  const tabs = [
    ['open', `Open${open.length ? ` · ${open.length}` : ''}`],
    ['history', 'History'],
    ['agent', 'Your agent’s trades'],
  ] as const
  return (
    <section className="rounded-[22px] border border-line">
      <div className="flex gap-1 p-2 border-b border-line overflow-x-auto no-scrollbar">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('h-9 px-3.5 rounded-[10px] text-[13.5px] font-semibold whitespace-nowrap press', tab === k ? 'bg-ink text-white' : 'text-ink-3 hover:text-ink')}>
            {label}
          </button>
        ))}
      </div>
      <div className="p-2 md:p-3">
        {!me ? (
          <Empty>Connect your wallet to start with $1,000 in practice USDC.</Empty>
        ) : tab === 'open' ? (
          open.length ? (
            <div className="grid gap-2">
              {open.map(p => (
                <OpenRow key={p.id} p={p} price={prices?.[p.market_id]?.price ?? p.mark} onPick={onPick} />
              ))}
            </div>
          ) : (
            <Empty>No open trades. Pick a side and size on the right; your agent learns from every trade you close.</Empty>
          )
        ) : tab === 'history' ? (
          closed.length ? (
            <div className="grid gap-2">
              {closed.slice(0, 30).map(p => (
                <ClosedRow key={p.id} p={p} onPick={onPick} />
              ))}
            </div>
          ) : (
            <Empty>Closed trades land here with your agent’s take on each one.</Empty>
          )
        ) : agentAll.length ? (
          <div className="grid gap-2">
            {agentAll.slice(0, 30).map(p => (p.status === 'open' ? <OpenRow key={p.id} p={p} price={prices?.[p.market_id]?.price ?? p.mark} onPick={onPick} agent /> : <ClosedRow key={p.id} p={p} onPick={onPick} agent />))}
          </div>
        ) : (
          <Empty>
            Your agent hasn’t traded yet. It starts once it has learned from your trades.{' '}
            <Link href="/agent" className="font-semibold text-ink underline underline-offset-2">
              See your agent
            </Link>
          </Empty>
        )}
      </div>
    </section>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-6 text-[14px] text-ink-3 leading-snug">{children}</p>
}

function SideTag({ p }: { p: PositionView }) {
  return <span className={cx('text-[11px] font-bold uppercase tracking-[0.06em] px-1.5 py-0.5 rounded-[6px]', p.side === 'long' ? 'bg-up/10 text-up' : 'bg-down/10 text-down')}>{`${p.side} ${p.leverage}x`}</span>
}

function OpenRow({ p, price, onPick, agent = false }: { p: PositionView; price: number | null; onPick: (id: string) => void; agent?: boolean }) {
  const trade = useTrade()
  const [edit, setEdit] = useState(false)
  const gross = price != null ? (p.side === 'long' ? p.qty * (price - p.entry) : p.qty * (p.entry - price)) - p.funding : null
  const toLiq = price != null ? Math.abs(price - p.liq) / price : null
  return (
    <div className="rounded-[16px] bg-paper-2 p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => onPick(p.market_id)} className="font-semibold text-[15px] hover:underline">
          {p.symbol}
        </button>
        <SideTag p={p} />
        <span className="num text-[12px] text-ink-3">{usd(p.size)}</span>
        <span className={cx('num ml-auto font-semibold text-[15px]', gross == null ? '' : gross >= 0 ? 'text-up' : 'text-down')}>
          {gross == null ? '—' : `${usd(gross, { sign: true })} · ${pct(gross / p.margin, { sign: true, dp: 1 })}`}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 text-[12px]">
        <Kv k="Entry" v={px(p.entry)} />
        <Kv k="Now" v={price != null ? px(price) : '—'} />
        <Kv k="Liquidation" v={`${px(p.liq)}${toLiq != null ? ` · ${pct(toLiq, { dp: 1 })}` : ''}`} tone="down" />
        <Kv k="Stop / Target" v={`${p.stop ? px(p.stop) : 'none'} / ${p.target ? px(p.target) : 'none'}`} tone={p.stop ? undefined : 'down'} />
      </div>
      {agent && p.why && <p className="mt-2 text-[12.5px] text-ink-2 leading-snug">Why: {p.why}</p>}
      {!agent && (
        <div className="mt-2.5 flex gap-2">
          <button onClick={() => setEdit(true)} className="h-9 px-3 rounded-[10px] border border-line bg-white text-[13px] font-semibold press">
            Stop and target
          </button>
          <button
            onClick={() =>
              trade.mutate(
                { action: 'close', id: p.id },
                {
                  onSuccess: r => {
                    const pnl = r.position.pnl ?? 0
                    toast.success(`Closed ${p.symbol}: ${usd(pnl, { sign: true })}. Your agent took notes.`)
                  },
                  onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t close it.'),
                },
              )
            }
            disabled={trade.isPending}
            className="h-9 px-3 rounded-[10px] bg-ink text-white text-[13px] font-semibold press disabled:opacity-50 ml-auto"
          >
            {trade.isPending ? 'Closing…' : 'Close'}
          </button>
        </div>
      )}
      {!agent && <StopsSheet open={edit} onClose={() => setEdit(false)} p={p} />}
    </div>
  )
}

function ClosedRow({ p, onPick, agent = false }: { p: PositionView; onPick: (id: string) => void; agent?: boolean }) {
  const now = useNow(60_000)
  const pnl = p.pnl ?? 0
  return (
    <div className="rounded-[16px] border border-line p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => onPick(p.market_id)} className="font-semibold text-[15px] hover:underline">
          {p.symbol}
        </button>
        <SideTag p={p} />
        <span className={cx('text-[12px] font-semibold', p.reason === 'liquidated' ? 'text-down' : 'text-ink-3')}>{REASON[p.reason ?? 'manual']}</span>
        <span className="text-[12px] text-ink-3">· held {held((p.closed_at ?? now) - p.opened_at)}</span>
        <span className={cx('num ml-auto font-semibold text-[15px]', pnl >= 0 ? 'text-up' : 'text-down')}>
          {usd(pnl, { sign: true })} · {pct(pnl / p.margin, { sign: true, dp: 1 })}
        </span>
      </div>
      {agent && p.why && <p className="mt-1.5 text-[12.5px] text-ink-2 leading-snug">Why it entered: {p.why}</p>}
      {p.note && (p.note.good.length > 0 || p.note.bad.length > 0) && (
        <div className="mt-2 grid gap-1">
          {p.note.good.map(g => (
            <p key={g} className="flex gap-1.5 text-[12.5px] text-ink-2 leading-snug">
              <IconCheck size={13} className="text-up shrink-0 mt-[2px]" /> {g}
            </p>
          ))}
          {p.note.bad.map(b => (
            <p key={b} className="flex gap-1.5 text-[12.5px] text-ink-2 leading-snug">
              <IconX size={13} className="text-down shrink-0 mt-[2px]" /> {b}
            </p>
          ))}
        </div>
      )}
      {p.note && <p className="mt-1.5 num text-[11.5px] text-ink-3">{p.note.numbers}</p>}
    </div>
  )
}

function Kv({ k, v, tone }: { k: string; v: string; tone?: 'down' }) {
  return (
    <div className="min-w-0">
      <div className="text-ink-3">{k}</div>
      <div className={cx('num font-semibold truncate', tone === 'down' ? 'text-down' : 'text-ink')}>{v}</div>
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
    <Sheet open={open} onClose={onClose} title={`${p.symbol} stop and target`}>
      <p className="text-[13.5px] text-ink-2 leading-snug">
        Entry {px(p.entry)}, liquidation {px(p.liq)}. A {p.side}’s stop goes {p.side === 'long' ? 'below' : 'above'} the entry and before the liquidation price; its target goes {p.side === 'long' ? 'above' : 'below'}.
      </p>
      <div className="grid grid-cols-2 gap-3 mt-4">
        <label className="grid gap-1.5 text-[12.5px] font-semibold text-ink-2">
          Stop loss price
          <input inputMode="decimal" value={stop} onChange={e => setStop(e.target.value.replace(/[^\d.]/g, ''))} placeholder="none" className="num h-11 rounded-[12px] border border-line px-3 text-[15px] outline-none focus:border-ink" />
        </label>
        <label className="grid gap-1.5 text-[12.5px] font-semibold text-ink-2">
          Take profit price
          <input inputMode="decimal" value={target} onChange={e => setTarget(e.target.value.replace(/[^\d.]/g, ''))} placeholder="none" className="num h-11 rounded-[12px] border border-line px-3 text-[15px] outline-none focus:border-ink" />
        </label>
      </div>
      <button onClick={save} disabled={trade.isPending} className="mt-5 w-full h-12 rounded-[14px] bg-ink text-white font-semibold press disabled:opacity-50">
        {trade.isPending ? 'Saving…' : 'Save'}
      </button>
    </Sheet>
  )
}
