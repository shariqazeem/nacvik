import { notFound } from 'next/navigation'
import { ChartLab } from './ChartLab'

/** For looking at the chart by itself, on live candles. Not a page of the app: it answers 404 when it's live. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  return <ChartLab q={await searchParams} />
}
