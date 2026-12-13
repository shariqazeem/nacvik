import type { Metadata } from 'next'
import { Receive } from '@/components/nacvik/desk/PassOn'

export const metadata: Metadata = { title: 'An agent, passed on to you', robots: { index: false } }

/** What a link passes on, before you connect anything, and taking it. */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return <Receive code={code} />
}
