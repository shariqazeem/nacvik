'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { compact, pct, px } from '@/lib/client/format'
import { TokenIcon } from '@/components/kit'
import { Change, Sheet } from '@/components/venue/bits'
import { fundingText, venueName } from '@/components/venue/lib'
import { MarketPane } from '@/components/venue/Markets'
import { useVenue } from '@/components/venue/store'

type Context = { rank: number | null; marketCapUsd: number | null; volume24hUsd: number | null; change24h: number | null; change7d: number | null; athDrawdown: number | null; price: number | null }

/** Which side the sheet opens on next: the market's name in your sentence asks for the list, with its search. */
export const marketIntent: { tab: 'this' | 'all' } = { tab: 'this' }

/** The market sheet, from the market's name: every venue number, CoinGecko's wider context, and every other market. */
export function MarketSheet() {
  const v = useVenue()
  const m = v.market
  const open = v.sheet === 'market'
  const symbol = m?.symbol ?? null
  const [tab, setTab] = useState<'this' | 'all'>('this')
  const [ctx, setCtx] = useState<{ symbol: string; data: Context | null } | null>(null)
  const have = ctx?.symbol ?? null
  useEffect(() => {
    if (!open) return
    setTab(marketIntent.tab)
    marketIntent.tab = 'this'
  }, [open])
  useEffect(() => {
    if (!open || !symbol || have === symbol) return
    let on = true
    fetch(`/api/market/context?symbol=${encodeURIComponent(symbol)}`)
      .then(r => (r.ok ? r.json() : { context: null }))
      .then((d: { context: Context | null }) => on && setCtx({ symbol, data: d.context }))
      .catch(() => on && setCtx({ symbol, data: null }))
    return () => {
      on = false
    }
  }, [open, symbol, have])
  // Picking another market closes the sheet.
  const was = useState(v.marketId)
  useEffect(() => {
    if (was[0] === v.marketId) return
    was[1](v.marketId)
    if (open) v.close()
  }, [v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!m) return null
  const perp = m.kind === 'perp'
  const funding = v.prices?.[m.id]?.funding ?? m.funding ?? null
  const c = ctx?.symbol === m.symbol ? ctx.data : null
  const loading = ctx?.symbol !== m.symbol
  const gap = c?.price != null && v.price != null ? (v.price - c.price) / c.price : null
  const cell = (label: string, value: ReactNode, note?: string) => (
    <div className="py-2.5">
      <div className="text-[12px] font-medium text-ink-3">{label}</div>
      <div className="num text-[15.5px] font-semibold mt-0.5">{value}</div>
      {note && <div className="text-[12px] text-ink-3 mt-0.5 leading-snug">{note}</div>}
    </div>
  )
  return (
    <Sheet
      open={open}
      onClose={v.close}
      tall
      title={
        <div className="flex items-center gap-2.5">
          <TokenIcon src={m.icon} symbol={m.symbol} size={30} />
          <div>
            <div className="strong text-[20px] leading-none">{venueName(m)}</div>
            <div className="text-[12px] text-ink-3 mt-1">{perp ? `${m.name} · Pacifica · Solana mainnet` : `${m.name} · Solana token · practice`}</div>
          </div>
        </div>
      }
    >
      <div className="flex gap-1.5 mb-3" role="tablist">
        {(['this', 'all'] as const).map(k => (
          <button key={k} role="tab" aria-selected={tab === k} data-market-tab={k} onClick={() => setTab(k)} className="press h-9 px-3.5 rounded-full text-[13.5px] font-medium" style={tab === k ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            {k === 'this' ? `About ${m.symbol}` : 'Change market'}
          </button>
        ))}
      </div>
      {tab === 'all' ? (
        <div className="-mx-5 h-[58vh]">
          <MarketPane />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-6 divide-y divide-line [&>*:nth-child(2)]:border-t-0">
            {cell('Price', v.price != null ? px(v.price) : '—')}
            {cell('24h', <Change value={v.change} />)}
            {cell('24h volume', compact(m.volume24h))}
            {perp ? cell('Funding · 1h', fundingText(funding), (funding ?? 0) >= 0 ? 'Longs pay shorts' : 'Shorts pay longs') : cell('Liquidity', compact(m.liquidity))}
            {cell('Max leverage', `${m.maxLeverage}×`)}
            {perp ? cell('Smallest order', m.minOrder != null ? `$${m.minOrder}` : '—') : cell('Real money', 'Perps only')}
            {cell('Fee', '0.04% a side')}
            {cell('Settles in', 'USDC')}
          </div>
          <h3 className="mt-5 text-[13px] font-medium text-ink-3 flex items-center justify-between">
            <span>Market context</span>
            <a href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer" className="underline underline-offset-[3px] hover:text-ink" data-cg-credit>
              Data provided by CoinGecko
            </a>
          </h3>
          {loading ? (
            <div className="mt-2 h-[120px] skel !rounded-[16px]" />
          ) : c ? (
            <>
              <div className="grid grid-cols-2 gap-x-6 divide-y divide-line [&>*:nth-child(2)]:border-t-0">
                {cell('Rank', c.rank != null ? `#${c.rank}` : '—')}
                {cell('Market cap', compact(c.marketCapUsd))}
                {cell('24h volume, all exchanges', compact(c.volume24hUsd))}
                {cell('7 days', <Change value={c.change7d} />)}
              </div>
              {gap != null && c.price != null && (
                <p className="mt-3 rounded-[14px] bg-paper-2 px-3.5 py-3 text-[13.5px] text-ink-2 leading-snug num">
                  <span className="font-semibold text-ink">Price check.</span> CoinGecko has {m.symbol} at {px(c.price)}; Pacifica’s mark is {pct(Math.abs(gap), { dp: 2 })} {gap >= 0 ? 'above' : 'below'} it.
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-[13.5px] text-ink-3">CoinGecko doesn’t list {m.symbol}, so there’s no wider market context for it.</p>
          )}
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <Link href="/markets" onClick={v.close} className="press h-[52px] rounded-[16px] flex items-center justify-center text-[15px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }}>
              All markets
            </Link>
            <button onClick={v.close} className="press h-[52px] rounded-[16px] text-[15px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              Trade {m.symbol}
            </button>
          </div>
        </>
      )}
    </Sheet>
  )
}
