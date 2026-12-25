'use client'

import { useSyncExternalStore } from 'react'

const never = () => () => {}

/**
 * False while the browser still matches the page with what the server sent, true right after. What only this browser knows
 * (candles kept for this tab, lessons begun here) is drawn from then on: any earlier, the page wouldn't be the one the
 * server drew, and all of it would be built again.
 */
export const useMatched = () => useSyncExternalStore(never, () => true, () => false)
