'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RULE_TEXT } from '@/lib/graduation/rules'
import { usd } from '@/lib/client/format'
import { cx } from '@/components/ui'
import { AgentRing } from '@/components/agent/AgentMarks'
import { useSignIn } from '@/components/wallet/Wallet'
import { Btn, Example, IcCheck, IcWallet, Road, Sheet, tell } from './bits'
import { isDeclared, setDeclared, shortAddr, solscanTx } from './lib'
import { useVenue } from './store'

/** Every sheet the venue opens, one at a time: your account, the road, moving USDC, and the trading key. */
export function Sheets() {
  return (
    <>
      <Onboarding />
      <RoadSheet />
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

// ---- 1. Onboarding: your account, then your agent ---------------------------------------------------

function Onboarding() {
  const v = useVenue()
  const signIn = useSignIn()
  const open = v.sheet === 'onboard'
  const [step, setStep] = useState<'account' | 'agent'>('account')
  const [busy, setBusy] = useState(false)
  const connecting = useRef(false)
  useEffect(() => {
    if (open) setStep(v.signedIn ? 'agent' : 'account')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // The wallet's own sheet takes over to connect and sign in; when it's done, come back to meet the agent.
  useEffect(() => {
    if (!connecting.current || !v.wallet || v.guest) return
    connecting.current = false
    setStep('agent')
    v.open('onboard')
  }, [v.wallet, v.guest]) // eslint-disable-line react-hooks/exhaustive-deps
  const guest = async () => {
    setBusy(true)
    try {
      await v.ready()
      setStep('agent')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t start your practice account.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={open} onClose={v.close} tall z={75}>
      <AnimatePresence mode="wait" initial={false}>
        {step === 'account' ? (
          <motion.div key="a" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.2 }} className="pt-2" data-onboard="account">
            <h2 className="font-heading font-black tight text-[28px] leading-[1.05]">Open your account</h2>
            <p className="text-[15px] text-ink-2 mt-2 leading-snug">You start with $1,000 practice USDC on live Pacifica prices, and your agent starts learning how you trade.</p>
            <div className="grid gap-2.5 mt-5">
              <Btn
                onClick={() => {
                  connecting.current = true
                  v.close()
                  signIn.open()
                }}
                className="w-full"
              >
                <IcWallet size={19} /> Connect a Solana wallet
              </Btn>
              <Btn tone="line" onClick={guest} className="w-full" disabled={busy}>
                {busy ? (
                  <>
                    <span className="w-4 h-4 rounded-full border-2 border-ink/20 border-t-ink animate-spin" /> Opening your practice account…
                  </>
                ) : (
                  <span data-guest>Practise as a guest</span>
                )}
              </Btn>
            </div>
            <p className="text-[12.5px] text-ink-3 mt-3.5 leading-snug text-center">Phantom, Solflare or Backpack: you sign one message, no transaction. As a guest, your trades and your agent move into your wallet when you connect it.</p>
          </motion.div>
        ) : (
          <MeetAgent
            key="m"
            onDone={() => {
              v.close()
              if (v.tab !== 'trade') v.go('trade')
              setTimeout(v.toTicket, 320)
            }}
          />
        )}
      </AnimatePresence>
    </Sheet>
  )
}

/** You are the dot. Your agent is the ring. The mark plays, then the agent says its first line. */
function MeetAgent({ onDone }: { onDone: () => void }) {
  const [t, setT] = useState(0)
  useEffect(() => {
    const ids = [setTimeout(() => setT(1), 350), setTimeout(() => setT(2), 1050), setTimeout(() => setT(3), 1500)]
    return () => ids.forEach(clearTimeout)
  }, [])
  return (
    <motion.div initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="pt-3 pb-1" data-onboard="agent">
      <div className="flex justify-center">
        <svg width="200" height="100" viewBox="0 0 200 100" aria-label="You and your agent">
          <motion.circle cx="58" cy="42" r="24" fill="#0B0B0C" initial={{ scale: 0, y: -26 }} animate={{ scale: 1, y: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 17 }} style={{ transformOrigin: '58px 42px' }} />
          <motion.circle cx="138" cy="42" r="19" fill="none" stroke="#D21DBE" strokeWidth="11" initial={{ pathLength: 0, rotate: -90 }} animate={t >= 1 ? { pathLength: 1, rotate: -90 } : {}} transition={{ duration: 0.7, ease: [0.3, 0.7, 0.2, 1] }} style={{ transformOrigin: '138px 42px' }} />
          <motion.circle cx="138" cy="42" r="19" fill="none" stroke="#D21DBE" strokeWidth="11" initial={{ opacity: 0 }} animate={t >= 2 ? { opacity: 1 } : {}} transition={{ duration: 0.01 }} />
          <motion.text x="58" y="92" textAnchor="middle" fontSize="13" fontWeight="600" fill="#3F3F46" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }}>
            You
          </motion.text>
          <motion.text x="138" y="92" textAnchor="middle" fontSize="13" fontWeight="600" fill="#D21DBE" initial={{ opacity: 0 }} animate={t >= 1 ? { opacity: 1 } : {}} transition={{ delay: 0.45 }}>
            Your agent
          </motion.text>
        </svg>
      </div>
      <motion.h2 initial={{ opacity: 0, y: 8 }} animate={t >= 2 ? { opacity: 1, y: 0 } : {}} className="font-heading font-black tight text-[28px] leading-[1.05] text-center mt-3">
        Meet your agent
      </motion.h2>
      <motion.div initial={{ opacity: 0, y: 8 }} animate={t >= 2 ? { opacity: 1, y: 0 } : {}} transition={{ delay: 0.12 }} className="mt-4 rounded-[20px] bg-paper-2 p-4 flex gap-3">
        <AgentRing size={18} className="mt-[3px]" />
        <p className="text-[15.5px] leading-snug font-medium">I’m your agent. I know nothing about how you trade yet. I learn from every trade you make, even the small things.</p>
      </motion.div>
      <motion.div initial={{ opacity: 0 }} animate={t >= 3 ? { opacity: 1 } : {}}>
        <Btn className="w-full mt-5" onClick={onDone}>
          <span data-first-trade>Build my first trade</span>
        </Btn>
        <p className="text-[12px] text-ink-3 mt-2.5 text-center">After five trades it writes your strategy and trades it beside you, on practice USDC.</p>
      </motion.div>
    </motion.div>
  )
}

// ---- 2. The road: a real account being prepared, never a lock ---------------------------------------

const HABITS = ['A stop loss set before you open', '5% of your balance or less at risk at that stop', '5× leverage or less', 'A stop never moved further away', 'No chasing a move that already ran', 'No bigger trade straight after a loss']

function RoadSheet() {
  const v = useVenue()
  const signIn = useSignIn()
  const lim = v.real.limits
  const guestReady = v.guest && v.path.ready
  return (
    <Sheet open={v.sheet === 'road'} onClose={v.close} tall z={72} title={<Title>Real money</Title>}>
      <div className="rounded-[22px] border-[1.5px] border-dashed border-[#B9B9BE] px-4 pt-4 pb-3.5">
        <Road clean={v.path.clean} of={v.path.needed} height={104} />
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold">{guestReady ? 'Connect your Solana wallet to open it.' : 'Opens after five clean practice trades.'}</span>
          <span className="text-[12.5px] text-ink-3 num whitespace-nowrap">
            {Math.min(v.path.clean, v.path.needed)} of {v.path.needed} clean trades
          </span>
        </div>
        {guestReady && <p className="text-[13.5px] text-ink-2 mt-1">Your practice comes with you.</p>}
      </div>
      <p className="mt-4 text-[14px] text-ink-2 leading-snug">
        <span className="font-semibold text-ink">What opens:</span> your own account on Pacifica, on Solana mainnet, funded with USDC from your wallet. Up to ${lim.perTradeUsd} a trade, {lim.maxLeverage}× at most, a stop on every order, and it stops for the day at −${lim.dailyLossUsd}. Trade it yourself, or let your agent trade it.
      </p>
      <div className="mt-5 text-[13px] font-semibold text-ink">A clean trade has</div>
      <ul className="mt-1.5 grid gap-1">
        {HABITS.map(h => (
          <li key={h} className="flex items-start gap-2 text-[14px] text-ink-2 leading-snug">
            <IcCheck size={14} className="mt-[3px] shrink-0 text-ink" />
            {h}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12.5px] text-ink-3">Profit doesn’t count either way.</p>
      {v.path.recent.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {v.path.recent.slice(0, 4).map(s => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className={cx('w-[18px] h-[18px] rounded-full grid place-items-center shrink-0', s.clean ? 'bg-ink text-white' : 'border-[1.5px] border-ink-3')}>{s.clean && <IcCheck size={11} />}</span>
              <span className="min-w-0 flex-1 text-[14px] font-semibold truncate">{s.label}</span>
              <span className="text-[12px] text-ink-3 truncate max-w-[52%]">{s.clean ? 'Clean' : RULE_TEXT[s.broken[0]]}</span>
            </li>
          ))}
        </ul>
      )}
      <Btn
        className="w-full mt-5"
        onClick={() => {
          v.close()
          if (guestReady) return signIn.open()
          if (!v.signedIn) return setTimeout(() => v.open('onboard'), 250)
          if (v.tab !== 'trade') v.go('trade')
          setTimeout(v.toTicket, 320)
        }}
      >
        {guestReady ? 'Connect wallet' : v.signedIn ? 'Write a practice trade' : 'Start with $1,000 practice USDC'}
      </Btn>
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
          I’m 18 or older, and I don’t live in the US or anywhere else{' '}
          <a href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview" target="_blank" rel="noreferrer" className="underline underline-offset-[3px]" onClick={e => e.stopPropagation()}>
            Pacifica isn’t available
          </a>
          .
        </span>
      </label>
      <p className="text-[12.5px] text-ink-3 leading-snug">
        Perps are for adults. Practice is open to everyone, everywhere.{' '}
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
  ['done', 'In your Pacifica account'],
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
  const [step, setStep] = useState<null | 'approve' | 'confirming' | 'done'>(null)
  const [tx, setTx] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [bal, setBal] = useState<number | null>(null)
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
      .then(b => on && setBal(b))
      .catch(() => on && setBal(null))
    return () => {
      on = false
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const dec = useDeclaration(open)
  const value = custom != null ? Number(custom) || 0 : amount
  const tooSmall = value < 10
  const tooMuch = bal != null && value > bal + 1e-9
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
            Your agent can trade everything in your Pacifica account, within the limits. Add only what you’d let it trade.
          </p>
          <div className="mt-4 flex gap-2">
            {[25, 50, 100].map(x => (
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
            {tooSmall ? 'Pacifica’s smallest deposit is $10.' : tooMuch ? `Your wallet holds ${usd(bal)} USDC.` : `It arrives in your own Pacifica account. You trade it up to $${v.real.limits.perTradeUsd} a trade, ${v.real.limits.maxLeverage}× at most, with a stop on every order.`}
          </p>
          <Declaration d={dec} />
          <Btn className="w-full mt-3" onClick={go} disabled={tooSmall || tooMuch || !dec.ok}>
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
                  {k === 'done' && done && <span className="ml-auto num font-semibold">+{usd(value)}</span>}
                </li>
              )
            })}
          </ol>
          {(step === 'done' || sent) && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
              {step !== 'done' && <p className="mt-1 text-[13px] text-ink-2 leading-snug">Sent. Pacifica hasn’t shown it yet; it reads as pending in Account until it does.</p>}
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
        <Row a="From" b="Your account on Pacifica" c={`${usd(max)} free`} />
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
            <IcCheck size={17} /> Requested {usd(n)} · goes to your wallet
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
          <p className="text-[13px] text-ink-2 mt-3 leading-snug">Your wallet signs the withdrawal request itself. Withdrawals go to your own wallet. Pacifica’s fee is $1.</p>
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
  const go = async () => {
    setBusy(true)
    try {
      await v.money.approve()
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
      <p className="text-[15px] text-ink-2 leading-snug">Nacvik gets a trading key for your Pacifica account. It only places orders: yours when you tap Place, and your agent’s only if you allow it. Always inside your limits.</p>
      <ul className="mt-4 grid gap-2 text-[14px] leading-snug">
        {[`Up to $${v.real.limits.perTradeUsd} a trade, ${v.real.limits.maxLeverage}× at most`, 'A stop on every order', `Stops for the day at −$${v.real.limits.dailyLossUsd}`, 'Withdrawals go to your own wallet.'].map(x => (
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
            <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Sign in your wallet…
          </>
        ) : (
          <span data-approve-go>{again ? 'Try again' : 'Approve in your wallet'}</span>
        )}
      </Btn>
      <p className="text-[12px] text-ink-3 mt-3 leading-snug text-center">{busy ? 'Your wallet is asking. Sign within 30 seconds.' : 'One signature, no transaction and no fee.'} You can take the key back at any time, in Account or Agent.</p>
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
      <p className="text-[15px] text-ink-2 leading-snug">We delete the trading key. Nacvik can’t place orders on your Pacifica account until you approve a new one. Positions stay open, with their stops on Pacifica.</p>
      <Btn className="w-full mt-5" onClick={go} disabled={busy}>
        <span data-key-go>{busy ? 'Deleting the key…' : 'Take it back'}</span>
      </Btn>
      <button onClick={v.close} className="w-full h-11 mt-1 text-[14.5px] font-semibold text-ink-2">
        Keep it
      </button>
    </Sheet>
  )
}
