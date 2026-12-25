import type { ReactNode } from 'react'
import { Go } from '@/components/ui/kit'
import './under-ring.css'

/** Under the small ring, on every page about your agent: its name, and where it stands. A tap, on the ring too, goes to it. */
export function UnderRing({ name = 'Your agent', children, href = '/agent' }: { name?: string; children: ReactNode; href?: string }) {
  return (
    <Go className="its" href={href}>
      <b>{name}</b>
      <span>{children}</span>
    </Go>
  )
}
