import type { Metadata, Viewport } from 'next'
import { Archivo } from 'next/font/google'
import './globals.css'
import { Providers } from '@/components/Providers'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'

// Archivo is you and the interface: normal width for the interface, its wide black cut for the sentence and money.
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })

// Night colours are set before the first paint, so the page never flashes the wrong paper.
const NIGHT = `try{var q=new URLSearchParams(location.search).get('demo');if(q==='night'||(!q&&localStorage.getItem('nv-night')==='1'))document.documentElement.dataset.night='1'}catch(e){}`

const description = 'Trade perps on Solana. Practise free on live prices; your AI agent learns your strategy from every trade; after five clean trades, trade real money with small limits, or let your agent trade it for you.'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: 'Nacvik: trade perps on Solana with an AI agent that learns your strategy', template: '%s · Nacvik' },
  description,
  // The card itself is app/opengraph-image.tsx (and app/twitter-image.tsx for X).
  openGraph: { title: 'Nacvik: you trade, your agent learns how you trade, then it trades for you', description, siteName: 'Nacvik', type: 'website' },
  twitter: { card: 'summary_large_image', title: 'Nacvik: you trade, your agent learns how you trade, then it trades for you', description, site: '@nacvik' },
  appleWebApp: { capable: true, title: 'Nacvik', statusBarStyle: 'default' },
  icons: { apple: '/apple-touch-icon.png' },
}

export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const dynamic = 'force-dynamic'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <script dangerouslySetInnerHTML={{ __html: NIGHT }} />
        <Providers now={Math.floor(Date.now() / 1000)}>{children}</Providers>
      </body>
    </html>
  )
}
