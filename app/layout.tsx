import type { Metadata, Viewport } from 'next'
import { Archivo, B612 } from 'next/font/google'
import './globals.css'
import { Providers } from '@/components/Providers'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'

// Archivo for words (variable, 100–900), B612 for every number: Airbus's open cockpit face, tabular by default.
const archivo = Archivo({ subsets: ['latin'], variable: '--font-archivo', display: 'swap' })
const b612 = B612({ subsets: ['latin'], weight: ['400', '700'], variable: '--font-b612', display: 'swap' })

const description = 'Practise perps on Solana with $1,000 in practice USDC at live prices. Your agent learns from your trades, your best moves and your mistakes, trades your strategy beside you, and goes live on Pacifica when it beats you.'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: 'Nacvik: practise perps on Solana with an agent that learns from you', template: '%s · Nacvik' },
  description,
  openGraph: { title: 'Nacvik', description, siteName: 'Nacvik' },
  twitter: { card: 'summary_large_image', title: 'Nacvik', description, site: '@nacvik' },
  appleWebApp: { capable: true, title: 'Nacvik', statusBarStyle: 'default' },
  icons: { apple: '/apple-touch-icon.png' },
}

export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const dynamic = 'force-dynamic'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${b612.variable}`}>
      <body className="font-sans antialiased">
        <Providers now={Math.floor(Date.now() / 1000)}>{children}</Providers>
      </body>
    </html>
  )
}
