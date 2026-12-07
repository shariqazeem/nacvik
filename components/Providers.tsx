'use client'

import { useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'framer-motion'
import { Toaster } from 'react-hot-toast'
import { RenderedAt } from './kit'
import { Shell } from './nacvik/Shell'
import { VenueProvider } from './venue/store'
import { WalletProviders } from './wallet/Wallet'

/** The app's providers and frame: one query cache, the wallet, the bars and the toasts. */
export function Providers({ children, now, session, looked = false }: { children: ReactNode; now: number; session?: { wallet: string | null; guest: boolean }; looked?: boolean }) {
  const [qc] = useState(() => {
    const c = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } } })
    // The server read your session already: the first render knows who's here, on the server and in the browser.
    if (session) c.setQueryData(['session'], session)
    return c
  })
  // A public agent page (/r/<name>) is a shared link: it opens on the agent's record, with its own header,
  // never under the venue's bars or the first-visit intro. The plain pages (risks, what Nacvik keeps) too.
  const bare = /^\/(r\/|risks|privacy)/.test(usePathname() ?? '/')
  return (
    <RenderedAt.Provider value={now}>
      {/* Springs and slides follow the device's reduce-motion setting too, like the CSS animations. */}
      <MotionConfig reducedMotion="user">
      <QueryClientProvider client={qc}>
        <WalletProviders>
          <VenueProvider>
            {bare ? children : <Shell looked={looked}>{children}</Shell>}
          </VenueProvider>
          <Toaster
            position="bottom-center"
            containerClassName="nv-toasts"
            toastOptions={{
              duration: 3200,
              style: { background: 'var(--ink)', color: 'var(--on-ink)', fontWeight: 500, borderRadius: '14px', padding: '12px 16px', fontSize: '14px' },
              success: { iconTheme: { primary: '#3DDC84', secondary: '#0B0B0C' } },
              error: { iconTheme: { primary: '#FF6B6B', secondary: '#0B0B0C' } },
            }}
          />
        </WalletProviders>
      </QueryClientProvider>
      </MotionConfig>
    </RenderedAt.Provider>
  )
}
