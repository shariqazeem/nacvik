'use client'

import { useEffect, type RefObject } from 'react'
import { stage } from '@/components/stage'

/** Down to here the ring may reach when the words beside it (`.its` in app/nacvik.css) begin to come: it's past them before they can be read. */
const ABOVE = { phone: 196, short: 238, laptop: 284 }

/**
 * On its way to the corner the ring goes over the words that stand there. They wait until it has passed: the frame says so
 * with `data-passing`, and no page has to know.
 */
export function usePassing(root: RefObject<HTMLElement | null>) {
  useEffect(
    () =>
      stage.follow(({ H, phone, ring }) => {
        const el = root.current
        const on = ring.a > 0.02 && ring.y + ring.out > (phone ? ABOVE.phone : H < 700 ? ABOVE.short : ABOVE.laptop)
        if (el && el.hasAttribute('data-passing') !== on) el.toggleAttribute('data-passing', on)
      }),
    [root],
  )
}
