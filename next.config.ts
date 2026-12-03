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
}

export default nextConfig
