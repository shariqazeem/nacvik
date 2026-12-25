import { notFound } from 'next/navigation'
import { Lost } from '@/components/screens/legal/Lost'
import { Privacy } from '@/components/screens/legal/Privacy'
import { Risks } from '@/components/screens/legal/Risks'
import { FailedLab } from './FailedLab'

/** The pages of words, before their addresses switch: Risks, ?of=privacy, ?of=lost and ?of=failed. */
export default async function Page({ searchParams }: { searchParams: Promise<{ of?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { of } = await searchParams
  if (of === 'lost') return <Lost />
  if (of === 'failed') return <FailedLab />
  return of === 'privacy' ? <Privacy /> : <Risks />
}
