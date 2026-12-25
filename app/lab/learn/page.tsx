import { notFound } from 'next/navigation'
import { Learn } from '@/components/screens/learn/Learn'

/** The six lessons, before /learn switches to them. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Learn />
}
