'use client'

import { useAlong } from '@/lib/client/marks'

/** What you drew before you had an account goes to it the moment you sign in, with the alerts on it, on whatever page that is (lib/client/marks.ts). */
export default function Along() {
  useAlong()
  return null
}
