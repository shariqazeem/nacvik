'use client'

import { useState } from 'react'
import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Amount, asTyped, Btn, cash, tell, Ways, Whole } from '@/components/ui/kit'
import { shortAddr } from '@/components/venue/lib'
import { cents, usd } from '@/lib/client/format'
import { MoneyError, serverNow, usePart, WITHDRAW_FEE_USD } from '@/lib/client/real'
import { CHECKING, nobodyYet, useAsk } from './asking'
import { useHave, whyOld } from './have'
import { useLifts } from './lift'
import { forget, useTyped } from './shared'
import { goesBy, without, type Taking } from './taking'

/** The one you've just asked for, and what was free then. `sure`: the exchange said yes to it. */
type Out = { amount: number; free: number; at: number; sure: boolean }
const landing = (o: Out) => usd(o.amount - WITHDRAW_FEE_USD)

/** What keeps your money from being free: your open trades, your orders that wait at a price, or both. */
function heldBy(trades: number, orders: number) {
  const its = orders === 1 ? 'your order that waits' : 'your orders that wait'
  if (trades && orders) return { by: `your open trades and ${its}`, who: `your open trades and ${its} hold`, ends: 'close or cancel' }
  if (orders) return { by: its, who: `${its} ${orders === 1 ? 'holds' : 'hold'}`, ends: 'cancel' }
  return trades ? { by: 'your open trades', who: 'your open trades are holding', ends: 'close' } : null
}

/** What was asked for last, for a step that's opened again while that's still out. */
let asked: Taking | null = null

