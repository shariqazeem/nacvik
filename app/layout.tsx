import type { Metadata, Viewport } from 'next'
import { Archivo } from 'next/font/google'
import { cookies } from 'next/headers'
import './globals.css'
import { Providers } from '@/components/Providers'
import { firstLook } from '@/lib/markets/served'
import { BUILDER, feeWords } from '@/lib/live/builder'
import { strangersTry, wordsOpen } from '@/lib/open'
import { COOKIE, isGuest, walletOf } from '@/lib/session'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'

// Archivo is you and the interface: normal width for the interface, its wide black cut for the sentence and money.
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })

// Night colours are set before the first paint, so the page never flashes the wrong paper.
const NIGHT = `try{var q=new URLSearchParams(location.search).get('demo');if(q==='night'||(!q&&localStorage.getItem('nv-night')==='1'))document.documentElement.dataset.night='1'}catch(e){}`

// One story, everywhere a link to Nacvik shows: you chart and trade, your agent takes your setup over, it proves itself, you unlock it.
const description = 'Chart and trade perps on Solana, and your AI agent trades your setup when you can’t. It practises on live prices first, and it can’t use your USDC until its practice beats luck and you unlock it.'
const headline = 'Nacvik: train the agent that trades for you'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: headline, template: '%s · Nacvik' },
  description,
  // The card itself is app/opengraph-image.png; a public agent has its own (app/r/[name]/opengraph-image.tsx).
  openGraph: { title: headline, description, siteName: 'Nacvik', type: 'website' },
  twitter: { card: 'summary_large_image', title: headline, description, site: '@nacvik' },
  appleWebApp: { capable: true, title: 'Nacvik', statusBarStyle: 'default' },
  // Listing icons here replaces the app/icon.svg convention, so the tab icons are named in full.
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: '/apple-touch-icon.png',
  },
}

export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const dynamic = 'force-dynamic'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Who's here is known before the first paint: a stranger's first screen arrives rendered, never after the desk.
  const jar = await cookies()
  const wallet = walletOf(jar.get(COOKIE)?.value)
  const session = { wallet, guest: isGuest(wallet) }
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: NIGHT }} />
        <Providers now={Math.floor(Date.now() / 1000)} session={session} tryIt={strangersTry()} words={wordsOpen()} fee={BUILDER && { fee: BUILDER.fee, words: feeWords(BUILDER.fee) }} look={firstLook()}>
          {children}
        </Providers>
      </body>
    </html>
  )
}
