'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ConnectionProvider, WalletProvider, useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState, type WalletName } from '@solana/wallet-adapter-base'
import { useQueryClient } from '@tanstack/react-query'
import bs58 from 'bs58'
import toast from 'react-hot-toast'
import { IconExternal, IconWallet } from '../icons'
import { Sheet } from '../kit'
import { cx } from '../ui'
import { reach, useSession } from '@/lib/client/hooks'
import { shortWallet } from '@/lib/client/format'

/**
 * Sign in with a Solana wallet: connect, sign one message (no transaction, no fee), done. The session
 * lives in a cookie, so coming back doesn't need the wallet until you take your agent live.
 */

// The browser's RPC is this app's narrow /api/solana route, so deposits never hit a public rate limit.
const RPC = typeof window !== 'undefined' ? `${window.location.origin}/api/solana` : 'https://api.mainnet-beta.solana.com'

type SignIn = { open: () => void; signOut: () => Promise<void>; busy: boolean }
const Ctx = createContext<SignIn>({ open: () => {}, signOut: async () => {}, busy: false })
export const useSignIn = () => useContext(Ctx)

export function WalletProviders({ children }: { children: ReactNode }) {
  return (
    <ConnectionProvider endpoint={RPC}>
      <WalletProvider wallets={[]} autoConnect={false}>
        <SignInProvider>{children}</SignInProvider>
      </WalletProvider>
    </ConnectionProvider>
  )
}

const GET = [
  { name: 'Phantom', url: 'https://phantom.com/download' },
  { name: 'Solflare', url: 'https://solflare.com/download' },
  { name: 'Backpack', url: 'https://backpack.app/download' },
]

