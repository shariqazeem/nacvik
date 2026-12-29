'use client'

import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { cash, cx, tone } from '@/components/ui/kit'
import { compact, pct } from '@/lib/client/format'
import { reach } from '@/lib/client/hooks'
import { feeRate } from '@/lib/client/real'
import type { Market } from '@/lib/markets/types'
import { fundingWords } from './find'

/** A market's place among all of them, from CoinGecko (app/api/market/context). */
type Wide = { rank: number | null; marketCapUsd: number | null; volume24hUsd: number | null; change7d: number | null; price: number | null }

/** What there is to know about the market you're on: what trading it here costs, and its place in the wider market. */
export function About({ m }: { m: Market }) {
  const { v } = useHx()
  const q = useQuery({
    queryKey: ['market-context', m.symbol],
    queryFn: async () => {
      const r = await reach(`/api/market/context?symbol=${encodeURIComponent(m.symbol)}`)
      if (!r.ok) throw new Error('No answer')
      return ((await r.json()) as { context: Wide | null }).context
    },
    staleTime: 5 * 60_000,
    retry: 1,
  })
  const now = v.prices?.[m.id]
  const funding = now?.funding ?? m.funding ?? null
  const price = now?.price ?? m.price
  const w = q.data
  const gap = w?.price != null && price != null ? price / w.price - 1 : null
  return (
    <section className="about-it" aria-label={`About ${m.symbol}`}>
      <dl className="all">
        <Fact name="Traded here in a day">{compact(m.volume24h)}</Fact>
        <Fact name="Each hour">{funding == null ? '—' : fundingWords(funding)}</Fact>
        <Fact name="Highest leverage">{m.maxLeverage}×</Fact>
        <Fact name="Smallest order">{m.minOrder != null ? cash(m.minOrder) : '—'}</Fact>
        <Fact name="Fee, each way">
          {pct(feeRate(v.real), { dp: 3 }).replace(/0+%$/, '%')}
          {v.real.builder && feeRate(v.real) > feeRate({ account: v.real.account, builder: null }) ? `, ${v.real.builder.words} of it Nacvik’s` : ''}
        </Fact>
        <Fact name="Settles in">USDC</Fact>
        {w && (
          <>
            {w.rank != null && <Fact name="Rank by value">{w.rank}</Fact>}
            {w.marketCapUsd != null && <Fact name="Worth">{compact(w.marketCapUsd)}</Fact>}
            {w.volume24hUsd != null && <Fact name="Traded everywhere">{compact(w.volume24hUsd)}</Fact>}
            {w.change7d != null && (
              <Fact name="In 7 days">
                <span className={cx(tone(w.change7d * 100))}>{pct(w.change7d, { sign: true, dp: 1 })}</span>
              </Fact>
            )}
            {gap != null && <Fact name="Price elsewhere">{Math.abs(gap) < 0.00005 ? 'The same' : `${pct(Math.abs(gap), { dp: 2 })} ${gap > 0 ? 'lower' : 'higher'}`}</Fact>}
          </>
        )}
      </dl>
      <p className="grey">
        {q.isPending ? (
          'Reading CoinGecko'
        ) : w ? (
          <a className="link" href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer">
            Data provided by CoinGecko
          </a>
        ) : (
          // It may not list it, or not answer: either way there's nothing to show.
          `No numbers from CoinGecko for ${m.symbol} just now.`
        )}
      </p>
    </section>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd className="num">{children}</dd>
  </div>
)