/** Take USDC out: to your own wallet, and nowhere else. */
export function Withdraw() {
  const { v } = useHx()
  const { real, money } = v
  const { show, shut } = useColumn()
  const [out, setOut] = useState<Out | null>(null)
  const { ask, going: busy, wrong, setWrong } = useAsk<Out>('withdraw', (o, here) => {
    forget('withdraw')
    if (here) setOut(o)
    else if (o.sure) tell(`${landing(o)} is on its way to your wallet.`, 'ok')
    else tell(`Your ${usd(o.amount)} isn’t confirmed yet. It’s under Money in and out.`, 'error')
  })
  const part = usePart('withdraw')
  const have = useHave()
  const now = cents(Math.max(0, have.free ?? 0))
  const [typed, type] = useTyped('withdraw', now > 0 ? asTyped(now) : '')
  const { text, free, empty, lifts } = goesBy({ text: typed, free: now }, busy ? asked : null)
  const wallet = real.wallet ? `your wallet, ${shortAddr(real.wallet)}` : 'your own wallet'
  const held = heldBy(real.positions.length, real.atPrice.filter(o => o.endedAt == null).length)
  const kept = out && real.activity.find(a => a.kind === 'withdraw' && a.at * 1000 >= out.at - 5000 && Math.abs(a.amount - out.amount) < 0.005)
  useLifts(!out ? lifts : kept || without(out.free, out.amount, now) ? 0 : -out.amount)

  // ---- asked for: on its way, or nobody has said yet. The server keeps it until the exchange's own history shows it. ----
  if (out) {
    const at = kept?.status === 'failed' ? 'failed' : out.sure || kept?.status === 'done' ? 'sure' : 'unsure'
    const lands = landing(out)
    const say = {
      sure: { title: `${lands} is on its way`, words: `It goes to ${wallet}, usually\u00a0within\u00a0minutes.` },
      unsure: { title: 'Not confirmed yet', words: `The exchange didn’t answer, so your ${lands} may have gone, or not. Wait until that’s clear before you ask again.` },
      failed: { title: 'It didn’t go through', words: `Your ${lands} is still in your account.` },
    }[at]
    return (
      <Step
        name="withdraw"
        part="asked"
        title={<span className="num">{say.title}</span>}
        leave="Close"
        main={
          <Btn onPress={at === 'unsure' ? () => show('moves') : shut} data-go={at === 'unsure' ? 'moves' : 'shut'}>
            {at === 'unsure' ? 'Money in and out' : 'Done'}
          </Btn>
        }
      >
        <p className="plain num" aria-live="polite">
          {say.words}
        </p>
        {at === 'sure' && <p className="sub">You’ll find it under Money in and out.</p>}
      </Step>
    )
  }

  // One from before, that hasn't landed yet.
  const coming = real.activity.find(a => a.kind === 'withdraw' && a.status === 'pending')
  const leaving = coming && (coming.unsure ? `${cash(coming.amount)} isn’t confirmed yet: it may be on its way out.` : `${cash(coming.amount)} is already on its way out.`)

  // ---- nothing to take out, or nobody knows: Account doesn't lead here then, but another page may ----
  if (empty)
    return (
      <Step
        name="withdraw"
        part="nothing"
        title={have.free == null ? 'Withdraw' : 'Nothing to take out'}
        leave="Close"
        main={
          <Btn onPress={shut} data-go="shut">
            Done
          </Btn>
        }
      >
        <p className="plain num">
          <Whole>{have.free == null ? (whyOld(have) ?? 'Reading your account.') : (leaving ?? (held ? `${held.who[0].toUpperCase()}${held.who.slice(1)} all of it. What you ${held.ends} comes free.` : `There’s ${usd(free)} in your account, and Pacifica takes $${WITHDRAW_FEE_USD} to send it.`))}</Whole>
        </p>
      </Step>
    )

  // ---- how much ----
  const n = Number(text)
  const small = !(n > WITHDRAW_FEE_USD)
  const more = n > free + 1e-9
  const change = (x: string) => {
    setWrong(null)
    type(x)
  }
  const go = () => {
    asked = { text, free }
    return ask(async () => {
      const at = serverNow()
      try {
        await money.withdraw(n)
        return { amount: n, free, at, sure: true }
      } catch (e) {
        if (!(e instanceof MoneyError && e.unsure)) throw e
        return { amount: n, free, at, sure: false } // no answer isn't a no: the form doesn't come back, or it would be asked for twice
      }
    })
  }
  const half = asTyped(cents(free / 2))
  const quick = [[half, 'Half'] as const, [asTyped(free), 'All'] as const]
  return (
    <Step
      name="withdraw"
      part="form"
      title={
        <>
          Withdraw <Amount name="How much USDC to withdraw" value={text} onValue={change} disabled={busy} />
        </>
      }
      wrong={wrong}
      leave={busy ? 'Close. It carries on.' : undefined}
      main={
        <Btn
          once
          onPress={go}
          busy={busy}
          doing={part === 'checking' ? CHECKING : part === 'asked' ? 'Asking Pacifica' : 'Check your wallet'}
          disabled={!busy && (small || more)}
          under={!busy && (small || more) ? undefined : busy && part !== 'asked' && part !== 'checking' ? 'Within 30 seconds' : `To ${wallet}`}
          data-go="withdraw"
        >
          {more ? 'More than you have free' : !text ? 'Withdraw' : small ? 'Too little to send' : `Withdraw ${cash(n)}`}
        </Btn>
      }
    >
      <p className="plain num" aria-live="polite">
        {part === 'checking' ? nobodyYet('The exchange') : more || !text ? `${usd(free)} is free to take out.` : small ? `Pacifica takes $${WITHDRAW_FEE_USD} to send it.` : `${usd(n - WITHDRAW_FEE_USD)} arrives. Pacifica takes $${WITHDRAW_FEE_USD}.`}
      </p>
      {free > 2 * WITHDRAW_FEE_USD && <Ways as="frames" name="How much" value={quick.some(([k]) => k === text) ? text : null} words={quick} onPick={change} disabled={busy} />}
      {leaving && !busy ? <p className="sub num">{leaving}</p> : held && <p className="sub">The rest is held by {held.by}.</p>}
    </Step>
  )
}
