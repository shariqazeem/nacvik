import { notFound } from 'next/navigation'
import { PhoenixLab } from '@/components/live/PhoenixLab'
import { labOn } from '@/lib/phoenix/guard'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Phoenix lab', robots: { index: false, follow: false } }

/** The Phoenix lab (docs/phoenix-test.md): linked from nowhere, and a 404 unless PHOENIX_LAB=1 on the server. */
export default function PhoenixLabPage() {
  if (!labOn()) notFound()
  return <PhoenixLab />
}
