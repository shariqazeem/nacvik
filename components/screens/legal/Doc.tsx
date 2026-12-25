import type { ReactNode } from 'react'
import { Btn, Col, Do, Go, Main, Page, Side } from '@/components/ui/kit'
import { Contents } from './Contents'
import './legal.css'

/**
 * A page to read: Risks, and what Nacvik keeps. The words are on the left, what's on the page is in the column, and the
 * one you're reading is in ink. No ring here: there's nothing of your agent's on it.
 */
export function Doc({ title, lead, contents, other, updated, children }: {
  title: string
  lead: ReactNode
  contents: { id: string; words: string }[]
  other: { href: string; words: string }
  /** When its words last changed. */
  updated: string
  children: ReactNode
}) {
  return (
    <Page flow className="doc">
      <Col>
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        {children}
        <p className="sub">Updated {updated}</p>
        <nav className="ends tall" aria-label="More">
          <Go href={other.href}>{other.words}</Go>
          <Go href="/trade">Go to Trade</Go>
        </nav>
      </Col>
      <Side>
        <Contents list={contents} />
        <Do className="wide">
          <p className="aside left">
            <Go href={other.href} className="link">
              {other.words}
            </Go>
          </p>
          <Main>
            <Btn href="/trade">Go to Trade</Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** One part of it, with an address of its own. */
export const Part = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section id={id}>
    <h2>{title}</h2>
    {children}
  </section>
)

/** The numbers a part is about, one to a line. */
export const Facts = ({ list }: { list: string[] }) => (
  <ul className="facts-of num">
    {list.map(x => (
      <li key={x}>{x}</li>
    ))}
  </ul>
)

/** Who gets what: a name, then what it sees. */
export const Who = ({ list }: { list: { name: string; words: ReactNode }[] }) => (
  <dl>
    {list.map(x => (
      <div key={x.name}>
        <dt>{x.name}</dt>
        <dd>{x.words}</dd>
      </div>
    ))}
  </dl>
)

export const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)
