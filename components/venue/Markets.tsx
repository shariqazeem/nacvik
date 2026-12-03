'use client'

import { useEffect, useMemo, useState } from 'react'
import type { Market } from '@/lib/markets/types'
import { compact, px } from '@/lib/client/format'
import { usePrices, useSearch } from '@/lib/client/hooks'
import { TokenIcon } from '@/components/kit'
import { IconSearch } from '@/components/icons'
import { cx } from '@/components/ui'
import { Change } from './bits'
import { fundingText } from './lib'
import { AgentRing } from '@/components/agent/AgentMarks'
import { useVenue } from './store'

/** Pacifica's categories in plain words, plus any Solana token for practice. */
const GROUPS: { key: Market['category'] | 'all' | 'tokens'; label: string }[] = [
  { key: 'all', label: 'All perps' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'meme', label: 'Memes' },
  { key: 'stock', label: 'Stocks' },
  { key: 'commodity', label: 'Gold & oil' },
  { key: 'index', label: 'Indices' },
  { key: 'fx', label: 'FX' },
  { key: 'tokens', label: 'Solana tokens' },
]
type Sort = 'volume' | 'movers' | 'funding'

export function MarketsScreen() {
  const v = useVenue()
  const [group, setGroup] = useState<(typeof GROUPS)[number]['key']>('all')
  const [sort, setSort] = useState<Sort>('volume')
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 280)
    return () => clearTimeout(t)
  }, [q])
  const search = useSearch(debounced)
  const base = group === 'tokens' ? v.trending : v.perps.filter(m => group === 'all' || m.category === group)
  const rows = useMemo(() => {
    const list = debounced.trim() ? (search.data ?? []) : [...base]
    if (debounced.trim()) return list
    return list.sort((a, b) => (sort === 'volume' ? (b.volume24h ?? 0) - (a.volume24h ?? 0) : sort === 'movers' ? Math.abs(b.change24h ?? 0) - Math.abs(a.change24h ?? 0) : Math.abs(b.funding ?? 0) - Math.abs(a.funding ?? 0)))
  }, [base, sort, debounced, search.data])
  const visible = rows.slice(0, 60)
  const live = usePrices(visible.slice(0, 40).map(m => m.id))
  const vol = v.perps.reduce((s, m) => s + (m.volume24h ?? 0), 0)

  const pick = (id: string) => v.pick(id)
  const traded = useMemo(() => new Set([...(v.me?.you.open ?? []), ...(v.me?.you.closed ?? [])].map(p => p.market_id)), [v.me])

  return (
    <div className="px-4 pt-3 lg:px-0 lg:pt-4 max-w-[1120px] mx-auto">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <div>
          <h1 className="wide leading-[1] text-[30px] lg:text-[44px]">Markets</h1>
          <p className="text-[14px] text-ink-2 mt-2">Perps on Pacifica, a perps exchange on Solana, and any Solana token for practice.</p>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-4 lg:mt-0 lg:w-[520px]">
          <Tile label="Perps" value={v.perps.length ? String(v.perps.length) : '…'} />
          <Tile label="24h volume" value={vol ? compact(vol) : '…'} />
          <Tile label="Solana tokens" value={v.trending.length ? String(v.trending.length) : '…'} />
        </div>
      </div>

      <div className="mt-5 flex gap-3 flex-col lg:flex-row lg:items-center">
        <label className="flex items-center gap-2 rounded-[14px] bg-paper-2 px-3.5 h-11 focus-within:bg-white focus-within:ring-1 focus-within:ring-ink lg:w-[360px]">
          <IconSearch size={16} className="text-ink-3" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search any market or Solana token" className="w-full outline-none text-[15px] bg-transparent" aria-label="Search markets" />
        </label>
        <div className="flex gap-1 p-[3px] rounded-[12px] bg-paper-2 self-start">
          {(
            [
              ['volume', 'Volume'],
              ['movers', 'Movers'],
              ['funding', 'Funding'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} onClick={() => setSort(k)} className={cx('h-8 px-3 rounded-[10px] text-[13px] font-semibold press', sort === k ? 'bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] text-ink' : 'text-ink-3')}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {!debounced.trim() && (
        <div className="mt-3 flex gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
          {GROUPS.map(g => (
            <button key={g.key} onClick={() => setGroup(g.key)} className={cx('h-8 px-3 rounded-full text-[13px] font-semibold border whitespace-nowrap press', group === g.key ? 'bg-ink text-white border-ink' : 'border-line text-ink-2 hover:border-ink')}>
              {g.label}
            </button>
          ))}
        </div>
      )}
      {traded.size > 0 && !debounced.trim() && group !== 'tokens' && v.mode !== 'real' && (
        <p className="mt-3 text-[12.5px] text-ink-3 flex items-center gap-1.5">
          <AgentRing size={11} /> Markets you’ve traded. Your agent reads these.
        </p>
      )}
      {(group === 'tokens' || v.mode === 'real') && <p className="mt-3 text-[12.5px] text-ink-3">{v.mode === 'real' ? 'Your real account trades Pacifica perps. Solana tokens stay practice.' : 'Any Solana token with enough liquidity practises as a perp, on live Jupiter prices. Real money trades Pacifica perps.'}</p>}

      {(
        <div className="hidden lg:grid mt-5 grid-cols-[minmax(0,2.2fr)_1fr_0.8fr_1fr_1fr_0.7fr] gap-4 px-3 pb-2 text-[12px] font-semibold text-ink-3 border-b border-line">
          <span>Market</span>
          <span className="text-right">Price</span>
          <span className="text-right">24h</span>
          <span className="text-right">24h volume</span>
          <span className="text-right">{group === 'tokens' ? 'Liquidity' : 'Funding · 1h'}</span>
          <span className="text-right">Max</span>
        </div>
      )}
      <div className="mt-3 -mx-1 lg:mx-0 lg:mt-0">
        {(search.isLoading && debounced.trim()) || (!v.perps.length && !debounced.trim()) ? (
          <div className="grid gap-2 mt-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-[58px] rounded-[14px] bg-paper-2 animate-pulse" />
            ))}
          </div>
        ) : (
          visible.map(m => {
            const p = live.data?.[m.id]?.price ?? m.price
            const c = live.data?.[m.id]?.change24h ?? m.change24h
            const f = m.kind === 'perp' ? (live.data?.[m.id]?.funding ?? m.funding) : null
            const ring = traded.has(m.id) ? <AgentRing size={11} className="inline-block ml-1.5 -mt-0.5" /> : null
            return (
              <div key={m.id}>
              <button onClick={() => pick(m.id)} data-market={m.id} className={cx('hidden lg:grid w-full grid-cols-[minmax(0,2.2fr)_1fr_0.8fr_1fr_1fr_0.7fr] gap-4 items-center px-3 h-[58px] text-left border-b border-line/70 hover:bg-paper-2 press', v.marketId === m.id && 'bg-paper-2')}>
                <span className="flex items-center gap-3 min-w-0">
                  <TokenIcon src={m.icon} symbol={m.symbol} size={30} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-[15px] truncate">
                      {m.symbol}
                      {m.kind === 'perp' && <span className="text-ink-3 font-medium">-PERP</span>}
                      {ring}
                    </span>
                    <span className="block text-[12px] text-ink-3 truncate">{m.kind === 'perp' ? m.name : `${m.name} · practice`}</span>
                  </span>
                </span>
                <span className="num text-right text-[15px] font-semibold">{p != null ? px(p) : '—'}</span>
                <span className="text-right text-[14px] font-semibold text-ink-2">
                  <Change value={c} />
                </span>
                <span className="num text-right text-[14px] text-ink-2">{compact(m.volume24h)}</span>
                <span className="num text-right text-[14px] text-ink-2">{m.kind === 'perp' ? fundingText(f) : compact(m.liquidity)}</span>
                <span className="num text-right text-[13px] font-bold">{m.maxLeverage}×</span>
              </button>
              <button onClick={() => pick(m.id)} data-market={m.id} className={cx('lg:hidden w-full flex items-center gap-3 px-1 py-2.5 text-left rounded-[14px] press active:bg-paper-2', v.marketId === m.id && 'bg-paper-2')}>
                <TokenIcon src={m.icon} symbol={m.symbol} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="font-semibold text-[15.5px] truncate">{m.symbol}</span>
                    <span className={cx('h-[18px] px-1.5 rounded-[5px] text-[10.5px] font-bold num grid place-items-center', m.kind === 'perp' ? 'bg-ink text-white' : 'bg-paper-2 text-ink-3')}>{m.kind === 'perp' ? `${m.maxLeverage}×` : 'practice'}</span>
                    {ring}
                  </span>
                  <span className="block text-[12px] text-ink-3 num truncate mt-0.5">
                    Vol {compact(m.volume24h)} · {m.kind === 'perp' ? `Funding ${fundingText(f)}` : `Liquidity ${compact(m.liquidity)}`}
                  </span>
                </span>
                <span className="text-right shrink-0">
                  <span className="block num text-[15px] font-semibold">{p != null ? px(p) : '—'}</span>
                  <span className="block text-[12.5px] font-semibold mt-0.5 text-ink-2">
                    <Change value={c} />
                  </span>
                </span>
              </button>
              </div>
            )
          })
        )}
        {debounced.trim() && !search.isLoading && !rows.length && <p className="py-8 text-center text-[14px] text-ink-3">Nothing liquid enough to trade with that name.</p>}
      </div>
    </div>
  )
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[16px] border border-line px-3 py-2.5">
      <div className="text-[11.5px] font-medium text-ink-3">{label}</div>
      <div className="num font-heading font-black tight text-[19px] leading-tight mt-0.5 truncate">{value}</div>
    </div>
  )
}

