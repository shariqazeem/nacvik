'use client'

import { useEffect, useState } from 'react'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Btn, tell, Whole, wrong } from '@/components/ui/kit'
import { shortAddr } from '@/components/venue/lib'
import { useSignIn } from '@/components/wallet/Wallet'

/** The wallet you signed in with: its address in full, to copy, and signing out. */
export function Wallet() {
  const { v } = useHx()
  const { signOut } = useSignIn()
  const wallet = v.real.wallet ?? v.wallet ?? ''
  const [copied, setCopied] = useState(0)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(0), 2000)
    return () => clearTimeout(t)
  }, [copied])
  const copy = () =>
    navigator.clipboard.writeText(wallet).then(
      () => setCopied(n => n + 1),
      () => tell('Your browser didn’t let Nacvik copy it. Select it above instead.', 'error'),
    )
  const [no, setNo] = useState<string | null>(null)
  const out = () => {
    setNo(null)
    return signOut().catch(e => setNo(wrong(e)))
  }
  return (
    <Step
      name="wallet"
      title={<span className="num">{shortAddr(wallet)}</span>}
      wrong={no}
      leave="Close"
      main={
        <>
          <Btn onPress={copy} data-go="copy">
            {copied ? 'Copied' : 'Copy'}
          </Btn>
          <Btn soft onPress={out} doing="Signing out" data-go="out">
            Sign out
          </Btn>
        </>
      }
    >
      <p className="plain">
        <Whole>{'You signed in with this wallet. What you withdraw goes back to it, and\u00a0nowhere\u00a0else.'}</Whole>
      </p>
      <p className="sub whole-of-it">{wallet}</p>
    </Step>
  )
}
