import { notFound } from 'next/navigation'
import { StageLab } from './StageLab'

/** For looking at the stage by itself, with the example agent on live candles. Not a page of the app: it answers 404 when it's live. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  return <StageLab q={await searchParams} />
}
