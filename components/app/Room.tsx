'use client'

import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { stage, type At } from '@/components/stage'

/**
 * A box exactly over the stage's room, where a page has its own drawing: for pointing at what's drawn there, and for what a
 * hand can move on it. It follows the stage after every frame, and React doesn't render for it. `pad`: how much further it
 * goes, up and down. Its children are placed from its top left corner, like the drawing's.
 */
export function Room({ pad = 0, every, children, ...rest }: { pad?: number; every?: (at: At) => void; children?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const el = useRef<HTMLDivElement>(null)
  const each = useRef(every)
  each.current = every
  useLayoutEffect(
    () =>
      stage.follow(at => {
        const s = el.current?.style
        if (!s) return
        const { room } = at
        const put = (k: 'left' | 'top' | 'width' | 'height', px: number) => {
          const to = `${Math.round(px)}px`
          if (s[k] !== to) s[k] = to
        }
        put('left', room.x)
        put('top', room.y0 - pad)
        put('width', room.w)
        put('height', room.y1 - room.y0 + pad * 2)
        each.current?.(at)
      }),
    [pad],
  )
  return (
    <div ref={el} style={{ position: 'absolute' }} {...rest}>
      {children}
    </div>
  )
}