// On a phone with no wallet in the browser, the site opens inside the wallet's own browser instead.
const OPEN_IN = [
  { name: 'Phantom', link: (url: string, ref: string) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}` },
  { name: 'Solflare', link: (url: string, ref: string) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}` },
  { name: 'Backpack', link: (url: string, ref: string) => `https://backpack.app/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}` },
]
const isPhone = () => typeof navigator !== 'undefined' && (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

/** A one-time token that carries a guest's practice into the wallet's browser. Without one, the link still opens. */
async function carryToken(): Promise<string | null> {
  try {
    const r = await fetch('/api/auth/carry', { method: 'POST', signal: AbortSignal.timeout(4000) })
    if (!r.ok) return null
    const d = (await r.json()) as { token?: string; carry?: string }
    return d.token ?? d.carry ?? null
  } catch {
    return null
  }
}

function SignInProvider({ children }: { children: ReactNode }) {
  const { wallets, wallet, select, connect, connected, connecting, publicKey, signMessage, disconnect } = useWallet()
  const session = useSession()
  const qc = useQueryClient()
  const [sheet, setSheet] = useState(false)
  const [want, setWant] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  // After picking a wallet: connect it.
  useEffect(() => {
    if (want && wallet && !connected && !connecting) connect().catch(() => setWant(false))
  }, [want, wallet, connected, connecting, connect])

  // Once connected: sign the one-time message and start the session.
  useEffect(() => {
    if (!want || !connected || !publicKey || running.current) return
    const address = publicKey.toBase58()
    if (session.data?.wallet === address) {
      setWant(false)
      setSheet(false)
      return
    }
    if (!signMessage) {
      toast.error('This wallet can’t sign messages. Try Phantom, Solflare or Backpack.')
      setWant(false)
      return
    }
    running.current = true
    setBusy(true)
    ;(async () => {
      try {
        const r = await reach(`/api/auth/nonce?wallet=${address}`)
        const c = (await r.json().catch(() => ({}))) as { nonce?: string; message?: string; error?: string }
        if (!r.ok || !c.nonce || !c.message) throw new Error(c.error ?? 'Couldn’t start sign-in. Try again.')
        const sig = await signMessage(new TextEncoder().encode(c.message))
        const v = await reach('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: address, nonce: c.nonce, signature: bs58.encode(sig) }) })
        const out = (await v.json().catch(() => ({}))) as { error?: string; adopted?: boolean }
        if (!v.ok) throw new Error(out.error ?? 'Couldn’t sign in. Try again.')
        await qc.invalidateQueries({ queryKey: ['session'] })
        await qc.invalidateQueries({ queryKey: ['me'] })
        setSheet(false)
        toast.success(out.adopted ? 'Wallet connected. Your practice trades and your agent came with you.' : 'Wallet connected. You have $1,000 in practice USDC.')
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e)
        toast.error(/reject|cancel|denied|declined/i.test(m) ? 'Sign-in cancelled in the wallet.' : m.slice(0, 140))
      } finally {
        running.current = false
        setBusy(false)
        setWant(false)
      }
    })()
  }, [want, connected, publicKey, signMessage, session.data?.wallet, qc])

  const open = useCallback(() => {
    if (connected && publicKey) setWant(true)
    else setSheet(true)
  }, [connected, publicKey])

  const signOut = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    await disconnect().catch(() => {})
    await qc.invalidateQueries({ queryKey: ['session'] })
    qc.removeQueries({ queryKey: ['me'] })
  }, [disconnect, qc])

  // Arriving inside a wallet's browser with ?carry=: take over the guest's practice once, then drop the token
  // from the address. A token the server refuses just means a fresh start, with nothing shown.
  const carried = useRef(false)
  useEffect(() => {
    if (carried.current) return
    const u = new URL(window.location.href)
    const token = u.searchParams.get('carry')
    if (!token) return
    carried.current = true
    u.searchParams.delete('carry')
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash)
    fetch('/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ carry: token }) })
      .then(async r => {
        if (!r.ok) return
        await qc.invalidateQueries({ queryKey: ['session'] })
        await qc.invalidateQueries({ queryKey: ['me'] })
        // You came here to sign in: the wallet is one tap away.
        setSheet(true)
      })
      .catch(() => {})
  }, [qc])
  const [phone, setPhone] = useState(false)
  useEffect(() => setPhone(isPhone()), [])
  const [going, setGoing] = useState<string | null>(null)
  const openIn = async (w: (typeof OPEN_IN)[number]) => {
    if (going) return
    setGoing(w.name)
    // Only a guest has practice to carry; anyone else just opens the page.
    const token = session.data?.guest ? await carryToken() : null
    const u = new URL(window.location.href)
    u.searchParams.delete('carry')
    if (token) u.searchParams.set('carry', token)
    window.location.href = w.link(u.toString(), window.location.origin)
    setTimeout(() => setGoing(null), 2500)
  }
  const installed = wallets.filter(w => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable)
  const value = useMemo(() => ({ open, signOut, busy: busy || connecting }), [open, signOut, busy, connecting])

  return (
    <Ctx.Provider value={value}>
      {children}
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Connect a wallet">
        <p className="text-[14px] text-ink-2 leading-snug -mt-1">You sign one message. No transaction, no fee, nothing leaves your wallet. Your practice trades and your agent come with you.</p>
        {installed.length ? (
          <div className="mt-4 grid gap-2">
            {installed.map(w => (
              <button
                key={w.adapter.name}
                onClick={() => {
                  select(w.adapter.name as WalletName)
                  setWant(true)
                }}
                disabled={busy}
                className="flex items-center gap-3 rounded-[16px] border border-line px-4 py-3.5 text-left hover:border-ink press disabled:opacity-50"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.adapter.icon} alt="" className="w-8 h-8 rounded-[8px]" />
                <span className="font-semibold text-[15px] flex-1">{w.adapter.name}</span>
                <span className="text-[12.5px] text-ink-3">{busy && wallet?.adapter.name === w.adapter.name ? 'Check your wallet…' : 'Detected'}</span>
              </button>
            ))}
          </div>
        ) : phone ? (
          <div className="mt-4 grid gap-2" data-open-in>
            <p className="text-[13.5px] text-ink-2 leading-snug">This browser has no wallet. Open Nacvik inside your wallet app and sign in there.</p>
            {OPEN_IN.map(w => (
              <button key={w.name} type="button" onClick={() => openIn(w)} disabled={going != null} data-open-in-wallet={w.name} className="flex items-center justify-between rounded-[16px] border border-line px-4 py-3.5 text-left hover:border-ink press disabled:opacity-50">
                <span className="font-semibold text-[15px]">Open in {w.name}</span>
                <span className="text-[12.5px] text-ink-3">{going === w.name ? 'Opening…' : <IconExternal size={14} />}</span>
              </button>
            ))}
            <p className="text-[13.5px] text-ink-3 mt-3">Get a wallet</p>
            <div className="flex flex-wrap gap-2">
              {GET.map(g => (
                <a key={g.name} href={g.url} target="_blank" rel="noreferrer" className="h-10 px-4 rounded-full border border-line text-[14px] font-semibold flex items-center gap-2 hover:border-ink press">
                  {g.name} <IconExternal size={13} />
                </a>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-2">
            <p className="text-[13.5px] text-ink-3">No Solana wallet found in this browser. Get one, then come back:</p>
            {GET.map(g => (
              <a key={g.name} href={g.url} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded-[16px] border border-line px-4 py-3.5 hover:border-ink press">
                <span className="font-semibold text-[15px]">{g.name}</span>
                <IconExternal size={14} />
              </a>
            ))}
          </div>
        )}
      </Sheet>
    </Ctx.Provider>
  )
}

/** "Connect wallet" when signed out; the wallet with a small menu when signed in. */
export function AccountButton({ className = '' }: { className?: string }) {
  const session = useSession()
  const { open, signOut, busy } = useSignIn()
  const [menu, setMenu] = useState(false)
  const wallet = session.data?.guest ? null : session.data?.wallet
  if (session.isLoading) return <div className={cx('h-10 w-36 rounded-[12px] bg-paper-2 animate-pulse', className)} aria-hidden />
  if (!wallet)
    return (
      <button onClick={open} disabled={busy} className={cx('h-10 px-4 rounded-full border border-line bg-white text-ink text-[14px] font-semibold flex items-center gap-2 press hover:border-ink disabled:opacity-60', className)}>
        <IconWallet size={15} />
        {busy ? 'Check your wallet…' : 'Connect wallet'}
      </button>
    )
  return (
    <div className={cx('relative', className)}>
      <button onClick={() => setMenu(m => !m)} className="h-10 px-3.5 rounded-[12px] border border-line bg-white text-[14px] font-semibold flex items-center gap-2 hover:border-ink press">
        <span className="w-2 h-2 rounded-full bg-ink" />
        <span className="num">{shortWallet(wallet)}</span>
      </button>
      {menu && (
        <div className="absolute right-0 mt-2 w-56 bg-white border border-line rounded-[14px] shadow-xl p-1.5 z-50" onMouseLeave={() => setMenu(false)}>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(wallet).then(() => toast.success('Address copied'))
              setMenu(false)
            }}
            className="w-full text-left px-3 py-2.5 rounded-[10px] text-[14px] hover:bg-paper-2"
          >
            Copy address
          </button>
          <button
            onClick={async () => {
              setMenu(false)
              await signOut()
            }}
            className="w-full text-left px-3 py-2.5 rounded-[10px] text-[14px] text-down hover:bg-paper-2"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}
