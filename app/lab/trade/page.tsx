import { notFound } from 'next/navigation'
import { TradeLab } from './TradeLab'

/** For looking at Trade before its address switches. Not a page of the app: it answers 404 when it's live. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  return <TradeLab q={await searchParams} />
}
