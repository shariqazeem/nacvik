import type { MetadataRoute } from 'next'
import { publicNames } from '@/lib/agent/public'

// Public agents come and go, so the list is read on each request.
export const dynamic = 'force-dynamic'

const site = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100').replace(/\/+$/, '')

/** The pages anyone can open, and every agent its trader made public (/r/<name>). Your account isn't one. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages: MetadataRoute.Sitemap = [
    { url: `${site}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${site}/trade`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${site}/learn`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${site}/learn/moves`, changeFrequency: 'daily', priority: 0.5 },
    { url: `${site}/agents`, changeFrequency: 'daily', priority: 0.6 },
    { url: `${site}/how`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${site}/read`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${site}/agent`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${site}/markets`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${site}/risks`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${site}/privacy`, changeFrequency: 'monthly', priority: 0.3 },
  ]
  let agents: MetadataRoute.Sitemap = []
  try {
    agents = publicNames().map(a => ({ url: `${site}/r/${a.name}`, lastModified: new Date(a.since * 1000), changeFrequency: 'daily' as const, priority: 0.6 }))
  } catch {
    // The database is unreadable for a moment: the pages alone are still a good map.
  }
  return [...pages, ...agents]
}
