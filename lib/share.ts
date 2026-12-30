import type { Metadata } from 'next'

/** The picture every link to Nacvik shows: app/opengraph-image.png. */
const CARD = { url: '/opengraph-image.png', width: 1200, height: 630, alt: 'Nacvik, perps on Solana. Train the agent that trades for you.' }

/**
 * What a link to one page shows where it's shared: its own words, and the picture. A page's openGraph takes the place of
 * the whole site's, so one that names only its words shows no picture at all. `headline` is for a page whose name in the
 * tab says too little to somebody who has never been here.
 */
export const shared = ({ title, headline = `${title} · Nacvik`, description, path }: { title: string; headline?: string; description: string; path: string }): Metadata => ({
  title,
  description,
  openGraph: { title: headline, description, url: path, siteName: 'Nacvik', type: 'website', images: [CARD] },
  twitter: { card: 'summary_large_image', site: '@nacvik', title: headline, description, images: [CARD] },
  alternates: { canonical: path },
})
