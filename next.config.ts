import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Deploys build into .next-new while the live server keeps serving .next, then swap.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  outputFileTracingRoot: process.cwd(),
  devIndicators: false,
  // Dev only: keep compiled routes in memory for an hour instead of a minute, so a machine shared by
  // several people (or design directors) doesn't recompile the same routes over and over.
  onDemandEntries: { maxInactiveAge: 60 * 60 * 1000, pagesBufferLength: 200 },
  // Native modules stay on the server and out of the bundle.
  serverExternalPackages: ['better-sqlite3'],
  eslint: { ignoreDuringBuilds: true },
  // Token logos from CoinGecko's CDN, resized by Next's own image optimizer (only these hosts, so it isn't an open proxy).
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'coin-images.coingecko.com' },
      { protocol: 'https', hostname: 'assets.coingecko.com' },
    ],
    minimumCacheTTL: 7 * 86_400,
  },
  poweredByHeader: false,
  // Every page: HTTPS only, never inside another site's frame (its hold buttons move money), no MIME sniffing,
  // no referrer beyond the origin, and no camera, microphone or location. HSTS leaves subdomains alone.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
  // The pitch deck is one plain page of its own (public/deck), at an address short enough to say out loud.
  async rewrites() {
    return [{ source: '/deck', destination: '/deck/index.html' }]
  },
  // Old addresses keep working. What the lessons taught is on the chart now, where you set up a trade.
  async redirects() {
    return [
      { source: '/live', destination: '/account' },
      { source: '/learn/:path*', destination: '/trade' },
      { source: '/playbook', destination: '/trade' },
      { source: '/replays', destination: '/agent/trades' },
    ].map(x => ({ ...x, permanent: false }))
  },
}

export default nextConfig
