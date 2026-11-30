'use client'

import { useState } from 'react'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import bs58 from 'bs58'
import toast from 'react-hot-toast'
import { MIN_DEPOSIT, depositTransaction, usdcAccountOf } from '@/lib/live/deposit'
import { usd } from '@/lib/client/format'
import { post } from '@/lib/client/hooks'
import { IconCheck } from '../icons'
import { cx } from '../ui'

/**
 * Going live, in four steps on one card: put USDC on Pacifica from your wallet, connect your agent with
 * one signature, set your limits, start. Your USDC stays in your own Pacifica account.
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
  const [amount, setAmount] = useState('20')
  const [lim, setLim] = useState<Live['limits'] | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['live'] })
  const l = live.data
  const limits = lim ?? l?.limits ?? { maxLeverage: 3, maxPositionUsd: 30, dailyLossUsd: 10 }

  const deposit = useMutation({
    mutationFn: async () => {
      if (!publicKey) throw new Error('Connect your wallet first.')
      const n = Number(amount)
      if (!(n >= MIN_DEPOSIT)) throw new Error(`Pacifica’s smallest deposit is $${MIN_DEPOSIT}.`)
      const sig = await sendTransaction(depositTransaction(publicKey, n), connection)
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
  const steps = [
    { done: connected, title: 'Your wallet', body: connected ? publicKey!.toBase58().slice(0, 4) + '…' + publicKey!.toBase58().slice(-4) : 'Connect the wallet you signed in with.' },
    { done: funded, title: 'USDC on Pacifica', body: l?.pacifica ? `${usd(l.pacifica.equity)} in your Pacifica account` : 'Nothing there yet.' },
    { done: Boolean(l?.bound), title: 'Your agent connected', body: l?.bound ? 'It can place trades on your Pacifica account.' : 'One signature, no transaction.' },
    { done: l?.status === 'on', title: 'Live', body: l?.status === 'on' ? 'Trading your strategy inside your limits.' : l?.status === 'paused' ? 'Paused.' : 'Not started.' },
  ]

  return (
    <div className="rounded-[22px] border border-line p-4 md:p-5">
      <div className="grid gap-2.5">
        {steps.map((s, i) => (
          <div key={s.title} className="flex items-start gap-3">
            <span className={cx('w-6 h-6 rounded-full grid place-items-center shrink-0 text-[12px] font-semibold', s.done ? 'bg-ink text-white' : 'border border-line text-ink-3')}>{s.done ? <IconCheck size={12} /> : i + 1}</span>
            <div className="min-w-0">
              <div className="font-semibold text-[14.5px]">{s.title}</div>
              <div className="text-[13px] text-ink-3">{s.body}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 border-t border-line pt-4 grid gap-3">
        {!connected ? (
          <button onClick={() => (wallet ? connect().catch(() => {}) : toast('Use “Connect wallet” at the top first.'))} className="h-11 rounded-[12px] bg-ink text-white text-[14px] font-semibold press">
            Connect wallet
          </button>
        ) : (
          <>
            <div>
              <div className="text-[12.5px] font-semibold text-ink-2">Deposit USDC to Pacifica</div>
              <div className="flex gap-2 mt-1.5">
                <div className="flex items-center gap-1 rounded-[12px] border border-line px-3 h-11 flex-1 focus-within:border-ink">
                  <span className="text-ink-3">$</span>
                  <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ''))} className="num text-[15px] font-semibold w-full outline-none bg-transparent" aria-label="USDC to deposit" />
                </div>
                <button onClick={() => deposit.mutate()} disabled={deposit.isPending} className="h-11 px-4 rounded-[12px] bg-ink text-white text-[14px] font-semibold press disabled:opacity-50">
                  {deposit.isPending ? 'Check your wallet…' : 'Deposit'}
                </button>
              </div>
              <p className="text-[12px] text-ink-3 mt-1.5">
                In your wallet: {usdcBal.data != null ? usd(usdcBal.data) : '…'} USDC. Minimum $10. It goes to your own Pacifica account; you withdraw on Pacifica whenever you like.
              </p>
            </div>
            {!l?.bound && (
              <button onClick={() => bind.mutate()} disabled={bind.isPending || !funded} className="h-11 rounded-[12px] bg-ink text-white text-[14px] font-semibold press disabled:opacity-40">
                {bind.isPending ? 'Check your wallet…' : 'Connect your agent'}
              </button>
            )}
          </>
        )}

        {l?.bound && (
          <div className="grid gap-2">
            <div className="text-[12.5px] font-semibold text-ink-2">Your limits</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['maxLeverage', 'Max leverage', 'x'],
                  ['maxPositionUsd', 'Max position', '$'],
                  ['dailyLossUsd', 'Daily loss stop', '$'],
                ] as const
              ).map(([k, label, unit]) => (
                <label key={k} className="grid gap-1 text-[11.5px] text-ink-3">
                  {label}
                  <div className="flex items-center gap-1 rounded-[10px] border border-line px-2 h-10 focus-within:border-ink">
                    {unit === '$' && <span className="text-ink-3 text-[12px]">$</span>}
                    <input inputMode="decimal" value={String(limits[k])} onChange={e => setLim({ ...limits, [k]: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} className="num text-[14px] font-semibold text-ink w-full outline-none bg-transparent" />
                    {unit === 'x' && <span className="text-ink-3 text-[12px]">x</span>}
                  </div>
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              {lim && (
                <button onClick={() => act.mutate({ action: 'limits', ...lim }, { onSuccess: () => { setLim(null); toast.success('Limits saved.') } })} className="h-10 px-3 rounded-[10px] border border-line text-[13px] font-semibold press">
                  Save limits
                </button>
              )}
              {l.status === 'on' ? (
                <button onClick={() => act.mutate({ action: 'pause' })} className="h-10 px-4 rounded-[10px] border border-line text-[13px] font-semibold press ml-auto">
                  Pause live trading
                </button>
              ) : (
                <button onClick={() => act.mutate({ action: 'start' })} disabled={!ready && false} className="h-10 px-4 rounded-[10px] bg-ink text-white text-[13px] font-semibold press ml-auto">
                  Start live trading
                </button>
              )}
            </div>
            {!ready && l.status !== 'on' && <p className="text-[12px] text-down">Your agent hasn’t beaten you on practice yet. You can still start it live, with small limits.</p>}
          </div>
        )}

        {l && (l.positions.length > 0 || l.orders.length > 0) && (
          <div className="border-t border-line pt-3 grid gap-1.5">
            <div className="text-[12.5px] font-semibold text-ink-2">Live on Pacifica</div>
            {l.positions.map(p => (
              <div key={p.symbol} className="flex items-center justify-between text-[13px]">
                <span className="font-semibold">
                  {p.symbol} {p.side === 'bid' ? 'long' : 'short'}
                </span>
                <span className="num text-ink-2">
                  {p.amount} @ {p.entry_price}
                </span>
              </div>
            ))}
            {l.orders.slice(0, 5).map(o => (
              <div key={o.id} className="text-[12px] text-ink-3 leading-snug">
                {o.error ? <span className="text-down">Order failed on {o.symbol}: {o.error}</span> : <>{o.side === 'long' ? 'Long' : 'Short'} {o.symbol} {usd(o.notional)} at {o.leverage}x · stop {o.stop} · target {o.target}. {o.why}</>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
