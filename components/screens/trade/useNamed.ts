'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'

/**
 * What the address names on this chart, when a notice or your list of alerts brought you here (lib/alertplace.ts): a line of
 * yours by its price, an indicator's signal by its key, or a strategy you typed by its own. Once you've been shown it (`seen`), it's gone from the address:
 * a reload, or another market, doesn't bring it up again, and the same one can lead here a second time.
 */
export function useNamed() {
  const params = useSearchParams()
  // The router listens to the address only after a page's first effects. Taken out of it before that, it would still be named
  // here, and Back would lead nowhere.
  const [listens, setListens] = useState(false)
  useEffect(() => setListens(true), [])
  /** The address you were shown it from. The next one names something anew, also in the same words. */
  const [shown, setShown] = useState<unknown>(null)
  const seen = useCallback(() => {
    setShown(params)
    const p = new URLSearchParams(window.location.search)
    p.delete('line')
    p.delete('study')
    p.delete('typed')
    // Without a state of its own: only then Next hears of it, and a link to the same address leads here again.
    window.history.replaceState(null, '', `${window.location.pathname}${p.size ? `?${p}` : ''}${window.location.hash}`)
  }, [params])
  const anew = listens && params !== shown
  return { line: (anew && Number(params.get('line'))) || null, study: anew ? params.get('study') : null, typed: anew ? params.get('typed') : null, seen }
}
