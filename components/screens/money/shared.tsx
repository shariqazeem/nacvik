'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useHx } from '@/components/app/state'
import { Tick } from '@/components/ui/kit'
import { isDeclared, setDeclared } from '@/components/venue/lib'

/** What the money steps share: what your wallet holds, what you were typing, and what you say once. (What they ask for: asking.ts.) */

/** The USDC in your wallet, and the SOL it pays the network with; null while Solana hasn't said. */
export function useWalletMoney() {
  const { v } = useHx()
  const { money, real } = v
  const q = useQuery({
    queryKey: ['wallet-money', real.wallet, money.example],
    queryFn: async () => {
      const [usdc, sol] = await Promise.all([money.walletUsdc().catch(() => null), money.walletSol().catch(() => null)])
      return { usdc, sol }
    },
    enabled: real.wallet != null,
    staleTime: 15_000,
    refetchInterval: 20_000,
  })
  return { usdc: q.data?.usdc ?? null, sol: q.data?.sol ?? null, asked: !q.isPending }
}

/** An amount you were typing is still there when you come back to it. */
const typed: Record<string, string | undefined> = {}
export function useTyped(key: string, start: string): [string, (v: string) => void, boolean] {
  const [text, setText] = useState(typed[key] ?? start)
  const [own, setOwn] = useState(typed[key] != null)
  const type = useCallback(
    (x: string) => {
      typed[key] = x
      setOwn(true)
      setText(x)
    },
    [key],
  )
  return [own ? text : start, type, own]
}
export const forget = (key: string) => void delete typed[key]

/**
 * That you're an adult, and where you live: asked once for a wallet, on the way to its first real money. The server keeps
 * it from then on, so another device doesn't ask again.
 */
export function useAdult() {
  const { v } = useHx()
  const wallet = v.real.wallet ?? v.wallet
  const known = v.real.declaredAt != null
  // As it was when this opened: a line you've just ticked stays where it is.
  const [was] = useState(() => isDeclared(wallet))
  const [on, setOn] = useState(was)
  const tick = useCallback(
    (x: boolean) => {
      setOn(x)
      setDeclared(wallet, x)
    },
    [wallet],
  )
  return { on: on || known, asked: !was && !known, tick }
}
export type Adult = ReturnType<typeof useAdult>

export const NOT_TICKED = 'Tick the line above to go on.'

export function AdultLine({ adult }: { adult: Adult }) {
  if (!adult.asked) return null
  return (
    <Tick on={adult.on} onTick={adult.tick}>
      I’m 18 or older, and I don’t live in the US or another{' '}
      <a href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview" target="_blank" rel="noreferrer">
        restricted country
      </a>
      .
    </Tick>
  )
}
