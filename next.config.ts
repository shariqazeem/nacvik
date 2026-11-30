import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Deploys build into .next-new while the live server keeps serving .next, then swap.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  outputFileTracingRoot: process.cwd(),
  devIndicators: false,
  // Native modules stay on the server and out of the bundle.
  serverExternalPackages: ['better-sqlite3'],
  eslint: { ignoreDuringBuilds: true },
}

export default nextConfig
