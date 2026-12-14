'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import type { PositionView } from '@/lib/views'
import { ago, held, px, usd } from '@/lib/client/format'
import { useNow } from '@/components/kit'
import { useSignIn } from '@/components/wallet/Wallet'
import { tell } from '@/components/venue/bits'
import { plain, shortAddr, solscanTx, useWide } from '@/components/venue/lib'
import type { Pos } from '@/components/venue/store'
import { TellMe } from '../Push'
import { signed, tone } from '../bits'
import { useHx } from '../state'
import { markOf, pnlNow } from '../trade/Cards'
import { Cells, Hd, Lab, WhoMark } from './kit'

/**
 * Your account (/account), as the desk draws it: add, withdraw, your limits, your orders. Your money on
 * your own trading account: what is free and in trades, every open trade with Close, each order, your
 * closed trades, deposits and withdrawals, the trading key, the wallet. No agent track here: that lives
 * on the Agent page.
 */

const money = (n: number) => usd(n).replace('.00', '')
const share = (x: number) => `${Math.round(x * 1000) / 10}%`.replace('.0%', '%')
function pnlOf(v: ReturnType<typeof useHx>['v'], p: Pos): number | null {
  return markOf(v, p) == null && p.real.upnl == null ? null : pnlNow(v, p)
}
const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 pt-1 pb-3 k-small">{children}</p>

export function AccountDesk() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const on = h.example || Boolean(v.preview) || (v.signedIn && !v.guest)
  const r = v.real
  const list = on ? v.positions() : []
  const inTrades = list.reduce((s, p) => s + p.margin, 0)
  const open = list.reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  // The example's account is the one the top bar shows.
  const equity = h.example ? h.balance : (r.account?.equity ?? 0)
  const free = h.example ? Math.max(0, h.balance - inTrades) : (r.account?.available ?? 0)

  const head = (
    <div className="px-4 pt-4 pb-3" data-account>
      <div className="flex items-baseline justify-between gap-3">
        <Lab>Your account</Lab>
        {on && r.wallet ? <span className="k-small k-num">{shortAddr(r.wallet, 4, 4)}</span> : null}
      </div>
      {on ? (
        <>
          <div className="k-figxl k-num mt-1" data-account-equity>
            {usd(equity)}
          </div>
          <p className="k-small mt-0.5">Real USDC in your own trading account, on Solana</p>
        </>
      ) : (
        <p className="text-[16px] leading-[22px] font-[600] mt-1.5 max-w-[420px]">Connect your Solana wallet to see your account. Your agent reads your trading history first.</p>
      )}
    </div>
  )
  const acts = on ? (
    <div className="px-4 pb-3">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="k-btn" onClick={() => v.open('deposit')} data-add-usdc>
          Add USDC
        </button>
        <button type="button" className="k-btn line" onClick={() => v.open('withdraw')} disabled={(r.account?.withdrawable ?? 0) <= 0} data-withdraw>
          Withdraw
        </button>
      </div>
      <p className="k-small mt-2" data-everything>
        Your agent can trade from everything in your account, inside your limits and its own. Add only what you’d let it trade. Withdrawals go to your own wallet.
      </p>
      {r.today.mineStopped ? (
        <p className="mt-2 px-3 py-2.5 text-[13.5px] k-num" style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 6 }} data-day-stop>
          Your day stop was hit{r.today.stopUsd != null ? ` at −${usd(r.today.stopUsd)}` : ''}. The account opens nothing new until 00:00 UTC.
        </p>
      ) : r.today.stopped ? (
        <p className="mt-2 px-3 py-2.5 text-[13.5px] k-num" style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 6 }} data-day-stop>
          Your agent stopped for today at −{usd(r.today.agentStopUsd)}. You can still trade, inside your limits.
        </p>
      ) : null}
    </div>
  ) : null
  const cells = on ? (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <Cells
        items={[
          { key: 'free', l: 'Free', v: usd(free) },
          { key: 'in', l: 'In trades', v: usd(inTrades) },
          { key: 'pnl', l: 'Open', v: list.length ? signed(open) : '$0.00', tone: list.length ? tone(open) : 'var(--ink-3)' },
        ]}
      />
    </div>
  ) : null

  const lists = (
    <>
      <OpenTrades list={list} on={on} />
      <Orders on={on} />
      <Closed on={on} />
    </>
  )
  const side = (
    <>
      {on && <Activity />}
      <Key on={on} />
      <Wallet />
      {v.signedIn && !v.guest && (
        <div data-account-notices>
          <Hd l="Notices" />
          <div className="px-4 pb-3">
            <TellMe quiet />
          </div>
        </div>
      )}
      <Docs />
    </>
  )

  if (!wide)
    return (
      <div className="k-page" data-pass data-account-page>
        {head}
        {acts}
        {cells}
        <Setup />
        <Limits />
        {lists}
        {side}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'clamp(320px, 27vw, 384px) minmax(0, 1fr) clamp(288px, 28vw, 400px)' }} data-pass data-account-page>
      <div className="k-stick">
        {head}
        {acts}
        {cells}
        <Setup />
        <Limits />
      </div>
      <div>{lists}</div>
      <div className="k-stick">{side}</div>
    </div>
  )
}

