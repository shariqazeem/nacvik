'use client'

import { useState, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { unpack } from '@/lib/markets/pack'
import type { FirstLook } from '@/lib/markets/served'
import { Frame } from './app/Frame'
import { Stage } from './stage'
import { RenderedAt } from './ui/now'
import { OurFee, StrangersTry, WordsOpen } from './venue/lib'
import { VenueProvider } from './venue/store'
import { WalletProviders } from './wallet/Wallet'

/** What every page has: one query cache, the wallet, what the market and your account say, and the frame. */
export function Providers({ children, now, session, tryIt = false, words = true, fee = null, look }: { children: ReactNode; now: number; session?: { wallet: string | null; guest: boolean }; tryIt?: boolean; words?: boolean; fee?: { fee: number; words: string } | null; look?: FirstLook }) {
  const [qc] = useState(() => {
    const c = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } } })
    // The server read your session already: the first render knows who's here, on the server and in the browser.
    if (session) c.setQueryData(['session'], session)
    // And it already keeps the market you open on: the price is in the page before any script runs, and the chart draws
    // as soon as one does. Its candles are only the newest, so a chart still asks for the rest at once (updatedAt 0).
    if (look?.listing) c.setQueryData(['markets'], look.listing.value, { updatedAt: look.listing.at })
    if (look?.market) c.setQueryData(['market', look.id], look.market.value, { updatedAt: look.market.at })
    for (const p of [look?.candles, look?.home]) if (look && p) c.setQueryData(['venue-candles', look.id, p.tf], unpack(p), { updatedAt: 0 })
    return c
  })
  return (
    <RenderedAt.Provider value={now}>
      <StrangersTry.Provider value={tryIt}>
        <WordsOpen.Provider value={words}>
          <OurFee.Provider value={fee}>
            <QueryClientProvider client={qc}>
              <WalletProviders>
                <VenueProvider>
                  <Frame stage={<Stage />}>{children}</Frame>
                </VenueProvider>
              </WalletProviders>
            </QueryClientProvider>
          </OurFee.Provider>
        </WordsOpen.Provider>
      </StrangersTry.Provider>
    </RenderedAt.Provider>
  )
}
