import { notFound } from 'next/navigation'
import { Read } from '@/components/screens/read/Read'

/** Read any trader, before its address switches to it. Not a page of the app: it answers 404 when it's live. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Read />
}
