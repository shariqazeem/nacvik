'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { px, usd } from '@/lib/client/format'
import { lossAtStop, MY_DEFAULTS, REAL_LIMITS } from '@/lib/client/real'
import type { ReplayTrade } from '@/lib/client/replay'
import { useWide } from '@/components/venue/lib'
import { useStart } from '@/lib/client/start'
import { CallChart, PlanChart } from './Judge'
import { Checks, Its, Mark, States, type AgentState } from './desk/kit'
import { ReplayChart, useLessons, useReducedMotion, useReplayData } from './Replay'
import { cx, HoldButton, signed, tone } from './bits'
import { EX_PAST, exReadiness, useHx } from './state'

/**
 * The front door, for someone who hasn't connected: not a page about Nacvik but its whole loop, played in a
 * minute on real SOL candles. A trade of yours closes and the agent writes your strategy; it practises it with
 * practice money and you say whether you'd take one before you see how it went; it says it's ready, with the
 * evidence, and you hold to unlock it; then it trades inside your limits, the worst case in dollars. One tap or
 * hold a beat, the line above moving as you go: Learning, Ready, Trading, the same three every account has.
 * Everything here is an example with no money, and says so.
 */

type Beat = 0 | 1 | 2 | 3 | 4

/** Each beat's name and its two halves: what you do, and what it does. */
const BEATS = [
  { name: 'Learning', halves: ['You trade.', 'It learns.'] },
  { name: 'Learning', halves: ['It practises.', 'You check.'] },
  { name: 'Ready', halves: ['It says it’s ready.', 'You unlock.'] },
  { name: 'Trading', halves: ['It trades.', 'You watch.'] },
] as const

/** Where the agent stands as the story plays: four of your trades, then five; nine practice trades, then ten; ready; trading. */
function trackOf(beat: Beat, done: boolean): { state: AgentState; count: string; note: string } {
  if (beat === 0) return { state: 'learning', count: `${done ? 5 : 4} of 5 trades`, note: 'Five of your trades write its strategy.' }
  if (beat === 1) return { state: 'learning', count: `${done ? 10 : 9} of 10 practice trades`, note: 'Practice money, live prices. Losses count too.' }
  if (beat === 2) return { state: done ? 'trading' : 'ready', count: done ? 'Unlocked' : 'Ready to unlock', note: 'It tells you when. You decide.' }
  return { state: 'trading', count: `${DOCK} a trade to start`, note: 'One tap takes it back.' }
}

/** The example ask, priced once from the live SOL price: $20 at 3×, the stop just under a level that held. */
type Ask = { p: number; sup: number; held: boolean; stop: number; target: number; worst: number; best: number }

const SIZE = REAL_LIMITS.perTradeUsd! * REAL_LIMITS.maxLeverage
/** A hold button at the kit's size: the shared one is taller and rounder. */
const KIT_HOLD = 'h-[48px]! rounded-[6px]! text-[15px]!'
/** Where it trades on its own: the size it starts at and its leverage cap. */
const DOCK = '$' + REAL_LIMITS.perTradeUsd + ' · ' + REAL_LIMITS.maxLeverage + '×'

