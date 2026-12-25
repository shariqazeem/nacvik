'use client'

import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Btn, cash, tell, Whole } from '@/components/ui/kit'
import { usePart, type RealView } from '@/lib/client/real'
import { CHECKING, nobodyYet, useAsk } from './asking'

/** Pacifica's fee and Nacvik's, as shares of an order. Nacvik's counts only once you've said yes to it. */
export const feesOf = (r: Pick<RealView, 'account' | 'builder'>) => {
  const its = r.account?.takerFee != null && r.account.takerFee > 0 ? r.account.takerFee : 0.0004
  const ours = r.builder?.approved ? r.builder.fee : 0
  return { its, ours, all: its + ours }
}
export const rate = (f: number) => `${Number((f * 100).toFixed(4))}%`

export function Fees() {
  const { v } = useHx()
  const { real, money } = v
  const { shut } = useColumn()
  const { its, ours, all } = feesOf(real)
  const waits = real.builder && !real.builder.approved ? real.builder : null
  const { ask, going, wrong } = useAsk('fees', (_, here) => {
    if (here) shut()
    tell('Nacvik’s fee is approved.', 'ok')
  })
  const part = usePart('fee')
  const out = part === 'asked' || part === 'checking'
  const canSign = waits && v.approved
  return (
    <Step
      name="fees"
      title={<span className="num">{`${rate(all)} of an order`}</span>}
      wrong={wrong}
      leave={going ? 'Close. It carries on.' : 'Close'}
      main={
        canSign ? (
          <Btn once onPress={() => ask(() => money.approveFee())} busy={going} doing={part === 'checking' ? CHECKING : out ? 'Asking Pacifica' : 'Check your wallet'} under={out ? 'One moment' : going ? 'Within 30 seconds' : 'One message, nothing to pay'} data-go="fees">
            Approve Nacvik’s {waits.words}
          </Btn>
        ) : (
          <Btn onPress={shut}>Done</Btn>
        )
      }
    >
      <p className="plain num">
        {ours ? `Pacifica takes ${rate(its)} and Nacvik ${rate(ours)}.` : 'All of it is Pacifica’s.'} A{'\u00a0'}$1,000 order costs {cash(1000 * all)} to open {`and\u00a0${cash(1000 * all)}\u00a0to\u00a0close.`}
      </p>
      <p className="sub num" aria-live="polite">
        <Whole>{part === 'checking' ? nobodyYet('The exchange') : `${waits ? `Nacvik’s ${waits.words} starts when you approve it. ` : ''}Taking money out costs $1, Pacifica’s too.`}</Whole>
      </p>
    </Step>
  )
}
