'use client'

import { useEffect, useState } from 'react'
import { stage } from '@/components/stage'
import { Btn, cash, Do, Hold, Main, Roll, Wrong } from '@/components/ui/kit'
import { wholeWords } from '@/components/screens/past/words'
import type { Answer, Proposal } from '@/lib/client/agent'
import { usd } from '@/lib/client/format'
import { only, useMeant } from './meant'
import { lossOf, sizeOf } from './facts'
import { Figures } from './Figures'
import type { AskState } from './useAsk'

/** Your agent asks for a yes: its trade with your money, three things you'd change about it, and the answer. A yes is held. */
export function Asks({ ask, p, fee, trend, money }: {
  ask: AskState
  p: Proposal
  /** What each side of a trade costs, as a share of its size. */
  fee: number
  /** The trend isn't on its side, and waiting for it is something you could ask of it. */
  trend: boolean
  money: string
}) {
  const { going, busy, answer } = ask
  const meant = useMeant(`ask${p.id}`)
  // While you hold, its wire comes out of the ring to where the trade will start. It stays there while the trade opens.
  useEffect(() => {
    if (!going) stage.reach(0)
  }, [going])
  useEffect(() => () => stage.reach(0), [])

  const size = p.marginUsd * p.leverage
  const fees = size * fee * 2
  /** What's in the loss at its stop, in the place of its size and of what it makes. */
  const [loss, setLoss] = useState(false)
  const makes = p.bestUsd != null
  const facts = loss ? lossOf({ size, loses: p.worstUsd, fees, dist: 0, slips: p.account === 'real' }, 'its') : [sizeOf(size, p.symbol, fees), { words: `Loses ${usd(p.worstUsd)} at its stop${makes ? `, makes ${usd(p.bestUsd!)}` : p.closes ? '' : ', no target'}` }]
  // The way out you gave it stays under either.
  if (p.closes) facts.push({ words: wholeWords(`${makes ? 'Or closes' : 'Closes'} ${p.closes}`) })
  const fixes: [Answer, string][] = [['smaller', 'Too big'], ...(trend ? [['wait-trend', 'Wait for the trend'] as [Answer, string]] : []), ['less-leverage', 'Too much leverage']]
  return (
    <Do>
      <div className="order" data-land tabIndex={-1}>
        <h2>
          {p.side === 'long' ? 'Long' : 'Short'} <Roll>{cash(p.marginUsd)}</Roll> at <Roll>{`${p.leverage}×`}</Roll>
        </h2>
        {going === 'checking' ? (
          <p className="plain">{ask.taken ? 'The exchange took it, and your account doesn’t show it yet.' : 'The exchange hasn’t answered yet. Your account will show whether it opened.'}</p>
        ) : (
          <ul className="facts">
            <li>
              <b>{money}, its trade</b>
            </li>
            {facts.map((f, i) => (
              <li key={i} className="num">
                <Figures fact={f} open={loss} onOpen={() => setLoss(!loss)} />
              </li>
            ))}
          </ul>
        )}
        {/* Said yes, they step back and keep their place: nothing moves under the finger that said it. */}
        <div className="fixes" role="group" aria-label="What you’d change" style={going ? { visibility: 'hidden' } : undefined}>
          {fixes.map(([a, words]) => (
            <button key={a} type="button" disabled={busy != null} aria-busy={busy === a || undefined} style={busy && busy !== a ? { opacity: 0.45 } : undefined} onClick={() => void answer(a)}>
              {words}
            </button>
          ))}
        </div>
      </div>
      <Wrong>{ask.no}</Wrong>
      <Main>
        <Hold
          onHeld={() => (meant(0) ? void answer('place') : undefined)}
          onHolding={k => void (going || stage.reach(k))}
          sure="Press again to say yes"
          busy={going != null}
          disabled={busy != null && busy !== 'place'}
          doing={going === 'checking' ? 'Checking if it went through' : 'Opening'}
        >
          Hold to say yes
        </Hold>
        {!going && (
          <Btn {...only(meant)} soft busy={busy === 'skip'} disabled={busy != null && busy !== 'skip'} onPress={() => void answer('skip')}>
            No
          </Btn>
        )}
      </Main>
    </Do>
  )
}
