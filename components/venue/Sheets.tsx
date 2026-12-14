'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState, type ReactNode } from 'react'
import { pct, usd } from '@/lib/client/format'
import { FEE_SOL, NO_FEE_SOL, REAL_LIMITS, type MyLimits } from '@/lib/client/real'
import { cx } from '@/components/ui'
import { Dot, Ring } from '@/components/nacvik/bits'
import { Btn, Example, IcCheck, IcWallet, Sheet, tell } from './bits'
import { isDeclared, setDeclared, shortAddr, solscanTx } from './lib'
import { tuitionLine } from '@/lib/course/debrief'
import { useVenue } from './store'

/** Every sheet the venue opens, one at a time: meeting your agent, your limits, moving USDC, and the trading key. */
export function Sheets() {
  return (
    <>
      <Onboarding />
      <LimitsSheet />
      <AddUsdc />
      <Withdraw />
      <ApproveTrading />
      <TakeKeyBack />
    </>
  )
}

const Title = ({ children, example = false }: { children: ReactNode; example?: boolean }) => (
  <div className="flex items-center gap-2">
    <span className="font-heading font-black tight text-[22px]">{children}</span>
    {example && <Example />}
  </div>
)

// ---- 1. Meeting your agent: it reads your Pacifica history while you watch ---------------------------

function Onboarding() {
  const v = useVenue()
  const open = v.sheet === 'onboard'
  return (
    <Sheet open={open} onClose={v.close} tall z={75}>
      {v.signedIn && !v.guest ? <MeetAgent /> : <ConnectFirst />}
    </Sheet>
  )
}

function ConnectFirst() {
  const v = useVenue()
  return (
    <div className="pt-2" data-onboard="account">
      <h2 className="font-heading font-black tight text-[28px] leading-[1.05]">Connect your wallet</h2>
      <p className="text-[15px] text-ink-2 mt-2 leading-snug">Your agent reads your trading history by your address. Then it learns from every trade you make here, with real USDC.</p>
      <Btn
        onClick={() => {
          v.close()
          v.connect()
        }}
        className="w-full mt-5"
      >
        <IcWallet size={19} /> Connect a Solana wallet
      </Btn>
      <p className="text-[12.5px] text-ink-3 mt-3.5 leading-snug text-center">Phantom, Solflare or Backpack. You sign one message: no transaction, no fee.</p>
    </div>
  )
}

