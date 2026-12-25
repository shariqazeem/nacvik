'use client'

import { useEffect, useState } from 'react'
import type { Example, ExampleState } from '@/lib/example'

let made: typeof import('@/lib/example') | null = null

/** The example agent (lib/example) in one of its three states; null until it has loaded, and while `state` is null. Loaded only when a screen asks for it. */
export function useExample(state: ExampleState | null): Example | null {
  const [ex, setEx] = useState<Example | null>(() => (state && made ? made.example(state) : null))
  useEffect(() => {
    if (!state) return setEx(null)
    let on = true
    void import('@/lib/example').then(m => {
      made = m
      if (on) setEx(m.example(state))
    })
    return () => {
      on = false
    }
  }, [state])
  return state ? ex : null
}
