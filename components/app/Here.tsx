'use client'

import { useStillHere } from '@/lib/client/alerts'

/** What you wait for ends thirty days after you were last here, and any page is here. */
export default function Here() {
  useStillHere()
  return null
}
