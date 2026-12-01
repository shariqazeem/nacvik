'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useMemo, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { pct, px } from '@/lib/client/format'
import { useMarket, useMe, usePrices, useSession } from '@/lib/client/hooks'
import { AgentStatus } from '../agent/AgentStatus'
import { PriceChart, type ChartMark } from '../chart/PriceChart'
import { TokenIcon } from '../kit'
import { LivePrice } from '../motion'
import { cx } from '../ui'
import { Composer, type Preview } from './Composer'
import { MarketPicker } from './MarketPicker'
import { Trades } from './Trades'

const TFS: Tf[] = ['15m', '1h', '4h', '1d']

/**
 * The trade screen: the market and its real chart, the trade as one sentence, and your trades in plain
 * words. On a phone they stack in that order; on a desktop the sentence sits beside the chart.
 */
export function TradeScreen() {
  const router = useRouter()
  const params = useSearchParams()
  const id = params.get('m') ?? 'pac-SOL'
  const sideParam = params.get('side')
  const initialSide: Side | null = sideParam === 'long' || sideParam === 'short' ? sideParam : null
  // A sentence played with on the first screen arrives here as the trade to place.
  const amt = Number(params.get('amt'))
  const lev = Number(params.get('lev'))
  const stopParam = params.get('stop')
  const initial = useMemo(
    () => ({ ...(amt > 0 ? { amount: amt } : {}), ...(lev > 0 ? { lev } : {}), ...(stopParam === 'none' ? { stopPct: null } : Number(stopParam) > 0 ? { stopPct: Number(stopParam) } : {}) }),
    [amt, lev, stopParam],
  )
  const [tf, setTf] = useState<Tf>('15m')
  const [picker, setPicker] = useState(false)
  const [preview, setPreview] = useState<Preview>({ levels: [], zone: null })
  const onPreview = useCallback((p: Preview) => setPreview(p), [])
  const session = useSession()
  const me = useMe()
  const market = useMarket(id)
  const openIds = useMemo(() => [...(me.data?.you.open ?? []), ...(me.data?.agent.open ?? [])].map(p => p.market_id), [me.data])
  const prices = usePrices([id, ...openIds])
  const price = prices.data?.[id]?.price ?? market.data?.price ?? null
  const change = prices.data?.[id]?.change24h ?? market.data?.change24h ?? null
  const m = market.data
  const pick = (next: string) => router.replace(`/trade?m=${encodeURIComponent(next)}`, { scroll: false })

  // Your trades on this market are ink dots; your agent's are magenta rings.
  const marks: ChartMark[] = useMemo(() => {
    const out: ChartMark[] = []
    const add = (who: 'you' | 'agent', ps: PositionView[]) => {
      for (const p of ps.filter(p => p.market_id === id).slice(0, 12)) {
        out.push({ at: p.opened_at, price: p.entry, who, kind: 'in' })
        if (p.closed_at && p.exit) out.push({ at: p.closed_at, price: p.exit, who, kind: 'out' })
      }
    }
    if (me.data) {
      add('you', [...me.data.you.open, ...me.data.you.closed])
      add('agent', [...me.data.agent.open, ...me.data.agent.closed])
    }
    return out
  }, [me.data, id])

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-3 md:pt-7 pb-28 md:pb-16">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_430px] gap-x-12 gap-y-6 items-start">
        {/* the market and its chart */}
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <button onClick={() => setPicker(true)} className="flex items-center gap-3 rounded-[16px] -ml-1.5 pl-1.5 pr-2.5 py-1.5 hover:bg-paper-2 press min-w-0" aria-label="Change market">
              {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={40} /> : <span className="w-10 h-10 rounded-full bg-paper-2 animate-pulse" />}
              <div className="text-left min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-heading font-black text-[22px] tight leading-none truncate">{m?.symbol ?? '…'}</span>
                  <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden className="text-ink-3 shrink-0">
                    <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className="text-[13px] text-ink-3 mt-1 truncate">{m ? (m.kind === 'perp' ? `Pacifica perp · up to ${m.maxLeverage}×` : `Solana token · up to ${m.maxLeverage}×`) : 'Loading'}</div>
              </div>
            </button>
            <div className="ml-auto text-right shrink-0">
              {price != null ? <LivePrice value={price} format={px} className="num text-[24px] md:text-[28px] font-extrabold tracking-[-0.02em]" /> : <span className="num text-[24px] text-ink-3">…</span>}
              <div className="text-[13px] text-ink-3 num">
                real-time{change != null && <> · <span className={cx(change >= 0 ? 'text-up' : 'text-down')}>{pct(change, { sign: true, dp: 2 })} today</span></>}
              </div>
            </div>
          </div>

          <PriceChart market={id} tf={tf} live={price} levels={preview.levels} zone={preview.zone} marks={marks} className="h-[280px] md:h-[440px] mt-4" label={`${m?.symbol ?? ''} chart, ${tf}`} />
          <div className="flex items-center gap-1 mt-2">
            {TFS.map(t => (
              <button key={t} onClick={() => setTf(t)} className={cx('h-8 px-3 rounded-full text-[13px] font-semibold num press', tf === t ? 'bg-ink text-white' : 'text-ink-3 hover:text-ink')}>
                {t}
              </button>
            ))}
            <span className="ml-auto text-[12px] text-ink-3">Hollow candles rose, solid fell</span>
          </div>
        </div>

        {/* the trade, as one sentence */}
        <aside className="lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-[92px]">
          {m ? (
            <Composer key={m.id} market={m} price={price} me={me.data} hasSession={Boolean(session.data?.wallet)} initialSide={initialSide} initial={initial} onPreview={onPreview} onPickMarket={() => setPicker(true)} />
          ) : (
            <div className="h-[420px] rounded-[22px] bg-paper-2 animate-pulse" />
          )}
          <div className="mt-6">
            <AgentStatus me={me.data} />
          </div>
        </aside>

        {/* your trades */}
        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <Trades me={me.data} prices={prices.data} onPick={pick} />
        </div>
      </div>
      <MarketPicker open={picker} onClose={() => setPicker(false)} onPick={pick} />
    </div>
  )
}
