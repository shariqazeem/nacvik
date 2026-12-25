'use client'

import { Btn, Do, Main, X } from '@/components/ui/kit'
import { onlySkip, wayOn } from './fate'
import { only, useMeant } from './meant'
import type { Next } from './Rest'

/** It was refused, and nothing was sent: the reason in its own words, and the way back. It never goes again by itself. */
export function Failed({ title, words, back, onAgain, onLeave, onSkip, onNext }: {
  title: string
  words: string
  /** Where the button leads. null when there's nothing to go back to. */
  back: string | null
  onAgain: () => void
  /** Away from it altogether. A question of its own is still there, so for that there's only the way back. */
  onLeave?: () => void
  /** Says no to its question. */
  onSkip?: () => void
  onNext: (n: Next) => void
}) {
  const skip = onlySkip(words) ? onSkip : undefined
  const on = wayOn(words)
  const main = skip ? 'Skip it' : (on?.words ?? back)
  const meant = useMeant('failed')
  return (
    <Do>
      <div className="order" data-land tabIndex={-1} role="alert">
        <h2>{title}</h2>
        <p className="plain">{words}</p>
      </div>
      <Main>
        {main ? (
          <>
            <Btn
              {...only(meant)}
              onPress={() => {
                onAgain()
                if (skip) skip()
                else if (on) onNext(on.next)
              }}
            >
              {main}
            </Btn>
            {onLeave ? <X label="Leave it" onPress={onLeave} /> : back && main !== back && <X label={back} onPress={onAgain} />}
          </>
        ) : (
          <Btn {...only(meant)} soft onPress={onLeave ?? onAgain}>
            Leave it
          </Btn>
        )}
      </Main>
    </Do>
  )
}
