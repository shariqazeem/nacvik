import { notFound } from 'next/navigation'
import { Markets } from '@/components/screens/markets/Markets'

/** Every market, before /markets switches to it. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Markets />
}
