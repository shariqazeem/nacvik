'use client'

import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Btn, TextLink } from '@/components/ui/kit'
import { solscanTx } from '@/components/venue/lib'
import { usd } from '@/lib/client/format'
import type { RealActivity } from '@/lib/client/real'
import { dayOf, timeOf } from '../past/words'
import { useListed } from './sending'

/** Where it is, when it isn't simply done. */
export const whereItIs = (a: RealActivity) => (a.status === 'failed' ? 'Didn’t go through' : a.unsure ? 'Not confirmed yet' : a.status === 'pending' ? (a.kind === 'deposit' ? 'On its way in' : 'On its way to your wallet') : null)

/** Money in and out: each with its day, and for what came in, its proof on Solana. */
export function Moves() {
  const { v } = useHx()
  const { show } = useColumn()
  const { account } = v.real
  const activity = useListed(v.real.activity)
  return (
    <Step
      name="moves"
      long
      title="Money in and out"
      leave="Close"
      main={
        <>
          <Btn onPress={() => show('deposit')}>Add USDC</Btn>
          <Btn soft onPress={() => show('withdraw')} disabled={!((account?.withdrawable ?? 0) > 0)}>
            Withdraw
          </Btn>
        </>
      }
    >
      {activity.length === 0 ? (
        <p className="plain">Nothing yet. What you add and take out is listed here, with its proof on Solana.</p>
      ) : (
        <ul className="moves">
          {activity.map(a => {
            const where = whereItIs(a)
            return (
              <li key={`${a.kind}${a.at}${a.amount}${a.tx}`} data-status={a.status}>
                <b className="num">
                  {usd(a.amount)} {a.kind === 'deposit' ? 'in' : 'out'}
                </b>
                {a.tx && (
                  <TextLink href={solscanTx(a.tx)} aria-label={`${usd(a.amount)} on Solana`}>
                    Solana
                  </TextLink>
                )}
                <span className="num">
                  {dayOf(a.at)}, {timeOf(a.at)}
                  {where && <em>. {where}</em>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Step>
  )
}
