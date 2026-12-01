'use client'

import Link from 'next/link'
import { pct, px } from '@/lib/client/format'
import { useMarkets, useSession } from '@/lib/client/hooks'
import { AgentDrawing } from '../chart/Chart'
import { IconCheck, IconX } from '../icons'
import { Eyebrow, TokenIcon } from '../kit'
import { Mark } from '../shell/Mark'
import { cx } from '../ui'

const STEPS = [
  {
    n: '01',
    title: 'Trade with practice USDC',
    text: 'Long or short any Solana token, or 80+ perps on Pacifica: crypto, memecoins, stocks, gold. Live prices, real fees, funding and liquidations. $1,000 to start, no deposit.',
  },
  {
    n: '02',
    title: 'Your agent learns you',
    text: 'At every trade you take, it reads the chart you traded. It finds what you do when you win and what you do when you lose, then writes its strategy in plain words.',
  },
  {
    n: '03',
    title: 'Go live when it’s ready',
    text: 'Start your agent on practice money and watch it trade next to you. When it beats you, take it live on Pacifica with your own wallet and your own limits.',
  },
]

const NOTES = [
  { tone: 'bad', text: 'Liquidated. At 20x your liquidation was 2.5% away, and price got there.' },
  { tone: 'good', text: 'Your stop did its job: you lost 12% of the margin, not all of it.' },
  { tone: 'bad', text: 'You got in after a 6.2% move in the hour before.' },
  { tone: 'good', text: 'With the 1-hour trend. Bought close to support.' },
]

