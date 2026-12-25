'use client'

import { createContext, useContext, useEffect, useState } from 'react'

/** The second the server rendered the page. The browser's first render uses it too, so clocks are the same on both. */
export const RenderedAt = createContext<number | null>(null)
let hydrating = true

/** The current second, ticking. */
export function useNow(everyMs = 1000): number {
  const rendered = useContext(RenderedAt)
  const [now, setNow] = useState(() => (hydrating && rendered != null ? rendered : Math.floor(Date.now() / 1000)))
  useEffect(() => {
    hydrating = false
    setNow(Math.floor(Date.now() / 1000))
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return now
}
