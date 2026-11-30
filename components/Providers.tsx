'use client'

import { useState, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'react-hot-toast'
import { usePathname } from 'next/navigation'
import { RenderedAt } from './kit'
import { Footer, MobileTop, TabBar, TopNav } from './shell/Nav'
import { WalletProviders } from './wallet/Wallet'

/** The app's providers and frame: one query cache, the wallet, the bars and the toasts. */
export function Providers({ children, now }: { children: ReactNode; now: number }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } } }))
  const path = usePathname() ?? '/'
  // The trade screen fills the window on desktop; the footer would only push it down.
  const bare = path.startsWith('/trade')
  return (
    <RenderedAt.Provider value={now}>
      <QueryClientProvider client={qc}>
        <WalletProviders>
          <TopNav />
          <MobileTop />
          <main className="min-h-[70vh]">{children}</main>
          <div className="pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">{!bare && <Footer />}</div>
          <TabBar />
          <Toaster
            position="top-center"
            toastOptions={{
              duration: 4000,
              style: { background: '#0B0B0C', color: '#fff', fontWeight: 500, borderRadius: '14px', padding: '12px 16px', fontSize: '14px' },
              success: { iconTheme: { primary: '#3DDC84', secondary: '#0B0B0C' } },
              error: { iconTheme: { primary: '#FF6B6B', secondary: '#0B0B0C' } },
            }}
          />
        </WalletProviders>
      </QueryClientProvider>
    </RenderedAt.Provider>
  )
}
