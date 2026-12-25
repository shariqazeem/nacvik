import { notFound } from 'next/navigation'
import { Home } from '@/components/screens/home/Home'

/** The front page in the new frame, until / has it. Not a page of the app: it answers 404 when it's live. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Home />
}
