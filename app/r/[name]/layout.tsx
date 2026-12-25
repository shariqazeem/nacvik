import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { PublicOne } from '@/components/screens/public/who'
import { publicNames } from '@/lib/agent/public'
import { one } from './one'

export const dynamic = 'force-dynamic'

/** Whose pages these are, read on the server, so each of them arrives filled. A name with no public agent answers 404. */
export default async function Layout({ params, children }: { params: Promise<{ name: string }>; children: ReactNode }) {
  const { name } = await params
  const a = one(name)
  if (!a) notFound()
  return (
    <PublicOne first={a} alone={publicNames(2).length < 2}>
      {children}
    </PublicOne>
  )
}
