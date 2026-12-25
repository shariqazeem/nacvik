import { usd } from '@/lib/client/format'
import { cx, vars } from './cx'

const DIGITS = '0\n1\n2\n3\n4\n5\n6\n7\n8\n9'

/**
 * A number that rolls to its new value: for one that changes now and then, like a balance or an order's amount. Give it the finished words, "$1,012.40": digits roll, the rest stands still, and
 * every digit is as wide as every other, so nothing beside it moves. A screen reader gets the words.
 */
export function Roll({ children, className }: { children: string; className?: string }) {
  const n = children.length
  return (
    <span className={cx('roll', className)}>
      <span className="sr">{children}</span>
      {/* Counted from the right, so the cents stay the cents when the dollars get a digit longer. */}
      {[...children].map((c, i) =>
        /\d/.test(c) ? (
          <u key={n - i} className="dig" style={vars({ '--d': c })} aria-hidden>
            <u>{DIGITS}</u>
          </u>
        ) : (
          <u key={`${n - i}${c}`} aria-hidden>
            {c}
          </u>
        ),
      )}
    </span>
  )
}

/** Green when it made money, red when it lost, ink when it's neither. */
export const tone = (n: number | null | undefined) => (n == null || Math.abs(n) < 0.005 ? '' : n > 0 ? 'up' : 'down')

/** An amount without cents it doesn't have: $1,000, $212.40. */
export const cash = (n: number) => usd(n).replace(/\.00$/, '')

/** What something made or lost: signed, and in its colour. It never rolls: with the price moving it, you could never read it. */
export const Money = ({ n, className }: { n: number | null | undefined; className?: string }) => <span className={cx('num money', tone(n), className)}>{usd(n, { sign: true })}</span>

/** Whose money it is, beside every button that spends some: "Real USDC, $212.40" or "Practice money, $1,000". */
export function Whose({ real, amount }: { real: boolean; amount?: number | null }) {
  return (
    <>
      {real ? 'Real USDC' : 'Practice money'}
      {amount != null && (
        <>
          , <span className="num money">{cash(amount)}</span>
        </>
      )}
    </>
  )
}
