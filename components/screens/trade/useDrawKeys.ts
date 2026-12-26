'use client'

import { useEffect, useRef } from 'react'
import type { Tool } from '@/components/stage/chart'
import type { Marking } from './useMarking'

/** The keys people know from other charts: a line, a level, a Fib. */
const HOLD_ALT: Record<string, Tool> = { KeyT: 'trend', KeyH: 'level', KeyF: 'fib' }
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))

/** Keys for drawing, wherever you are on the page: take it back, do it again, take one away. `on`: nothing lies over the chart. `free`: you can draw. */
export function useDrawKeys(m: Marking, { on, free }: { on: boolean; free: boolean }) {
  const now = useRef({ m, on, free })
  now.current = { m, on, free }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const { m, on, free } = now.current
      if (!on || e.defaultPrevented || typing(e.target)) return
      const cmd = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (cmd && !e.altKey && (k === 'z' || (k === 'y' && !e.shiftKey))) {
        const act = k === 'y' || e.shiftKey ? m.redo : m.undo
        if (!act) return
        void act()
      } else if (!cmd && (e.key === 'Backspace' || e.key === 'Delete') && m.one && m.chosen !== 'note') void m.remove(m.one.id)
      else if (e.altKey && !cmd && !e.shiftKey && free && HOLD_ALT[e.code]) m.pick(HOLD_ALT[e.code])
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
}
