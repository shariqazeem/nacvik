'use client'

import { useHx } from './state'

/** An account: your wallet is signed in, or a development preview stands in for one. */
export function useAccount() {
  const { v } = useHx()
  return (v.signedIn && !v.guest) || Boolean(v.preview)
}
