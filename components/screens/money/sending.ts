'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { cash, tell, wrong } from '@/components/ui/kit'
import type { Money } from '@/components/venue/store'
import { MoneyError, type RealActivity } from '@/lib/client/real'

/**
 * USDC on its way into your account. It's kept outside the page, so closing its step, or going to another page, loses
 * nothing: open it again and there it is, and it can't be sent twice. The server follows it too, from the moment it's
 * sent (lib/client/real.ts), so a closed tab doesn't lose it either: then it's in useReal().activity.
 */
export type Sending = {
  amount: number
  /**
   * Your wallet asks you; it's sent and Solana confirms it; Solana has it and it lands in your account; it's there.
   * Or: Solana has it and it's still not there after a minute (`late`); Solana hasn't said either way (`unsure`); it
   * failed there, and nothing moved (`failed`).
   */
  at: 'wallet' | 'solana' | 'lands' | 'here' | 'late' | 'unsure' | 'failed'
  /** When it started, and when this part of it did (ms). */
  began: number
  since: number
  tx: string | null
}

let now: Sending | null = null
let watchers = 0
const subs = new Set<() => void>()
const put = (s: Sending | null) => {
  now = s
  subs.forEach(f => f())
}
const sub = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}

export const sendingNow = () => now
/** What's on its way, for the step that shows it. While one does, nothing is said at the top of the screen too. */
export function useSending(): Sending | null {
  const s = useSyncExternalStore(sub, sendingNow, () => null)
  useEffect(() => {
    watchers++
    return () => void watchers--
  }, [])
  return s
}

/** Money in and out as the server lists it, and in front of it what this page has just sent, until it's listed. */
export function useListed(list: RealActivity[]): RealActivity[] {
  const s = useSyncExternalStore(sub, sendingNow, () => null)
  return useMemo(() => {
    if (!s?.tx || (s.at !== 'solana' && s.at !== 'lands' && s.at !== 'late') || list.some(a => a.tx === s.tx)) return list
    return [{ kind: 'deposit', amount: s.amount, tx: s.tx, at: Math.floor(s.began / 1000), status: 'pending' }, ...list]
  }, [s, list])
}

const moving = () => now != null && (now.at === 'wallet' || now.at === 'solana' || now.at === 'lands')

/** Seen: the next one starts afresh. */
export const seenIt = () => {
  if (!moving()) put(null)
}

/** The server knew first how it ended. That's the end of it: nothing more is said, and nothing waits for it. */
export const endedAs = (at: 'here' | 'failed') => {
  if (now && moving()) put({ ...now, at })
}

const SAID = { here: 'is in your account.', late: 'is on its way to your account.', unsure: 'isn’t confirmed yet. It’s under Money in and out.', failed: 'didn’t go through. It’s still in your wallet.' }

/** Sends it, and follows it to one of its ends. Throws only why it was never sent: then nothing has left your wallet. */
export async function send(amount: number, money: Money, ready: () => Promise<unknown>): Promise<void> {
  if (moving()) return
  const began = Date.now()
  put({ amount, at: 'wallet', began, since: began, tx: null })
  // Until the server has said how it ended, or you've seen it and gone on: then this one has nothing left to say.
  const mine = () => now?.began === began && moving()
  let there = false
  const over = (at: keyof typeof SAID) => {
    if (!now || !mine()) return
    put({ ...now, at })
    if (!watchers) tell(`${cash(amount)} ${SAID[at]}`, at === 'unsure' || at === 'failed' ? 'error' : 'ok')
  }
  try {
    if (!money.example) await ready()
    const { tx } = await money.deposit(amount, (s, sent?: { tx: string; confirmed: boolean }) => {
      if (s === 'done') there = true
      if (s === 'approve' || s === 'done' || !now || !mine()) return
      put({ ...now, at: sent?.confirmed ? 'lands' : 'solana', since: Date.now(), tx: sent?.tx ?? now.tx })
    })
    if (now && mine()) put({ ...now, tx })
    over(there ? 'here' : 'late')
  } catch (e) {
    // It was sent. While nobody has said it failed, the form doesn't come back, or it would be sent twice.
    if (e instanceof MoneyError) return over(e.unsure ? 'unsure' : 'failed')
    if (mine()) put(null)
    if (!watchers) tell(wrong(e), 'error')
    throw e
  }
}
