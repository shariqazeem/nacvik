'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import bs58 from 'bs58'
import toast from 'react-hot-toast'
import { MIN_DEPOSIT, depositTransaction, usdcAccountOf } from '@/lib/live/deposit'
import { usd } from '@/lib/client/format'
import { post, useMe, useSession } from '@/lib/client/hooks'
import { AgentRing } from '../agent/AgentMarks'
import { LIVE_AFTER, raceOf } from '../agent/AgentScreen'
import { Race } from '../agent/Race'
import { useNow } from '../kit'
import { cx } from '../ui'
import { useSignIn } from '../wallet/Wallet'
import { RealPathCard } from './RealPath'

/**
 * Real money, in the order it happens: five clean practice trades open it; then your limits as one
 * sentence you can read back ("Trade my strategy with up to $30 a trade, at up to 3×. Stop for the day
 * at −$10."); put USDC in your trading account from your wallet, connect your agent with one signature,
 * and start. Real trades use your real USDC, and the screen says so.
 */

type Live = {
  pacifica: { equity: number; balance: number; available: number; takerFee: number } | null
  positions: { symbol: string; side: 'bid' | 'ask'; amount: string; entry_price: string; liquidation_price: string | null }[]
  agentWallet: string | null
  bound: boolean
  status: 'off' | 'on' | 'paused'
  limits: { maxLeverage: number; maxPositionUsd: number; dailyLossUsd: number }
  orders: { id: number; symbol: string; side: string; notional: number; leverage: number; stop: string; target: string; why: string; error: string | null; at: number }[]
}
type Limits = Live['limits']

const CHOICES: Record<keyof Limits, number[]> = { maxPositionUsd: [10, 20, 30, 50, 100], maxLeverage: [1, 2, 3, 5], dailyLossUsd: [5, 10, 20, 50] }

