import { redirect } from 'next/navigation'

/** Real money lives in Account now. */
export default function LivePage() {
  redirect('/account')
}
