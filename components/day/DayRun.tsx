'use client'

import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import type { DayView } from '@/lib/client/days'
import { Reveal } from './Reveal'

/** One of your finished days, opened again from your record: its reveal, as it was. */
export function DayRun({ id }: { id: number }) {
  const router = useRouter()
  const q = useQuery({
    queryKey: ['day-run', id],
    queryFn: async () => {
      const r = await fetch(`/api/days/${id}`, { cache: 'no-store' })
      const body = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((body as { error?: string }).error ?? 'That day isn’t here.')
      return body as DayView
    },
    enabled: Number.isInteger(id) && id > 0,
    retry: false,
  })
  if (q.data?.done && q.data.result && q.data.reveal) return <Reveal view={q.data} onAgain={() => router.push('/day/play')} />
  if (q.data && !q.data.done) {
    router.replace(`/day/play?mode=${q.data.mode}`)
    return null
  }
  return (
    <div className="max-w-[720px] mx-auto px-4 pt-10 pb-28">
      {q.isError ? <p className="text-[15px] text-ink-2">{q.error instanceof Error ? q.error.message : 'That day isn’t here.'}</p> : <div className="h-[420px] rounded-[22px] bg-paper-2 animate-pulse" />}
    </div>
  )
}
