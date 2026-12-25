import { cache } from 'react'
import { publicAgent } from '@/lib/agent/public'
import type { PublicAgent } from '@/lib/client/agent'

/** The name as typed in the address; a malformed one is shown as it came, and matches no agent. */
export const decode = (name: string) => {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** The public agent by that name, read once however many parts of the page ask. Null: there's none. */
export const one = cache((name: string): PublicAgent | null => {
  try {
    return publicAgent(decode(name))
  } catch {
    return null
  }
})
