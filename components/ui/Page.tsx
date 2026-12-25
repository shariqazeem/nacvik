import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from './cx'

/**
 * A page: the thing on the left, one column on the right that says what it is and ends in the main button. On a phone the
 * thing is on top, the words under it, the button along the bottom. CSS puts them there (nacvik.css, "a page"), so the
 * server's page and the browser's are the same.
 *
 *   <Page>                      the stage shows through; it's exactly one screen
 *     <Say>…</Say>              big words at the bottom left
 *     <Side>
 *       <Who>…</Who>            top of the column
 *       <Do>…<Main>…</Main></Do>   bottom of it
 *     </Side>
 *   </Page>
 *
 *   <Page flow>                 a page of words: it can be longer than the screen
 *     <Col>…</Col>              on the left, and it scrolls
 *     <Side>…</Side>            stays where it is; on a phone its button stays at the bottom
 *   </Page>
 *
 * While there's one thing to do in the middle of it (connect a wallet, add USDC, change a limit), the frame puts that in
 * the column in place of the page's own words, and the page keeps everything it had (components/app/column.tsx).
 */
type P = HTMLAttributes<HTMLDivElement> & { children?: ReactNode; [k: `data-${string}`]: string | undefined }

export function Page({ flow, still, className, ...rest }: P & {
  /** Words, not the stage: it can be longer than the screen. */
  flow?: boolean
  /** Its words don't rise into place. */
  still?: boolean
}) {
  return <div className={cx('page', flow && 'flow', still && 'set', className)} {...rest} />
}

const part = (cls: string, name: string) => {
  const C = ({ className, ...rest }: P) => <div className={cx(cls, className)} {...rest} />
  C.displayName = name
  return C
}
export const Say = part('say', 'Say')
export const Col = part('col', 'Col')
export const Side = part('side', 'Side')
export const Who = part('who', 'Who')
export const Do = part('do', 'Do')
/** The main button, or the main one and a quieter one. Always the last thing in Do. */
export const Main = part('main', 'Main')