export function LiveScreen() {
  const session = useSession()
  const me = useMe()
  const now = useNow(5_000)
  const { open: signIn, busy } = useSignIn()
  const wallet = session.data?.wallet
  const guest = Boolean(session.data?.guest)
  const r = raceOf(me.data, now)
  const hasAgent = me.data?.agent.status === 'trading' || me.data?.agent.status === 'paused'
  const path = me.data?.path ?? null
  const open = Boolean(path?.ready)

  return (
    <div className="max-w-[1100px] mx-auto px-4 md:px-8 pt-5 md:pt-10 pb-28 md:pb-16">
      <div className="grid md:grid-cols-[minmax(0,1fr)_440px] gap-10 items-start">
        <div className="min-w-0">
          {!open ? (
            <>
              <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
                <span className="w-1.5 h-1.5 rounded-full bg-ink" />
                Real money on Solana
              </div>
              <h1 className="font-heading font-black tight text-[34px] md:text-[52px] leading-[1.02] mt-2 [text-wrap:balance]">Real money opens after five clean trades.</h1>
              <p className="text-[16px] md:text-[18px] text-ink-2 mt-3 leading-snug max-w-[580px]">Your USDC, with small limits to start: a stop loss on every order and a daily loss stop. Trade it yourself, or let your agent trade the strategy it learned from you.</p>
              <div className="mt-6 max-w-[520px]">
                <RealPathCard path={path} signedIn={Boolean(wallet)} />
              </div>
              <Link href="/?mode=practice" className="mt-4 h-[52px] px-7 rounded-[15px] bg-ink text-white text-[16px] font-semibold inline-grid place-items-center press">
                Practise a clean trade
              </Link>
            </>
          ) : r && hasAgent && r.ready ? (
            <>
              <div className="text-[14px] font-semibold text-ink-3">Same $1,000, same prices · {r.youTrades} trades by you, {r.agentTrades} by your agent</div>
              <h1 className="font-heading font-black tight text-[36px] md:text-[52px] leading-[1.02] mt-2">
                Your agent beat you by <span className="text-up num">{usd(r.ahead)}</span>.
              </h1>
              <Race you={r.you} agent={r.agent} youOpen={r.youOpen} agentOpen={r.agentOpen} from={r.from} to={now} className="h-[230px] md:h-[320px] mt-6" big />
            </>
          ) : (
            <>
              <div className="flex items-center gap-2.5">
                <AgentRing size={16} />
                <span className="text-[14px] font-semibold text-ink-3">Real money, on a perps exchange on Solana</span>
              </div>
              <h1 className="font-heading font-black tight text-[36px] md:text-[52px] leading-[1.02] mt-3">You’re ready for real money.</h1>
              <p className="text-[17px] text-ink-2 mt-4 leading-snug max-w-[560px]">
                Set your limits, put in a small amount of USDC from your wallet, and let your agent trade the strategy it learned from you. It trades beside you on practice first; you can see how it does before it touches real money.
              </p>
              {r && hasAgent ? (
                <>
                  <Race you={r.you} agent={r.agent} youOpen={r.youOpen} agentOpen={r.agentOpen} from={r.from} to={now} className="h-[200px] md:h-[260px] mt-6" />
                  <p className="text-[14px] text-ink-3 mt-3">
                    {r.agentTrades} of {LIVE_AFTER} agent trades · {Math.abs(r.ahead) < 0.005 ? 'even so far' : r.ahead > 0 ? `it’s ${usd(r.ahead)} ahead` : `you’re ${usd(-r.ahead)} ahead`}
                  </p>
                </>
              ) : (
                <Link href="/agent" className="mt-6 h-[52px] px-7 rounded-[15px] bg-ink text-white text-[16px] font-semibold inline-grid place-items-center press">
                  See your agent
                </Link>
              )}
            </>
          )}
        </div>
        <aside className="md:sticky md:top-[92px]">
          {!open ? (
            <div className="rounded-[24px] bg-paper-2 p-5 md:p-6">
              <h2 className="font-heading font-black tight text-[22px] leading-tight">What real money looks like</h2>
              <ul className="mt-3 grid gap-2 text-[15px] text-ink-2">
                <li><span className="font-semibold text-ink">Small to start:</span> about $25, up to 3×.</li>
                <li><span className="font-semibold text-ink">A stop loss on every order</span>, held on the exchange.</li>
                <li><span className="font-semibold text-ink">A daily loss stop:</span> trading pauses for the day when it’s hit.</li>
                <li><span className="font-semibold text-ink">Your agent can trade it;</span> withdrawals always need your wallet, and one signature takes its key back.</li>
              </ul>
              <p className="text-[13px] text-ink-3 mt-3 leading-snug">Real USDC. Only what you put in your trading account is at risk, and you can lose it.</p>
            </div>
          ) : !wallet || guest ? (
            <div className="rounded-[24px] bg-paper-2 p-5 md:p-6">
              <h2 className="font-heading font-black tight text-[24px] leading-tight">Going live needs your wallet</h2>
              <p className="text-[15px] text-ink-2 mt-2 leading-snug">Connect your Solana wallet: Phantom, Solflare or Backpack. You sign one message, with no transaction and no fee. {guest ? 'Your practice trades and your agent come with you.' : ''}</p>
              <button onClick={signIn} disabled={busy} className="mt-5 h-[54px] w-full rounded-[16px] bg-ink text-white text-[16px] font-semibold press disabled:opacity-50">
                {busy ? 'Check your wallet…' : 'Connect wallet'}
              </button>
            </div>
          ) : (
            <GoLive ready={Boolean(r?.ready && hasAgent)} />
          )}
        </aside>
      </div>
    </div>
  )
}

