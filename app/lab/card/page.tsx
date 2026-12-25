import { notFound } from 'next/navigation'
import { Card } from './Card'

/** What a link to Nacvik shows. Photographed once at 1200×630 into app/opengraph-image.png. Not a page of the app. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Card />
}
