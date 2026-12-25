'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useNow } from '@/components/ui/now'
import { useHx } from '@/components/app/state'
import { Amount, asTyped, Btn, cash, tell, TextLink, Ways, Whole, wrong as say } from '@/components/ui/kit'
import { shortAddr, solscanTx } from '@/components/venue/lib'
import { useSignIn } from '@/components/wallet/Wallet'
import { cents, usd } from '@/lib/client/format'
import { FEE_SOL, MIN_DEPOSIT, usePart } from '@/lib/client/real'
import { CHECKING } from './asking'
import { useHave } from './have'
import { useLifts } from './lift'
import { endedAs, seenIt, send, useSending, type Sending } from './sending'
import { AdultLine, forget, NOT_TICKED, useAdult, useTyped, useWalletMoney } from './shared'

const QUICK = [10, 25, 50, 100]

/** Add USDC: how much, from your wallet, and then where it is until it's in your account. */
export function Deposit() {
  const { v } = useHx()
  const { real, money } = v
  const { show, shut } = useColumn()
  const { ready } = useSignIn()
  const { usdc, sol } = useWalletMoney()
  const have = useHave()
  const going = useSending()
  // Your wallet said that something went wrong, and what's in it says whether anything has left.
  const checking = usePart('deposit') === 'checking'
  const now = useNow(1000)
  const adult = useAdult()
  // $25 to start, or the least there is when your wallet has less than that.
  const [text, type] = useTyped('deposit', String(usdc != null && usdc < 25 ? MIN_DEPOSIT : 25))
  const [bad, setBad] = useState<string | null>(null)
  useEffect(() => () => seenIt(), [])
  // The server follows it too, and has the last word: it's there, or it never went.
  const kept = going && real.activity.find(a => a.kind === 'deposit' && (going.tx != null ? a.tx === going.tx : a.at * 1000 >= going.began - 5000 && Math.abs(a.amount - going.amount) < 0.005))
  const told = kept?.status === 'done' ? 'here' : kept?.status === 'failed' ? 'failed' : null
  useEffect(() => {
    if (told) endedAs(told)
  }, [told])
  // What sending takes, and your wallet hasn't got.
  const few = usdc != null && usdc < MIN_DEPOSIT
  const dry = !few && sol != null && sol < FEE_SOL
  // What the picture behind this shows on its way: what's typed, then what's sent, until the server counts it itself.
  useLifts(going ? (kept || going.at === 'failed' ? 0 : going.amount) : few || dry ? 0 : Math.min(Number(text), usdc ?? Infinity))

  // ---- sent: one line says where it is, and the button waits with you. It can be closed, and opened again. ----
  if (going) {
    const at = told ?? going.at
    const how = cash(going.amount)
    const { title, words, more, main } = WAY[at === 'wallet' && checking ? 'error' : at]({ how, s: Math.max(0, now - Math.floor(going.since / 1000)), key: v.approved })
    const tx = going.tx ?? kept?.tx ?? null
    const go = { shut, again: seenIt, approve: () => show('approve'), moves: () => show('moves') }
    return (
      <Step
        name="deposit"
        part="sent"
        title={<span className="num">{title}</span>}
        leave={typeof main === 'string' ? 'Close. It carries on.' : 'Close'}
        main={
          typeof main === 'string' ? (
            <Btn busy doing={main} data-go="deposit">
              Add {how}
            </Btn>
          ) : (
            <Btn onPress={go[main.to]} data-go={main.to}>
              {main.words}
            </Btn>
          )
        }
      >
        <p className="plain num" aria-live="polite">
          {words}
        </p>
        <p className="sub">{tx ? <TextLink href={solscanTx(tx)}>See it on Solana</TextLink> : more}</p>
      </Step>
    )
  }

  // ---- your wallet can't send any yet: what it's missing, and where to send it ----
  const lacks = few
    ? { words: `Your wallet has ${usdc < 0.01 ? 'no USDC' : `${usd(usdc)} in USDC`}. The least you can add is $${MIN_DEPOSIT}.`, more: 'Send some to your wallet, on Solana. It shows here by itself.' }
    : dry
      ? { words: 'Sending on Solana costs a fraction of a cent in SOL, and your wallet hasn’t got it.', more: 'Send 0.01 SOL to your wallet, that’s plenty. It shows here by itself.' }
      : null
  if (lacks) {
    const wallet = real.wallet
    const copy = () =>
      navigator.clipboard.writeText(wallet!).then(
        () => tell('Your wallet’s address is copied.', 'ok'),
        () => tell(wallet!),
      )
    return (
      <Step
        name="deposit"
        part="lacks"
        title="Add USDC"
        main={
          <Btn onPress={copy} disabled={!wallet} under={wallet ? shortAddr(wallet) : undefined} data-go="copy">
            Copy your wallet’s address
          </Btn>
        }
      >
        <p className="plain num" aria-live="polite">
          <Whole>{lacks.words}</Whole>
        </p>
        <p className="sub">
          <Whole>{lacks.more}</Whole>
        </p>
      </Step>
    )
  }

  // ---- how much ----
  const n = Number(text)
  const small = !(n >= MIN_DEPOSIT)
  const more = usdc != null && n > usdc + 1e-9
  const { riskPct, dailyPct } = real.mine.now
  // What your limits make of it, in as many words whatever you type.
  const after = (real.account?.equity ?? 0) + n
  const most = (f: number) => (small ? `${Number((f * 100).toFixed(1))}%` : about(after * f))
  // All of it, when it isn't one of the round ones.
  const all = usdc == null ? null : asTyped(cents(usdc))
  const round = QUICK.filter(x => usdc == null || x <= usdc)
  const quick = [...round.map(x => [String(x), `$${x}`] as const), ...(all && !round.includes(Number(all)) ? [[all, 'All'] as const] : [])]
  // One that's still coming, from before this page was opened: it isn't sent again by mistake.
  const coming = real.activity.find(a => a.kind === 'deposit' && a.status === 'pending')
  // Nothing was ever put in: then it says what Pacifica is, and that it comes out again.
  const fresh = have.state === 'here' && !real.account && !coming

  const change = (x: string) => {
    setBad(null)
    type(x)
  }
  const go = async () => {
    setBad(null)
    try {
      await send(n, money, ready)
      forget('deposit')
    } catch (e) {
      setBad(say(e))
    }
  }
  return (
    <Step
      name="deposit"
      part="form"
      title={
        <>
          Add <Amount name="How much USDC to add" value={text} onValue={change} />
        </>
      }
      wrong={adult.on && bad === NOT_TICKED ? null : bad}
      main={
        // It doesn't wait for the money: what's sent has a stage of its own, and that one's button has to answer at once.
        <Btn once onPress={() => (adult.on ? void go() : (setBad(NOT_TICKED), false))} disabled={small || more} under={small || more ? undefined : 'To your account on Pacifica'} data-go="deposit">
          {small ? `At least $${MIN_DEPOSIT}` : more ? 'More than you have' : `Add ${cash(n)}`}
        </Btn>
      }
    >
      <p className="plain num" aria-live="polite">
        {coming ? `The ${cash(coming.amount)} you sent isn’t in your account yet.` : usdc == null ? 'From your wallet, in USDC.' : `Your wallet has ${usd(usdc)}.`}
      </p>
      <Ways as="frames" name="How much" value={quick.some(([k]) => k === text) ? text : null} words={quick} onPick={change} />
      {fresh && (
        <p className="sub">
          <Whole>It goes to Pacifica, an exchange on Solana. Withdraw any time, back to this wallet.</Whole>
        </p>
      )}
      <p className="sub num whole">
        <span>You can lose what you put in.</span> <span>{`A trade can lose ${most(riskPct)} at\u00a0its\u00a0stop, a\u00a0day\u00a0${most(dailyPct)}.`}</span>
        {real.agentMode !== 'off' && (
          <>
            {' '}
            <span>Your agent can use it too, inside its own limits.</span>
          </>
        )}
      </p>
      <AdultLine adult={adult} />
    </Step>
  )
}