export function Landing() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const still = useReducedMotion()
  const [beat, setBeat] = useState<Beat>(0)
  const [done, setDone] = useState(false)
  const [run, setRun] = useState(0)
  const go = (b: Beat) => {
    setDone(false)
    setBeat(b)
  }

  // Two lessons on real SOL candles: your trade (one that waited for its level, when there is one), then its call.
  const L = useLessons(true)
  const [mine, call] = useMemo((): [ReplayTrade | null, ReplayTrade | null] => {
    const ok = L.lessons.filter(l => !l.key.startsWith('ex-chase'))
    const a = ok.find(l => l.key.startsWith('ex-level')) ?? ok[0] ?? null
    return [a, ok.find(l => l !== a) ?? null]
  }, [L.lessons])
  const dA = useReplayData(mine)
  const dB = useReplayData(call)

  // Beat one plays your trade: a breath on the candles before it, then the entry, the stop, the close.
  const [u, setU] = useState<number | null>(null)
  useEffect(() => {
    if (beat !== 0 || !dA.ready) return
    const from = Math.max(2, dA.iIn - 10)
    const to = dA.candles.length - 1
    if (still) {
      setU(to)
      setDone(true)
      return
    }
    setU(from)
    let raf = 0
    let t0 = 0
    const tick = (now: number) => {
      t0 ||= now
      const k = Math.min(1, (now - t0) / 5200)
      setU(from + (to - from) * k)
      if (k < 1) raf = requestAnimationFrame(tick)
      else setDone(true)
    }
    const wait = setTimeout(() => (raf = requestAnimationFrame(tick)), 800)
    return () => (clearTimeout(wait), cancelAnimationFrame(raf))
  }, [beat, dA.ready, run, still]) // eslint-disable-line react-hooks/exhaustive-deps

  // Beat two: its practice trade, your answer before its result shows.
  const [verdict, setVerdict] = useState<boolean | null>(null)
  // Beat three: the evidence it is ready on, an example's: five of your trades, three marks, ten practice trades.
  const exR = useMemo(() => exReadiness(10, 5, 3, 0), [])

  // Beat four: its first trade, priced from the live price when the beat opens, then held still.
  const live = v.prices?.['pac-SOL']?.price ?? (v.marketId === 'pac-SOL' ? v.price : null)
  const sup0 = v.marketId === 'pac-SOL' ? (h.read?.support?.price ?? null) : null
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => {
    if (beat !== 3 || ask || !live) return
    // Its level, when SOL is back near one (within 1.5%); otherwise a plain stop 0.8% under the price.
    const held = sup0 != null && sup0 < live && sup0 > live * 0.985
    const sup = held ? sup0 : live
    const stop = held ? sup * 0.994 : live * 0.992
    const target = live + 2 * (live - stop)
    setAsk({ p: live, sup, held, stop, target, worst: lossAtStop(SIZE, (live - stop) / live), best: (SIZE * (target - live)) / live - SIZE * 0.0008 })
  }, [beat, ask, live, sup0])

  const again = () => {
    setVerdict(null)
    setAsk(null)
    setU(null)
    setRun(r => r + 1)
    go(0)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const lesson = () => h.go('desk', '#lesson')
  // New to perps: Start here (seven steps, example money) leads; once done or skipped, lesson one on the live chart.
  const router = useRouter()
  const start = useStart()
  const fresh = !start.done && !start.skipped
  const begin = () => router.push('/trade?start')

  const H = wide ? 340 : 232
  const per = REAL_LIMITS.perTradeUsd
  const lev = REAL_LIMITS.maxLeverage

  // ---- each beat: the picture, what it says, and your one action -------------------------------------------
  let stage: ReactNode = null
  let says: ReactNode = null
  let act: ReactNode = null

  if (beat === 0) {
    const t = dA.ready ? dA.t : null
    stage = dA.ready ? <ReplayChart d={dA} until={u ?? Math.max(2, dA.iIn - 10)} height={H} variant="card" /> : <Waiting h={H} failed={dA.failed || L.failed} />
    says = !t ? (
      'Reading the candles…'
    ) : !done ? (
      <>
        Your trade: {t.side} SOL at {px(t.entry)}, your stop at {t.stop != null ? px(t.stop) : 'none'}. I’m watching.
      </>
    ) : (
      <>
        <span className="num font-semibold whitespace-nowrap" style={{ color: tone(t.pnl) }}>{signed(t.pnl)}</span>
        {t.reason === 'stop' ? ', the loss you chose.' : t.reason === 'target' ? ', at your target.' : '.'}{' '}
        {t.example?.level != null ? `You waited for ${px(t.example.level)}, a level that had held. ` : 'Your stop went in before you opened. '}
        That’s five of your trades: I wrote your strategy down.
      </>
    )
    act = <Next on={() => go(1)} ready={done} label="Next: it practises" waiting="It’s watching your trade" />
  } else if (beat === 1) {
    const t = dB.ready ? dB.t : null
    stage = dB.ready ? <CallChart d={dB} hidden={verdict == null} /> : <Waiting h={H} failed={dB.failed} />
    says = !t ? (
      'Reading the candles…'
    ) : verdict == null ? (
      <>
        I practise your strategy with practice money: {t.side} SOL at {px(t.entry)}, stop {t.stop != null ? px(t.stop) : 'none'}
        {t.target != null ? `, target ${px(t.target)}` : ''}. Would you take it? Its result stays hidden until you say.
      </>
    ) : (
      <>
        You said you’d {verdict ? 'take' : 'skip'} it. {t.reason === 'target' ? 'It reached its target' : t.reason === 'stop' ? 'Its stop filled' : 'It closed'}:{' '}
        <span className="num font-semibold whitespace-nowrap" style={{ color: tone(t.pnl) }}>{signed(t.pnl)}</span>, practice money. That’s my tenth practice trade, and I learn from your answer too.
      </>
    )
    act =
      verdict == null ? (
        <div className="grid grid-cols-2 gap-2.5">
          {[false, true].map(x => (
            <button key={String(x)} type="button" disabled={!t} onClick={() => (setVerdict(x), setDone(true))} className={cx('k-btn press disabled:opacity-40', !x && 'q')} data-landing-judge={x ? 'yes' : 'no'}>
              {x ? 'Yes, I’d take it' : 'No'}
            </button>
          ))}
        </div>
      ) : (
        <Next on={() => go(2)} ready label="Next: is it ready?" />
      )
  } else if (beat === 2) {
    const rec = exR.practice.recent
    stage = (
      <div className="py-1" data-landing-ready>
        <p className="flex items-center gap-2 text-[19px] leading-[24px] font-bold">
          <Its /> {done ? 'Unlocked.' : 'I’m ready.'}
        </p>
        <Checks checks={exR.checks} className="mt-2.5" />
      </div>
    )
    says = !done ? (
      <>
        I learned your strategy from 5 trades and 3 marks, and practised it 10 times: the last 10 won {rec.wins},{' '}
        <span className="num font-semibold whitespace-nowrap" style={{ color: tone(rec.pnl) }}>{signed(rec.pnl)}</span> after fees, and on the last 30 days of prices my rules made{' '}
        <span className="num font-semibold whitespace-nowrap" style={{ color: tone(EX_PAST.pnl) }}>{signed(EX_PAST.pnl)}</span>. I’m ready when you are.
      </>
    ) : (
      'Example: nothing was unlocked. With real USDC, I’d trade your balance on my own now, inside your limits.'
    )
    act = !done ? <HoldButton label="Hold to unlock" onDone={() => setDone(true)} hint="Keep holding to unlock" className={KIT_HOLD} data-landing-unlock="" /> : <Next on={() => go(3)} ready label="Next: it trades" />
  } else if (beat === 3) {
    stage = ask ? (
      <div>
        <PlanChart marketId="pac-SOL" stop={ask.stop} target={ask.target} />
        <div className="mt-3 flex items-baseline justify-between gap-3 flex-wrap">
          <span className="text-[17px] lg:text-[19px] font-semibold">
            Long SOL with ${per} at {lev}×
          </span>
          <span className="text-[14px] num" style={{ color: 'var(--ink-2)' }}>
            If the stop fills <b style={{ color: 'var(--down)' }}>−{usd(ask.worst)}</b> · At the target <b style={{ color: 'var(--up)' }}>+{usd(ask.best)}</b>
          </span>
        </div>
      </div>
    ) : (
      <Waiting h={H} failed={false} />
    )
    says = !ask ? (
      'Reading the price…'
    ) : (
      <>
        {ask.held ? `SOL is back near ${px(ask.sup)}, a level it has held: your strategy, from your trades. My stop goes just under it.` : 'My stop goes 0.8% under the price, well inside your 2% a trade.'} The worst case is {usd(ask.worst)}, fees in. You see every trade, and one tap takes it back.
      </>
    )
    act = <Next on={() => go(4)} ready={Boolean(ask)} label="Next: yours" waiting="Reading the price" />
  }

  const mi = Math.min(beat, 3) as 0 | 1 | 2 | 3
  const title =
    beat < 4 ? (
      <div key={`t${beat}`} style={{ animation: 'rise .3s cubic-bezier(.2,.7,.2,1)' }}>
        <div className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: 'var(--agent-ink)' }}>
          {beat + 1} of 4 · {BEATS[mi].name}
        </div>
        <h2 className="wide text-[25px] lg:text-[34px] leading-[1.04] mt-1">
          {BEATS[mi].halves.map((half, i) => (
            <span key={i} style={{ color: half.startsWith('It') ? 'var(--agent)' : undefined }}>
              {i ? ' ' : ''}
              {half}
            </span>
          ))}
        </h2>
      </div>
    ) : null

  const voice = says ? (
    <div className="flex items-start gap-3" data-landing-says>
      <span className="shrink-0 mt-[7px]">
        <Its title="Your agent" />
      </span>
      <p key={`${beat}${done}${verdict}`} className="text-[16px] lg:text-[17px] leading-snug [text-wrap:pretty]" style={{ color: 'var(--ink)', animation: 'rise .3s cubic-bezier(.2,.7,.2,1)' }}>
        {says}
      </p>
    </div>
  ) : null

  const card = beat < 4 && (
    <div className="min-w-0 rounded-[8px] p-3 lg:p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--paper)' }} data-landing-stage={beat}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="k-lab">{beat === 0 ? 'Your trade' : beat === 1 ? 'Its practice' : beat === 2 ? 'Its checks' : 'Its trade'}</span>
        <span className="k-ex">{wide ? `Example · ${beat === 3 ? 'live SOL price' : beat === 2 ? 'practice money' : 'real SOL candles'} · no money` : 'Example · no money'}</span>
      </div>
      <div key={`s${beat}${run}`} style={{ animation: 'rise .32s cubic-bezier(.2,.7,.2,1)' }}>
        {stage}
      </div>
    </div>
  )

  const end =
    beat === 4 ? (
      <section className="grid gap-5" style={{ animation: 'rise .34s cubic-bezier(.2,.7,.2,1)' }} data-landing-end>
        <div>
          <div className="flex items-center gap-3">
            <Mark size={16} />
            <span className="k-lab">That’s the whole way</span>
          </div>
          <h2 className="wide text-[40px] lg:text-[46px] leading-[0.98] mt-3">Now train yours.</h2>
          <p className="text-[16px] lg:text-[18px] leading-snug mt-3 max-w-[520px]" style={{ color: 'var(--ink-2)' }}>
            {fresh
              ? 'New to perps? Start here: long and short, leverage, the stop, size and costs, on the live chart with example money. Connect your Solana wallet when you’re ready, and it starts watching how you trade.'
              : 'Lesson one is a minute on the live chart, and nothing is placed. Connect your Solana wallet when you’re ready, and it starts watching how you trade.'}
          </p>
        </div>
        <div className="grid gap-2.5 lg:max-w-[420px]">
          {fresh ? (
            <button type="button" onClick={begin} className="k-btn press" data-landing-start>
              {start.begun ? 'Continue Start here' : 'Start here'}
            </button>
          ) : (
            <button type="button" onClick={lesson} className="k-btn press" data-landing-lesson>
              Start lesson one
            </button>
          )}
          <button type="button" onClick={v.connect} className="k-btn line press" data-landing-connect>
            Connect your Solana wallet
          </button>
          <button type="button" onClick={again} className="text-[14px] font-semibold underline underline-offset-[3px] justify-self-center mt-1" style={{ color: 'var(--ink-2)' }}>
            Play it again
          </button>
        </div>
      </section>
    ) : null

  const hero = (
    <header style={{ animation: 'rise .36s cubic-bezier(.2,.7,.2,1)' }}>
      <h1 className="wide text-[37px] lg:text-[56px] leading-[0.95] [text-wrap:balance]">
        How your <span style={{ color: 'var(--agent)' }}>agent</span> learns.
      </h1>
      <p className="text-[15.5px] lg:text-[18px] leading-snug mt-3 lg:mt-4 max-w-[560px] [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }}>
        Played the whole way on real candles: you trade and it learns, it practises with practice money, it tells you when it’s ready, and you unlock it. A minute, no money.
      </p>
    </header>
  )
  const tr = trackOf(beat, done)
  // Learning opens the first beat, Ready the third, Trading the fourth.
  const jump = (i: number) => {
    const b = ([0, 2, 3] as const)[i]
    if (b === Math.min(beat, 3)) return
    if (b === 3) setAsk(null)
    setVerdict(null)
    go(b)
  }
  const track = (
    <div data-landing-track>
      <States state={tr.state} onPick={jump} />
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <span className="k-small">{tr.note}</span>
        <span className="k-small k-num whitespace-nowrap shrink-0">{tr.count}</span>
      </div>
    </div>
  )
  const finale = (
    <div className="rounded-[8px] p-3 lg:p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      <Handover over h={H} draw={false} />
    </div>
  )

  return (
    <div className="px-4 lg:px-0 pb-8" data-landing>
      {wide ? (
        <div className="pt-10 grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-14 items-start">
          <div className="grid gap-8">
            {hero}
            {end ?? (
              <div className="grid gap-5">
                {title}
                {voice}
                <div className="max-w-[420px]">{act}</div>
              </div>
            )}
          </div>
          <div className="grid gap-6 pt-1">
            {track}
            {beat < 4 ? card : finale}
          </div>
        </div>
      ) : (
        <div className="pt-3 grid grid-cols-[minmax(0,1fr)] gap-5">
          {hero}
          {track}
          {end ?? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
              {title}
              {card}
              {voice}
              {act}
            </div>
          )}
        </div>
      )}

      <footer className="mt-10 lg:mt-14 pt-5 grid gap-3" style={{ borderTop: '1px solid var(--line)' }} data-landing-facts>
        <p className="text-[13.5px] leading-snug max-w-[760px] [text-wrap:pretty]" style={{ color: 'var(--ink-2)' }}>
          Real perps on Solana, in USDC. Your limits come first: {MY_DEFAULTS.riskPct * 100}% of the account a trade at its stop, {MY_DEFAULTS.maxLeverage}× at most, and −{MY_DEFAULTS.dailyPct * 100}% ends your day. A stop on every order, yours and your agent’s, and each one is checked before it’s placed. You can lose what you put in.
        </p>
        <p className="text-[13px] flex flex-wrap gap-x-5 gap-y-2 font-semibold">
          {beat < 4 && (
            <button type="button" onClick={() => h.go('desk')} className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }} data-landing-skip>
              Go to the live chart
            </button>
          )}
          <Link href="/risks" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
            What can go wrong
          </Link>
          <Link href="/privacy" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
            What Nacvik keeps
          </Link>
        </p>
      </footer>
    </div>
  )
}

