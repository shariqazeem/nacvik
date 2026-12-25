'use client'

import type { StepsProps } from '@/components/app/column'
import { Approve } from './Approve'
import { Deposit } from './Deposit'
import { Fees } from './Fees'
import { Key } from './Key'
import { Limits } from './Limits'
import { Moves } from './Moves'
import { Read } from './Read'
import { Wallet } from './Wallet'
import { Withdraw } from './Withdraw'

const STEP = { read: Read, deposit: Deposit, withdraw: Withdraw, approve: Approve, key: Key, limits: Limits, moves: Moves, fees: Fees, wallet: Wallet }

/** What stands in the column (components/app/column.tsx), all but connecting a wallet. */
export default function Steps({ at }: StepsProps) {
  const One = STEP[at]
  return <One />
}
