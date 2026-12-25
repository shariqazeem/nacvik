import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { PublicOne } from '@/components/screens/public/who'
import { madeOf } from '../made'

/** For looking at a public agent's pages while they're built (example, ready, learning, little, test, none, wallet; `little` is the only one in public). It answers 404 when it's live. */
export default async function Layout({ params, children }: { params: Promise<{ name: string }>; children: ReactNode }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { name } = await params
  return (
    <PublicOne first={madeOf(name)} base={`/lab/r/${name}`} made alone={name === 'little'}>
      {children}
    </PublicOne>
  )
}
