import type { Metadata, Viewport } from 'next'
import { Archivo } from 'next/font/google'
import { cookies } from 'next/headers'
import './globals.css'
import { Providers } from '@/components/Providers'
import { LOOK_COOKIE } from '@/lib/look'
import { COOKIE, isGuest, walletOf } from '@/lib/session'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'

// Archivo is you and the interface: normal width for the interface, its wide black cut for the sentence and money.
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })

// Night colours are set before the first paint, so the page never flashes the wrong paper.
const NIGHT = `try{var q=new URLSearchParams(location.search).get('demo');if(q==='night'||(!q&&localStorage.getItem('nv-night')==='1'))document.documentElement.dataset.night='1'}catch(e){}`

const description = 'Learn perps by doing, on Solana. Real trades from $10, each with its stop, and every one plays back on its real candles. Your agent learns how you trade, then earns its way to trading for you.'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: 'Nacvik: learn perps by doing, with an agent that learns how you trade', template: '%s · Nacvik' },
  description,
  // The card itself is app/opengraph-image.tsx (and app/twitter-image.tsx for X).
  openGraph: { title: 'Nacvik: learn perps by doing. Your agent learns how you trade.', description, siteName: 'Nacvik', type: 'website' },
  twitter: { card: 'summary_large_image', title: 'Nacvik: learn perps by doing. Your agent learns how you trade.', description, site: '@nacvik' },
  appleWebApp: { capable: true, title: 'Nacvik', statusBarStyle: 'default' },
  icons: { apple: '/apple-touch-icon.png' },
}

export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const dynamic = 'force-dynamic'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Who's here is known before the first paint: a stranger's first screen arrives rendered, never after the desk.
  const jar = await cookies()
  const wallet = walletOf(jar.get(COOKIE)?.value)
  const session = { wallet, guest: isGuest(wallet) }
  const looked = jar.get(LOOK_COOKIE)?.value === '1'
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <script dangerouslySetInnerHTML={{ __html: NIGHT }} />
        <Providers now={Math.floor(Date.now() / 1000)} session={session} looked={looked}>
          {children}
        </Providers>
      </body>
    </html>
  )
}