export function GoLive({ ready }: { ready: boolean }) {
  const qc = useQueryClient()
  const { publicKey, connected, sendTransaction, signMessage, connect, wallet } = useWallet()
  const { connection } = useConnection()
  const live = useQuery({ queryKey: ['live'], queryFn: () => fetch('/api/live').then(r => r.json() as Promise<Live>), refetchInterval: 10_000 })
  const usdcBal = useQuery({
    queryKey: ['usdc', publicKey?.toBase58()],
    enabled: Boolean(publicKey),
    queryFn: async () => {
      try {
        const b = await connection.getTokenAccountBalance(usdcAccountOf(publicKey!))
        return Number(b.value.uiAmount ?? 0)
      } catch {
        return 0
      }
    },
    refetchInterval: 20_000,
  })
  const [amount, setAmount] = useState(20)
  const [lim, setLim] = useState<Limits | null>(null)
  const [editing, setEditing] = useState<keyof Limits | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['live'] })
  const l = live.data
  const limits = lim ?? l?.limits ?? { maxLeverage: 3, maxPositionUsd: 30, dailyLossUsd: 10 }

  const deposit = useMutation({
    mutationFn: async () => {
      if (!publicKey) throw new Error('Connect your wallet first.')
      if (!(amount >= MIN_DEPOSIT)) throw new Error(`Pacifica’s smallest deposit is $${MIN_DEPOSIT}.`)
      const sig = await sendTransaction(depositTransaction(publicKey, amount), connection)
      await connection.confirmTransaction(sig, 'confirmed')
      return sig
    },
    onSuccess: () => {
      toast.success('Deposited. It shows on Pacifica in a few seconds.')
      setTimeout(refresh, 4000)
      qc.invalidateQueries({ queryKey: ['usdc'] })
    },
    onError: e => toast.error(e instanceof Error ? e.message.slice(0, 160) : 'The deposit didn’t go through.'),
  })

  const bind = useMutation({
    mutationFn: async () => {
      if (!signMessage) throw new Error('This wallet can’t sign messages.')
      const p = await post<{ message: string; timestamp: number; expiryWindow: number }>('/api/live', { action: 'prepare-bind' })
      const sig = await signMessage(new TextEncoder().encode(p.message))
      await post('/api/live', { action: 'bind', signature: bs58.encode(sig), timestamp: p.timestamp, expiryWindow: p.expiryWindow })
    },
    onSuccess: () => {
      toast.success('Your agent is connected to your Pacifica account.')
      refresh()
    },
    onError: e => toast.error(e instanceof Error ? e.message.slice(0, 160) : 'Couldn’t connect your agent.'),
  })

  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => post('/api/live', body),
    onSuccess: () => refresh(),
    onError: e => toast.error(e instanceof Error ? e.message.slice(0, 160) : 'That didn’t work.'),
  })

  const funded = (l?.pacifica?.equity ?? 0) >= MIN_DEPOSIT
  const word = (k: keyof Limits, text: string) => (
    <button onClick={() => setEditing(e => (e === k ? null : k))} aria-expanded={editing === k} className={cx('rounded-[12px] px-2 py-0 -my-0.5 press inline-flex items-center gap-1 border align-baseline', editing === k ? 'bg-ink text-white border-ink' : 'bg-white border-transparent hover:border-line text-ink')}>
      <span className="num">{text}</span>
      <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden className={editing === k ? 'text-white/70' : 'text-ink-3'}>
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
  const pickLimit = (k: keyof Limits, v: number) => {
    const next = { ...limits, [k]: v }
    setLim(next)
    if (l?.bound) act.mutate({ action: 'limits', ...next }, { onSuccess: () => setLim(null) })
  }

  return (
    <div className="rounded-[24px] bg-paper-2 p-5 md:p-6 grid gap-5">
      <div>
        <div className="text-[13px] font-semibold text-ink-3">Your limits, in one sentence</div>
        <p className="font-heading font-extrabold tight text-[22px] leading-[1.45] mt-2 text-ink-3">
          <span className="text-ink">Trade my strategy with up to</span> {word('maxPositionUsd', `$${limits.maxPositionUsd}`)} <span className="text-ink">a trade, at up to</span> {word('maxLeverage', `${limits.maxLeverage}×`)}
          <span className="text-ink">. Stop for the day at</span> {word('dailyLossUsd', `−$${limits.dailyLossUsd}`)}
          <span className="text-ink">.</span>
        </p>
        {editing && (
          <div className="flex gap-2 mt-3 flex-wrap">
            {CHOICES[editing].map(v => (
              <button key={v} onClick={() => pickLimit(editing, v)} className={cx('h-11 min-w-[56px] px-3 rounded-[14px] text-[15px] font-semibold num press', limits[editing] === v ? 'bg-ink text-white' : 'bg-white text-ink')}>
                {editing === 'maxLeverage' ? `${v}×` : editing === 'dailyLossUsd' ? `−$${v}` : `$${v}`}
              </button>
            ))}
          </div>
        )}
      </div>

      <ol className="grid gap-4">
        <Step n={1} done={funded} title="Put USDC on Pacifica" body={l?.pacifica ? `${usd(l.pacifica.equity)} in your Pacifica account.` : `From your Solana wallet, $${MIN_DEPOSIT} minimum. You withdraw on Pacifica whenever you like.`}>
          {!connected ? (
            <button onClick={() => (wallet ? connect().catch(() => {}) : toast('Use “Connect wallet” at the top first.'))} className="h-11 px-4 rounded-[13px] bg-ink text-white text-[14px] font-semibold press">
              Connect wallet
            </button>
          ) : (
            <div className="grid gap-2">
              <div className="flex gap-2">
                {[10, 20, 50].map(v => (
                  <button key={v} onClick={() => setAmount(v)} className={cx('h-11 flex-1 rounded-[13px] text-[15px] font-semibold num press', amount === v ? 'bg-ink text-white' : 'bg-white text-ink')}>
                    ${v}
                  </button>
                ))}
                <button onClick={() => deposit.mutate()} disabled={deposit.isPending || (usdcBal.data ?? 0) < amount} className="h-11 px-4 rounded-[13px] bg-ink text-white text-[14px] font-semibold press disabled:opacity-40">
                  {deposit.isPending ? 'Check your wallet…' : 'Deposit'}
                </button>
              </div>
              <p className="text-[12.5px] text-ink-3 num">In your wallet: {usdcBal.data != null ? usd(usdcBal.data) : '…'} USDC</p>
            </div>
          )}
        </Step>
        <Step n={2} done={Boolean(l?.bound)} title="Connect your agent" body={l?.bound ? 'It can place trades on your Pacifica account, inside your limits.' : 'One signature in your wallet, with no transaction and no fee.'}>
          {!l?.bound && connected && (
            <button onClick={() => bind.mutate()} disabled={bind.isPending || !funded} className="h-11 px-4 rounded-[13px] bg-ink text-white text-[14px] font-semibold press disabled:opacity-40">
              {bind.isPending ? 'Check your wallet…' : 'Connect your agent'}
            </button>
          )}
        </Step>
        <Step n={3} done={l?.status === 'on'} title={l?.status === 'on' ? 'Live' : 'Go live'} body={l?.status === 'on' ? 'Trading your strategy inside your limits. Every order goes out with its stop loss and take profit.' : l?.status === 'paused' ? 'Paused.' : ready ? 'It beat you on practice.' : 'It hasn’t beaten you on practice yet. You can still start, with small limits.'}>
          {l?.bound &&
            (l.status === 'on' ? (
              <button onClick={() => act.mutate({ action: 'pause' })} className="h-11 px-4 rounded-[13px] border border-line bg-white text-[14px] font-semibold press">
                Pause live trading
              </button>
            ) : (
              <button onClick={() => act.mutate({ action: 'start' })} className="h-11 px-5 rounded-[13px] bg-ink text-white text-[14px] font-semibold press">
                Go live
              </button>
            ))}
        </Step>
      </ol>
      <p className="text-[13px] text-ink-2 leading-snug border-t border-line pt-4">Live trades use your real USDC, and you can lose it. Practice results don’t promise live ones. Pause any time.</p>

      {l && (l.positions.length > 0 || l.orders.length > 0) && (
        <div className="grid gap-1.5">
          <div className="text-[13px] font-semibold text-ink-3">On Pacifica now</div>
          {l.positions.map(p => (
            <div key={p.symbol} className="flex items-center justify-between text-[14px]">
              <span className="font-semibold">
                {p.side === 'bid' ? 'Long' : 'Short'} {p.symbol}
              </span>
              <span className="num text-ink-2">
                {p.amount} from {p.entry_price}
              </span>
            </div>
          ))}
          {l.orders.slice(0, 5).map(o => (
            <div key={o.id} className="text-[13px] text-ink-2 leading-snug">
              {o.error ? <span className="text-down">An order on {o.symbol} failed: {o.error}</span> : <>{o.side === 'long' ? 'Long' : 'Short'} {o.symbol} {usd(o.notional)} at {o.leverage}×, stop loss {o.stop}, take profit {o.target}.</>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Step({ n, done, title, body, children }: { n: number; done: boolean; title: string; body: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={cx('w-7 h-7 rounded-full grid place-items-center shrink-0 text-[13px] font-bold', done ? 'bg-ink text-white' : 'bg-white text-ink-3')}>{done ? '✓' : n}</span>
      <div className="min-w-0 flex-1 grid gap-2">
        <div>
          <div className="font-bold text-[16px]">{title}</div>
          <div className="text-[14px] text-ink-2 leading-snug">{body}</div>
        </div>
        {children}
      </div>
    </li>
  )
}
