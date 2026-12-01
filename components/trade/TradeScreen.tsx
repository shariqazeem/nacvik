'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMemo, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import { MIN_TRADES } from '@/lib/agent/learn'
import { compact, pct, px, usd } from '@/lib/client/format'
import { useMarket, useMe, usePrices, useSession, type Me } from '@/lib/client/hooks'
import { AgentDrawing, type DrawMarker } from '../chart/Chart'
import { IconChevron } from '../icons'
import { Eyebrow, TokenIcon } from '../kit'
import { LivePrice } from '../motion'
import { cx } from '../ui'
import { Mark } from '../shell/Mark'
import { MarketPicker } from './MarketPicker'
import { OrderPanel } from './OrderPanel'
import { Positions } from './Positions'

const TFS: Tf[] = ['5m', '15m', '1h', '4h', '1d']

/** The trade screen: the market and its chart, the order panel, your positions, and your agent beside you. */
export function TradeScreen() {
  const router = useRouter()
  const params = useSearchParams()
  const id = params.get('m') ?? 'pac-SOL'
  const [tf, setTf] = useState<Tf>('15m')
  const [picker, setPicker] = useState(false)
  const session = useSession()
  const me = useMe()
  const market = useMarket(id)
  const openIds = useMemo(() => [...(me.data?.you.open ?? []), ...(me.data?.agent.open ?? [])].map(p => p.market_id), [me.data])
  const prices = usePrices([id, ...openIds])
  const price = prices.data?.[id]?.price ?? market.data?.price ?? null
  const m = market.data
  const pick = (next: string) => router.replace(`/trade?m=${encodeURIComponent(next)}`, { scroll: false })

  const mine = (me.data?.you.open ?? []).find(p => p.market_id === id) ?? null
  const markers: DrawMarker[] = useMemo(() => {
    const ps = [...(me.data?.you.open ?? []), ...(me.data?.you.closed ?? [])].filter(p => p.market_id === id).slice(0, 12)
    const out: DrawMarker[] = []
    for (const p of ps) {
      out.push({ at: p.opened_at, price: p.entry, label: `${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage}x`, tone: 'in' })
      if (p.closed_at && p.exit) out.push({ at: p.closed_at, price: p.exit, label: usd(p.pnl ?? 0, { sign: true }), tone: 'out' })
    }
    return out
  }, [me.data, id])

  return (
    <div className="max-w-[1320px] mx-auto px-4 md:px-6 lg:px-8 pt-4 md:pt-6 pb-10">
      {/* the market */}
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={() => setPicker(true)} className="flex items-center gap-3 rounded-[16px] border border-line pl-2 pr-3 py-2 hover:border-ink press">
          {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={36} /> : <span className="w-9 h-9 rounded-full bg-paper-2 animate-pulse" />}
          <div className="text-left">
            <div className="flex items-center gap-1.5">
              <span className="font-heading font-black text-[20px] tight leading-none">{m?.symbol ?? '…'}</span>
              <IconChevron size={14} className="rotate-90 text-ink-3" />
            </div>
            <div className="text-[12px] text-ink-3 mt-0.5 truncate max-w-[180px]">{m?.name ?? 'Loading'}</div>
          </div>
        </button>
        <div className="min-w-0">
          {price != null ? <LivePrice value={price} format={px} className="num text-[26px] md:text-[30px] font-semibold tracking-[-0.02em]" /> : <span className="num text-[26px] text-ink-3">—</span>}
          <div className={cx('num text-[13px]', (m?.change24h ?? prices.data?.[id]?.change24h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{pct(prices.data?.[id]?.change24h ?? m?.change24h, { sign: true, dp: 2 })} today</div>
        </div>
        {m && (
          <div className="flex flex-wrap gap-1.5 md:ml-auto">
            <span className={cx('text-[12px] font-semibold px-2.5 py-1 rounded-full', m.kind === 'perp' ? 'bg-ink text-white' : 'bg-paper-2 text-ink-2')}>{m.kind === 'perp' ? 'Perp on Pacifica · live-ready' : 'Solana token · practice'}</span>
            <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-paper-2 text-ink-2">up to {m.maxLeverage}x</span>
            {m.kind === 'perp' && m.funding != null && <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-paper-2 text-ink-2 num">funding {pct(m.funding, { dp: 4 })}/h</span>}
            {m.kind === 'token' && m.liquidity != null && <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-paper-2 text-ink-2 num">liquidity {compact(m.liquidity)}</span>}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-4 mt-4 items-start">
        <div className="min-w-0 grid gap-4">
          {/* the chart, with the agent's levels and your trades on it */}
          <section className="rounded-[22px] bg-ink text-white overflow-hidden relative">
            <span className="absolute top-0 inset-x-0 h-[3px] foil-line" />
            <div className="flex items-center justify-between px-3 md:px-4 pt-3">
              <div className="flex gap-1">
                {TFS.map(t => (
                  <button key={t} onClick={() => setTf(t)} className={cx('h-8 px-2.5 rounded-[9px] text-[12.5px] font-semibold num press', tf === t ? 'bg-white text-ink' : 'text-[#A1A1AA] hover:text-white')}>
                    {t}
                  </button>
                ))}
              </div>
              <span className="text-[11.5px] text-[#8A8A92] hidden sm:block">Support and resistance drawn by your agent</span>
            </div>
            <AgentDrawing
              key={`${id}-${tf}`}
              coin={id}
              tf={tf}
              size="stage"
              live={price}
              markers={markers}
              plan={mine ? { entry: mine.entry, stop: mine.stop, target: mine.target, from: mine.opened_at } : null}
              focus={mine ? { price: mine.liq, label: `Liquidation ${px(mine.liq)}` } : null}
              className="h-[340px] md:h-[470px]"
              label={`${m?.symbol ?? ''} chart`}
            />
          </section>
          <Positions me={me.data} prices={prices.data} onPick={pick} />
        </div>

        <aside className="grid gap-4 content-start lg:sticky lg:top-[84px]">
          {m ? <OrderPanel key={m.id} market={m} price={price} balance={me.data?.you.balance ?? null} signedIn={Boolean(session.data?.wallet)} /> : <div className="h-[520px] rounded-[22px] bg-paper-2 animate-pulse" />}
          <AgentCard me={me.data} signedIn={Boolean(session.data?.wallet)} />
        </aside>
      </div>
      <MarketPicker open={picker} onClose={() => setPicker(false)} onPick={pick} />
    </div>
  )
}

/** Your agent, always beside the trade: learning, ready, or trading next to you. */
function AgentCard({ me, signedIn }: { me: Me | undefined; signedIn: boolean }) {
  const a = me?.agent
  const learned = a?.learned
  const done = learned?.trades ?? 0
  return (
    <section className="rounded-[22px] bg-ink text-white p-4 relative overflow-hidden">
      <span className="absolute top-0 inset-x-0 h-[3px] foil-line" />
      <div className="flex items-center gap-3">
        <Mark size={36} dark />
        <div className="min-w-0">
          <div className="font-semibold text-[15px]">Your agent</div>
          <div className="text-[12.5px] text-[#A1A1AA]">
            {!signedIn ? 'Learns from every trade you close' : a?.status === 'trading' ? 'Trading your strategy next to you' : a?.status === 'paused' ? 'Paused' : a?.status === 'ready' ? 'Has a strategy from your trades' : `Learning · ${done} of ${MIN_TRADES} trades`}
          </div>
        </div>
      </div>
      {!signedIn ? (
        <p className="mt-3 text-[13.5px] text-[#D4D4D8] leading-snug">It reads the chart at every trade you take: the trend, the move before you got in, your leverage, your stop. Then it shows you your best moves and your mistakes, and trades your way.</p>
      ) : a?.status === 'learning' ? (
        <>
          <div className="mt-3 flex gap-1.5">
            {Array.from({ length: MIN_TRADES }).map((_, i) => (
              <span key={i} className={cx('h-1.5 flex-1 rounded-full', i < done ? 'foil-line' : 'bg-white/15')} />
            ))}
          </div>
          <p className="mt-3 text-[13.5px] text-[#D4D4D8] leading-snug">
            Close {MIN_TRADES - done} more {MIN_TRADES - done === 1 ? 'trade' : 'trades'} and it writes its strategy from yours: what you do when you win, and the mistakes it will never repeat.
          </p>
        </>
      ) : (
        <div className="mt-3 grid gap-2">
          {learned?.best[0] && <Line tone="up" title={learned.best[0].title} />}
          {learned?.mistakes[0] && <Line tone="down" title={learned.mistakes[0].title} />}
          {a?.status === 'trading' && (
            <div className="grid grid-cols-2 gap-2 mt-1">
              <Stat label="You" value={me?.you.stats.pnl ?? 0} />
              <Stat label="Your agent" value={a.stats.pnl} />
            </div>
          )}
        </div>
      )}
      {signedIn && (
        <Link href="/agent" className="mt-4 h-10 rounded-[12px] bg-white text-ink text-[14px] font-semibold grid place-items-center press">
          {a?.status === 'ready' ? 'See its strategy' : 'Open your agent'}
        </Link>
      )}
    </section>
  )
}

function Line({ tone, title }: { tone: 'up' | 'down'; title: string }) {
  return (
    <div className="flex items-center gap-2 text-[13.5px]">
      <span className={cx('w-1.5 h-1.5 rounded-full shrink-0', tone === 'up' ? 'bg-up-d' : 'bg-down-d')} />
      <Eyebrow className="!text-[#8A8A92] shrink-0">{tone === 'up' ? 'Best move' : 'Mistake'}</Eyebrow>
      <span className="truncate">{title}</span>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[12px] bg-white/[0.07] px-3 py-2">
      <div className="text-[11.5px] text-[#8A8A92]">{label}</div>
      <div className={cx('num font-semibold', value >= 0 ? 'text-up-d' : 'text-down-d')}>{usd(value, { sign: true })}</div>
    </div>
  )
}