/** Before your first real order: a wallet, USDC in your account, and a trading key you approve. Gone once all three are done. */
export function FirstOrderSetup() {
  return <Setup />
}

function Setup() {
  const h = useHx()
  const { v } = h
  const signIn = useSignIn()
  const ex = h.example
  const wallet = ex || Boolean(v.preview) || (!v.guest && Boolean(v.wallet))
  const funded = ex || v.funded
  const approved = ex || v.real.key.bound
  const rows = [
    { k: 'wallet', ok: wallet, title: 'Connect a wallet', note: 'A Solana wallet. Your agent reads your trading history by your address.', cta: signIn.busy ? 'Check your wallet…' : 'Connect', go: v.connect, ready: true },
    { k: 'usdc', ok: funded, title: 'Add USDC', note: 'From your wallet to your own trading account, from $10.', cta: 'Add USDC', go: () => v.open('deposit'), ready: wallet },
    { k: 'approve', ok: approved, title: 'Approve trading', note: 'A trading key you approve in your wallet. It places orders inside your limits.', cta: 'Approve', go: () => v.open('approve'), ready: wallet && funded },
  ]
  const done = rows.filter(x => x.ok).length
  if (done === rows.length) return null
  const next = rows.find(x => !x.ok)
  return (
    <div data-checklist>
      <Hd l="Before your first real order" r={`${done} of ${rows.length}`} />
      {rows.map(x => (
        <div key={x.k} className="k-rule" data-check={x.k} data-ok={x.ok ? '1' : '0'}>
          <span className="min-w-0">
            <span className="r flex items-center gap-2" style={{ color: x.ok ? 'var(--ink-3)' : undefined }}>
              <span aria-hidden className="inline-block w-[7px] h-[7px] rounded-full shrink-0" style={x.ok ? { background: 'var(--ink-3)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} />
              {x.title}
              {x.ok && <span className="k-small font-normal">done</span>}
            </span>
            {!x.ok && <span className="f pl-[15px]">{x.note}</span>}
          </span>
          <span className="v">
            {!x.ok && (
              <button type="button" className={next?.k === x.k ? 'k-btn sm' : 'k-btn sm q'} onClick={x.go} disabled={ex || !x.ready || (x.k === 'wallet' && signIn.busy)} data-check-go={x.k}>
                {x.cta}
              </button>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Your limits, and your agent's inside them, with what today's losses have used of your day stop. */
function Limits() {
  const h = useHx()
  const { v } = h
  const mine = v.real.mine.now
  const nextDay = v.real.mine.next
  const A = v.real.limits
  const equity = v.real.account?.equity ?? 0
  const perTrade = equity > 0 ? Math.floor(equity * mine.riskPct * 100) / 100 : null
  const dayStop = v.real.today.stopUsd
  const today = h.today
  const lost = Math.max(0, -(today ?? 0))
  const k = dayStop ? Math.min(1, lost / dayStop) : 0
  const stopped = v.real.today.mineStopped
  const agentStopped = v.real.today.stopped && !stopped
  const looser = nextDay ? (Object.keys(nextDay).filter(x => x !== 'from') as (keyof typeof mine)[]) : []
  return (
    <div data-limits-section>
      <Hd
        l="Your limits"
        r={
          <button type="button" className="k-btn sm q" onClick={() => v.open('limits')} data-money-limits>
            Change
          </button>
        }
      />
      <div data-limits>
        <Row r={`${share(mine.riskPct)} a trade`} f={perTrade != null ? `${usd(perTrade)} at its stop, of ${usd(equity)}` : 'of your account, lost at its stop'} />
        <Row r={`${mine.maxLeverage}× at most`} f={`yours; your agent’s is ${Math.min(A.maxLeverage, mine.maxLeverage)}× at most`} />
        <Row r={`−${share(mine.dailyPct)} a day`} f={dayStop != null ? `−${usd(dayStop)} ends your day until 00:00 UTC` : 'of your account ends your day'} />
        <div className="k-rule" style={{ color: 'var(--agent-ink)' }}>
          <span className="min-w-0">
            <span className="r flex items-center gap-2">
              <WhoMark who="it" /> Your agent, inside yours
            </span>
            <span className="f pl-[18px]" style={{ color: 'var(--agent-ink)' }}>
              {v.real.size.perTradeUsd != null ? `up to ${v.real.size.words.size}` : v.real.size.words.size} · {Math.min(A.maxLeverage, mine.maxLeverage)}× · −{money(v.real.today.agentStopUsd ?? A.dailyLossUsd ?? 10)} ends its day
            </span>
          </span>
          <span />
        </div>
      </div>
      {today != null && dayStop != null && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }} data-limits-today>
          <div className="h-[4px] overflow-hidden" style={{ background: 'var(--line)', borderRadius: 2 }}>
            <div className="h-full" style={{ width: `${Math.max(k * 100, lost > 0 ? 3 : 0)}%`, background: 'var(--ink)', transition: 'width .5s ease' }} />
          </div>
          <div className="k-small k-num mt-1.5" style={stopped || agentStopped ? { color: 'var(--ink)', fontWeight: 600 } : undefined}>
            {stopped ? 'Your day stop is reached. Trading opens again at 00:00 UTC.' : agentStopped ? 'Your agent’s day stop is reached. You can still trade.' : `${usd(lost)} of your ${usd(dayStop)} day stop used today.`}
          </div>
        </div>
      )}
      <p className="px-4 py-3 k-small" style={{ borderBottom: '1px solid var(--line)' }}>
        A stop on every order, yours and your agent’s. The server checks each one before it’s placed.
        {looser.length > 0 && nextDay ? ` From 00:00 UTC: ${looser.map(x => (x === 'maxLeverage' ? `${nextDay[x]}×` : x === 'riskPct' ? `${share(nextDay[x] ?? 0)} a trade` : `−${share(nextDay[x] ?? 0)} a day`)).join(', ')}.` : ''}
      </p>
    </div>
  )
}

const Row = ({ r, f, v }: { r: ReactNode; f?: ReactNode; v?: ReactNode }) => (
  <div className="k-rule">
    <span className="min-w-0">
      <span className="r k-num">{r}</span>
      {f && <span className="f k-num">{f}</span>}
    </span>
    <span className="v">{v}</span>
  </div>
)

function OpenTrades({ list, on }: { list: Pos[]; on: boolean }) {
  const { v } = useHx()
  return (
    <div data-open-trades>
      <Hd l="Open trades" r={list.length ? `${list.length} open` : undefined} />
      {list.length ? list.map(p => <PositionRow key={p.key} p={p} />) : <Empty>{!on ? 'Your open trades land here.' : (v.real.account?.balance ?? 0) > 0 ? 'None open.' : 'No USDC in it yet. Add some from your wallet to trade.'}</Empty>}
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
    <div className="k-pos" style={{ gridTemplateColumns: '14px minmax(0, 1fr) auto auto', alignItems: 'center' }} data-position={p.key}>
      <span className="w" style={{ alignSelf: 'start', marginTop: 5 }}>
        <WhoMark who={agent ? 'it' : 'you'} />
      </span>
      <button type="button" onClick={() => (v.pick(p.marketId), h.go('desk'))} className="press min-w-0 text-left">
        <span className="m block truncate k-num">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} · {money(p.margin)} at {p.lev}×
        </span>
        <span className="s truncate">
          {agent ? 'Your agent · ' : ''}in {px(p.entry)} · {p.stop != null ? `stop ${px(p.stop)}` : 'no stop'}
          {p.openedAt != null ? ` · ${held(Math.max(0, now - p.openedAt))}` : ''}
        </span>
        {why && <span className="s" style={{ color: 'var(--agent-ink)' }}>{plain(why)}</span>}
      </button>
      <span className="v" style={{ color: tone(pnl) }}>
        {pnl == null ? '…' : signed(pnl)}
      </span>
      <button type="button" className="k-btn sm q" onClick={close} disabled={closing || v.money.example} data-money="close">
        {closing ? 'Closing…' : 'Close'}
      </button>
    </div>
  )
}

function Orders({ on }: { on: boolean }) {
  const { v } = useHx()
  const now = useNow(60_000)
  const orders = on ? v.real.orders : []
  return (
    <div data-orders>
      <Hd l="Orders" r={orders.length ? `${orders.length} ${orders.length === 1 ? 'order' : 'orders'}` : undefined} />
      {orders.length ? (
        orders.slice(0, 20).map(o => (
          <div key={o.id} className="k-pos" data-order>
            <span className="w">
              <WhoMark who={o.who === 'agent' ? 'it' : 'you'} />
            </span>
            <span className="min-w-0">
              <span className="m block truncate k-num">
                {o.kind === 'close' ? (o.side === 'long' ? 'Closed long' : 'Closed short') : o.side === 'long' ? 'Long' : 'Short'} {o.symbol} {o.leverage}× · {money(o.notional)} size
              </span>
              <span className="s">{o.error ? <span style={{ color: 'var(--ink-2)' }}>Not placed: {o.error}</span> : o.orderId != null ? `Order ${o.orderId}` : 'Sent'}</span>
              {o.why && <span className="s">{plain(o.why)}</span>}
            </span>
            <span className="k-small k-num text-right">{ago(o.at, now)}</span>
          </div>
        ))
      ) : (
        <Empty>No orders yet. Each one lands here with its order id.</Empty>
      )}
    </div>
  )
}

function Closed({ on }: { on: boolean }) {
  const { v } = useHx()
  const closed = on ? (v.me?.you.closed ?? []) : []
  return (
    <div data-closed>
      <Hd l="Your closed trades" r={closed.length ? `${closed.length} closed` : undefined} />
      {closed.length ? closed.slice(0, 20).map(p => <HistoryRow key={p.id} p={p} />) : <Empty>None yet. Each one lands here with your agent’s note on it.</Empty>}
    </div>
  )
}

function HistoryRow({ p }: { p: PositionView }) {
  const now = useNow(60_000)
  const line = p.note ? (p.note.bad[0] ?? p.note.good[0] ?? null) : null
  return (
    <div className="k-pos">
      <span className="w">
        <WhoMark who="you" />
      </span>
      <span className="min-w-0">
        <span className="m block truncate k-num">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
        </span>
        <span className="s">{p.closed_at ? `${held(Math.max(0, p.closed_at - p.opened_at))} · ${ago(p.closed_at, now)}` : ''}</span>
        {line && <span className="s" style={{ color: 'var(--agent-ink)' }}>{plain(line)}</span>}
      </span>
      <span className="v" style={{ color: tone(p.pnl ?? 0) }}>
        {signed(p.pnl ?? 0)}
      </span>
    </div>
  )
}

/** Deposits and withdrawals, each linked to Solscan. */
function Activity() {
  const { v } = useHx()
  const now = useNow(60_000)
  const rows = v.real.activity
  return (
    <div data-activity>
      <Hd l="Deposits and withdrawals" />
      {rows.length ? (
        rows.slice(0, 12).map((a, i) => (
          <div key={i} className="k-pos" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
            <span className="min-w-0">
              <span className="m k-num">
                {a.kind === 'deposit' ? 'Added' : 'Withdrew'} {usd(a.amount)} USDC
              </span>
              <span className="s">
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
            <span className="k-small k-num text-right">{ago(a.at, now)}</span>
          </div>
        ))
      ) : (
        <Empty>No deposits yet.</Empty>
      )}
    </div>
  )
}

function Key({ on }: { on: boolean }) {
  const { v } = useHx()
  const k = v.real.key
  const when = k.boundAt ? new Date(k.boundAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  if (!on) return null
  return (
    <div data-box="key">
      <Hd l="Trading key" r={k.bound ? `approved${when ? ` ${when}` : ''}` : 'none yet'} />
      <div className="px-4 pb-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <p className="text-[13.5px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
          {k.bound ? 'It places orders inside your limits. Withdrawals go to your own wallet.' : 'You approve one before your first real order. It places orders inside your limits.'}
        </p>
        <button type="button" className="k-btn sm q mt-2.5" onClick={() => v.open(k.bound ? 'key' : 'approve')} data-money={k.bound ? 'key' : 'approve'}>
          {k.bound ? 'Take the key back' : 'Approve trading'}
        </button>
        {k.bound && <p className="k-small mt-1.5">Taking the key back deletes our only copy of the trading key.</p>}
      </div>
      {k.bound && v.real.builder && <Fee />}
    </div>
  )
}

/** Nacvik's fee, through the exchange's builder program: what it is, in dollars, and approving it once. */
function Fee() {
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
    <div className="k-rule" data-fee={b.approved ? 'approved' : 'open'}>
      <span className="min-w-0">
        <span className="r">Nacvik’s fee</span>
        <span className="f k-num">
          Of each order’s size, added to the exchange’s fee: {usd(1000 * b.fee)} on a $1,000 order. {b.approved ? 'Approved.' : 'You approve it once, in your wallet.'}
        </span>
        {!b.approved && (
          <button type="button" className="k-btn sm q mt-2" onClick={() => void go()} disabled={busy} data-money="fee">
            {busy ? 'Sign in your wallet…' : 'Approve in your wallet'}
          </button>
        )}
      </span>
      <span className="v">{b.words}</span>
    </div>
  )
}

function Wallet() {
  const { v } = useHx()
  const signIn = useSignIn()
  const who = v.real.wallet ?? (v.guest ? null : v.wallet)
  return (
    <div data-box="wallet">
      <Hd l="Wallet" r={who ? 'Solana' : undefined} />
      <div className="px-4 pb-3 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--line)' }}>
        {who ? (
          <>
            <span className="text-[14px] font-[600] k-num">{shortAddr(who, 6, 6)}</span>
            <button type="button" className="k-btn sm q" onClick={() => void signIn.signOut()} data-money="signout">
              Sign out
            </button>
          </>
        ) : (
          <>
            <span className="k-small">You sign one message: no transaction, no fee.</span>
            <button type="button" className="k-btn sm" onClick={v.connect} disabled={signIn.busy} data-money="connect">
              {signIn.busy ? 'Check your wallet…' : 'Connect'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function Docs() {
  return (
    <div className="px-4 py-3" data-doc-links>
      <p className="k-small" data-real-markets>
        With real USDC your agent trades only markets CoinGecko also prices, and each order is checked against it first. It doesn’t trade stock, metal, oil or FX perps with real USDC.
      </p>
      <p className="mt-2.5 flex gap-4 text-[13px] font-semibold">
        <Link href="/risks" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What can go wrong
        </Link>
        <Link href="/privacy" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What Nacvik keeps
        </Link>
      </p>
    </div>
  )
}
