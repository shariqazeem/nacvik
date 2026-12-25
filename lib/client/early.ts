'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * What somebody typed before the page was awake. A field arrives drawn by the server, and on a slow connection a person is
 * faster than the scripts behind it: their words stand in the field then, and nowhere in React, which would take them out
 * again the next time it draws. This hands them over, once, in the moment the page wakes.
 */
export function useEarly(field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, value: string, take: (words: string) => void) {
  const at = useRef({ value, take })
  useLayoutEffect(() => {
    const typed = field.current?.value ?? ''
    if (typed !== at.current.value) at.current.take(typed)
  }, [field])
}
