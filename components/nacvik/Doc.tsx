import Link from 'next/link'
import type { ReactNode } from 'react'
import { Logo } from './Shell'

/**
 * The frame for Nacvik's plain pages (/risks, /privacy): the public page's header, one column to read, and
 * on a desktop the sections beside it, so a long page is one glance to navigate. Rendered on the server.
 */
export function DocPage({ kicker, title, lead, toc, other, children }: { kicker: string; title: string; lead: ReactNode; toc: { id: string; title: string }[]; other: { href: string; label: string }; children: ReactNode }) {
  return (
    <div className="min-h-[100dvh]" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-doc>
      <header className="sticky top-0 z-30" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="mx-auto max-w-[1180px] px-5 lg:px-10 h-[57px] lg:h-[64px] flex items-center justify-between gap-3">
          <Link href="/" aria-label="Nacvik">
            <Logo size={20} />
          </Link>
          <Link href="/" className="press h-10 px-4 rounded-full text-[14px] font-semibold flex items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Start practising
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-8 lg:pt-14 pb-20 lg:grid lg:grid-cols-[200px_minmax(0,680px)] lg:gap-20">
        <nav className="hidden lg:block" aria-label="On this page">
          <div className="sticky top-[104px]">
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em]" style={{ color: 'var(--ink-3)' }}>
              On this page
            </p>
            <ol className="mt-3 grid gap-0.5">
              {toc.map(t => (
                <li key={t.id}>
                  <a href={`#${t.id}`} className="block py-1.5 text-[14px] leading-snug hover:underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
                    {t.title}
                  </a>
                </li>
              ))}
            </ol>
            <Link href={other.href} className="mt-6 inline-block text-[14px] font-semibold underline underline-offset-[3px]">
              {other.label}
            </Link>
          </div>
        </nav>
        <article className="min-w-0">
          <p className="text-[13px] font-semibold" style={{ color: 'var(--ink-3)' }}>
            {kicker}
          </p>
          <h1 className="sent mt-2 text-[30px] lg:text-[42px] leading-[1.08] [text-wrap:balance]">{title}</h1>
          <p className="mt-4 text-[17px] leading-[1.55] [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }}>
            {lead}
          </p>
          {children}
          <footer className="mt-14 pt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]" style={{ borderTop: '1px solid var(--line)', color: 'var(--ink-3)' }}>
            <span>Updated 4 December 2026</span>
            <Link href={other.href} className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
              {other.label}
            </Link>
            <Link href="/" className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
              Back to Nacvik
            </Link>
          </footer>
        </article>
      </main>
    </div>
  )
}

/** One part of a plain page, with an anchor for the side list. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-10 lg:mt-12 pt-8 scroll-mt-[88px]" style={{ borderTop: '1px solid var(--line)' }}>
      <h2 className="sent text-[21px] lg:text-[23px] leading-tight [text-wrap:balance]">{title}</h2>
      {children}
    </section>
  )
}

export function P({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 text-[15.5px] leading-[1.62] [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }}>
      {children}
    </p>
  )
}

/** A short row of facts, each one a chip: the numbers a section is about, readable at a glance. */
export function Facts({ items }: { items: string[] }) {
  return (
    <ul className="mt-4 flex flex-wrap gap-2">
      {items.map(i => (
        <li key={i} className="num h-9 px-3.5 rounded-full flex items-center text-[14px] font-semibold" style={{ border: '1px solid var(--line)', background: 'var(--panel)' }}>
          {i}
        </li>
      ))}
    </ul>
  )
}

/** Who gets what: a name, then what it sees. */
export function Who({ rows }: { rows: { name: string; text: ReactNode }[] }) {
  return (
    <dl className="mt-4 rounded-[18px] overflow-hidden" style={{ border: '1px solid var(--line)' }}>
      {rows.map((r, i) => (
        <div key={r.name} className="px-4 py-3.5 lg:grid lg:grid-cols-[150px_minmax(0,1fr)] lg:gap-5" style={{ borderTop: i ? '1px solid var(--line)' : undefined }}>
          <dt className="text-[14.5px] font-semibold">{r.name}</dt>
          <dd className="mt-1 lg:mt-0 text-[14.5px] leading-[1.55]" style={{ color: 'var(--ink-2)' }}>
            {r.text}
          </dd>
        </div>
      ))}
    </dl>
  )
}
