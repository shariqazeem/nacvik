'use client'

import Link from 'next/link'
import toast from 'react-hot-toast'
import type { Finding } from '@/lib/agent/learn'
import { MIN_TRADES } from '@/lib/agent/learn'
import { held, pct, px, usd } from '@/lib/client/format'
import { useAgentAction, useMe, useSession, type Book } from '@/lib/client/hooks'
import type { PositionView } from '@/lib/views'
import { IconCheck, IconX } from '../icons'
import { ActionButton, Eyebrow, useNow } from '../kit'
import { Mark, MarkTile } from '../shell/Mark'
import { cx } from '../ui'
import { useSignIn } from '../wallet/Wallet'
import { GoLive } from '../live/GoLive'

/** Your agent: what it learned from you, how it trades, how it's doing next to you, and the road to live. */
export function AgentScreen() {
  const session = useSession()
  const me = useMe()
  const action = useAgentAction()
  const { open: signIn, busy } = useSignIn()

  if (!session.isLoading && !session.data?.wallet) {
    return (
      <div className="max-w-[720px] mx-auto px-5 pt-14 pb-20 text-center">
        <MarkTile size={56} className="mx-auto" />
        <h1 className="font-heading font-black tight text-[34px] md:text-[44px] leading-[1.02] mt-5">Your agent learns from your trades</h1>
        <p className="text-[16px] text-ink-2 mt-3 leading-snug">Connect your wallet and trade with $1,000 in practice USDC. After five closed trades, your agent shows you your best moves and your mistakes, and trades your way.</p>
        <div className="max-w-[320px] mx-auto mt-6">
          <ActionButton onClick={signIn} disabled={busy}>
            {busy ? 'Check your wallet…' : 'Connect wallet'}
          </ActionButton>
        </div>
      </div>
    )
  }
  const d = me.data
  if (!d) return <div className="max-w-[1180px] mx-auto px-4 pt-6"><div className="h-[260px] rounded-[28px] bg-paper-2 animate-pulse" /></div>
  const a = d.agent
  const l = a.learned
  const s = l?.strategy ?? null
  const run = (k: 'start' | 'pause') =>
    action.mutate(k, {
      onSuccess: () => toast.success(k === 'start' ? 'Your agent is trading your strategy with its practice USDC.' : 'Paused.'),
      onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t change your agent.'),
    })

  return (
    <div className="max-w-[1180px] mx-auto px-4 md:px-6 lg:px-8 pt-4 md:pt-7 pb-16 grid gap-6">
      {/* you vs your agent */}
      <section className="rounded-[28px] bg-ink text-white relative overflow-hidden">
        <span className="absolute top-0 inset-x-0 h-[3px] foil-line" />
        <div className="p-5 md:p-7">
          <div className="flex items-center gap-3">
            <Mark size={44} dark />
            <div className="min-w-0 flex-1">
              <h1 className="font-heading font-black tight text-[26px] md:text-[32px] leading-none">Your agent</h1>
              <div className="text-[13px] text-[#A1A1AA] mt-1">
                {a.status === 'learning' ? `Learning from you · ${l?.trades ?? 0} of ${MIN_TRADES} trades` : a.status === 'ready' ? 'Has a strategy from your trades' : a.status === 'trading' ? 'Trading your strategy with practice USDC' : 'Paused'}
              </div>
            </div>
            {a.status === 'trading' && <span className="hidden sm:flex items-center gap-1.5 text-[12.5px] font-semibold"><span className="w-2 h-2 rounded-full bg-up-d animate-[soft-pulse_1.6s_ease-in-out_infinite]" />Live on practice</span>}
          </div>
          <div className="grid sm:grid-cols-2 gap-3 mt-6">
            <Side who="You" b={d.you} />
            <Side who="Your agent" b={a} agent />
          </div>
          <div className="mt-5 sm:max-w-[360px]">
            {a.status === 'learning' ? (
              <div>
                <div className="flex gap-1.5">
                  {Array.from({ length: MIN_TRADES }).map((_, i) => (
                    <span key={i} className={cx('h-2 flex-1 rounded-full', i < (l?.trades ?? 0) ? 'foil-line' : 'bg-white/15')} />
                  ))}
                </div>
                <p className="text-[13.5px] text-[#D4D4D8] mt-3 leading-snug">Close {l?.needed ?? MIN_TRADES} more {(l?.needed ?? MIN_TRADES) === 1 ? 'trade' : 'trades'} and your agent writes its strategy from yours.</p>
                <Link href="/trade" className="mt-3 h-11 rounded-[12px] bg-white text-ink text-[14px] font-semibold grid place-items-center press">
                  Trade
                </Link>
              </div>
            ) : a.status === 'trading' ? (
              <button onClick={() => run('pause')} disabled={action.isPending} className="w-full h-11 rounded-[12px] bg-white/10 text-white text-[14px] font-semibold press disabled:opacity-50">
                Pause your agent
              </button>
            ) : (
              <button onClick={() => run('start')} disabled={action.isPending} className="w-full h-12 rounded-[14px] bg-white text-ink text-[15px] font-semibold press disabled:opacity-50">
                {action.isPending ? 'Starting…' : a.status === 'paused' ? 'Start again' : 'Start your agent'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* what it learned */}
      <section>
        <Eyebrow>What it learned from you</Eyebrow>
        <h2 className="font-heading font-black tight text-[24px] md:text-[28px] mt-1">{l && l.trades ? `From your ${l.trades} closed ${l.trades === 1 ? 'trade' : 'trades'}` : 'Nothing yet'}</h2>
        <div className="grid md:grid-cols-2 gap-4 mt-4">
          <FindingList title="Your best moves" tone="up" items={l?.best ?? []} empty="When a setup keeps working for you, it shows up here: the trend you trade with, your entries, your best market, your leverage." />
          <FindingList title="Your mistakes" tone="down" items={l?.mistakes ?? []} empty="Habits that cost you show up here, with what each one cost: no stop loss, too much leverage, chasing pumps, jumping back in after a loss." />
        </div>
      </section>

      {/* how it trades */}
      <section className="rounded-[24px] border border-line p-5 md:p-6">
        <Eyebrow>How it trades</Eyebrow>
        {s ? (
          <>
            <h2 className="font-heading font-black tight text-[24px] md:text-[28px] mt-1">Your strategy, minus your mistakes</h2>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {s.markets.map(m => (
                <Link key={m.id} href={`/trade?m=${encodeURIComponent(m.id)}`} className="text-[12.5px] font-semibold px-2.5 py-1 rounded-full bg-ink text-white">
                  {m.symbol}
                </Link>
              ))}
              <span className="text-[12.5px] font-semibold px-2.5 py-1 rounded-full bg-paper-2">{s.leverage}x</span>
              <span className="text-[12.5px] font-semibold px-2.5 py-1 rounded-full bg-paper-2">stop {pct(s.stopPct, { dp: 1 })}</span>
              <span className="text-[12.5px] font-semibold px-2.5 py-1 rounded-full bg-paper-2">target {pct(s.targetPct, { dp: 1 })}</span>
              <span className="text-[12.5px] font-semibold px-2.5 py-1 rounded-full bg-paper-2">{pct(s.marginPct, { dp: 0 })} a trade</span>
            </div>
            <ol className="mt-4 grid gap-2.5">
              {s.rules.map((r, i) => (
                <li key={r} className="flex gap-3 text-[14.5px] leading-snug">
                  <span className="num text-[12px] text-ink-3 w-5 shrink-0 pt-0.5">{String(i + 1).padStart(2, '0')}</span>
                  <span>{r}</span>
                </li>
              ))}
            </ol>
            <p className="text-[12.5px] text-ink-3 mt-4">It updates every time you close a trade. Same practice rules as yours: live prices, fees, funding, liquidation.</p>
          </>
        ) : (
          <p className="text-[14.5px] text-ink-2 mt-2 leading-snug">After {MIN_TRADES} closed trades it writes its strategy here in plain words: which markets, which direction, when it gets in, how much leverage, where the stop and target go, and what it will never do because it cost you.</p>
        )}
      </section>

      {/* its trades */}
      <section>
        <Eyebrow>Its trades</Eyebrow>
        <h2 className="font-heading font-black tight text-[24px] md:text-[28px] mt-1">{a.stats.trades + a.open.length ? 'Next to yours, on practice USDC' : 'None yet'}</h2>
        <div className="grid gap-2 mt-4">
          {[...a.open, ...a.closed].slice(0, 20).map(p => (
            <AgentTrade key={p.id} p={p} />
          ))}
          {!a.open.length && !a.closed.length && <p className="text-[14px] text-ink-3">{a.status === 'trading' ? 'It checks your markets every minute and trades when your setup shows up.' : 'Start your agent and its trades appear here, each with the reason it got in.'}</p>}
        </div>
      </section>

      {/* going live */}
      <section className="rounded-[24px] border border-line p-5 md:p-6">
        <Eyebrow>Next: live</Eyebrow>
        <h2 className="font-heading font-black tight text-[24px] md:text-[28px] mt-1">Take it live when it trades better than you</h2>
        <div className="grid gap-2 mt-4">
          <Check ok={Boolean(s)} text="It has a strategy from your trades" />
          <Check ok={a.stats.trades >= 10} text={`It has closed 10 practice trades (${a.stats.trades} so far)`} />
          <Check ok={a.stats.trades >= 10 && a.stats.pnl > 0} text="It made money on practice" />
          <Check ok={a.stats.trades >= 10 && a.stats.pnl > d.you.stats.pnl} text="It made more than you" />
        </div>
        <p className="text-[13.5px] text-ink-2 mt-4 leading-snug">Live trading runs on Pacifica, a perps exchange on Solana, from your own account with the limits you set. Every order goes out with its stop loss and take profit on the exchange.</p>
        <div className="mt-4">
          <GoLive ready={a.stats.trades >= 10 && a.stats.pnl > 0 && a.stats.pnl > d.you.stats.pnl} />
        </div>
      </section>
    </div>
  )
}

function Side({ who, b, agent = false }: { who: string; b: Book; agent?: boolean }) {
  const ret = b.start > 0 ? b.equity / b.start - 1 : 0
  return (
    <div className={cx('rounded-[18px] p-4', agent ? 'bg-white/[0.09] ring-1 ring-white/10' : 'bg-white/[0.05]')}>
      <div className="text-[12.5px] text-[#8A8A92]">{who}</div>
      <div className="num text-[28px] font-semibold mt-1 tracking-[-0.02em]">{usd(b.equity)}</div>
      <div className={cx('num text-[13px] mt-0.5', ret >= 0 ? 'text-up-d' : 'text-down-d')}>{pct(ret, { sign: true, dp: 1 })} since start</div>
      <div className="text-[12.5px] text-[#A1A1AA] mt-2">
        {b.stats.trades} {b.stats.trades === 1 ? 'trade' : 'trades'} · {b.stats.trades ? `${Math.round((b.stats.wins / b.stats.trades) * 100)}% won` : 'none closed'} · {b.open.length} open
      </div>
    </div>
  )
}

function FindingList({ title, tone, items, empty }: { title: string; tone: 'up' | 'down'; items: Finding[]; empty: string }) {
  return (
    <div className="rounded-[22px] border border-line p-4">
      <div className="flex items-center gap-2">
        <span className={cx('w-2 h-2 rounded-full', tone === 'up' ? 'bg-up' : 'bg-down')} />
        <span className="font-semibold text-[15px]">{title}</span>
      </div>
      {items.length ? (
        <div className="grid gap-3 mt-3">
          {items.map(f => (
            <div key={f.key} className="rounded-[16px] bg-paper-2 p-3.5">
              <div className="flex items-start justify-between gap-3">
                <span className="font-semibold text-[14.5px] leading-snug">{f.title}</span>
                <span className={cx('num text-[13px] font-semibold shrink-0', f.impact >= 0 ? 'text-up' : 'text-down')}>{usd(f.impact, { sign: true })}</span>
              </div>
              <p className="text-[13.5px] text-ink-2 mt-1 leading-snug">{f.detail}</p>
              <p className="text-[12px] text-ink-3 mt-1.5">From {f.trades.length} of your trades</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[13.5px] text-ink-3 mt-3 leading-snug">{empty}</p>
      )}
    </div>
  )
}

function AgentTrade({ p }: { p: PositionView }) {
  const now = useNow(60_000)
  const pnl = p.status === 'open' ? (p.upnl ?? 0) : (p.pnl ?? 0)
  return (
    <div className="rounded-[16px] border border-line p-3.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">{p.symbol}</span>
        <span className={cx('text-[11px] font-bold uppercase tracking-[0.06em] px-1.5 py-0.5 rounded-[6px]', p.side === 'long' ? 'bg-up/10 text-up' : 'bg-down/10 text-down')}>{`${p.side} ${p.leverage}x`}</span>
        <span className="text-[12px] text-ink-3">{p.status === 'open' ? `open · ${held(now - p.opened_at)}` : `${p.reason === 'target' ? 'take profit' : p.reason === 'stop' ? 'stop loss' : p.reason} · held ${held((p.closed_at ?? now) - p.opened_at)}`}</span>
        <span className={cx('num ml-auto font-semibold', pnl >= 0 ? 'text-up' : 'text-down')}>{usd(pnl, { sign: true })}</span>
      </div>
      <div className="num text-[12px] text-ink-3 mt-1">
        entry {px(p.entry)} · stop {p.stop ? px(p.stop) : '—'} · target {p.target ? px(p.target) : '—'}
      </div>
      {p.why && <p className="text-[13px] text-ink-2 mt-1.5 leading-snug">{p.why}</p>}
    </div>
  )
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[14px]">
      <span className={cx('w-5 h-5 rounded-full grid place-items-center shrink-0', ok ? 'bg-ink text-white' : 'border border-line text-ink-3')}>{ok ? <IconCheck size={11} /> : <IconX size={10} />}</span>
      <span className={ok ? 'text-ink' : 'text-ink-3'}>{text}</span>
    </div>
  )
}
