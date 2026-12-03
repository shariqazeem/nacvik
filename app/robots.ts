import type { MetadataRoute } from 'next'

const site = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100').replace(/\/+$/, '')

/** Every page may be read; the API and the private Phoenix lab aren't pages. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/api/', '/live/lab'] }],
    sitemap: `${site}/sitemap.xml`,
  }
}
