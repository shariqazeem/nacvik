'use client'

import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { tell, Twice, Whole } from '@/components/ui/kit'
import { usePart } from '@/lib/client/real'
import { dayOf } from '../past/words'
import { CHECKING, nobodyYet, useAsk } from './asking'

/** The trading key: what it can do and what it can't, and removing it. That stops your agent too, so it's asked twice. */
export function Key() {
  const { v } = useHx()
  const { real, money } = v
  const { shut } = useColumn()
  const { ask, going, wrong } = useAsk('key', (_, here) => {
    if (here) shut()
    tell('The trading key is gone. Nacvik can’t place orders.', 'ok')
  })
  const checking = usePart('key') === 'checking'
  const since = real.key.boundAt
  const testing = real.test != null && real.test.endedAt == null
  // Nothing to sign: we delete the only copy.
  const remove = () => ask(() => money.takeKeyBack(), { wallet: false })
  return (
    <Step
      name="key"
      title="Your trading key"
      wrong={wrong}
      leave={going ? 'Close. It carries on.' : 'Keep it'}
      main={
        <Twice soft sure="Yes, remove it" onSure={remove} busy={going} doing={checking ? CHECKING : 'Removing it'} data-go="key">
          Remove it
        </Twice>
      }
    >
      <p className="plain" aria-live="polite">
        {checking ? nobodyYet('Nacvik') : <Whole>With it, Nacvik opens trades on Pacifica, each with a stop, and closes them. It can’t take money out.</Whole>}
      </p>
      <p className="sub">
        {since != null && `You allowed it ${day(since)}. `}
        Without it you can’t trade here, and your agent stops{testing ? ', its live test too' : ''}. {real.positions.length ? 'Your open trades stay, with their stops.' : ''}
      </p>
    </Step>
  )
}
const day = (sec: number) => {
  const d = dayOf(sec)
  return d === 'Today' || d === 'Yesterday' ? d.toLowerCase() : `on ${d}`
}
