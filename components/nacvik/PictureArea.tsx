'use client'

import { useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import type { Finding } from '@/lib/agent/learn'
import { useWide } from '@/components/venue/lib'
import { Picture, type Fan, type Handle } from './Picture'
import { Beside } from './PassView'
import { cx, Dot, Ex, Ring, signed } from './bits'
import { useHx } from './state'

const TFS: Tf[] = ['15m', '1h', '4h', '1d']

/**
 * The middle of the desk: the picture both hands draw on. Under it, on a wide screen, the evidence that
 * moves work across: your record beside your agent's, and what your habits cost.
 */
export function PictureArea({ fan, who, onDragStop, onDragTarget, onDragEnd, invite }: { fan: Fan | null; who?: 'you' | 'agent'; onDragStop?: (price: number) => void; onDragTarget?: (price: number) => void; onDragEnd?: (handle: Handle) => void; invite?: boolean }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const [tf, setTf] = useState<Tf>('1h')
  return (
    <div data-area="chart" className="min-w-0">
      <div className="relative" data-picture-box>
        <Picture marketId={v.marketId} tf={tf} live={v.price} read={tf === '1h' ? h.read : null} fan={fan} who={who} onDragStop={onDragStop} onDragTarget={onDragTarget} onDragEnd={onDragEnd} invite={invite} className="!absolute inset-0 lg:!relative lg:inset-auto hx-pic" />
        {/* candle size, tucked into the picture's own corner */}
        <div className="absolute left-0 -top-1 flex gap-0.5 -ml-1.5" role="group" aria-label="Candle size">
          {TFS.map(t => (
            <button key={t} onClick={() => setTf(t)} aria-pressed={tf === t} className="press h-7 px-2 rounded-full text-[12px] font-medium num" style={tf === t ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { color: 'var(--ink-3)' }}>
              {t}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The bottom of the desk on a wide screen: the two records, and your habits in dollars. */
export function Under() {
  const h = useHx()
  const r = h.record
  const has = r && (r.you.trades > 0 || r.agent.trades > 0)
  return (
    <div className="grid grid-cols-2 gap-10 pt-6" style={{ borderTop: '1px solid var(--line)' }} data-under>
      <section>
        <h3 className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          Your trades beside its calls {h.example && <Ex />}
        </h3>
        {has ? (
          <div className="mt-2">
            <Beside r={r} height={118} />
          </div>
        ) : (
          <Empty lines={['Your line starts with your first closed trade.', 'Its line starts with its first call: a trade with no money, on live prices.']} />
        )}
      </section>
      <section>
        <h3 className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          What costs you {h.example && <Ex />}
        </h3>
        <Costs list={h.learned?.mistakes ?? []} need={h.learned ? h.learned.needed : 5} />
      </section>
    </div>
  )
}

function Empty({ lines }: { lines: string[] }) {
  return (
    <div className="mt-3 grid gap-2.5">
      {lines.map((l, i) => (
        <div key={l} className="flex items-center gap-3 text-[14px]" style={{ color: 'var(--ink-2)' }}>
          {i === 0 ? <Dot size={9} /> : <Ring size={11} />}
          {l}
        </div>
      ))}
    </div>
  )
}

/** Each habit's dollar cost as a bar, with one tick for every trade it comes from. */
export function Costs({ list, need = 0, className = '' }: { list: Finding[]; need?: number; className?: string }) {
  if (!list.length)
    return (
      <p className={cx('mt-3 text-[14px] leading-snug', className)} style={{ color: 'var(--ink-2)' }}>
        {need > 0 ? `Nothing priced yet. After ${need} more of your trades, your agent puts a dollar figure on each habit.` : 'No habit has cost you money so far.'}
      </p>
    )
  const max = Math.max(...list.map(m => Math.abs(m.impact)), 0.01)
  return (
    <div className={cx('mt-2.5 grid gap-3', className)} data-costs>
      {list.slice(0, 4).map(m => {
        const n = Math.max(1, m.trades.length)
        return (
          <div key={m.key}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[14.5px] font-medium leading-tight">{m.title}</span>
              <span className="num text-[14.5px] font-semibold whitespace-nowrap" style={{ color: 'var(--down)' }}>
                {signed(m.impact)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="block h-[7px] rounded-full hx-print" style={{ width: `${Math.max(8, (Math.abs(m.impact) / max) * 62)}%`, background: 'var(--down)' }} />
              <span className="flex gap-[3px]" aria-label={`${n} trades`}>
                {Array.from({ length: Math.min(n, 12) }).map((_, i) => (
                  <span key={i} className="block w-[2px] h-[9px] rounded-full" style={{ background: 'var(--ink-3)' }} />
                ))}
              </span>
              <span className="text-[12px] num" style={{ color: 'var(--ink-3)' }}>
                {n} {n === 1 ? 'trade' : 'trades'}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
