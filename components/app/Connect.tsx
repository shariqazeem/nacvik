'use client'

import { useRef, useState } from 'react'
import { Btn, TextLink, Whole } from '@/components/ui/kit'
import { APP, canAskApp, isPhone, WALLETS } from '@/components/wallet/apps'
import { useSignIn, type Asks } from '@/components/wallet/Wallet'
import { Step } from './Step'

/**
 * Pick a wallet, in the column. The one you used last is the main button; the others stand over it. Nothing moves while
 * your wallet asks: the button you pressed waits, and the line above says what it's asking for.
 */
export function Connect({ signed }: { signed: boolean }) {
  const { found, wrong, pick, ...now } = useSignIn()
  const wallets = found.filter(w => w.name !== APP)
  const [likely, ...others] = wallets
  // `signed`: you're in, and what comes next is on its way (column.tsx). The button you pressed goes on saying so.
  const last = useRef<string | null>(null)
  if (now.picked) last.current = now.picked
  const asks = signed ? 'in' : now.asks
  const picked = signed ? (last.current ?? likely?.name ?? null) : now.picked
  if (!likely) return isPhone() ? <OpenIn /> : <GetOne />
  const one = (w: (typeof wallets)[number], soft: boolean) => (
    <Btn key={w.name} soft={soft} busy={asks != null && picked === w.name} doing={DOING[asks ?? 'connect']} disabled={asks != null && picked !== w.name} onPress={() => pick(w.name)} data-wallet={w.name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="icon" src={w.icon} alt="" />
      {w.name}
    </Btn>
  )
  return (
    <Step name="connect" title={asks === 'in' ? 'Signing you in' : 'Connect your wallet'} main={one(likely, false)}>
      <p className="plain asks" aria-live="polite">
        {asks && picked ? (
          <Whole>{ASKS[asks](picked)}</Whole>
        ) : wrong ? (
          <b>
            <Whole>{wrong}</Whole>
          </b>
        ) : (
          <Whole>You sign one message: no transaction, no fee.</Whole>
        )}
      </p>
      <p className="sub">Your agent then reads your past trades.</p>
      {others.length > 0 && <div className="wallets">{others.reverse().map(w => one(w, true))}</div>}
    </Step>
  )
}
const DOING: Record<NonNullable<Asks>, string> = { open: 'Opening it', connect: 'Check your wallet', sign: 'Check your wallet', in: 'One moment' }
const ASKS: Record<NonNullable<Asks>, (name: string) => string> = {
  open: name => `Nacvik is opening ${name}.`,
  connect: name => `${name} asks if Nacvik may see your address.`,
  sign: name => `${name} asks you to sign one message. It moves no money.`,
  in: () => 'Signed. You’re on your way in.',
}

/** A phone's own browser has no wallets in it. Yours has a browser of its own: Nacvik opens there. */
function OpenIn() {
  const { picked, asks, wrong, pick } = useSignIn()
  const [going, setGoing] = useState<string | null>(null)
  const go = (w: (typeof WALLETS)[number]) => {
    if (going) return
    setGoing(w.name)
    window.location.href = w.link()
    setTimeout(() => setGoing(null), 2500)
  }
  const one = (w: (typeof WALLETS)[number], soft: boolean) => (
    <Btn key={w.name} soft={soft} busy={going === w.name} doing="Opening" disabled={asks != null} onPress={() => go(w)} data-open-in={w.name}>
      Open in {w.name}
    </Btn>
  )
  const [likely, ...others] = WALLETS
  return (
    <Step name="connect" title="Open it in your wallet" main={one(likely, false)}>
      <p className="plain" aria-live="polite">
        {wrong ? (
          <b>
            <Whole>{wrong}</Whole>
          </b>
        ) : (
          'This browser has no wallet in it. Yours has its own browser: open Nacvik there, and sign one message.'
        )}
      </p>
      <p className="sub">
        No wallet yet? <TextLink href={likely.get}>Get {likely.name}</TextLink>
      </p>
      <div className="wallets">
        {canAskApp() && (
          <Btn soft busy={asks != null && picked === APP} doing={DOING[asks ?? 'connect']} onPress={() => pick(APP)} data-wallet="app">
            Ask a wallet app from here
          </Btn>
        )}
        {others.reverse().map(w => one(w, true))}
      </div>
    </Step>
  )
}

function GetOne() {
  const [likely, ...others] = WALLETS
  return (
    <Step
      name="connect"
      title="You need a wallet"
      main={
        <Btn href={likely.get} data-get={likely.name}>
          Get {likely.name}
        </Btn>
      }
    >
      <p className="plain">It holds your USDC, and you sign with it. Add one to this browser, then open Nacvik again.</p>
      <p className="sub">
        {others.map((w, i) => (
          <span key={w.name}>
            {i > 0 && ' or '}
            <TextLink href={w.get}>{w.name}</TextLink>
          </span>
        ))}{' '}
        work too.
      </p>
    </Step>
  )
}
