import type { ReactNode } from 'react'
import { NoLink } from '@/components/screens/public/Taking'
import { PassedOne } from '@/components/screens/public/who'
import { passInfo } from '@/lib/agent/pass'

export const dynamic = 'force-dynamic'

/** What a link passes on, read on the server, so its pages arrive filled. It's open to anyone holding the link; never the wallet. */
export default async function Layout({ params, children }: { params: Promise<{ code: string }>; children: ReactNode }) {
  const { code } = await params
  return (
    <PassedOne code={code} first={passInfo(code)} none={<NoLink />}>
      {children}
    </PassedOne>
  )
}
