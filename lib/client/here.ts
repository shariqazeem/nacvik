'use client'

import { useCallback, useEffect, useRef } from 'react'

/**
 * Whether what asked is still on the page. An answer can take half a minute, and by then you may be somewhere else: the
 * address, the scroll and where you go next are that page's, not the one's that asked.
 */
export function useHere(): () => boolean {
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  return useCallback(() => here.current, [])
}
