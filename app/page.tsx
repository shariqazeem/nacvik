import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { Home } from '@/components/home/Home'
import { COOKIE, walletOf } from '@/lib/session'

/** New visitors get the first screen; anyone already practising goes straight to their trades. */
export default async function Page() {
  const jar = await cookies()
  if (walletOf(jar.get(COOKIE)?.value)) redirect('/trade')
  return <Home />
}