const SKILL_NAMES = ['Markets', 'Direction', 'Entries', 'Size', 'Exits', 'Habits']
/** Pacifica's fill times are in milliseconds, our own records in seconds: read either. */
const month = (t: number) => new Date(t < 1e12 ? t * 1000 : t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

/**
 * You are the dot. Your agent is the ring. It says its first line, then reads your Pacifica history in front
 * of you: the trades it found, the markets, and the six skills it builds from them. Then the way it earns
 * your money, and the next step: USDC in, or your first trade.
 */
function MeetAgent() {
  const v = useVenue()
  const [t, setT] = useState(0)
  useEffect(() => {
    const ids = [setTimeout(() => setT(1), 350), setTimeout(() => setT(2), 1000), setTimeout(() => setT(3), 1500)]
    return () => ids.forEach(clearTimeout)
  }, [])
  const h = v.me?.history ?? null
  const learned = v.me?.agent.learned ?? null
  const skills = learned?.skills ?? []
  const reading = !h || h.importing || h.running
  const n = h?.trades ?? 0
  const line = reading
    ? n > 0
      ? `Reading your trading history. ${n} ${n === 1 ? 'trade' : 'trades'} so far.`
      : 'Reading your trading history.'
    : n > 0
      ? `I read ${n} of your ${n === 1 ? 'trade' : 'trades'} in ${h?.markets ?? 0} ${(h?.markets ?? 0) === 1 ? 'market' : 'markets'}${h?.first ? `, back to ${month(h.first)}` : ''}.`
      : h?.error
        ? 'Your history didn’t load just now. I try again in a few minutes, and I learn from every trade you make here.'
        : (learned?.trades ?? 0) > 0
          ? `I learned from ${learned!.trades} of your ${learned!.trades === 1 ? 'trade' : 'trades'}.`
          : 'You have no closed trades yet. I learn from your first one here.'
  // A skill passed on to you is its teacher's, not yours: it says whose.
  const given = learned?.inherited && learned.inherited.keep === 'theirs' ? learned.inherited.name : null
  const next = learned?.strategy
    ? given
      ? `I start from ${given}’s skill. I practise it now, with practice money on live prices, and tell you when I’m ready.`
      : 'I have a strategy from your trades. I practise it now, with practice money on live prices, and tell you when I’m ready.'
    : `${Math.max(1, learned?.needed ?? 5)} more of your trades and I write your strategy.`
  // The course's tuition, capped before it starts: on the account, or on a $25 deposit while it's empty.
  const equity = v.real.account?.equity ?? 0
  const tuition = tuitionLine(equity, v.real.mine.now.riskPct, v.me?.you.stats.trades ?? 0, equity > 0 ? null : 25)
  const finish = (to: 'deposit' | 'ticket' | null) => {
    if (to === 'deposit') return v.open('deposit')
    v.close()
    if (to === 'ticket') {
      if (v.tab !== 'trade') v.go('trade')
      setTimeout(v.toTicket, 320)
    }
  }
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="pt-3 pb-1" data-onboard="agent">
      <div className="flex items-center justify-center gap-5">
        <motion.span initial={{ scale: 0, y: -18 }} animate={{ scale: 1, y: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 17 }} className="inline-flex flex-col items-center gap-2">
          <Dot size={44} />
          <span className="text-[13px] font-semibold text-ink-2">You</span>
        </motion.span>
        <motion.span initial={{ scaleX: 0 }} animate={t >= 1 ? { scaleX: 1 } : {}} transition={{ duration: 0.45 }} className="block h-[2px] w-14 bg-line origin-left -mt-6" />
        <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={t >= 1 ? { scale: 1, opacity: 1 } : {}} transition={{ type: 'spring', stiffness: 300, damping: 18 }} className="inline-flex flex-col items-center gap-2">
          <Ring size={44} live={reading} />
          <span className="text-[13px] font-semibold" style={{ color: 'var(--agent-ink)' }}>
            Your agent
          </span>
        </motion.span>
      </div>
      <motion.h2 initial={{ opacity: 0, y: 8 }} animate={t >= 2 ? { opacity: 1, y: 0 } : {}} className="font-heading font-black tight text-[28px] leading-[1.05] text-center mt-4">
        Meet your agent
      </motion.h2>
      <motion.p initial={{ opacity: 0, y: 8 }} animate={t >= 2 ? { opacity: 1, y: 0 } : {}} transition={{ delay: 0.1 }} className="text-[15px] text-ink-2 leading-snug text-center mt-2 [text-wrap:balance]">
        It learns how you trade from your real trades: your trading history first, then every trade you make here.
      </motion.p>

      <motion.div initial={{ opacity: 0, y: 8 }} animate={t >= 3 ? { opacity: 1, y: 0 } : {}} className="mt-4 rounded-[20px] bg-paper-2 p-4" data-history>
        <div className="flex gap-3">
          <Ring size={16} live={reading} className="mt-[3px] shrink-0" />
          <p className="text-[15px] leading-snug font-semibold num" aria-live="polite">
            {line}
          </p>
        </div>
        {n > 0 && (
          <ul className="mt-3 grid grid-cols-3 gap-1.5" data-skills>
            {SKILL_NAMES.map(name => {
              const s = skills.find(x => x.name === name)
              const on = s?.state === 'learned'
              return (
                <li key={name} className={cx('h-9 rounded-[11px] px-2.5 flex items-center gap-1.5 text-[13px] font-semibold', on ? 'bg-white' : 'text-ink-3')} style={on ? { boxShadow: 'inset 0 0 0 1px var(--line)' } : { boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                  <span className="inline-block w-2 h-2 rounded-full shrink-0" style={on ? { background: 'var(--agent)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }} />
                  {name}
                </li>
              )
            })}
          </ul>
        )}
        {!reading && <p className="text-[13.5px] text-ink-2 leading-snug mt-3">{next}</p>}
      </motion.div>

      <motion.div initial={{ opacity: 0 }} animate={t >= 3 ? { opacity: 1 } : {}} transition={{ delay: 0.15 }}>
        <ol className="mt-4 grid gap-2 text-[14px] leading-snug" data-earns>
          {[
            ['You trade. It learns.', 'Your first five trades teach one basic each: the stop, leverage, cost, the level, the exit.'],
            ['It practises. You check.', 'The basics from the start, then your strategy, with practice money on live prices. Its losses count too.'],
            ['It says it’s ready. You decide.', 'With the evidence. Unlock it, and it trades inside your limits. One tap takes it back.'],
          ].map(([k, rest], i) => (
            <li key={k} className="flex items-start gap-2.5">
              <span className="w-[20px] h-[20px] rounded-full grid place-items-center shrink-0 text-[11px] font-bold num mt-[1px]" style={{ boxShadow: 'inset 0 0 0 1.5px var(--agent)', color: 'var(--agent-ink)' }}>
                {i + 1}
              </span>
              <span>
                <b className="font-semibold">{k}</b> {rest}
              </span>
            </li>
          ))}
        </ol>
        {tuition && (
          <p className="text-[14px] mt-3 leading-snug num font-semibold flex gap-2" data-tuition>
            <span className="mt-[3px]">
              <Dot size={9} />
            </span>
            {tuition}
          </p>
        )}
        <p className="text-[12.5px] text-ink-3 mt-2.5 leading-snug num">
          Its limits: {v.real.size.perTradeUsd != null ? `up to ${v.real.size.words.size}` : v.real.size.words.size}, {REAL_LIMITS.maxLeverage}×, −{usd(v.real.today.agentStopUsd)} a day to start, always inside yours. Its size grows only with its own real record. Taking it back is one tap.
        </p>
        {v.funded ? (
          <Btn className="w-full mt-4" onClick={() => finish('ticket')}>
            <span data-first-trade>Build my first trade</span>
          </Btn>
        ) : (
          <>
            <Btn className="w-full mt-4" onClick={() => finish('deposit')}>
              <span data-onboard-add>Add USDC to trade</span>
            </Btn>
            <button onClick={() => finish(null)} className="w-full h-11 mt-1 text-[14.5px] font-semibold text-ink-2 press" data-onboard-later>
              Look around first
            </button>
          </>
        )}
      </motion.div>
    </motion.div>
  )
}

// ---- 2. Your limits: what any one trade may lose, the leverage, and the day stop --------------------

const RISK = [0.005, 0.01, 0.02, 0.03, 0.05]
const LEV = [1, 2, 3, 5, 10]
const DAY = [0.02, 0.03, 0.05, 0.07, 0.1]
const pc = (f: number) => pct(f, { dp: f < 0.01 ? 1 : 0 })

function Chips<T extends number>({ values, value, label, onPick, name }: { values: T[]; value: T; label: (x: T) => string; onPick: (x: T) => void; name: string }) {
  return (
    <div className="mt-2 flex gap-1.5" role="radiogroup" aria-label={name}>
      {values.map(x => (
        <button key={x} role="radio" aria-checked={x === value} onClick={() => onPick(x)} className={cx('flex-1 h-11 rounded-[13px] text-[15px] font-semibold num press', x === value ? 'bg-ink text-white' : 'bg-paper-2')}>
          {label(x)}
        </button>
      ))}
    </div>
  )
}

function LimitsSheet() {
  const v = useVenue()
  const open = v.sheet === 'limits'
  const cur = v.real.mine.now
  const [d, setD] = useState<MyLimits>(cur)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setD(cur)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const equity = v.real.account?.equity ?? 0
  const changed = d.riskPct !== cur.riskPct || d.maxLeverage !== cur.maxLeverage || d.dailyPct !== cur.dailyPct
  const next = v.real.mine.next
  const save = async () => {
    setBusy(true)
    try {
      const out = await v.money.setLimits(d)
      v.close()
      tell(out.later ? 'Saved. Some of them apply from 00:00 UTC.' : 'Saved. Your new limits apply now.', 'ok')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Your limits didn’t save. Try again.', 'error')
    } finally {
      setBusy(false)
    }
  }
  const money = (f: number) => (equity > 0 ? ` · ${usd(Math.floor(equity * f * 100) / 100)} now` : '')
  return (
    <Sheet open={open} onClose={v.close} z={80} title={<Title example={v.money.example}>Your limits</Title>}>
      <p className="text-[14px] text-ink-2 leading-snug">Every trade on your account stays inside these, yours and your agent’s.</p>
      <div className="mt-4" data-limit="risk">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold">Most a trade can lose at its stop</span>
          <span className="text-[12.5px] text-ink-3 num whitespace-nowrap">of your account{money(d.riskPct)}</span>
        </div>
        <Chips name="Most a trade can lose" values={RISK} value={d.riskPct} label={pc} onPick={x => setD({ ...d, riskPct: x })} />
      </div>
      <div className="mt-4" data-limit="leverage">
        <span className="text-[15px] font-semibold">Leverage, at most</span>
        <Chips name="Leverage" values={LEV} value={d.maxLeverage} label={x => `${x}×`} onPick={x => setD({ ...d, maxLeverage: x })} />
      </div>
      <div className="mt-4" data-limit="day">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold">Stop for the day after losing</span>
          <span className="text-[12.5px] text-ink-3 num whitespace-nowrap">of your account{money(d.dailyPct)}</span>
        </div>
        <Chips name="Day stop" values={DAY} value={d.dailyPct} label={pc} onPick={x => setD({ ...d, dailyPct: x })} />
      </div>
      <p className="text-[13px] text-ink-2 mt-4 leading-snug">Changes apply as soon as you save. Once a day stop is hit, nothing new opens until 00:00 UTC.</p>
      {next && (
        <p className="text-[13px] text-ink-3 mt-1.5 leading-snug num" data-limits-next>
          From 00:00 UTC: {[next.riskPct != null && `${pc(next.riskPct)} a trade`, next.maxLeverage != null && `${next.maxLeverage}×`, next.dailyPct != null && `−${pc(next.dailyPct)} a day`].filter(Boolean).join(' · ')}
        </p>
      )}
      <div className="mt-3 rounded-[16px] bg-paper-2 px-4 py-3 flex items-start gap-2.5 text-[13.5px] leading-snug num">
        <Ring size={13} className="mt-[3px] shrink-0" />
        <span>
          Your agent: {v.real.size.perTradeUsd != null ? `up to ${v.real.size.words.size}` : v.real.size.words.size}, {v.real.limits.maxLeverage}×, −{usd(v.real.today.agentStopUsd)} a day, always inside yours.
        </span>
      </div>
      {(v.signedIn && !v.guest) || v.preview ? (
        <Btn className="w-full mt-4" onClick={save} disabled={busy || !changed}>
          <span data-limits-save>{busy ? 'Saving…' : changed ? 'Save my limits' : 'No changes'}</span>
        </Btn>
      ) : (
        <Btn
          className="w-full mt-4"
          onClick={() => {
            v.close()
            v.connect()
          }}
        >
          <IcWallet size={18} /> Connect your wallet to set them
        </Btn>
      )}
    </Sheet>
  )
}

// ---- the real-money declaration: asked once per wallet, on the first real-money step ---------------

type Dec = { ok: boolean; asked: boolean; set: (on: boolean) => void }
/** `asked` is true when this sheet is the one that asks: it wasn't already ticked for this wallet when the sheet opened. */
function useDeclaration(open: boolean): Dec {
  const v = useVenue()
  const wallet = v.real.wallet ?? v.wallet
  const [ok, setOk] = useState(false)
  const [asked, setAsked] = useState(true)
  useEffect(() => {
    if (!open) return
    // Already declared on the server (another device): it isn't asked again here.
    const was = isDeclared(wallet) || v.real.declaredAt != null
    if (was && !isDeclared(wallet)) setDeclared(wallet, true)
    setOk(was)
    setAsked(!was)
  }, [open, wallet, v.real.declaredAt])
  return { ok, asked, set: on => (setOk(on), setDeclared(wallet, on)) }
}
function Declaration({ d }: { d: Dec }) {
  if (!d.asked) return null
  return (
    <div className="mt-3" data-declaration>
      <label className="flex items-start gap-3 min-h-[44px] py-2 cursor-pointer select-none">
        <input type="checkbox" checked={d.ok} onChange={e => d.set(e.target.checked)} className="peer sr-only" data-declare />
        <span aria-hidden className={cx('mt-[1px] w-[24px] h-[24px] rounded-[7px] grid place-items-center shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ink peer-focus-visible:ring-offset-2', d.ok ? 'bg-ink text-white' : 'border-[1.5px] border-ink-3')}>
          {d.ok && <IcCheck size={14} />}
        </span>
        <span className="text-[15px] font-semibold leading-snug">
          I’m 18 or older, and I don’t live in the US or another{' '}
          <a href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview" target="_blank" rel="noreferrer" className="underline underline-offset-[3px]" onClick={e => e.stopPropagation()}>
            restricted country
          </a>
          .
        </span>
      </label>
      <p className="text-[12.5px] text-ink-3 leading-snug">
        Perps are for adults, and you can lose what you put in.{' '}
        <a href="/risks" target="_blank" rel="noopener" className="font-semibold underline underline-offset-[3px] text-ink-2" data-risks-link>
          Read the risks
        </a>
      </p>
    </div>
  )
}

// ---- 3. Add USDC ------------------------------------------------------------------------------------

const STEPS = [
  ['approve', 'Approve in your wallet'],
  ['confirming', 'Confirming on Solana'],
  ['done', 'In your account'],
] as const

function Rows({ children }: { children: ReactNode }) {
  return <div className="rounded-[18px] border border-line divide-y divide-line">{children}</div>
}
function Row({ a, b, c }: { a: string; b: ReactNode; c?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 h-[52px] text-[14px]">
      <span className="text-ink-3 w-10 shrink-0">{a}</span>
      <span className="font-semibold min-w-0 flex-1 truncate">{b}</span>
      {c != null && <span className="text-ink-2 shrink-0 num">{c}</span>}
    </div>
  )
}

function AddUsdc() {
  const v = useVenue()
  const open = v.sheet === 'deposit'
  const [amount, setAmount] = useState(25)
  const [custom, setCustom] = useState<string | null>(null)
  const [step, setStepRaw] = useState<null | 'approve' | 'confirming' | 'done'>(null)
  // Every wait is counted: the seconds on the step in hand, from the moment it started.
  const [stepAt, setStepAt] = useState(0)
  const setStep = (s: null | 'approve' | 'confirming' | 'done') => {
    setStepRaw(s)
    setStepAt(Date.now())
  }
  const [, tick] = useState(0)
  const [tx, setTx] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [bal, setBal] = useState<number | null>(null)
  const [sol, setSol] = useState<number | null>(null)
  useEffect(() => {
    if (!open) return
    setStep(null)
    setTx(null)
    setSent(false)
    setCustom(null)
    setAmount(25)
    let on = true
    v.money
      .walletUsdc()
      .then(b => {
        if (!on) return
        setBal(b)
        // A wallet with less than $25 starts at Pacifica's smallest deposit.
        if (b != null && b >= 10 && b < 25) setAmount(10)
      })
      .catch(() => on && setBal(null))
    v.money
      .walletSol()
      .then(x => on && setSol(x))
      .catch(() => on && setSol(null))
    return () => {
      on = false
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const dec = useDeclaration(open)
  const value = custom != null ? Number(custom) || 0 : amount
  const tooSmall = value < 10
  const tooMuch = bal != null && value > bal + 1e-9
  // Solana's network fee is paid in SOL; a wallet with none can't send the deposit.
  const noSol = sol != null && sol < FEE_SOL
  const go = async () => {
    try {
      setStep('approve')
      const out = await v.money.deposit(value, setStep)
      setTx(out.tx)
      setSent(true)
    } catch (e) {
      setStep(null)
      tell(e instanceof Error ? e.message : 'The deposit didn’t go through.', 'error')
    }
  }
  const at = step ? STEPS.findIndex(s => s[0] === step) : -1
  useEffect(() => {
    if (!step || step === 'done') return
    const id = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(id)
  }, [step])
  const secs = stepAt ? Math.max(0, Math.floor((Date.now() - stepAt) / 1000)) : 0
  return (
    <Sheet open={open} onClose={v.close} z={80} title={<Title example={v.money.example}>Add USDC</Title>}>
      <Rows>
        <Row
          a="From"
          b={
            <span className="flex items-center gap-2">
              <IcWallet size={16} /> Your wallet {v.real.wallet && <span className="num font-medium text-ink-3">{shortAddr(v.real.wallet)}</span>}
            </span>
          }
          c={bal != null ? `${usd(bal)} USDC` : ''}
        />
        <Row a="To" b="Your account on Pacifica" c="Solana" />
      </Rows>
      {step == null ? (
        <>
          <p className="text-[13.5px] text-ink-2 mt-3 leading-snug" data-everything>
            Your agent can trade from everything in your account, inside your limits and its own. Add only what you’d let it trade.
          </p>
          <div className="mt-4 flex gap-2">
            {[10, 25, 50, 100].map(x => (
              <button key={x} onClick={() => (setAmount(x), setCustom(null))} aria-pressed={custom == null && amount === x} className={cx('flex-1 h-12 rounded-[14px] text-[16px] font-semibold num press', custom == null && amount === x ? 'bg-ink text-white' : 'bg-paper-2')}>
                ${x}
              </button>
            ))}
            <button onClick={() => setCustom(c => c ?? '')} aria-pressed={custom != null} className={cx('flex-1 h-12 rounded-[14px] text-[15px] font-semibold press', custom != null ? 'bg-ink text-white' : 'bg-paper-2')}>
              Custom
            </button>
          </div>
          {custom != null && (
            <label className="mt-2.5 flex items-center gap-2 h-12 rounded-[14px] border border-line px-4 focus-within:border-ink">
              <span className="text-ink-3 font-semibold">$</span>
              <input autoFocus inputMode="decimal" value={custom} onChange={e => setCustom(e.target.value.replace(/[^0-9.]/g, '').slice(0, 8))} placeholder="Amount in USDC" className="flex-1 outline-none text-[16px] font-semibold num bg-transparent" aria-label="Amount in USDC" />
            </label>
          )}
          <p className="text-[13px] text-ink-2 mt-3 leading-snug">
            {tooSmall
              ? 'The smallest deposit is $10.'
              : tooMuch
                ? `Your wallet holds ${usd(bal)} USDC.`
                : noSol
                  ? NO_FEE_SOL
                  : `It arrives in your own trading account. ${tuitionLine((v.real.account?.equity ?? 0) + value, v.real.mine.now.riskPct, v.me?.you.stats.trades ?? 0) ?? `Every order has a stop, and with your limits one trade can lose at most ${usd(Math.floor(((v.real.account?.equity ?? 0) + value) * v.real.mine.now.riskPct * 100) / 100)} at its stop.`}`}
          </p>
          <Declaration d={dec} />
          <Btn className="w-full mt-3" onClick={go} disabled={tooSmall || tooMuch || noSol || !dec.ok}>
            <span className="num" data-deposit-go>
              Add {usd(value).replace('.00', '')} USDC
            </span>
          </Btn>
          <p className="text-[12px] text-ink-3 mt-3 leading-snug text-center">Real USDC. Only what you put in is at risk, and you can lose it.</p>
        </>
      ) : (
        <div className="mt-4">
          <ol className="grid gap-0">
            {STEPS.map(([k, label], i) => {
              const done = i < at || step === 'done'
              const now = i === at && step !== 'done' && !sent
              return (
                <li key={k} className="flex items-center gap-3 h-11 text-[15px]">
                  <span className={cx('w-[22px] h-[22px] rounded-full grid place-items-center shrink-0 transition-colors', done ? 'bg-ink text-white' : 'border-[1.5px] border-line')}>{done ? <IcCheck size={12} /> : now ? <span className="w-3 h-3 rounded-full border-2 border-ink/20 border-t-ink animate-spin" /> : null}</span>
                  <span className={cx('font-semibold', !done && !now && 'text-ink-3')}>{label}</span>
                  {now && k !== 'approve' && <span className="ml-auto num text-[13.5px] text-ink-3">{secs}s</span>}
                  {now && k === 'approve' && <span className="ml-auto text-[13px] text-ink-3">waiting for you</span>}
                  {k === 'done' && !done && sent && <span className="ml-auto num text-[13.5px] text-ink-3">{secs}s</span>}
                  {k === 'done' && done && <span className="ml-auto num font-semibold">+{usd(value)}</span>}
                </li>
              )
            })}
          </ol>
          {(step === 'done' || sent) && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
              {step !== 'done' && <p className="mt-1 text-[13px] text-ink-2 leading-snug">Confirmed on Solana. Your account shows it the moment it lands, usually within a minute; you can close this, it keeps counting on the trade screen.</p>}
              {tx && (
                <a href={solscanTx(tx)} target="_blank" rel="noreferrer" className="mt-2 block text-[13px] text-ink-2 num underline underline-offset-[3px] decoration-line">
                  tx {shortAddr(tx, 6, 6)} on Solscan
                </a>
              )}
              <Btn className="w-full mt-4" onClick={v.close}>
                Done
              </Btn>
            </motion.div>
          )}
        </div>
      )}
    </Sheet>
  )
}

// ---- 4. Withdraw ------------------------------------------------------------------------------------

function Withdraw() {
  const v = useVenue()
  const open = v.sheet === 'withdraw'
  const max = Math.max(0, v.real.account?.withdrawable ?? 0)
  const [value, setValue] = useState('')
  const [state, setState] = useState<null | 'signing' | 'done'>(null)
  const [again, setAgain] = useState(false)
  useEffect(() => {
    if (!open) return
    setState(null)
    setAgain(false)
    setValue(max > 0 ? String(Math.floor(max * 100) / 100) : '')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = Number(value) || 0
  const bad = n <= 1 || n > max + 1e-9
  const go = async () => {
    setState('signing')
    try {
      await v.money.withdraw(n)
      setState('done')
    } catch (e) {
      setState(null)
      setAgain(true)
      tell(e instanceof Error ? e.message : 'The withdrawal didn’t go through.', 'error')
    }
  }
  return (
    <Sheet open={open} onClose={v.close} z={80} title={<Title example={v.money.example}>Withdraw USDC</Title>}>
      <Rows>
        <Row a="From" b="Your trading account" c={`${usd(max)} free`} />
        <Row
          a="To"
          b={
            <span className="flex items-center gap-2">
              <IcWallet size={16} /> Your wallet {v.real.wallet && <span className="num font-medium text-ink-3">{shortAddr(v.real.wallet)}</span>}
            </span>
          }
          c="Solana"
        />
      </Rows>
      {state === 'done' ? (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-4">
          <div className="h-[54px] rounded-[16px] bg-ink text-white flex items-center justify-center gap-2.5 text-[15.5px] font-semibold num">
            <IcCheck size={17} /> Requested {usd(n)} · {usd(Math.max(0, n - 1))} to your wallet
          </div>
          <Btn tone="line" className="w-full mt-2.5" onClick={v.close}>
            Done
          </Btn>
        </motion.div>
      ) : (
        <>
          <label className="mt-4 flex items-center gap-2 h-[54px] rounded-[16px] border border-line px-4 focus-within:border-ink">
            <span className="text-ink-3 font-semibold text-[17px]">$</span>
            <input inputMode="decimal" value={value} onChange={e => setValue(e.target.value.replace(/[^0-9.]/g, '').slice(0, 9))} placeholder="0.00" className="flex-1 min-w-0 outline-none text-[18px] font-semibold num bg-transparent" aria-label="Amount to withdraw" />
            <button onClick={() => setValue(String(Math.floor(max * 100) / 100))} className="h-8 px-3 rounded-full bg-paper-2 text-[13px] font-semibold press">
              All
            </button>
          </label>
          <p className="text-[13px] text-ink-2 mt-3 leading-snug num">
            Your wallet signs the withdrawal request itself. Withdrawals go to your own wallet. The fee is $1{n > 1 ? <>, so <span className="font-semibold text-ink">{usd(n - 1)}</span> arrives</> : null}.
          </p>
          <Btn className="w-full mt-4" onClick={go} disabled={bad || state != null}>
            {state === 'signing' ? (
              <>
                <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Sign in your wallet…
              </>
            ) : again ? (
              <span className="num">Try again · {n > 0 ? usd(n) : ''} USDC</span>
            ) : (
              <span className="num">Withdraw {n > 0 ? usd(n) : ''} USDC</span>
            )}
          </Btn>
          {state === 'signing' && <p className="text-[12px] text-ink-3 mt-3 text-center">Your wallet is asking. Sign within 30 seconds.</p>}
        </>
      )}
    </Sheet>
  )
}

// ---- 5. Approve trading, and taking the key back ----------------------------------------------------

function ApproveTrading() {
  const v = useVenue()
  const dec = useDeclaration(v.sheet === 'approve')
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(false)
  // Nacvik's fee, when it charges one and this account hasn't approved it: a second signature, right after.
  const fee = v.real.builder && !v.real.builder.approved ? v.real.builder : null
  const [step, setStep] = useState<1 | 2>(1)
  const go = async () => {
    setBusy(true)
    try {
      if (!v.approved) {
        setStep(1)
        await v.money.approve()
      }
      if (fee) {
        setStep(2)
        try {
          await v.money.approveFee()
        } catch {
          // Trading is approved either way: the fee waits in Account.
          v.close()
          tell('Trading approved. Nacvik’s fee isn’t yet: you can approve it in Account.', 'ok')
          return
        }
      }
      v.close()
      tell('Trading approved. Place your order when you’re ready.', 'ok')
    } catch (e) {
      setAgain(true)
      tell(e instanceof Error ? e.message : 'Approval didn’t go through.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={v.sheet === 'approve'} onClose={v.close} z={80} title={<Title example={v.money.example}>Approve trading</Title>}>
      <p className="text-[15px] text-ink-2 leading-snug">Nacvik gets a trading key for your account. It only places orders: yours when you hold Place, and your agent’s only when you let it. Always inside your limits.</p>
      <ul className="mt-4 grid gap-2 text-[14px] leading-snug">
        {[
          `Your trades: at most ${pct(v.real.mine.now.riskPct, { dp: v.real.mine.now.riskPct < 0.01 ? 1 : 0 })} of the account at the stop, ${v.real.mine.now.maxLeverage}× at most`,
          `Your agent’s: up to ${v.real.size.words.size}, ${v.real.limits.maxLeverage}×, −${usd(v.real.today.agentStopUsd)} a day`,
          'A stop on every order',
          `The account stops for the day at −${pct(v.real.mine.now.dailyPct, { dp: 0 })}`,
          'Withdrawals go to your own wallet.',
          ...(fee ? [`Nacvik’s fee: ${fee.words} of each order’s size, added to the exchange’s fee. ${usd(1000 * fee.fee)} on a $1,000 order.`] : []),
        ].map(x => (
          <li key={x} className="flex items-start gap-2.5">
            <IcCheck size={15} className="mt-[2px] shrink-0" />
            <span className="num">{x}</span>
          </li>
        ))}
      </ul>
      <Declaration d={dec} />
      <Btn className="w-full mt-4" onClick={go} disabled={busy || !dec.ok}>
        {busy ? (
          <>
            <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Sign in your wallet…{fee ? <span className="num" data-approve-step={step}>{` ${step} of 2`}</span> : null}
          </>
        ) : (
          <span data-approve-go>{again ? 'Try again' : 'Approve in your wallet'}</span>
        )}
      </Btn>
      <p className="text-[12px] text-ink-3 mt-3 leading-snug text-center">
        {busy ? 'Your wallet is asking. Sign within 30 seconds.' : fee ? 'Two signatures: the trading key, then Nacvik’s fee. No transaction, nothing to pay now.' : 'One signature, no transaction and no fee.'} You can take the key back at any time, in Account.
      </p>
    </Sheet>
  )
}

function TakeKeyBack() {
  const v = useVenue()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      await v.money.takeKeyBack()
      v.close()
      tell('The trading key is deleted.', 'ok')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={v.sheet === 'key'} onClose={v.close} z={80} title={<Title example={v.money.example}>Take the key back</Title>}>
      <p className="text-[15px] text-ink-2 leading-snug">We delete the trading key. Nacvik can’t place orders on your account until you approve a new one. Positions stay open, with their stops.</p>
      <Btn className="w-full mt-5" onClick={go} disabled={busy}>
        <span data-key-go>{busy ? 'Deleting the key…' : 'Take it back'}</span>
      </Btn>
      <button onClick={v.close} className="w-full h-11 mt-1 text-[14.5px] font-semibold text-ink-2">
        Keep it
      </button>
    </Sheet>
  )
}
