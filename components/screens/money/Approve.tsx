'use client'

import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Btn, cash, tell, Whole } from '@/components/ui/kit'
import { usePart } from '@/lib/client/real'
import { CHECKING, nobodyYet, useAsk } from './asking'
import { AdultLine, NOT_TICKED, useAdult } from './shared'

/** Let Nacvik place your orders: a key that opens and closes trades, and can't take money out. One signature, or two with its fee. */
export function Approve() {
  const { v } = useHx()
  const { real, money } = v
  const { shut } = useColumn()
  const adult = useAdult()
  const fee = real.builder && !real.builder.approved ? real.builder : null
  const { ask, going, of, wrong, setWrong } = useAsk<'all' | 'key'>('approve', (got, here) => {
    if (here) shut()
    tell(`Nacvik can place your orders now.${got === 'key' ? ' You’ll find its fee in Account.' : ''}`, 'ok')
  })
  const [key, second] = [usePart('approve'), usePart('fee')]
  const part = second ?? key
  // The key can be there already, from a try that stopped at the fee.
  const both = fee != null && !v.approved

  const go = () => {
    if (!adult.on) return (setWrong(NOT_TICKED), false)
    const had = v.approved
    return ask(
      async here => {
        if (!had) await money.approve()
        if (!fee) return 'all'
        // Without its fee you can trade all the same. And put away, your wallet doesn't come up with a second question by itself.
        if (!had && !here()) return 'key'
        try {
          await money.approveFee()
        } catch (e) {
          if (had) throw e
          return 'key'
        }
        return 'all'
      },
      { of: both ? 2 : 1 },
    )
  }
  const nth = of === 2 && `${second || v.approved ? 2 : 1} of 2`
  const under = !going ? `${both ? 'Two messages' : 'One message'}, nothing to pay` : part === 'asked' || part === 'checking' ? nth || 'One moment' : nth ? `${nth}, within 30 seconds` : 'Within 30 seconds'
  return (
    <Step
      name="approve"
      title="Let Nacvik place your orders"
      wrong={adult.on && wrong === NOT_TICKED ? null : wrong}
      leave={going ? 'Close. It carries on.' : undefined}
      main={
        <Btn once onPress={go} busy={going} doing={part === 'checking' ? CHECKING : part === 'asked' ? 'Asking Pacifica' : 'Check your wallet'} under={under} data-go="approve">
          Sign in your wallet
        </Btn>
      }
    >
      <p className="plain" aria-live="polite">
        {part === 'checking' ? nobodyYet('The exchange') : <Whole>It can open and close trades. It can’t take money out.</Whole>}
      </p>
      <p className="sub num">
        <Whole>{`You can remove it in Account, any time. Your agent can’t use it until you unlock it.${fee ? ` Nacvik’s fee is ${fee.words}, ${cash(1000 * fee.fee)} per $1,000.` : ''}`}</Whole>
      </p>
      <AdultLine adult={adult} />
    </Step>
  )
}