/** A limit in dollars: to the cent while it's small, whole from $100. */
const about = (x: number) => (x < 100 ? cash(cents(x)) : `$${Math.floor(x).toLocaleString('en-US')}`)

type To = 'shut' | 'again' | 'approve' | 'moves'
/** `main`: what the button waits for, or its words and where it leads. */
type Stage = { title: string; words: ReactNode; more?: string; main: string | { words: string; to: To } }
/** Where it is, in a line, from your wallet to your account. */
const WAY: Record<Sending['at'] | 'error', (x: { how: string; s: number; key: boolean }) => Stage> = {
  wallet: ({ how }) => ({ title: `Adding ${how}`, words: `Your wallet asks you to send ${how} in USDC.`, more: 'Nothing has left it yet.', main: 'Check your wallet' }),
  error: ({ how }) => ({ title: `Adding ${how}`, words: `Your wallet gave an error. What’s in it shows whether your ${how} has left.`, more: 'It takes about a minute.', main: CHECKING }),
  solana: ({ how, s }) => ({ title: `Adding ${how}`, words: 'It’s sent, and Solana is confirming it.', more: 'It takes a few seconds.', main: `Confirming, ${s} s` }),
  lands: ({ how, s }) => ({ title: `Adding ${how}`, words: <Whole>Solana confirmed it. Now it lands in your account.</Whole>, main: `Almost there, ${s} s` }),
  here: ({ how, key }) => ({ title: `${how} added`, words: key ? 'It’s in your account.' : <Whole>It’s in your account. One thing left: let Nacvik place your orders.</Whole>, main: key ? { words: 'Done', to: 'shut' } : { words: 'Go on', to: 'approve' } }),
  late: ({ how }) => ({ title: `${how} is on its way`, words: 'Solana confirmed it. It can take Pacifica a few minutes to show it.', main: { words: 'Done', to: 'shut' } }),
  unsure: ({ how }) => ({ title: 'Not confirmed yet', words: `Your ${how} was sent, and Solana hasn’t said if it went through. Wait for that before you send more.`, main: { words: 'Money in and out', to: 'moves' } }),
  failed: ({ how }) => ({ title: 'It didn’t go through', words: <Whole>{`Your ${how} never reached your account. It’s still in your wallet.`}</Whole>, main: { words: 'Try again', to: 'again' } }),
}
