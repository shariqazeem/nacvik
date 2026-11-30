import type { Metadata, Viewport } from 'next'
import { IBM_Plex_Mono, Inter, Inter_Tight } from 'next/font/google'
import './globals.css'
import { Providers } from '@/components/Providers'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const interTight = Inter_Tight({ subsets: ['latin'], variable: '--font-inter-tight', display: 'swap' })
const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-plex-mono', display: 'swap' })

const description = 'Trade perps on Solana with an agent that learns from you. Practice on any Solana token with real prices, see your best moves and your mistakes, and go live on Pacifica when your agent is ready.'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: 'ParallaxPay: perps with an agent that learns from you', template: '%s · ParallaxPay' },
  description,
  openGraph: { title: 'ParallaxPay', description, siteName: 'ParallaxPay' },
  twitter: { card: 'summary_large_image', title: 'ParallaxPay', description },
  appleWebApp: { capable: true, title: 'ParallaxPay', statusBarStyle: 'default' },
  icons: { apple: '/apple-touch-icon.png' },
}

export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const dynamic = 'force-dynamic'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${plexMono.variable}`}>
      <body className="font-sans antialiased">
        <Providers now={Math.floor(Date.now() / 1000)}>{children}</Providers>
      </body>
    </html>
  )
}
