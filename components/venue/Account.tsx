'use client'

import { motion } from 'framer-motion'
import { useState } from 'react'
import type { PositionView } from '@/lib/views'
import { ago, held, pct, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { RollingNumber } from '@/components/motion'
import { TokenIcon, useNow } from '@/components/kit'
import { cx } from '@/components/ui'
import { AgentRing } from '@/components/agent/AgentMarks'
import { useSignIn } from '@/components/wallet/Wallet'
import { Btn, Example, Road, tell } from './bits'
import { asView } from './data'
import { plain, shortAddr, solscanTx } from './lib'
import { useVenue, type Pos } from './store'
import { livePnl } from './Trade'

/** Your two accounts, as a bank shows them: Practice on paper, Real money in ink once it opens. Everything trackable sits under the one you picked. */
export function AccountScreen() {
  const v = useVenue()
  const real = v.mode === 'real'
  return (
    <div className="px-4 pt-6 lg:px-8 lg:pt-10 max-w-[1120px] mx-auto">
      <h1 className="font-heading font-black tight text-[30px] lg:text-[44px] leading-[1]">Account</h1>
      <div className="mt-5 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12 lg:items-start">
        <div className="min-w-0">
          <div className="grid grid-cols-2 gap-2.5 lg:gap-3">
            <PracticeCard />
            <RealCard />
          </div>
          {real ? <RealBody /> : <PracticeBody />}
        </div>
        <aside className="mt-9 lg:mt-0 grid gap-6">
          {real && <Activity />}
          {real && <KeyRow />}
          <Wallet />
        </aside>
      </div>
    </div>
  )
}

function PracticeCard() {
  const v = useVenue()
  const on = v.mode === 'practice'
  return (
    <button onClick={() => v.setMode('practice')} aria-pressed={on} className={cx('h-[168px] rounded-[22px] p-4 text-left flex flex-col border-[1.5px] bg-white press transition-colors', on ? 'border-ink' : 'border-line')}>
      <span className="flex items-center gap-2 text-[13.5px] font-semibold">
        <span className="w-2 h-2 rounded-full bg-ink" /> Practice
      </span>
      <span className="mt-auto">
        <span className="block num font-heading font-black tracking-[-0.03em] text-[27px] lg:text-[34px] leading-none">{v.signedIn ? <RollingNumber value={usd(v.practice.equity)} /> : '$1,000.00'}</span>
        <span className="block text-[12px] text-ink-3 mt-2 num">
          {v.practice.trades === 0 ? 'practice USDC' : `${v.practice.trades} ${v.practice.trades === 1 ? 'trade' : 'trades'} ·`}
          {v.practice.trades > 0 && <span className={cx('font-semibold whitespace-nowrap', v.practice.pnl > 0.004 ? 'text-up' : v.practice.pnl < -0.004 ? 'text-down' : 'text-ink')}> {usd(v.practice.pnl, { sign: true })}</span>}
        </span>
      </span>
    </button>
  )
}

/** Before it opens: a dashed outline holding the road, with the count as plain text. After: the black card. */
function RealCard() {
  const v = useVenue()
  const on = v.mode === 'real'
  if (!v.realOpen)
    return (
      <button onClick={() => v.open('road')} className="h-[168px] rounded-[22px] px-4 pt-4 pb-3.5 text-left flex flex-col border-[1.5px] border-dashed border-[#B9B9BE] bg-white press" data-real-card="road">
        <span className="text-[13.5px] font-semibold">Real money</span>
        <Road clean={v.path.clean} of={v.path.needed} height={78} label={false} className="mt-auto" />
        <span className="block text-[12px] text-ink-3 mt-2 num">
          {v.guest && v.path.ready ? 'Connect your wallet to open it' : `${Math.min(v.path.clean, v.path.needed)} of ${v.path.needed} clean trades`}
        </span>
      </button>
    )
  return (
    <button onClick={() => v.setMode('real')} aria-pressed={on} className={cx('h-[168px] rounded-[22px] p-4 text-left flex flex-col bg-ink text-white press transition-shadow', on ? 'shadow-[0_0_0_2px_#fff,0_0_0_3.5px_#0B0B0C]' : '')} data-real-card="open">
      <span className="flex items-center justify-between text-[13.5px] font-semibold">
        <span className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-white" /> Real money
        </span>
        {!v.money.example && <span className="label !text-[9px] text-white/45">Solana</span>}
      </span>
      <span className="mt-auto">
        <span className="block num font-heading font-black tracking-[-0.03em] text-[27px] lg:text-[34px] leading-none">
          <RollingNumber value={usd(v.real.account?.equity ?? 0)} />
        </span>
        <span className="flex items-center gap-1.5 text-[12px] text-white/55 mt-2 num whitespace-nowrap">
          {v.money.example && <Example dark />}
          <span className="truncate">{v.money.example ? 'Pacifica' : v.real.wallet ? `Pacifica · ${shortAddr(v.real.wallet)}` : 'USDC · Pacifica'}</span>
        </span>
      </span>
    </button>
  )
}

function Trio({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="mt-4 grid grid-cols-3 gap-2">
      {items.map(([a, b]) => (
        <div key={a} className="rounded-[16px] bg-paper-2 px-3 py-2.5 min-w-0">
          <div className="text-[11.5px] text-ink-3">{a}</div>
          <div className="num text-[15px] font-bold mt-0.5 truncate">{b}</div>
        </div>
      ))}
    </div>
  )
}

const Pnl = ({ n }: { n: number | null }) => <span className={cx('num', n == null ? 'text-ink-3' : n > 0.004 ? 'text-up' : n < -0.004 ? 'text-down' : 'text-ink')}>{n == null ? '…' : usd(n, { sign: true })}</span>

function H({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 mt-8">
      <h2 className="font-heading font-black tight text-[20px]">{children}</h2>
      {note && <span className="text-[12.5px] text-ink-3 num">{note}</span>}
    </div>
  )
}

function PracticeBody() {
  const v = useVenue()
  const list = v.positions('practice')
  const upnl = list.filter(p => p.by === 'you').reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  const closed = v.me?.you.closed ?? []
  return (
    <div>
      <Trio
        items={[
          ['Free', usd(v.practice.free)],
          ['In positions', usd(v.practice.inPositions)],
          ['Open PnL', <Pnl key="p" n={list.some(p => p.by === 'you') ? upnl : 0} />],
        ]}
      />
      {!v.signedIn && (
        <Btn className="w-full mt-4" onClick={() => v.open('onboard')}>
          Start with $1,000 practice USDC
        </Btn>
      )}
      <H note={list.length ? `${list.length} open` : undefined}>Positions</H>
      {list.length ? (
        <div className="mt-2.5 grid gap-2.5">
          {list.map(p => (
            <PositionCard key={p.key} p={p} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">
          None open.{' '}
          <button onClick={() => v.go('trade')} className="font-semibold text-ink underline underline-offset-[3px] decoration-line">
            Write a trade
          </button>
        </p>
      )}
      <H note={closed.length ? `${closed.length} closed` : undefined}>History</H>
      {closed.length ? (
        <div className="mt-1 divide-y divide-line">
          {closed.slice(0, 20).map(p => (
            <HistoryRow key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">No closed trades yet. Each one arrives here with your agent’s note on it.</p>
      )}
    </div>
  )
}

function pnlOf(v: ReturnType<typeof useVenue>, p: Pos): number | null {
  const mark = v.prices?.[p.marketId]?.price ?? p.real?.mark ?? null
  if (p.real?.upnl != null) return p.real.upnl
  if (p.row) return mark != null ? livePnl(p, mark)! - (p.row.funding ?? 0) : p.row.upnl
  return livePnl(p, mark)
}

/** A position with its liquidation bar: where you'd be closed, your stop, your entry, and the price now. */
function PositionCard({ p }: { p: Pos }) {
  const v = useVenue()
  const nowS = useNow(30_000)
  const trade = useTrade()
  const [closing, setClosing] = useState(false)
  const mark = v.prices?.[p.marketId]?.price ?? p.real?.mark ?? null
  const pnl = pnlOf(v, p)
  const agent = p.by === 'agent'
  const realPos = p.account === 'real'
  const toLiq = mark != null && p.liq != null ? Math.abs(mark - p.liq) / mark : null
  const close = async () => {
    setClosing(true)
    try {
      if (realPos) {
        await v.money.close(p.symbol)
        tell(`Closed on Pacifica${pnl != null ? `: ${usd(pnl, { sign: true })}` : ''}.`, 'ok')
      } else if (p.row) {
        const out = await trade.mutateAsync({ action: 'close', id: p.row.id })
        const pos = asView(out.position as unknown as Record<string, unknown>)
        v.tradeDone('close', pos)
        v.setDebrief(pos)
        tell(`Closed ${p.symbol}: ${usd(pos.pnl ?? 0, { sign: true })}. Your agent read it.`, 'ok')
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close it.', 'error')
    } finally {
      setClosing(false)
    }
  }
  // the bar: liquidation at one end, then stop, entry and the live price
  const pts = [p.liq ?? p.entry, p.entry, mark ?? p.entry, ...(p.stop ? [p.stop] : []), ...(p.target ? [p.target] : [])]
  let lo = Math.min(...pts)
  let hi = Math.max(...pts)
  const pad = (hi - lo) * 0.05 || p.entry * 0.01
  lo -= pad
  hi += pad
  const x = (n: number) => `${((n - lo) / (hi - lo)) * 100}%`
  return (
    <div className={cx('rounded-[20px] border p-4', agent ? 'border-agent/30' : 'border-line')}>
      <div className="flex items-start gap-3">
        <button onClick={() => v.pick(p.marketId)} className="relative shrink-0 mt-0.5 press" aria-label={`Open ${p.symbol}`}>
          <TokenIcon src={p.icon} symbol={p.symbol} size={30} />
          {agent && <AgentRing size={14} className="absolute -right-1 -bottom-1 bg-white rounded-full" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-heading font-extrabold text-[16.5px] tight leading-tight">
            {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} <span className="num text-ink-3 font-bold">{p.lev}×</span>
          </div>
          <div className="text-[12.5px] text-ink-3 mt-0.5 num truncate">
            {agent ? 'Your agent · ' : ''}
            {usd(p.margin).replace('.00', '')} in{p.openedAt != null ? ` · ${held(Math.max(0, nowS - p.openedAt))}` : ''}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[20px] font-extrabold tracking-[-0.01em] leading-tight">
            <Pnl n={pnl} />
          </div>
          {pnl != null && <div className={cx('num text-[12px] font-semibold', pnl > 0.004 ? 'text-up' : pnl < -0.004 ? 'text-down' : 'text-ink')}>{pct(pnl / p.margin, { sign: true, dp: 1 })}</div>}
        </div>
      </div>
      <div className="relative h-[24px] mt-3" aria-hidden>
        <div className="absolute inset-x-0 top-[11px] h-[2px] rounded-full bg-[#E9E9E5]" />
        {p.liq != null && <span className="absolute top-[5px] w-[3px] h-[14px] rounded-full bg-down -translate-x-1/2" style={{ left: x(p.liq) }} />}
        {p.stop != null && <span className="absolute top-[6px] h-[12px] border-l-2 border-dashed border-down -translate-x-1/2" style={{ left: x(p.stop) }} />}
        {p.target != null && <span className="absolute top-[6px] h-[12px] border-l-2 border-dashed border-up -translate-x-1/2" style={{ left: x(p.target) }} />}
        <span className="absolute top-[8px] w-[8px] h-[8px] rounded-full bg-white border-2 border-ink -translate-x-1/2" style={{ left: x(p.entry) }} />
        <motion.span className="absolute top-[3px] w-[2.5px] h-[18px] rounded-full bg-ink -translate-x-1/2" initial={false} animate={{ left: x(mark ?? p.entry) }} transition={{ duration: 0.4 }} />
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-3 text-[12.5px] num">
        <span className="text-ink-2 truncate">
          {p.liq != null ? (
            <>
              <span className="font-semibold">Liquidation</span> {px(p.liq)}
              {toLiq != null ? `, ${pct(toLiq, { dp: 1 })} away` : ''}
            </>
          ) : (
            'Liquidation —'
          )}
        </span>
        <span className="text-ink-3 shrink-0">{p.stop != null ? `Stop ${px(p.stop)}` : 'No stop'}</span>
      </div>
      {agent && p.why && (
        <p className="mt-2.5 flex gap-2 text-[13.5px] text-ink-2 leading-snug">
          <AgentRing size={12} className="mt-[3px]" />
          <span>“{plain(p.why)}”</span>
        </p>
      )}
      {(!agent || realPos) && (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-[12px] text-ink-3 num truncate">
            Entry {px(p.entry)} · mark {mark != null ? px(mark) : '…'}
          </span>
          <Btn size="sm" className="ml-auto px-5" onClick={close} disabled={closing}>
            {closing ? 'Closing…' : 'Close'}
          </Btn>
        </div>
      )}
    </div>
  )
}

function HistoryRow({ p }: { p: PositionView }) {
  const now = useNow(60_000)
  const line = p.note ? (p.note.bad[0] ?? p.note.good[0] ?? null) : null
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14.5px] font-semibold truncate">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} <span className="num text-ink-3">{p.leverage}×</span>
          <span className="font-normal text-[12.5px] text-ink-3 num"> · {p.closed_at ? `${held(Math.max(0, p.closed_at - p.opened_at))} · ${ago(p.closed_at, now)}` : ''}</span>
        </span>
        <span className="text-[14.5px] font-bold">
          <Pnl n={p.pnl ?? 0} />
        </span>
      </div>
      {line && (
        <p className="mt-1 flex gap-2 text-[13.5px] text-ink-2 leading-snug">
          <AgentRing size={12} className="mt-[3px]" />
          <span>{plain(line)}</span>
        </p>
      )}
    </div>
  )
}

function RealBody() {
  const v = useVenue()
  const now = useNow(60_000)
  const r = v.real
  const list = v.positions('real')
  const inPos = list.reduce((s, p) => s + p.margin, 0)
  const upnl = list.reduce((s, p) => s + (pnlOf(v, p) ?? 0), 0)
  return (
    <div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Btn onClick={() => v.open('deposit')}>
          <span data-add-usdc>Add USDC</span>
        </Btn>
        <Btn tone="line" onClick={() => v.open('withdraw')} disabled={(r.account?.withdrawable ?? 0) <= 0}>
          Withdraw
        </Btn>
      </div>
      <Trio
        items={[
          ['Free', usd(r.account?.available ?? 0)],
          ['In positions', usd(inPos)],
          ['Open PnL', <Pnl key="p" n={upnl} />],
        ]}
      />
      {r.today.stopped && <p className="mt-3 rounded-[14px] bg-paper-2 px-3.5 py-3 text-[13.5px] text-ink-2 num">Trading stopped for today at −${r.limits.dailyLossUsd}. It opens again tomorrow.</p>}
      <H note={list.length ? `${list.length} open` : undefined}>Positions</H>
      {list.length ? (
        <div className="mt-2.5 grid gap-2.5">
          {list.map(p => (
            <PositionCard key={p.key} p={p} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">
          {(r.account?.balance ?? 0) > 0 ? 'None open. ' : 'No USDC in it yet. Add some from your wallet, then '}
          <button onClick={() => v.go('trade')} className="font-semibold text-ink underline underline-offset-[3px] decoration-line">
            {(r.account?.balance ?? 0) > 0 ? 'Write a real trade' : 'write a real trade'}
          </button>
          .
        </p>
      )}
      <H note={r.orders.length ? `${r.orders.length} ${r.orders.length === 1 ? 'order' : 'orders'}` : undefined}>Orders</H>
      {r.orders.length ? (
        <div className="mt-1 divide-y divide-line">
          {r.orders.slice(0, 20).map(o => (
            <div key={o.id} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[14.5px] font-semibold flex items-center gap-2">
                  {o.who === 'agent' && <AgentRing size={12} />}
                  {o.kind === 'close' ? (o.side === 'long' ? 'Closed long' : 'Closed short') : o.side === 'long' ? 'Long' : 'Short'} {o.symbol} <span className="num text-ink-3">{o.leverage}×</span>
                  <span className="font-normal text-[12.5px] text-ink-3 num">· {usd(o.notional).replace('.00', '')} size</span>
                </span>
                <span className="text-[12.5px] text-ink-3 num shrink-0">{ago(o.at, now)}</span>
              </div>
              <div className="text-[12.5px] text-ink-3 num mt-0.5">{o.error ? <span className="text-ink-2">Not placed: {o.error}</span> : o.orderId != null ? `Order ${o.orderId} on Pacifica` : 'Sent to Pacifica'}</div>
              {o.why && <p className="mt-1 text-[13.5px] text-ink-2 leading-snug">“{plain(o.why)}”</p>}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">No orders yet. Each one arrives here with its Pacifica order id.</p>
      )}
    </div>
  )
}

/** Deposits and withdrawals, each linked to Solscan. */
function Activity() {
  const v = useVenue()
  const now = useNow(60_000)
  const rows = v.real.activity
  return (
    <section>
      <h2 className="font-heading font-black tight text-[20px] flex items-center gap-2">Activity {v.money.example && <Example />}</h2>
      {rows.length ? (
        <div className="mt-1 divide-y divide-line">
          {rows.slice(0, 12).map((a, i) => (
            <div key={i} className="py-3 flex items-baseline justify-between gap-3 text-[14px]">
              <span className="min-w-0">
                <span className="font-semibold">{a.kind === 'deposit' ? 'Added' : 'Withdrew'}</span> <span className="num">{usd(a.amount)} USDC</span>
                <span className="block text-[12.5px] text-ink-3 num mt-0.5">
                  {a.status === 'pending' ? (a.kind === 'withdraw' ? 'Requested · goes to your wallet' : 'Sent · waiting for Pacifica to show it') : a.status === 'failed' ? 'Didn’t go through' : a.kind === 'deposit' ? 'In your Pacifica account' : 'Sent to your wallet'}
                  {a.tx && (
                    <>
                      {' · '}
                      <a href={solscanTx(a.tx)} target="_blank" rel="noreferrer" className="underline underline-offset-[3px] decoration-line">
                        tx {shortAddr(a.tx, 4, 4)}
                      </a>
                    </>
                  )}
                </span>
              </span>
              <span className="text-[12.5px] text-ink-3 num shrink-0">{ago(a.at, now)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">No deposits yet.</p>
      )}
    </section>
  )
}

function KeyRow() {
  const v = useVenue()
  const k = v.real.key
  const when = k.boundAt ? new Date(k.boundAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  return (
    <section className="rounded-[20px] border border-line p-4">
      <div className="text-[14.5px] font-semibold">Trading key</div>
      {k.bound ? (
        <>
          <p className="text-[13.5px] text-ink-2 mt-1 leading-snug num">Approved{when ? ` ${when}` : ''}. It only places orders, inside your limits. Withdrawals go to your own wallet.</p>
          <button onClick={() => v.open('key')} data-key className="mt-3 h-10 px-4 rounded-full border border-line text-[14px] font-semibold press hover:border-ink">
            Take it back
          </button>
        </>
      ) : (
        <>
          <p className="text-[13.5px] text-ink-2 mt-1 leading-snug">None. You approve one before your first real order, with one signature.</p>
          <button onClick={() => v.open('approve')} className="mt-3 h-10 px-4 rounded-full border border-line text-[14px] font-semibold press hover:border-ink">
            Approve trading
          </button>
        </>
      )}
    </section>
  )
}

function Wallet() {
  const v = useVenue()
  const signIn = useSignIn()
  const who = v.real.wallet ?? (v.guest ? null : v.wallet)
  return (
    <section className="rounded-[20px] border border-line p-4">
      <div className="text-[14.5px] font-semibold">{who ? 'Wallet' : v.signedIn ? 'Guest' : 'Not signed in'}</div>
      {who ? (
        <>
          <p className="text-[13.5px] text-ink-2 mt-1 num">{shortAddr(who, 6, 6)} · Solana</p>
          <button onClick={() => signIn.signOut()} className="mt-3 h-10 px-4 rounded-full border border-line text-[14px] font-semibold press hover:border-ink">
            Sign out
          </button>
        </>
      ) : (
        <>
          <p className="text-[13.5px] text-ink-2 mt-1 leading-snug">{v.signedIn ? 'Your practice trades live in this browser. Connect a Solana wallet to keep them, and to open real money. Your practice comes with you.' : 'Connect a Solana wallet, or practise as a guest first.'}</p>
          <div className="mt-3 flex gap-2">
            <button onClick={() => signIn.open()} disabled={signIn.busy} className="h-10 px-4 rounded-full bg-ink text-white text-[14px] font-semibold press disabled:opacity-60">
              {signIn.busy ? 'Check your wallet…' : 'Connect wallet'}
            </button>
            {!v.signedIn && (
              <button onClick={() => v.open('onboard')} className="h-10 px-4 rounded-full border border-line text-[14px] font-semibold press hover:border-ink">
                Practise as a guest
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
