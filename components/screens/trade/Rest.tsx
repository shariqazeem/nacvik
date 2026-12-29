'use client'

import { Beside } from '@/components/stage'
import { Btn, Do, Main, TextLink } from '@/components/ui/kit'
import { cash } from '@/components/ui/Numbers'
import type { Side } from '@/lib/practice/math'
import type { Gate } from './gate'
import { only, useMeant } from './meant'

export type Next = 'connect' | 'add' | 'approve' | 'limits' | 'markets'

/** Nothing open and nothing in your hand: the two ways to start, or why there's nothing to start here. */
export function Rest({ symbol, gate, money, add, newcomer, example, hint, coming, out, onSide, onNext, onPick, onAgain }: {
  symbol: string
  gate: Gate
  /** Whose money it is, in the words that stand by the buttons. */
  money: string
  /** There's none of your own here yet: the way to add some stands beside it. */
  add: string | null
  newcomer: boolean
  example: boolean
  /** The dot on the chart can be pulled, and you never have. */
  hint: boolean
  /** USDC on its way into your account. */
  coming: number | null
  /** The practice day has run out. */
  out: boolean
  onSide: (s: Side) => void
  onNext: (n: Next) => void
  onPick: (id: string) => void
  onAgain: () => void
}) {
  // A yes to its question that's still held when the question's time is over doesn't become a trade of yours, and neither
  // does the second half of a double tap on `Trade again`.
  const meant = useMeant('rest')
  if (gate.is === 'shut' || out) {
    const back = gate.is === 'shut' ? gate.back : null
    return (
      <Do>
        <div className="order" data-land tabIndex={-1}>
          <p className="plain">{gate.is === 'shut' ? gate.words : 'That was the whole day. Start it again to trade it another way.'}</p>
        </div>
        <Main>
          {gate.is !== 'shut' ? (
            <Btn onPress={onAgain}>Start it again</Btn>
          ) : back ? (
            <Btn soft onPress={() => onPick(back.id)}>
              {back.words}
            </Btn>
          ) : (
            <Btn soft onPress={() => onNext(gate.limits ? 'limits' : 'markets')}>
              {gate.limits ? 'See your limits' : 'Choose a market'}
            </Btn>
          )}
        </Main>
      </Do>
    )
  }
  return (
    <>
      <Do>
        {newcomer && !example && (
          <div className="both">
            <span>
              You make money
              <br />
              if {symbol} goes up
            </span>
            <span>
              You make money
              <br />
              if {symbol} goes down
            </span>
          </div>
        )}
        {money && (
          <p className="aside left num">
            {money}
            {coming != null ? `. ${cash(coming)} on its way` : add ? <>. <TextLink onPress={() => onNext('add')}>{add}</TextLink></> : null}
          </p>
        )}
        <Main>
          {example ? (
            <Btn href="/agent" out>
              Train your own
            </Btn>
          ) : (
            <>
              <Btn {...only(meant, 250)} onPress={() => onSide('long')}>
                Long
              </Btn>
              <Btn {...only(meant, 250)} onPress={() => onSide('short')}>
                Short
              </Btn>
            </>
          )}
        </Main>
      </Do>
      {hint && (
        <Beside at="hint" aria-hidden>
          <span className="wide">
            Pull down to long,
            <br />
            up to short
          </span>
          {/* A phone's chart has no room for more, and its two buttons are right below. */}
          <span className="tall">Pull to trade</span>
        </Beside>
      )}
    </>
  )
}
