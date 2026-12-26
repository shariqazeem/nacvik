import type { MetadataRoute } from 'next'

/** Add to Home Screen: Nacvik opens like an app, from the ink icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Nacvik',
    short_name: 'Nacvik',
    description: 'Chart and trade perps on Solana, and your AI agent trades your setup when you can’t. It can’t use your USDC until its practice beats luck and you unlock it.',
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