const PANE_GROUPS: { key: Market['category'] | 'all' | 'tokens'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'meme', label: 'Memes' },
  { key: 'stock', label: 'Stocks' },
  { key: 'tokens', label: 'Tokens' },
]

/** Desktop Trade's left pane: every market with its live price, and a search. The same list, with less room. */
export function MarketPane() {
  const v = useVenue()
  const [group, setGroup] = useState<(typeof PANE_GROUPS)[number]['key']>('all')
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 280)
    return () => clearTimeout(t)
  }, [q])
  const search = useSearch(debounced)
  const rows = useMemo(() => {
    if (debounced.trim()) return search.data ?? []
    const base = group === 'tokens' ? v.trending : v.perps.filter(m => group === 'all' || m.category === group)
    return [...base].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
  }, [group, debounced, search.data, v.perps, v.trending])
  const visible = rows.slice(0, 80)
  const live = usePrices(visible.slice(0, 30).map(m => m.id))
  // Most perps share one funding rate: the row says funding only where it differs.
  const base = useMemo(() => {
    const n = new Map<number, number>()
    for (const m of v.perps) if (m.funding != null) n.set(m.funding, (n.get(m.funding) ?? 0) + 1)
    let top: number | null = null
    for (const [f, c] of n) if (top == null || c > (n.get(top) ?? 0)) top = f
    return top
  }, [v.perps])
  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-4 pt-4 pb-2.5">
        <label className="flex items-center gap-2 rounded-[12px] bg-paper-2 px-3 h-10 focus-within:bg-white focus-within:ring-1 focus-within:ring-ink">
          <IconSearch size={15} className="text-ink-3" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search markets and tokens" className="w-full outline-none text-[14px] bg-transparent" aria-label="Search markets" />
        </label>
        <div className="mt-2.5 flex gap-1">
          {PANE_GROUPS.map(g => (
            <button key={g.key} onClick={() => setGroup(g.key)} className={cx('h-7 px-2 rounded-full text-[12.5px] font-semibold press', group === g.key ? 'bg-ink text-white' : 'text-ink-3 hover:text-ink')}>
              {g.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] px-4 pb-1.5 text-[12px] font-semibold text-ink-3 border-b border-line">
        <span>{debounced.trim() ? 'Results' : group === 'tokens' ? `${v.trending.length} Solana tokens · practice` : rows.length ? `${rows.length} perps on Pacifica` : 'Perps on Pacifica'}</span>
        <span>Price · 24h</span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {!rows.length && !search.isLoading && debounced.trim() ? <p className="px-4 py-6 text-[13px] text-ink-3">Nothing liquid enough to trade with that name.</p> : null}
        {!v.perps.length && Array.from({ length: 10 }).map((_, i) => <div key={i} className="mx-4 my-2 h-9 rounded-[10px] bg-paper-2 animate-pulse" />)}
        {visible.map(m => {
          const p = live.data?.[m.id]?.price ?? m.price
          const c = live.data?.[m.id]?.change24h ?? m.change24h
          return (
            <button key={m.id} onClick={() => v.pick(m.id)} className={cx('w-full flex items-center gap-2.5 px-4 h-[50px] text-left hover:bg-paper-2 transition-colors', v.marketId === m.id && 'bg-paper-2')}>
              <TokenIcon src={m.icon} symbol={m.symbol} size={24} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
                  <span className="truncate">{m.symbol}</span>
                  <span className="text-[12px] font-semibold text-ink-3 num">{m.kind === 'perp' ? `${m.maxLeverage}×` : 'practice'}</span>
                </span>
                <span className="block text-[12px] text-ink-3 num leading-tight mt-[2px]">{m.kind === 'perp' ? `Vol ${compact(m.volume24h)}${base != null && m.funding != null && Math.abs(m.funding - base) > 1e-9 ? ` · ${fundingText(m.funding)}/h` : ''}` : `Liq ${compact(m.liquidity)}`}</span>
              </span>
              <span className="text-right shrink-0">
                <span className="block num text-[13.5px] font-semibold leading-tight">{p != null ? px(p) : '—'}</span>
                <span className="block text-[12px] font-semibold text-ink-2 leading-tight mt-[2px]">
                  <Change value={c} />
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
