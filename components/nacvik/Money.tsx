'use client'

import { useState, type ReactNode } from 'react'
import type { PositionView } from '@/lib/views'
import { ago, held, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { useNow } from '@/components/kit'
import { useSignIn } from '@/components/wallet/Wallet'
import { tell } from '@/components/venue/bits'
import { asView } from '@/components/venue/data'
import { plain, shortAddr, solscanTx } from '@/components/venue/lib'
import type { Pos } from '@/components/venue/store'
import { cx, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { useHx } from './state'

/**
 * Your money, on the handover page and in its design: the two accounts, what is free and what is in
 * trades, every open position and closed trade, deposits and withdrawals, the trading key and the wallet.
 */

const money = (n: number) => usd(n).replace('.00', '')
function pnlOf(v: ReturnType<typeof useHx>['v'], p: Pos): number | null {
  if (p.real?.upnl != null) return p.real.upnl
  const mark = v.prices?.[p.marketId]?.price ?? p.real?.mark ?? null
  if (mark == null) return p.row?.upnl ?? null
  return ((p.side === 'long' ? 1 : -1) * (p.margin * p.lev * (mark - p.entry))) / p.entry - (p.row?.fee_open ?? 0) - (p.row?.funding ?? 0)
}

function H({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 mt-7">
      <h3 className="strong text-[18px]">{children}</h3>
      {note && (
        <span className="text-[12.5px] num" style={{ color: 'var(--ink-3)' }}>
          {note}
        </span>
      )}
    </div>
  )
}
const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="mt-2 text-[14.5px] leading-snug" style={{ color: 'var(--ink-2)' }}>
    {children}
  </p>
)
function Num({ k, children, color }: { k: string; children: ReactNode; color?: string }) {
  return (
    <div className="min-w-0 py-2.5">
      <div className="text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
        {k}
      </div>
      <div className="num strong text-[17px] mt-0.5 truncate" style={{ color }}>
        {children}
      </div>
    </div>
  )
}
const Small = ({ children, onClick, disabled, k }: { children: ReactNode; onClick: () => void; disabled?: boolean; k?: string }) => (
  <button type="button" onClick={onClick} disabled={disabled} data-money={k} className="press h-10 px-4 rounded-full text-[14px] font-medium disabled:opacity-40" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
    {children}
  </button>
)

export function Money() {
  const h = useHx()
  const { v } = h
  const real = v.mode === 'real' && v.realOpen
  const acct = (mode: 'practice' | 'real', label: string, value: string, note: string) => {
    const on = v.mode === mode
    return (
      <button onClick={() => v.setMode(mode)} aria-pressed={on} data-mode={mode} className="press min-w-0 h-[92px] px-4 rounded-[20px] flex flex-col justify-center text-left" style={{ boxShadow: `inset 0 0 0 ${on ? 2 : 1}px ${on ? 'var(--ink)' : 'var(--line)'}`, background: 'var(--raised)' }}>
        <span className="flex items-center gap-2 text-[13px] font-medium" style={{ color: 'var(--ink-2)' }}>
          <Dot size={7} /> {label}
        </span>
        <span className="sent num text-[22px] lg:text-[24px] leading-none mt-1.5 truncate">{value}</span>
        <span className="text-[12px] mt-1.5 truncate" style={{ color: 'var(--ink-3)' }}>
          {note}
        </span>
      </button>
    )
  }
  return (
    <section data-money-section id="money">
      <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
        Your money {v.money.example && <Ex />}
      </h2>
      <div className="mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-14 lg:items-start">
        <div className="min-w-0">
          <div className="grid grid-cols-2 gap-2.5">
            {acct('practice', 'Practice', v.signedIn ? usd(v.practice.equity) : '$1,000.00', v.practice.trades ? `${v.practice.trades} ${v.practice.trades === 1 ? 'trade' : 'trades'} · ${signed(v.practice.pnl)}` : 'Free USDC on live prices')}
            {v.realOpen ? (
              acct('real', 'Real USDC', usd(v.real.account?.equity ?? 0), v.real.wallet ? `Pacifica · ${shortAddr(v.real.wallet)}` : 'Pacifica, Solana mainnet')
            ) : (
              <button onClick={() => v.open('road')} data-mode="road" className="press min-w-0 h-[92px] px-4 rounded-[20px] flex flex-col justify-center text-left" style={{ border: '1.5px dashed var(--ink-3)' }}>
                <span className="text-[13px] font-medium" style={{ color: 'var(--ink-2)' }}>
                  Real USDC
                </span>
                <span className="flex gap-1.5 mt-2.5" aria-hidden>
                  {Array.from({ length: v.path.needed || 5 }).map((_, i) => (
                    <span key={i} className="block w-[13px] h-[13px] rounded-full" style={i < v.path.clean ? { background: 'var(--ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }} />
                  ))}
                </span>
                <span className="text-[12px] mt-2 truncate num" style={{ color: 'var(--ink-3)' }}>
                  {v.guest && v.path.ready ? 'Connect your wallet to open it' : `${Math.min(v.path.clean, v.path.needed || 5)} of ${v.path.needed || 5} clean trades`}
                </span>
              </button>
            )}
          </div>
          {real ? <RealBody /> : <PracticeBody />}
        </div>
        <aside className="mt-8 lg:mt-0 grid gap-5">
          {real && <Activity />}
          {real && <KeyBox />}
          <WalletBox />
        </aside>
      </div>
    </section>
  )
}

function PracticeBody() {
  const { v } = useHx()
  const list = v.positions('practice')
  const mine = list.filter(p => p.by === 'you')
  const upnl = mine.reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  const closed = v.me?.you.closed ?? []
  return (
    <div>
      <div className="grid grid-cols-3 gap-3 mt-2" style={{ borderBottom: '1px solid var(--line)' }}>
        <Num k="Free">{usd(v.practice.free)}</Num>
        <Num k="In trades">{usd(v.practice.inPositions)}</Num>
        <Num k="Open PnL" color={tone(mine.length ? upnl : 0)}>
          {signed(mine.length ? upnl : 0)}
        </Num>
      </div>
      <H note={list.length ? `${list.length} open` : undefined}>Open trades</H>
      {list.length ? list.map(p => <PositionRow key={p.key} p={p} />) : <Quiet>None open.</Quiet>}
      <H note={closed.length ? `${closed.length} closed` : undefined}>History</H>
      {closed.length ? closed.slice(0, 20).map(p => <HistoryRow key={p.id} p={p} />) : <Quiet>No closed trades yet. Each one lands here with your agent’s note on it.</Quiet>}
    </div>
  )
}

function PositionRow({ p }: { p: Pos }) {
  const h = useHx()
  const { v } = h
  const now = useNow(30_000)
  const trade = useTrade()
  const [closing, setClosing] = useState(false)
  const pnl = pnlOf(v, p)
  const agent = p.by === 'agent'
  const close = async () => {
    setClosing(true)
    try {
      if (p.account === 'real') {
        await v.money.close(p.symbol)
        tell(`Closed on Pacifica${pnl != null ? `: ${signed(pnl)}` : ''}.`, 'ok')
      } else if (p.row) {
        const out = await trade.mutateAsync({ action: 'close', id: p.row.id })
        const pos = asView(out.position as unknown as Record<string, unknown>)
        v.tradeDone('close', pos)
        tell(`Closed ${p.symbol}: ${signed(pos.pnl ?? 0)}.`, 'ok')
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close it.', 'error')
    } finally {
      setClosing(false)
    }
  }
  return (
    <div className="py-3" style={{ borderTop: '1px solid var(--line)' }} data-position={p.key}>
      <div className="flex items-center gap-3">
        <span className="shrink-0">{agent ? <Ring size={13} /> : <Dot size={10} />}</span>
        <button onClick={() => (v.pick(p.marketId), h.go('desk'))} className="press min-w-0 flex-1 text-left">
          <span className="block text-[15.5px] font-medium num truncate">
            {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} · {money(p.margin)} at {p.lev}×
          </span>
          <span className="block text-[12.5px] num mt-0.5 truncate" style={{ color: 'var(--ink-3)' }}>
            {agent ? 'Your agent · ' : ''}in at {px(p.entry)} · {p.stop != null ? `stop ${px(p.stop)}` : 'no stop'}
            {p.openedAt != null ? ` · ${held(Math.max(0, now - p.openedAt))}` : ''}
          </span>
        </button>
        <span className="num strong text-[16px] shrink-0" style={{ color: tone(pnl) }}>
          {pnl == null ? '…' : signed(pnl)}
        </span>
        {(!agent || p.account === 'real') && (
          <Small onClick={close} disabled={closing} k="close">
            {closing ? 'Closing…' : 'Close'}
          </Small>
        )}
      </div>
      {agent && p.why && (
        <Voice size={15} className="mt-1.5 ml-[25px]">
          {plain(p.why)}
        </Voice>
      )}
    </div>
  )
}

function HistoryRow({ p }: { p: PositionView }) {
  const now = useNow(60_000)
  const line = p.note ? (p.note.bad[0] ?? p.note.good[0] ?? null) : null
  return (
    <div className="py-3" style={{ borderTop: '1px solid var(--line)' }}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[15px] font-medium truncate num">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
          <span className="text-[12.5px] font-normal" style={{ color: 'var(--ink-3)' }}>
            {p.closed_at ? ` · ${held(Math.max(0, p.closed_at - p.opened_at))} · ${ago(p.closed_at, now)}` : ''}
          </span>
        </span>
        <span className="num strong text-[15px]" style={{ color: tone(p.pnl ?? 0) }}>
          {signed(p.pnl ?? 0)}
        </span>
      </div>
      {line && (
        <Voice size={15} className="mt-1">
          {plain(line)}
        </Voice>
      )}
    </div>
  )
}

function RealBody() {
  const { v } = useHx()
  const now = useNow(60_000)
  const r = v.real
  const list = v.positions('real')
  const inPos = list.reduce((s, p) => s + p.margin, 0)
  const upnl = list.reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  return (
    <div>
      <div className="grid grid-cols-3 gap-3 mt-2" style={{ borderBottom: '1px solid var(--line)' }}>
        <Num k="Free">{usd(r.account?.available ?? 0)}</Num>
        <Num k="In trades">{usd(inPos)}</Num>
        <Num k="Open PnL" color={tone(upnl)}>
          {signed(upnl)}
        </Num>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button onClick={() => v.open('deposit')} data-add-usdc className="press h-12 rounded-[16px] text-[15.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          Add USDC
        </button>
        <button onClick={() => v.open('withdraw')} disabled={(r.account?.withdrawable ?? 0) <= 0} data-withdraw className="press h-12 rounded-[16px] text-[15.5px] font-semibold disabled:opacity-40" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
          Withdraw
        </button>
      </div>
      <p className="text-[13.5px] leading-snug mt-2.5" style={{ color: 'var(--ink-2)' }} data-everything>
        Your agent can trade everything in your Pacifica account, within the limits. Add only what you’d let it trade.
      </p>
      <p className="text-[12.5px] mt-2" style={{ color: 'var(--ink-3)' }}>
        Withdrawals go to your own wallet.
      </p>
      {r.today.stopped && (
        <p className="mt-3 rounded-[14px] px-3.5 py-3 text-[14px] num" style={{ background: 'var(--line-2)', color: 'var(--ink-2)' }}>
          Trading stopped for today at −${r.limits.dailyLossUsd}. It opens again tomorrow.
        </p>
      )}
      <H note={list.length ? `${list.length} open` : undefined}>Open trades</H>
      {list.length ? list.map(p => <PositionRow key={p.key} p={p} />) : <Quiet>{(r.account?.balance ?? 0) > 0 ? 'None open.' : 'No USDC in it yet. Add some from your wallet to trade.'}</Quiet>}
      <H note={r.orders.length ? `${r.orders.length} ${r.orders.length === 1 ? 'order' : 'orders'}` : undefined}>Orders</H>
      {r.orders.length ? (
        r.orders.slice(0, 20).map(o => (
          <div key={o.id} className="py-3" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] font-medium flex items-center gap-2 num min-w-0">
                {o.who === 'agent' ? <Ring size={12} /> : <Dot size={9} />}
                <span className="truncate">
                  {o.kind === 'close' ? (o.side === 'long' ? 'Closed long' : 'Closed short') : o.side === 'long' ? 'Long' : 'Short'} {o.symbol} {o.leverage}× · {money(o.notional)} size
                </span>
              </span>
              <span className="text-[12.5px] num shrink-0" style={{ color: 'var(--ink-3)' }}>
                {ago(o.at, now)}
              </span>
            </div>
            <div className="text-[12.5px] num mt-0.5" style={{ color: 'var(--ink-3)' }}>
              {o.error ? <span style={{ color: 'var(--ink-2)' }}>Not placed: {o.error}</span> : o.orderId != null ? `Order ${o.orderId} on Pacifica` : 'Sent to Pacifica'}
            </div>
            {o.why && (
              <Voice size={15} className="mt-1">
                {plain(o.why)}
              </Voice>
            )}
          </div>
        ))
      ) : (
        <Quiet>No orders yet. Each one lands here with its Pacifica order id.</Quiet>
      )}
    </div>
  )
}

/** Deposits and withdrawals, each linked to Solscan. */
function Activity() {
  const { v } = useHx()
  const now = useNow(60_000)
  const rows = v.real.activity
  return (
    <section>
      <h3 className="strong text-[18px]">Deposits and withdrawals</h3>
      {rows.length ? (
        rows.slice(0, 12).map((a, i) => (
          <div key={i} className={cx('py-3 flex items-baseline justify-between gap-3 text-[14.5px]', i === 0 && 'mt-1')} style={{ borderTop: '1px solid var(--line)' }}>
            <span className="min-w-0">
              <span className="font-medium">{a.kind === 'deposit' ? 'Added' : 'Withdrew'}</span> <span className="num">{usd(a.amount)} USDC</span>
              <span className="block text-[12.5px] num mt-0.5" style={{ color: 'var(--ink-3)' }}>
                {a.status === 'pending' ? (a.kind === 'withdraw' ? 'Requested · goes to your wallet' : 'Sent · waiting for Pacifica to show it') : a.status === 'failed' ? 'Didn’t go through' : a.kind === 'deposit' ? 'In your Pacifica account' : 'Sent to your wallet'}
                {a.tx && (
                  <>
                    {' · '}
                    <a href={solscanTx(a.tx)} target="_blank" rel="noreferrer" className="underline underline-offset-[3px]">
                      tx {shortAddr(a.tx, 4, 4)}
                    </a>
                  </>
                )}
              </span>
            </span>
            <span className="text-[12.5px] num shrink-0" style={{ color: 'var(--ink-3)' }}>
              {ago(a.at, now)}
            </span>
          </div>
        ))
      ) : (
        <Quiet>No deposits yet.</Quiet>
      )}
    </section>
  )
}

function Box({ children, k }: { children: ReactNode; k: string }) {
  return (
    <section className="rounded-[20px] p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-box={k}>
      {children}
    </section>
  )
}

function KeyBox() {
  const { v } = useHx()
  const k = v.real.key
  const when = k.boundAt ? new Date(k.boundAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  return (
    <Box k="key">
      <div className="text-[15px] strong">Trading key</div>
      {k.bound ? (
        <>
          <p className="text-[14px] mt-1 leading-snug num" style={{ color: 'var(--ink-2)' }}>
            Approved{when ? ` ${when}` : ''}. It places orders inside the limits. Withdrawals go to your own wallet.
          </p>
          <div className="mt-3">
            <Small onClick={() => v.open('key')} k="key">
              Take the key back
            </Small>
          </div>
          <p className="text-[12.5px] mt-2 leading-snug" style={{ color: 'var(--ink-3)' }}>
            Taking the key back deletes our only copy of the trading key.
          </p>
        </>
      ) : (
        <>
          <p className="text-[14px] mt-1 leading-snug" style={{ color: 'var(--ink-2)' }}>
            None yet. You approve one before your first real order.
          </p>
          <div className="mt-3">
            <Small onClick={() => v.open('approve')} k="approve">
              Approve trading
            </Small>
          </div>
        </>
      )}
    </Box>
  )
}

function WalletBox() {
  const { v } = useHx()
  const signIn = useSignIn()
  const who = v.real.wallet ?? (v.guest ? null : v.wallet)
  return (
    <Box k="wallet">
      <div className="text-[15px] strong">{who ? 'Wallet' : v.signedIn ? 'Guest' : 'Not signed in'}</div>
      {who ? (
        <>
          <p className="text-[14px] mt-1 num" style={{ color: 'var(--ink-2)' }}>
            {shortAddr(who, 6, 6)} · Solana
          </p>
          <div className="mt-3">
            <Small onClick={() => void signIn.signOut()} k="signout">
              Sign out
            </Small>
          </div>
        </>
      ) : (
        <>
          <p className="text-[14px] mt-1 leading-snug" style={{ color: 'var(--ink-2)' }}>
            {v.signedIn ? 'Your practice trades live in this browser. Connect a Solana wallet to keep them and to open your real account. Your practice comes with you.' : 'Connect a Solana wallet, or practise as a guest first.'}
          </p>
          <div className="mt-3">
            <Small onClick={() => signIn.open()} disabled={signIn.busy} k="connect">
              {signIn.busy ? 'Check your wallet…' : 'Connect wallet'}
            </Small>
          </div>
        </>
      )}
    </Box>
  )
}