/** The beat's one action, once its moment has played: before that, what it's waiting on, so a tap never does nothing. */
function Next({ on, ready, label, waiting = '' }: { on: () => void; ready: boolean; label: string; waiting?: string }) {
  return (
    <button type="button" onClick={on} disabled={!ready} className={cx('k-btn press w-full', !ready && 'q')} style={ready ? undefined : { color: 'var(--ink-3)' }} data-landing-next>
      {ready ? label : waiting}
      {ready && <span aria-hidden>→</span>}
    </button>
  )
}

function Waiting({ h, failed }: { h: number; failed: boolean }) {
  return failed ? (
    <div className="grid place-items-center text-[14px] text-center px-6" style={{ height: h, color: 'var(--ink-3)' }}>
      The candles didn’t load. Try again in a moment, or go to the live chart.
    </div>
  ) : (
    <div className="skel rounded-[6px]" style={{ height: h }} />
  )
}

/**
 * Unlocked, drawn as the two marks: your dot inside its ring while it learns from you, then the ring takes the
 * trade and your dot steps out to watch. The same shapes and places as the moment in the app.
 */
function Handover({ over, h, draw = true }: { over: boolean; h: number; draw?: boolean }) {
  // [your dot's centre, its size, its ring's centre, the ring's size], on a 320 × 132 stage.
  const g = over ? [58, 28, 196, 116] : [160, 44, 160, 116]
  const ease = 'transform .95s cubic-bezier(.3,1.35,.4,1)'
  return (
    <div className="grid place-items-center" style={{ height: h }}>
      <svg viewBox="0 0 320 132" className="w-full max-w-[420px]" style={{ overflow: 'visible' }} aria-label={over ? 'Your agent trades. You watch.' : 'You and your agent, together.'} role="img">
        <g style={{ transform: `translate(${g[2]}px, 66px)`, transition: ease }}>
          <circle r={58 - 3} fill="none" stroke="var(--agent)" strokeWidth={6} pathLength={1} className={draw ? 'hx-draw' : undefined} transform="rotate(-90)" />
        </g>
        <g style={{ transform: `translate(${g[0]}px, 66px) scale(${g[1] / 44})`, transition: ease }}>
          <circle r={22} fill="var(--ink)" />
        </g>
        {/* Each one's job, under it: together while it asks, then apart. */}
        <g fontSize={11.5} fontWeight={700} letterSpacing=".08em" textAnchor="middle" style={{ textTransform: 'uppercase' }}>
          <text x={160} y={148} style={{ fill: 'var(--ink-3)', opacity: over ? 0 : 1, transition: 'opacity .3s' }}>
            You trade · it learns
          </text>
          <text x={58} y={148} style={{ fill: 'var(--ink)', opacity: over ? 1 : 0, transition: 'opacity .4s .5s' }}>
            You watch
          </text>
          <text x={196} y={148} style={{ fill: 'var(--agent)', opacity: over ? 1 : 0, transition: 'opacity .4s .5s' }}>
            It trades
          </text>
        </g>
      </svg>
    </div>
  )
}
