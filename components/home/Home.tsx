'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useState } from 'react'
import { useMarket, useMarkets, usePrices } from '@/lib/client/hooks'
import { PriceChart } from '../chart/PriceChart'
import { AgentLine, LearningRing } from '../agent/AgentMarks'
import { TokenIcon } from '../kit'
import { Composer, type Draft, type Preview } from '../trade/Composer'
import { MarketPicker } from '../trade/MarketPicker'

/**
 * The first screen a stranger sees: perps on Solana in words, a real SOL chart, and a trade written as
 * one sentence they can play with before anything else ("Long SOL with $100 at 10×."). Every tap redraws
 * the liquidation line on the real candles. One button carries that sentence into the app, with $1,000
 * practice USDC and no wallet needed.
 */
export function Home() {
  const router = useRouter()
  const markets = useMarkets()
  // The market word works here too: pick any perp or Solana token and the chart and sentence follow.
  const [mid, setMid] = useState('pac-SOL')
  const [picker, setPicker] = useState(false)
  const market = useMarket(mid)
  const m = market.data?.id === mid ? market.data : undefined
  const prices = usePrices([mid])
  const price = prices.data?.[mid]?.price ?? m?.price ?? null
  const [preview, setPreview] = useState<Preview>({ levels: [], zone: null })
  const onPreview = useCallback((p: Preview) => setPreview(p), [])
  const start = (d: Draft) => router.push(`/trade?m=${encodeURIComponent(mid)}&side=${d.side}&amt=${d.amount}&lev=${d.lev}`)
  const icons = [...(markets.data?.perps ?? [])].filter(m => m.icon).slice(0, 6)
  const perpCount = markets.data?.perps.length ?? 81

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-6 md:pt-14 pb-28 md:pb-20">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_500px] gap-x-14 gap-y-8 items-start">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-2">
            <span className="w-1.5 h-1.5 rounded-full bg-ink" />
            Perps on Solana · real-time prices from Pacifica
          </div>
          <h1 className="font-heading font-black tight text-[40px] md:text-[72px] leading-[0.98] mt-3 md:mt-4 [text-wrap:balance]">Learn perps on your own trades first.</h1>
          <p className="md:hidden text-[16px] text-ink-2 mt-3 leading-snug">$1,000 practice USDC, real-time prices, and an agent that learns from your trades.</p>
          <p className="hidden md:block text-[20px] text-ink-2 mt-5 leading-snug max-w-[580px]">
            Practise with $1,000 in practice USDC on real-time prices. Your agent learns from every trade you close, your best moves and your mistakes, then trades your strategy beside you. When it beats you, take it live.
          </p>

          <div className="hidden lg:grid gap-5 mt-10 max-w-[560px]">
            <Step icon={<span className="font-heading font-black text-[22px] leading-none">Aa</span>} title="Write your trade as one sentence" text="Long or short, how much, how much leverage, where you get out. Tap a word and the chart shows what it means." />
            <Step icon={<LearningRing done={3} size={30} />} title="Your agent learns you" text="After 5 closed trades it writes your strategy in plain rules, each with what it cost or made you." />
            <Step icon={<AgentLine className="relative w-[34px]" />} title="It trades beside you, then live" text="Same prices, its own $1,000. When it beats you, it goes live on Pacifica with your USDC, inside your limits." />
          </div>
        </div>

        <div className="min-w-0">
          <div className="rounded-[28px] border border-line p-4 md:p-6">
            <div className="flex items-center gap-2.5">
              {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={28} /> : <span className="w-7 h-7 rounded-full bg-paper-2" />}
              <span className="font-semibold text-[15px] truncate">{m ? `${m.symbol} ${m.kind === 'perp' ? 'perp' : 'token'}` : '…'}</span>
              <span className="text-[13px] text-ink-3 shrink-0">{m?.kind === 'token' ? 'on Solana' : 'on Pacifica'}</span>
              <span className="ml-auto text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Try it</span>
            </div>
            <PriceChart market={mid} tf="15m" live={price} levels={preview.levels} zone={preview.zone} axis={false} className="h-[220px] md:h-[250px] mt-3" label={m ? `${m.symbol}, 15-minute candles` : "Price chart"} />
            <div className="mt-4">
              {m ? (
                <Composer key={m.id} market={m} price={price} me={undefined} hasSession={false} initialSide="long" demo onPreview={onPreview} onPickMarket={() => setPicker(true)} onOpened={start} />
              ) : (
                <div className="h-[300px] rounded-[20px] bg-paper-2 animate-pulse" />
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 mt-5 px-1">
            <div className="flex -space-x-2 shrink-0">
              {icons.map(m => (
                <TokenIcon key={m.id} src={m.icon} symbol={m.symbol} size={26} className="ring-2 ring-white" />
              ))}
            </div>
            <p className="text-[13.5px] text-ink-2 leading-snug">
              <span className="num">{perpCount}</span> perps on Pacifica and any Solana token: crypto, memecoins, stocks, gold.
            </p>
          </div>

          <div className="lg:hidden grid gap-5 mt-10">
            <Step icon={<LearningRing done={3} size={30} />} title="Your agent learns you" text="After 5 closed trades it writes your strategy in plain rules, each with what it cost or made you." />
            <Step icon={<AgentLine className="relative w-[34px]" />} title="It trades beside you, then live" text="Same prices, its own $1,000. When it beats you, it goes live on Pacifica with your USDC, inside your limits." />
          </div>
        </div>
      </div>
      <MarketPicker open={picker} onClose={() => setPicker(false)} onPick={setMid} />
    </div>
  )
}

function Step({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex gap-4">
      <div className="w-[40px] h-[40px] shrink-0 grid place-items-center">{icon}</div>
      <div>
        <div className="font-heading font-extrabold text-[18px] tight">{title}</div>
        <p className="text-[15px] text-ink-2 leading-snug mt-0.5">{text}</p>
      </div>
    </div>
  )
}
