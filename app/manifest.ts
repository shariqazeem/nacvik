import type { MetadataRoute } from 'next'

/** Add to Home Screen: Nacvik opens like an app, from the ink icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Nacvik',
    short_name: 'Nacvik',
    description: 'Practise perps on Solana. Your agent learns from your trades and goes live on Pacifica when it beats you.',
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
