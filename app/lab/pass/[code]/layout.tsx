import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { NoLink } from '@/components/screens/public/Taking'
import { PassedOne } from '@/components/screens/public/who'

/** A link's pages in the new frame, for looking at them while they're built: the browser is told what's in it. It answers 404 when it's live. */
export default async function Layout({ params, children }: { params: Promise<{ code: string }>; children: ReactNode }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { code } = await params
  return (
    <PassedOne code={code} base={`/lab/pass/${code}`} none={<NoLink />}>
      {children}
    </PassedOne>
  )
}
