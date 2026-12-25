'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState, type Adapter, type WalletName } from '@solana/wallet-adapter-base'
import { useQueryClient } from '@tanstack/react-query'
import bs58 from 'bs58'
import { reach, useSession, type Session } from '@/lib/client/hooks'
import { lastFirst, setLast } from './seen'
import type { CoreProps, WalletBox } from './Wallet'

/**
 * The wallet itself: Solana's wallet code, and signing in with one message. Wallet.tsx fetches this file the first time a
 * wallet is needed, so a first visit never downloads it. What it finds and what a wallet is asking for goes out through
 * `say`, and the page's column draws it (components/app/Connect.tsx).
 */

// The browser's RPC is this app's narrow /api/solana route, so deposits never hit a public rate limit.
const RPC = typeof window !== 'undefined' ? `${window.location.origin}/api/solana` : 'https://api.mainnet-beta.solana.com'

// Wallets come by themselves (the Wallet Standard). One list for good: with a new one on every render the wallet code
// starts looking for them again, says what it found, and that renders this again.
const NONE: Adapter[] = []
// What goes wrong in a wallet is said where you asked for it. (Without this the library puts it in the console as an error, a no included.)
const quiet = () => {}

export default function Core(props: CoreProps) {
  return (
    <ConnectionProvider endpoint={RPC}>
      <WalletProvider wallets={NONE} autoConnect={false} onError={quiet}>
        <SigningIn {...props} />
      </WalletProvider>
    </ConnectionProvider>
  )
}

const declined = (e: unknown) => /reject|cancel|denied|declined|closed/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e))

function SigningIn({ arrive, say, asking, done }: CoreProps) {
  const state = useWallet()
  const { connection } = useConnection()
  const { wallets, wallet, connect, connected, connecting, publicKey, signMessage } = state
  const session = useSession()
  const qc = useQueryClient()
  const [want, setWant] = useState(false)
  // The one message: your wallet is asked for it, then you're signed in with it.
  const [step, setStep] = useState<null | 'sign' | 'in'>(null)
  // The address you're in with, until the page has heard of it.
  const [signed, setSigned] = useState<string | null>(null)
  const running = useRef(false)
  const failed = useCallback((words: string) => say({ wrong: words }), [say])

  // After picking a wallet: connect it.
  useEffect(() => {
    if (!want || !wallet || connected || connecting) return
    connect().catch(e => {
      setWant(false)
      say({ wrong: declined(e) ? 'You closed it in your wallet. Nothing was signed.' : `${wallet.adapter.name} didn’t connect. Try again.` })
    })
  }, [want, wallet, connected, connecting, connect, say])

  // It answered in this browser once, and isn't among the ones the wallet code can use.
  const wished = useRef('')
  useEffect(() => {
    if (!want || wallet) return
    const t = setTimeout(() => {
      setWant(false)
      failed(`${wished.current || 'Your wallet'} didn’t connect. Try again.`)
    }, 4_000)
    return () => clearTimeout(t)
  }, [want, wallet, failed])

  // Once connected: sign the one-time message and start the session.
  useEffect(() => {
    // (A wallet just picked in place of a connected one isn't the one these still describe: it has its own address.)
    if (!want || !connected || !publicKey || running.current || !wallet?.adapter.publicKey?.equals(publicKey)) return
    const address = publicKey.toBase58()
    if (session.data?.wallet === address) {
      setWant(false)
      done()
      return
    }
    if (!signMessage) {
      failed('This wallet can’t sign messages. Try Phantom, Solflare or Backpack.')
      setWant(false)
      return
    }
    running.current = true
    setStep('sign')
    ;(async () => {
      try {
        const r = await reach(`/api/auth/nonce?wallet=${address}`)
        const c = (await r.json().catch(() => ({}))) as { nonce?: string; message?: string; error?: string }
        if (!r.ok || !c.nonce || !c.message) throw new Error(c.error ?? 'Couldn’t start sign-in. Try again.')
        const sig = await signMessage(new TextEncoder().encode(c.message))
        setStep('in')
        const v = await reach('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: address, nonce: c.nonce, signature: bs58.encode(sig) }) })
        const out = (await v.json().catch(() => ({}))) as { error?: string; adopted?: boolean }
        if (!v.ok) throw new Error(out.error ?? 'Couldn’t sign in. Try again.')
        setLast(wallet.adapter.name)
        await qc.invalidateQueries({ queryKey: ['session'] })
        if (qc.getQueryData<Session>(['session'])?.wallet !== address) throw new Error('Couldn’t sign in. Try again.')
        await qc.invalidateQueries({ queryKey: ['me'] })
        setSigned(address)
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e)
        setStep(null)
        failed(/reject|cancel|denied|declined/i.test(m) ? 'You didn’t sign it, so you’re not signed in.' : m.slice(0, 140))
      } finally {
        running.current = false
        setWant(false)
      }
    })()
  }, [want, connected, publicKey, signMessage, session.data?.wallet, qc, wallet, done, failed])

  // The page hears of it a moment after the server has said so. The way in stands until then: what comes next takes its
  // place in the same breath, and the page's own words don't come back in between.
  useEffect(() => {
    if (!signed || session.data?.wallet !== signed) return
    setSigned(null)
    setStep(null)
    done()
  }, [signed, session.data?.wallet, done])

  // The list is opened, and a wallet is already connected: it's asked at once. (Only then: one that connects while the
  // list is open is the one you picked, and it's on its way through the steps above.)
  const joined = useRef(false)
  joined.current = connected && publicKey != null
  useEffect(() => {
    if (asking && joined.current) setWant(true)
  }, [asking])

  const installed = useMemo(() => lastFirst(wallets.filter(w => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable), w => w.adapter.name as string), [wallets])

  // What the light half holds on to: always the wallet as it is now.
  const now = useRef({ wallet: state, connection })
  now.current = { wallet: state, connection }
  useEffect(() => {
    const box = (): WalletBox => ({ wallet: now.current.wallet, connection: now.current.connection })
    const on = () => now.current.wallet.connected && now.current.wallet.publicKey != null
    arrive({
      box,
      ready: async () => {
        const { wallet: w, connect: again } = now.current.wallet
        if (on() || !w || (w.readyState !== WalletReadyState.Installed && w.readyState !== WalletReadyState.Loadable)) return box()
        try {
          await again()
        } catch (e) {
          throw new Error(declined(e) ? 'You declined in your wallet.' : 'Your wallet didn’t connect. Try again.')
        }
        for (let i = 0; i < 40 && !on(); i++) await new Promise(r => setTimeout(r, 25))
        return box()
      },
      pick: name => {
        say({ wrong: null })
        wished.current = name
        now.current.wallet.select(name as WalletName)
        setWant(true)
      },
      drop: () => setWant(false),
    })
    return () => arrive(null)
  }, [arrive, say])
  const found = useMemo(() => installed.map(w => ({ name: w.adapter.name as string, icon: w.adapter.icon })), [installed])
  useEffect(() => say({ found }), [say, found])
  const asks = step ?? (want || connecting ? 'connect' : null)
  const picked = asks ? (wallet?.adapter.name ?? null) : null
  const spoke = useRef(false)
  useEffect(() => {
    // One picked before this code was here is already being waited for: silence from here doesn't take it back.
    if (!asks && !spoke.current) return
    spoke.current = true
    say(asks && !picked ? { asks } : { picked, asks })
  }, [say, picked, asks])

  return null
}
