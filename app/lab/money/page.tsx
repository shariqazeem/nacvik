import { notFound } from 'next/navigation'
import { MoneyLab } from './MoneyLab'

/** For looking at the money steps over a plain page. Not a page of the app: it answers 404 when it's live. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <MoneyLab />
}
