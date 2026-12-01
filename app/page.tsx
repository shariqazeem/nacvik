import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { HardDay } from '@/components/day/HardDay'
import { COOKIE, walletOf } from '@/lib/session'

/** A stranger lands inside a Hard Day, no account needed; anyone already practising goes to their trades. */
export default async function Page() {
  const jar = await cookies()
  if (walletOf(jar.get(COOKIE)?.value)) redirect('/trade')
  return <HardDay mode="free" onFirstScreen />
}
