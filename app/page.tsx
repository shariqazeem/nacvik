import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { HardDay } from '@/components/day/HardDay'
import { COOKIE, walletOf } from '@/lib/session'

/** A stranger lands inside a Hard Day, no account needed; anyone who has started goes to their Hard Days. */
export default async function Page() {
  const jar = await cookies()
  if (walletOf(jar.get(COOKIE)?.value)) redirect('/day')
  return <HardDay mode="free" onFirstScreen />
}
