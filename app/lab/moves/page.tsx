import { notFound } from 'next/navigation'
import { Moves } from '@/components/screens/learn/Moves'

/** How a market moves, before it has an address of its own. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Moves />
}
