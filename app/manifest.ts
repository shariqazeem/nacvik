import type { MetadataRoute } from 'next'

/** Add to Home Screen: Nacvik opens like an app, from the ink icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Nacvik',
    short_name: 'Nacvik',
    description: 'Trade perps on Solana with real USDC. Your agent learns how you trade, then trades for you in small amounts, inside your limits.',
    start_url: '/',
    display: 'standalone',
    background_color: '#FFFFFF',
    theme_color: '#FFFFFF',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