export function Home() {
  const session = useSession()
  const markets = useMarkets()
  const perps = (markets.data?.perps ?? []).slice(0, 14)
  const start = session.data?.wallet ? 'Open the app' : 'Start trading'
  return (
    <div>
      <section className="max-w-[1320px] mx-auto px-5 md:px-8 pt-10 md:pt-16 grid lg:grid-cols-[1.05fr_1fr] gap-10 lg:gap-14 items-center">
        <div>
          <Eyebrow>Perps on Solana</Eyebrow>
          <h1 className="font-heading font-black tight text-[44px] md:text-[64px] leading-[0.98] mt-3">Trade perps with an agent that learns from you.</h1>
          <p className="text-[17px] md:text-[19px] text-ink-2 mt-5 leading-snug max-w-[560px]">
            Practise any Solana token with $1,000 in practice USDC and live prices. Your agent studies every trade you close, your best moves and your mistakes. When it trades better than you, take it live.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 mt-7 max-w-[460px]">
            <Link href="/trade" className="h-[54px] px-6 rounded-[14px] bg-ink text-white font-semibold text-[16px] grid place-items-center press flex-1">
              {start}
            </Link>
            <a href="#how" className="h-[54px] px-6 rounded-[14px] border border-line font-semibold text-[16px] grid place-items-center hover:border-ink press flex-1">
              How it works
            </a>
          </div>
          <p className="text-[13px] text-ink-3 mt-4">No deposit to start · real fees, funding and liquidations · your wallet, your keys</p>
        </div>

        <div className="rounded-[28px] bg-ink text-white relative overflow-hidden">
          <span className="absolute top-0 inset-x-0 h-[3px] foil-line" />
          <div className="flex items-center justify-between px-4 pt-4">
            <div className="flex items-center gap-2">
              <Mark size={28} dark />
              <span className="text-[13px] font-semibold">SOL · 1h · drawn by your agent</span>
            </div>
            <span className="flex items-center gap-1.5 text-[12px] text-[#A1A1AA]">
              <span className="w-1.5 h-1.5 rounded-full bg-up-d animate-[soft-pulse_1.6s_ease-in-out_infinite]" />
              live
            </span>
          </div>
          <AgentDrawing coin="pac-SOL" tf="1h" size="card" className="h-[300px] md:h-[340px]" label="SOL chart" />
          <div className="px-4 pb-4 grid gap-2">
            {NOTES.slice(0, 2).map(n => (
              <div key={n.text} className="flex items-start gap-2 rounded-[14px] bg-white/[0.07] px-3 py-2.5 text-[13.5px] leading-snug">
                {n.tone === 'good' ? <IconCheck size={14} className="text-up-d shrink-0 mt-[2px]" /> : <IconX size={14} className="text-down-d shrink-0 mt-[2px]" />}
                {n.text}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* live markets */}
      <section className="mt-12 md:mt-16 border-y border-line bg-paper-2/60">
        <div className="max-w-[1320px] mx-auto px-5 md:px-8 py-4 flex gap-2.5 overflow-x-auto no-scrollbar">
          {perps.length
            ? perps.map(m => (
                <Link key={m.id} href={`/trade?m=${encodeURIComponent(m.id)}`} className="shrink-0 flex items-center gap-2.5 rounded-[14px] bg-white border border-line px-3 py-2 hover:border-ink press">
                  <TokenIcon src={m.icon} symbol={m.symbol} size={24} />
                  <span className="font-semibold text-[14px]">{m.symbol}</span>
                  <span className="num text-[13px]">{m.price != null ? px(m.price) : '—'}</span>
                  <span className={cx('num text-[12px]', (m.change24h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{pct(m.change24h, { sign: true, dp: 1 })}</span>
                </Link>
              ))
            : Array.from({ length: 8 }).map((_, i) => <span key={i} className="shrink-0 h-[42px] w-[170px] rounded-[14px] bg-white border border-line animate-pulse" />)}
        </div>
      </section>

      {/* how it works */}
      <section id="how" className="max-w-[1320px] mx-auto px-5 md:px-8 pt-14 md:pt-20 scroll-mt-20">
        <Eyebrow>How it works</Eyebrow>
        <h2 className="font-heading font-black tight text-[32px] md:text-[44px] leading-[1.02] mt-2 max-w-[760px]">Most people lose at perps. Learn on your own trades first.</h2>
        <div className="grid md:grid-cols-3 gap-4 mt-8">
          {STEPS.map(s => (
            <div key={s.n} className="rounded-[24px] border border-line p-5 md:p-6">
              <span className="num text-[13px] text-ink-3">{s.n}</span>
              <h3 className="font-heading font-black tight text-[22px] mt-3">{s.title}</h3>
              <p className="text-[15px] text-ink-2 mt-2 leading-snug">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* learning */}
      <section className="max-w-[1320px] mx-auto px-5 md:px-8 pt-14 md:pt-20 grid lg:grid-cols-2 gap-8 items-center">
        <div>
          <Eyebrow>Learn perps by doing</Eyebrow>
          <h2 className="font-heading font-black tight text-[32px] md:text-[44px] leading-[1.02] mt-2">Every trade comes back with a note.</h2>
          <p className="text-[16px] text-ink-2 mt-4 leading-snug max-w-[520px]">
            Leverage, liquidation, stop loss, funding: each is explained on your own numbers, the moment it matters. After every trade your agent tells you what worked and what cost you, in plain words.
          </p>
        </div>
        <div className="grid gap-2.5">
          {NOTES.map(n => (
            <div key={n.text} className={cx('flex items-start gap-2.5 rounded-[18px] border px-4 py-3.5 text-[15px] leading-snug', n.tone === 'good' ? 'border-up/30 bg-up/[0.04]' : 'border-down/30 bg-down/[0.04]')}>
              {n.tone === 'good' ? <IconCheck size={16} className="text-up shrink-0 mt-[2px]" /> : <IconX size={16} className="text-down shrink-0 mt-[2px]" />}
              {n.text}
            </div>
          ))}
          <p className="text-[12px] text-ink-3">Examples of your agent’s notes.</p>
        </div>
      </section>

      {/* markets */}
      <section className="max-w-[1320px] mx-auto px-5 md:px-8 pt-14 md:pt-20">
        <div className="rounded-[28px] bg-ink text-white p-6 md:p-10 relative overflow-hidden">
          <span className="absolute top-0 inset-x-0 h-[3px] foil-line" />
          <Eyebrow className="!text-[#8A8A92]">Everything on Solana</Eyebrow>
          <h2 className="font-heading font-black tight text-[30px] md:text-[42px] leading-[1.02] mt-2 max-w-[760px]">Practise any Solana token. Go live on 80+ perps.</h2>
          <p className="text-[16px] text-[#D4D4D8] mt-4 leading-snug max-w-[640px]">
            Search any token on Solana and practise it as a perp, priced live from Jupiter. Pacifica’s perps, crypto, memecoins, stocks, gold and FX, are the ones your agent can take live.
          </p>
          <Link href="/trade" className="mt-6 inline-grid h-[52px] px-7 rounded-[14px] bg-white text-ink font-semibold text-[16px] place-items-center press">
            {start}
          </Link>
        </div>
      </section>
    </div>
  )
}
