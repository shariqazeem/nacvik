'use client'

import { useEffect, useState } from 'react'
import type { Market } from '@/lib/markets/types'
import { compact, pct, px } from '@/lib/client/format'
import { useMarkets, useSearch } from '@/lib/client/hooks'
import { IconSearch } from '../icons'
import { Sheet, TokenIcon } from '../kit'
import { cx } from '../ui'

/** Pacifica's categories, in plain words. */
const GROUPS: { key: Market['category'] | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'meme', label: 'Memecoins' },
  { key: 'stock', label: 'Stocks' },
  { key: 'commodity', label: 'Gold & oil' },
  { key: 'index', label: 'Indices' },
  { key: 'fx', label: 'FX' },
]

/** Pick what to trade: Pacifica's perps (your agent can take these live), what's trending on Solana, or any token. */
export function MarketPicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [tab, setTab] = useState<'perps' | 'trending'>('perps')
  const [group, setGroup] = useState<(typeof GROUPS)[number]['key']>('all')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300)
    return () => clearTimeout(t)
  }, [q])
  const lists = useMarkets()
  const search = useSearch(debounced)
  const pick = (id: string) => {
    onPick(id)
    onClose()
    setQ('')
  }
  const perps = (lists.data?.perps ?? []).filter(m => group === 'all' || m.category === group)
  const rows = debounced.trim() ? (search.data ?? []) : tab === 'perps' ? perps : (lists.data?.trending ?? [])
  const loading = debounced.trim() ? search.isLoading : lists.isLoading
  return (
    <Sheet open={open} onClose={onClose} title="Pick a market" wide>
      <div className="flex items-center gap-2 rounded-[14px] border border-line px-3.5 h-12 focus-within:border-ink">
        <IconSearch size={16} className="text-ink-3" />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search any Solana token, or paste a mint" className="w-full outline-none text-[15px] bg-transparent" />
      </div>
      {!debounced.trim() && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-1 p-1 rounded-[12px] bg-paper-2">
            {(
              [
                ['perps', 'Perps on Pacifica'],
                ['trending', 'Trending on Solana'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={cx('h-9 rounded-[10px] text-[13.5px] font-semibold press', tab === k ? 'bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-ink-3')}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'perps' && (
            <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar">
              {GROUPS.map(g => (
                <button key={g.key} onClick={() => setGroup(g.key)} className={cx('h-8 px-3 rounded-full text-[12.5px] font-semibold border whitespace-nowrap press', group === g.key ? 'bg-ink text-white border-ink' : 'border-line text-ink-2')}>
                  {g.label}
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 text-[12px] text-ink-3 leading-snug">
            {tab === 'perps' ? 'Perps on Pacifica, a perps exchange on Solana: practise them here, and your agent can trade them live.' : 'Any Solana token with enough liquidity can be practised as a perp, at real-time prices from Jupiter.'}
          </p>
        </>
      )}
      <div className="mt-2 grid max-h-[52vh] overflow-y-auto -mx-1 px-1">
        {loading && <p className="py-6 text-center text-[13.5px] text-ink-3">Looking…</p>}
        {!loading && !rows.length && <p className="py-6 text-center text-[13.5px] text-ink-3">{debounced.trim() ? 'Nothing deep enough to practise with that name.' : 'No markets right now.'}</p>}
        {rows.map(m => (
          <button key={m.id} onClick={() => pick(m.id)} className="flex items-center gap-3 py-2.5 px-2 rounded-[12px] hover:bg-paper-2 text-left press">
            <TokenIcon src={m.icon} symbol={m.symbol} size={32} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[14.5px] truncate">{m.symbol}</span>
                <span className={cx('text-[10.5px] font-bold uppercase tracking-[0.05em] px-1.5 py-0.5 rounded-[5px]', m.kind === 'perp' ? 'bg-ink text-white' : 'bg-paper-2 text-ink-3')}>{m.kind === 'perp' ? `up to ${m.maxLeverage}× · can go live` : `up to ${m.maxLeverage}× · practice`}</span>
              </div>
              <div className="text-[12px] text-ink-3 truncate">{m.kind === 'perp' ? m.name : `${m.name} · liquidity ${compact(m.liquidity)}`}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="num text-[13.5px] font-semibold">{m.price != null ? px(m.price) : ''}</div>
              {m.change24h != null && <div className={cx('num text-[12px]', m.change24h >= 0 ? 'text-up' : 'text-down')}>{pct(m.change24h, { sign: true, dp: 2 })}</div>}
            </div>
          </button>
        ))}
      </div>
    </Sheet>
  )
}
