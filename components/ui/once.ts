'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { tell, wrong } from './tell'

/**
 * Runs one thing at a time. From the press until its promise settles, more presses do nothing; when it wasn't a promise,
 * for `rest` ms (0: every press counts). `false` says nothing was done, so the next press counts at once. A promise that
 * fails is never silent: unless the caller caught it, its words are shown.
 */
export function useOnce(fn: (() => unknown) | undefined, rest = 0): [run: () => void, busy: boolean] {
  const on = useRef(false)
  const here = useRef(true)
  const latest = useRef(fn)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    latest.current = fn
  })
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const run = useCallback(() => {
    if (on.current) return
    on.current = true
    const done = () => {
      on.current = false
      if (here.current) setBusy(false)
    }
    try {
      const out = latest.current?.()
      if (out instanceof Promise) {
        setBusy(true)
        out.then(done, e => (done(), tell(wrong(e), 'error')))
      } else if (rest && out !== false) setTimeout(done, rest)
      else on.current = false
    } catch (e) {
      done()
      tell(wrong(e), 'error')
    }
  }, [rest])
  return [run, busy]
}
