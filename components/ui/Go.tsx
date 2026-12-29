'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, type AnchorHTMLAttributes, type ReactNode } from 'react'

/** What stays in the address from page to page: a labelled example, and a development preview. */
const KEPT = ['demo', 'preview'] as const

/** The address of a page, with what's kept: in an example, to('/agent') is '/agent?demo=ready'. Home is the way out of it. */
export function useTo() {
  const q = useSearchParams()
  const kept = KEPT.map(k => [k, q.get(k)] as const).filter(([, v]) => v)
  const key = kept.map(([k, v]) => `${k}=${v}`).join('&')
  return useCallback(
    (href: string) => {
      if (!key || !href.startsWith('/')) return href
      const [rest, hash] = href.split('#')
      const [path, qs] = rest.split('?')
      const p = new URLSearchParams(qs)
      for (const [k, v] of new URLSearchParams(key)) if (!p.has(k) && !(path === '/' && k === 'demo')) p.set(k, v)
      return `${path}${p.size ? `?${p}` : ''}${hash ? `#${hash}` : ''}`
    },
    [key],
  )
}

type A = { href: string; children: ReactNode; /** Out of the example: nothing of it is taken along. */ out?: boolean } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>

/** A link. The page behind it is fetched when you reach for it, so it's there when you let go. */
export function Go({ href, children, out, ...rest }: A) {
  const to = useTo()
  const router = useRouter()
  if (!href.startsWith('/'))
    return (
      <a href={href} {...(href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})} {...rest}>
        {children}
      </a>
    )
  const at = out ? href : to(href)
  const warm = () => router.prefetch(at)
  return (
    <Link href={at} prefetch={false} onPointerEnter={warm} onPointerDown={warm} onFocus={warm} {...rest}>
      {children}
    </Link>
  )
}
