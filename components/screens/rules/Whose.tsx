'use client'

import { useState } from 'react'
import { useHx } from '@/components/app/state'
import { Btn, Go, Money, tell, TextLink, Twice } from '@/components/ui/kit'
import { useKeepInherited, useKeepTaught, useTaught } from '@/lib/client/agent'
import { count, dayOf } from '../past/words'
import type { RulesView } from './useRules'

/**
 * Under the ring: whose rules these are, in a line, what whoever wrote them says about them, and the others it could go
 * by. Changing whose starts its practice again and can take your money away from it, so that asks twice and says so.
 */
export function Whose({ r }: { r: RulesView }) {
  const stranger = r.name !== 'Your agent'
  const { whose, theirs, taught } = r
  const day = (sec: number) => {
    const d = dayOf(sec)
    return d === 'Today' || d === 'Yesterday' ? d.toLowerCase() : d
  }
  return (
    <>
      <div className="its">
        <b>
          <Go href="/agent">{stranger ? r.name : whose === 'basics' && r.state === 'here' ? (r.shown ? 'What you showed it' : 'The basics') : 'Its rules'}</Go>
        </b>
        {r.state !== 'here' ? null : whose === 'trades' ? (
          <Go className="from" href="/agent/trades?of=yours">
            {stranger ? 'Its rules, from' : 'From'} {r.from} {stranger ? 'trades' : 'of your trades'}
          </Go>
        ) : (
          <span>{whose === 'words' ? `Your own words, ${day(taught!.at)}` : whose === 'theirs' ? `${theirs!.name}’s, passed on ${day(theirs!.at)}` : 'Until it has your rules'}</span>
        )}
      </div>
      {r.state === 'here' && !stranger && <About r={r} />}
      {stranger && r.headline && (
        <div className="whose">
          <p>{r.headline}</p>
        </div>
      )}
    </>
  )
}

function About({ r }: { r: RulesView }) {
  const { v } = useHx()
  const given = useTaught().data
  const words = useKeepTaught()
  const passed = useKeepInherited()
  const [drop, setDrop] = useState(false)
  const { whose, theirs, taught } = r
  const testing = v.real.test != null && v.real.test.endedAt == null
  const ends = r.its === 'Trading' ? 'it stops trading your money' : testing ? 'its live test ends' : 'its practice starts again'
  const sure = `Switch, and ${ends}`
  // What the server says about it is the message: it knows whether there's a strategy to go to.
  const byWords = () => words.mutateAsync('given').then(a => tell(a.said))
  const byTrades = () => words.mutateAsync('trades').then(a => tell(a.said))
  const nothing = !r.headline && whose === 'trades' && !taught && !theirs
  if (whose === 'basics' || nothing) return null
  return (
    <div className="whose">
      {whose === 'trades' && r.headline && <p>{r.headline}</p>}
      {whose === 'words' && given && <p className="quoted">“{given.words}”</p>}
      {whose === 'words' && r.settings.some(x => x.filled) && <p className="grey">In grey, what you didn’t say: it’s from the basics.</p>}
      {whose === 'theirs' && (
        <p>
          From{' '}
          <Go className="link" href="/agent/trades?of=theirs">
            {count(theirs!.trades, 'trade')}
          </Go>{' '}
          that made <Money n={theirs!.pnl} />, {theirs!.wins} won.
        </p>
      )}
      {!r.example && (
        <div className="acts">
          {whose === 'words' && (
            <Twice short soft sure={sure} doing="Switching" onSure={byTrades}>
              Go by your trades again
            </Twice>
          )}
          {whose === 'theirs' && (
            <Twice short soft sure={sure} doing="Switching" onSure={() => passed.mutateAsync({ keep: 'mine' }).then(() => tell('It goes by your own rules.'))}>
              Go by your own
            </Twice>
          )}
          {whose !== 'words' && taught && (
            <Twice short soft sure={sure} doing="Switching" onSure={byWords}>
              Go by your own words
            </Twice>
          )}
          {whose !== 'theirs' && theirs && (
            <Twice short soft sure={sure} doing="Switching" onSure={() => passed.mutateAsync({ keep: 'theirs' }).then(() => tell(`It goes by ${theirs.name}’s rules.`))}>
              Go by {theirs.name}’s
            </Twice>
          )}
          {theirs && !drop && <TextLink onPress={() => setDrop(true)}>Let {theirs.name}’s go</TextLink>}
        </div>
      )}
      {theirs && drop && !r.example && (
        <>
          <p>
            {theirs.name}’s rules and lessons leave your agent, and the link can’t be used again. Your own trades stay.{whose === 'theirs' && (r.its === 'Trading' || testing) && ` ${ends[0].toUpperCase()}${ends.slice(1)}.`}
          </p>
          <div className="acts">
            <Btn short once doing="Letting them go" onPress={() => passed.mutateAsync({ drop: true }).then(() => setDrop(false))}>
              Let them go
            </Btn>
            <Btn short soft onPress={() => setDrop(false)}>
              Keep them
            </Btn>
          </div>
        </>
      )}
    </div>
  )
}
