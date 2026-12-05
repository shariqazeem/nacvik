'use client'

import { useState, type ReactNode } from 'react'
import type { PositionView } from '@/lib/views'
import { ago, held, pct, px, usd } from '@/lib/client/format'
import { useNow } from '@/components/kit'
import { useSignIn } from '@/components/wallet/Wallet'
import { tell } from '@/components/venue/bits'
import { plain, shortAddr, solscanTx } from '@/components/venue/lib'
import type { Pos } from '@/components/venue/store'
import { cx, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { useHx } from './state'

/**
 * Your money, on the handover page: your account on Pacifica, what is free and what is in trades, every
 * open position, closed trade and order, deposits and withdrawals, the trading key and the wallet.
 */

const money = (n: number) => usd(n).replace('.00', '')
function pnlOf(v: ReturnType<typeof useHx>['v'], p: Pos): number | null {
  if (p.real.upnl != null) return p.real.upnl
  const mark = v.prices?.[p.marketId]?.price ?? p.real.mark ?? null
  if (mark == null) return null
  return ((p.side === 'long' ? 1 : -1) * (p.margin * p.lev * (mark - p.entry))) / p.entry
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
  const on = h.example || Boolean(v.preview) || (v.signedIn && !v.guest)
  return (
    <section data-money-section id="money">
      <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
        Your money {v.money.example && <Ex />}
      </h2>
      <div className="mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-14 lg:items-start">
        <div className="min-w-0">{on ? <RealBody /> : <SignedOut />}</div>
        <aside className="mt-8 lg:mt-0 grid gap-5">
          {on && <Activity />}
          {on && <KeyBox />}
          <WalletBox />
        </aside>
      </div>
    </section>
  )
}

function SignedOut() {
  const { v } = useHx()
  return (
    <div className="rounded-[20px] px-4 py-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--raised)' }}>
      <div className="text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
        Real USDC · Solana mainnet
      </div>
      <p className="text-[16px] font-semibold leading-snug mt-1.5">Connect your Solana wallet to see your account. Your agent reads your trading history first.</p>
      <button onClick={v.connect} className="press mt-3 h-12 px-5 rounded-[16px] text-[15.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-money-connect>
        Connect wallet
      </button>
    </div>
  )
}

function PositionRow({ p }: { p: Pos }) {
  const h = useHx()
  const { v } = h
  const now = useNow(30_000)
  const [closing, setClosing] = useState(false)
  const pnl = pnlOf(v, p)
  const agent = p.by === 'agent'
  const why = agent ? (v.real.orders.find(o => o.who === 'agent' && o.symbol === p.symbol && o.kind !== 'close')?.why ?? null) : null
  const close = async () => {
    setClosing(true)
    try {
      await v.money.close(p.symbol)
      tell(`Closed${pnl != null ? `: ${signed(pnl)}` : ''}.`, 'ok')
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
        <Small onClick={close} disabled={closing || v.money.example} k="close">
          {closing ? 'Closing…' : 'Close'}
        </Small>
      </div>
      {why && (
        <Voice size={15} className="mt-1.5 ml-[25px]">
          {plain(why)}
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
  const list = v.positions()
  const inPos = list.reduce((s, p) => s + p.margin, 0)
  const upnl = list.reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  const closed = v.me?.you.closed ?? []
  return (
    <div>
      <div className="rounded-[20px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--raised)' }} data-account>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
            Real USDC{r.wallet ? ` · ${shortAddr(r.wallet)}` : ' · Solana mainnet'}
          </span>
          <span className="text-[12.5px] num" style={{ color: 'var(--ink-3)' }}>
            Real USDC
          </span>
        </div>
        <div className="wide num text-[32px] leading-none mt-2">{usd(r.account?.equity ?? 0)}</div>
        <div className="grid grid-cols-3 gap-3 mt-2">
          <Num k="Free">{usd(r.account?.available ?? 0)}</Num>
          <Num k="In trades">{usd(inPos)}</Num>
          <Num k="Open PnL" color={tone(upnl)}>
            {signed(upnl)}
          </Num>
        </div>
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
        Your agent can trade from everything in your account, inside your limits and its own. Add only what you’d let it trade.
      </p>
      <p className="text-[12.5px] mt-2" style={{ color: 'var(--ink-3)' }}>
        Withdrawals go to your own wallet.
      </p>
      {r.today.mineStopped ? (
        <p className="mt-3 rounded-[14px] px-3.5 py-3 text-[14px] num" style={{ background: 'var(--line-2)', color: 'var(--ink-2)' }} data-day-stop>
          Your day stop was hit{r.today.stopUsd != null ? ` at −${usd(r.today.stopUsd)}` : ''}. The account opens nothing new until 00:00 UTC.
        </p>
      ) : r.today.stopped ? (
        <p className="mt-3 rounded-[14px] px-3.5 py-3 text-[14px] num" style={{ background: 'var(--line-2)', color: 'var(--ink-2)' }} data-day-stop>
          Your agent stopped for today at −{usd(r.today.agentStopUsd)}. You can still trade, inside your limits.
        </p>
      ) : null}
      <button onClick={() => v.open('limits')} className="press mt-3 w-full min-h-[52px] px-4 rounded-[16px] flex items-center justify-between gap-3 text-left" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-money-limits>
        <span className="text-[15px] font-semibold">Your limits</span>
        <span className="num text-[13.5px]" style={{ color: 'var(--ink-2)' }}>
          {pct(r.mine.now.riskPct, { dp: r.mine.now.riskPct < 0.01 ? 1 : 0 })} a trade · {r.mine.now.maxLeverage}× · −{pct(r.mine.now.dailyPct, { dp: 0 })} a day
        </span>
      </button>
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
              {o.error ? <span style={{ color: 'var(--ink-2)' }}>Not placed: {o.error}</span> : o.orderId != null ? `Order ${o.orderId}` : 'Sent'}
            </div>
            {o.why && (
              <Voice size={15} className="mt-1">
                {plain(o.why)}
              </Voice>
            )}
          </div>
        ))
      ) : (
        <Quiet>No orders yet. Each one lands here with its order id.</Quiet>
      )}
      <H note={closed.length ? `${closed.length} closed` : undefined}>Your closed trades</H>
      {closed.length ? closed.slice(0, 20).map(p => <HistoryRow key={p.id} p={p} />) : <Quiet>None yet. Each one lands here with your agent’s note on it.</Quiet>}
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
                {a.status === 'pending' ? (a.kind === 'withdraw' ? 'Requested · goes to your wallet' : 'Sent · waiting for it to land') : a.status === 'failed' ? 'Didn’t go through' : a.kind === 'deposit' ? 'In your account' : 'Sent to your wallet'}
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
            Approved{when ? ` ${when}` : ''}. It places orders inside your limits. Withdrawals go to your own wallet.
          </p>
          <div className="mt-3">
            <Small onClick={() => v.open('key')} k="key">
              Take the key back
            </Small>
          </div>
          <p className="text-[12.5px] mt-2 leading-snug" style={{ color: 'var(--ink-3)' }}>
            Taking the key back deletes our only copy of the trading key.
          </p>
          {v.real.builder && <FeeRow />}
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

/** Nacvik's fee, through Pacifica's builder program: what it is, in dollars, and approving it once. */
function FeeRow() {
  const { v } = useHx()
  const b = v.real.builder
  const [busy, setBusy] = useState(false)
  if (!b) return null
  const go = async () => {
    setBusy(true)
    try {
      await v.money.approveFee()
      tell('Nacvik’s fee approved.', 'ok')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--line)' }} data-fee={b.approved ? 'approved' : 'open'}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] strong">Nacvik’s fee</span>
        <span className="num text-[14px] font-semibold">{b.words}</span>
      </div>
      <p className="text-[13px] mt-1 leading-snug num" style={{ color: 'var(--ink-3)' }}>
        Of each order’s size, added to the exchange’s fee: {usd(1000 * b.fee)} on a $1,000 order. {b.approved ? 'Approved.' : 'You approve it once, in your wallet.'}
      </p>
      {!b.approved && (
        <div className="mt-3">
          <Small onClick={() => void go()} disabled={busy} k="fee">
            {busy ? 'Sign in your wallet…' : 'Approve in your wallet'}
          </Small>
        </div>
      )}
    </div>
  )
}

function WalletBox() {
  const { v } = useHx()
  const signIn = useSignIn()
  const who = v.real.wallet ?? (v.guest ? null : v.wallet)
  return (
    <Box k="wallet">
      <div className="text-[15px] strong">{who ? 'Wallet' : 'Not signed in'}</div>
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
            Connect a Solana wallet. You sign one message: no transaction, no fee.
          </p>
          <div className="mt-3">
            <Small onClick={v.connect} disabled={signIn.busy} k="connect">
              {signIn.busy ? 'Check your wallet…' : 'Connect wallet'}
            </Small>
          </div>
        </>
      )}
    </Box>
  )
}
