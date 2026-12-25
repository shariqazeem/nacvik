import { notFound } from 'next/navigation'
import { Ask } from '@/components/screens/ask/Ask'

/** /agent/ask in the new frame, until its address has it. It answers 404 when it's live. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Ask />
}
