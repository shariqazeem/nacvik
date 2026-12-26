'use client'

import { useStart } from '@/lib/client/start'

/**
 * What you showed it before you had an account goes to it the moment you sign in, on whatever page that is, so your agent
 * practises with it. The newer of the two is kept (lib/client/start.ts).
 */
export default function Kept() {
  useStart()
  return null
}
