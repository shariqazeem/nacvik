'use client'

import { useState } from 'react'
import { useHx } from '@/components/app/state'
import { Btn, Go, Money, TextLink } from '@/components/ui/kit'
import { setupBy, wholeName } from '@/lib/agent/setups'
import { useKeepInherited, useTaught } from '@/lib/client/agent'
import { count, dayOf, wholeWords } from '../past/words'
import type { RulesView } from './useRules'

/**
 * Under the ring: whose rules these are, in a line, and what whoever wrote them says about them. Another setup is picked
 * where they all stand side by side, on your agent's own page.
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
          <span>{whose === 'words' ? (taught!.setup ? `${wholeName(setupBy(taught!.setup)!)}, since ${day(taught!.at)}` : `Your own words, ${day(taught!.at)}`) : whose === 'theirs' ? `${theirs!.name}’s, passed on ${day(theirs!.at)}` : 'Until it has your rules'}</span>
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
  const passed = useKeepInherited()
  const [drop, setDrop] = useState(false)
  const { whose, theirs, taught } = r
  const testing = v.real.test != null && v.real.test.endedAt == null
  const ends = r.its === 'Trading' ? 'it stops trading your money' : testing ? 'its live test ends' : 'its practice starts again'
  const nothing = !r.headline && whose === 'trades' && !taught && !theirs
  if (whose === 'basics' || nothing) return null
  return (
    <div className="whose">
      {whose === 'trades' && r.headline && <p>{r.headline}</p>}
      {whose === 'words' && given && <p className="quoted">“{wholeWords(given.words)}”</p>}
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
      {!r.example && (whose === 'words' || theirs) && (
        <div className="acts">
          {whose === 'words' && (
            <Btn short soft href={`/agent?setup=${taught?.setup ?? 'words'}`}>
              Pick another setup
            </Btn>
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
