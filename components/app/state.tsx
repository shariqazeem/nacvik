'use client'

import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { tell, wrong } from '@/components/ui/tell'
import { agentRead } from '@/components/venue/lib'
import { previewAsks } from '@/components/venue/preview'
import { useVenue } from '@/components/venue/store'
import type { Learned } from '@/lib/agent/learn'
import type { Readiness } from '@/lib/agent/readiness'
import { readyOf, STATE_OF, type AgentState, type Ready } from '@/lib/agent/ready'
import { useAnswer, useCoach, useMakeRule, useProposals, useWaited, type Answer, type AnswerResult, type CoachRule, type Proposal } from '@/lib/client/agent'
import { candlesQuery } from '@/lib/client/candles'
import { useExample } from '@/lib/client/example'
import { px } from '@/lib/client/format'
import { useMatched } from '@/lib/client/matched'
import { callRule } from '@/lib/course/rules'
import { lossAtStop } from '@/lib/live/limits'

/**
 * You and your agent, as one model every page reads. It learns from what you do and practises with practice money
 * (Learning), says when it's ready on its own evidence (Ready, lib/agent/readiness.ts), and trades your balance once you
 * unlock it (Trading). Whose account it is and what's in it come from the venue (components/venue/store.tsx), as `v`.
 *
 * `?demo=` shows a labelled example in its place, one agent on every page (lib/example): `learning`, `ready`, `trading`,
 * `ask`, where it asks you before it trades, and `closed`, a trade of yours that has just closed. Its prices are the live
 * ones. Its money never is, and what you press changes it on this screen only.
 */
export type Demo = 'learning' | 'ready' | 'trading' | 'ask' | 'closed'
/** Whether it trades your money: not at all, asking you before each trade, or on its own. */
export type Mode = 'off' | 'ask' | 'auto'

/** What the address may say. The names given out before the last seven open the nearest one. */
const DEMOS = new Map<string, Demo>([
  ['learning', 'learning'],
  ['ready', 'ready'],
  ['trading', 'trading'],
  ['ask', 'ask'],
  ['closed', 'closed'],
  ['today', 'learning'],
  ['idle', 'learning'],
  ['read', 'learning'],
  ['beside', 'ready'],
  ['auto', 'trading'],
  ['back', 'trading'],
  ['night', 'trading'],
])

/** What the example puts into a trade, and how far its stop and take profit stand: its own rules (lib/example). */
const MARGIN = 25
const LEVERAGE = 3
const STOP = 0.015
const TAKE = 0.023
/** What an open trade of its own costs to open and close. */
const FEES = 0.0008

/** What you've done in an example. It's kept while you're in it, and gone when you leave. */
type Played = {
  demo: Demo | null
  mode: Mode
  answer: 'place' | 'skip' | null
  size: { marginUsd: number; leverage: number; was: Proposal['was'] }
  rules: CoachRule[]
  waits: Record<string, number>
}
const opened = (demo: Demo | null): Played => ({
  demo,
  mode: demo === 'ask' ? 'ask' : demo === 'trading' ? 'auto' : 'off',
  answer: null,
  size: { marginUsd: MARGIN, leverage: LEVERAGE, was: null },
  rules: [],
  waits: {},
})

type Hx = {
  v: ReturnType<typeof useVenue>
  demo: Demo | null
  example: boolean
  mode: Mode
  /** In an example. For your own agent it's v.money.setAgentMode. */
  setMode: (m: Mode) => void
  /** Its state (Learning, Ready, Trading), its checks and what's next. */
  ready: Ready
  /** Whether it's ready to trade your balance, line by line (lib/agent/readiness.ts). */
  readiness: Readiness | null
  learned: Learned | null
  /** The state that has just changed, for a few seconds: ready, unlocked, or taken back. */
  crossed: { id: number; to: 'you' | 'agent'; was: AgentState; state: AgentState } | null
  /** Today's result, or null while the exchange hasn't said. */
  today: number | null
  /** What it asks right now, with real money. */
  proposals: Proposal[]
  proposal: Proposal | null
  /** Place it, skip it or correct it. Resolves with its reply. */
  respond: (p: Proposal, a: Answer) => Promise<AnswerResult>
  /** The rules it goes by: the ones you made first, then the ones from your trades. */
  rules: CoachRule[]
  /** Times you waited at the ticket because of each rule, since it was made. */
  waits: Record<string, number>
  /** You waited at the ticket because of a rule: it counts as keeping it. */
  waited: (key: string, context?: unknown) => void
  /** Makes a rule of a closed trade's lesson; `local` is that rule as an example keeps it. Null when it didn't go through. */
  makeRule: (tradeId: number, local: CoachRule, pick?: { key: string; value?: number | null }) => Promise<CoachRule | null>
  /** The example's own open trade, when it has one. */
  agentPos: { side: 'long' | 'short'; entry: number; stop: number; target: number; margin: number; lev: number; openedAt: number } | null
  night: boolean
  setNight: (n: boolean) => void
}

const Ctx = createContext<Hx | null>(null)
export const useHx = () => {
  const h = useContext(Ctx)
  if (!h) throw new Error('This has to stand inside an HxProvider.')
  return h
}

const nowS = () => Math.floor(Date.now() / 1000)

export function HxProvider({ children }: { children: ReactNode }) {
  const v = useVenue()
  const { preview } = v
  const demo = DEMOS.get(useSearchParams().get('demo') ?? '') ?? null

  // ---- what you've done in an example ----
  const [kept, setKept] = useState<Played>(() => opened(demo))
  const fresh = useMemo(() => opened(demo), [demo])
  const play = kept.demo === demo ? kept : fresh
  const change = useCallback(
    (to: (p: Played) => Partial<Played>) =>
      setKept(k => {
        const now = k.demo === demo ? k : opened(demo)
        return { ...now, ...to(now) }
      }),
    [demo],
  )

  // ---- where it stands ----
  const mode: Mode = demo ? play.mode : v.approved ? v.real.agentMode : 'off'
  const setMode = useCallback((to: Mode) => change(() => ({ mode: to })), [change])
  const ex = useExample(demo ? (demo === 'learning' ? 'learning' : 'ready') : null)
  const learned = demo ? (ex?.me.agent.learned ?? null) : (v.me?.agent.learned ?? null)
  const readiness = demo ? (ex?.me.readiness ?? null) : (v.me?.readiness ?? null)
  const stranger = !demo && !preview && (!v.signedIn || v.guest)
  const ready = useMemo(() => {
    const r = readyOf({ readiness, mode, stranger })
    // The example's record takes a moment to load. Where it stands is in the address.
    const state: AgentState = demo && !readiness && demo !== 'learning' && mode === 'off' ? 'ready' : r.state
    return state === r.state ? r : { ...r, state, mode: STATE_OF[state] }
  }, [readiness, mode, stranger, demo])

  // A state that has just changed is said once. Somebody else's isn't a change: an example's, or another wallet's.
  const whose = demo ?? preview ?? v.wallet ?? ''
  const before = useRef<{ whose: string; state: AgentState } | null>(null)
  const [crossed, setCrossed] = useState<Hx['crossed']>(null)
  // A preview's account arrives a moment after its page. And what you've asked for hasn't happened until the server says so.
  const waiting = v.loading || (preview != null && !v.real.account) || Boolean(v.real.asking)
  useEffect(() => {
    if (waiting) return
    const was = before.current
    const state = ready.state
    before.current = { whose, state }
    if (was?.whose !== whose || was.state === state) return
    setCrossed({ id: Date.now(), to: state === 'learning' || was.state === 'trading' ? 'you' : 'agent', was: was.state, state })
  }, [ready.state, waiting, whose])
  useEffect(() => {
    if (!crossed) return
    const t = setTimeout(() => setCrossed(c => (c === crossed ? null : c)), 3_600)
    return () => clearTimeout(t)
  }, [crossed])

  // ---- its rules, and what you asked it to remember ----
  const coach = useCoach()
  const liveRules = coach.data?.rules
  const rules = useMemo<CoachRule[]>(() => {
    if (!demo) return [...(liveRules ?? [])].sort((x, y) => Number(y.source !== 'trades') - Number(x.source !== 'trades') || y.at - x.at)
    const its = (learned?.strategy?.lines ?? []).filter(l => !play.rules.some(r => r.key === l.key))
    return [...play.rules, ...its.map(l => ({ key: l.key, text: l.text, why: l.why ?? '', source: 'trades' as const, at: 0, active: true, impact: l.impact, locked: l.key === 'stop', from: l.from }))]
  }, [demo, liveRules, learned, play.rules])
  const waits = useMemo(() => (demo ? play.waits : (coach.data?.waits ?? {})), [demo, play.waits, coach.data?.waits])
  const addRule = useCallback((r: CoachRule) => change(p => ({ rules: [r, ...p.rules.filter(x => x.key !== r.key)] })), [change])
  const { mutateAsync: make } = useMakeRule()
  const makeRule = useCallback<Hx['makeRule']>(
    async (tradeId, local, pick) => {
      if (demo) return addRule(local), local
      try {
        return (await make({ tradeId, ...pick })).rule
      } catch (e) {
        tell(wrong(e), 'error')
        return null
      }
    },
    [demo, make, addRule],
  )
  const { mutateAsync: count } = useWaited()
  const waited = useCallback<Hx['waited']>(
    (key, context) => {
      if (demo) return change(p => ({ waits: { ...p.waits, [key]: (p.waits[key] ?? 0) + 1 } }))
      count({ key, context }).catch(() => {})
    },
    [demo, count, change],
  )

  // ---- the example's own trade, and what it asks: from the live price as it was when you came ----
  const sol = v.prices?.['pac-SOL']?.price ?? (v.marketId === 'pac-SOL' ? v.price : null)
  const at = useRef<{ price: number; time: number } | null>(null)
  if (!demo) at.current = null
  else if (sol != null) at.current ??= { price: sol, time: nowS() }
  const came = at.current
  const walks = demo === 'ask' || demo === 'trading'
  const asks = walks && mode === 'ask' && !play.answer
  const holds = walks && (mode === 'auto' || (mode === 'ask' && play.answer === 'place'))
  const hours = useQuery({ ...candlesQuery('pac-SOL', '1h', useMatched()), enabled: walks })
  // What it says of the chart has to be true of the chart, and stay as it was said.
  const near = useMemo(() => (came && hours.data ? agentRead(hours.data.slice(-160), came.price) : null), [came, hours.data != null]) // eslint-disable-line react-hooks/exhaustive-deps
  const { size } = play
  const example = useMemo<Proposal | null>(() => {
    if (!asks || !came) return null
    const { price, time } = came
    const notional = size.marginUsd * size.leverage
    const turned = near?.resistance && near.resistance.price / price - 1 < 0.01 ? near.resistance.price : null
    const stop = price * (1 + STOP)
    const target = price * (1 - TAKE)
    const p = { side: 'short' as const, leverage: size.leverage, stop, target }
    return {
      ...p,
      id: 7,
      account: 'real',
      symbol: 'SOL',
      marketId: 'pac-SOL',
      marginUsd: size.marginUsd,
      worstUsd: lossAtStop(notional, STOP),
      bestUsd: notional * TAKE - notional * FEES,
      why: turned ? `SOL is back near ${px(turned)}, where it has turned before. A short, as its rules say.` : 'A short on SOL, as its rules say: its stop 1.5% away, its take profit 2.3%.',
      by: 'claude',
      at: time - 40,
      expiresAt: time + 560,
      was: size.was,
      meters: [],
      rule: callRule(rules, { ...p, id: 0, margin: size.marginUsd, size: notional, entry: price, pnl: null, fees: notional * FEES, opened_at: time - 40, closed_at: null, context: { atLevel: turned ? true : null } }),
    }
  }, [asks, came, near, size, rules])
  const agentPos = useMemo<Hx['agentPos']>(() => {
    if (!holds || !came) return null
    // On its own it has been in for 42 minutes. Or it's the trade it asked about, as you answered it.
    const [entry, openedAt] = demo === 'trading' ? [came.price * 1.0042, came.time - 2_520] : [came.price * 0.9998, came.time]
    return { side: 'short', entry, stop: entry * (1 + STOP), target: entry * (1 - TAKE), margin: size.marginUsd, lev: size.leverage, openedAt }
  }, [holds, came, demo, size])
  const made = agentPos && sol != null ? agentPos.margin * agentPos.lev * ((agentPos.entry - sol) / agentPos.entry - FEES) : 0

  // ---- what it asks you ----
  const live = useProposals().data?.proposals
  const shown = preview ? v.real : null // a development preview asks its own question, from its own account
  const proposals = useMemo(() => (demo ? (example ? [example] : []) : shown ? previewAsks(shown) : (live ?? []).filter(p => p.account === 'real')), [demo, example, shown, live])
  const { mutateAsync: answer } = useAnswer()
  const { answer: answerShown } = v.money
  const respond = useCallback<Hx['respond']>(
    async (p, a) => {
      const placed = `Placed: $${p.marginUsd} at ${p.leverage}×, with the stop in the order.`
      const skipped = 'Skipped. I won’t ask about SOL again for an hour.'
      if (!demo && !preview) return answer({ id: p.id, account: p.account, answer: a })
      if (!demo) {
        await answerShown(p.id, a === 'place' ? 'place' : 'skip')
        return { proposal: null, rule: null, reply: a === 'place' ? placed : skipped, placed: a === 'place' ? { orderId: 7 } : null }
      }
      await new Promise(r => setTimeout(r, 450))
      const rule = (key: string, text: string): CoachRule => {
        const r: CoachRule = { key, text, why: 'From your correction, today.', source: 'correction', at: nowS(), active: true }
        addRule(r)
        return r
      }
      const was = { marginUsd: p.marginUsd, leverage: p.leverage }
      if (a === 'smaller') {
        if (p.marginUsd <= 12) throw new Error('That’s already the smallest SOL trade.')
        change(x => ({ size: { ...x.size, marginUsd: 12, was } }))
        return { proposal: p, rule: rule('size', '$12 a trade.'), reply: 'Too big. I’ve cut it to $12 and I’ll size the next ones the same.', placed: null }
      }
      if (a === 'less-leverage') {
        if (p.leverage <= 2) throw new Error('It’s already at 2×, the lowest I trade at.')
        change(x => ({ size: { ...x.size, leverage: 2, was } }))
        return { proposal: p, rule: rule('leverage', '2× at most.'), reply: 'Too much leverage. I’ve taken it to 2× and I’ll keep the next ones there.', placed: null }
      }
      change(() => ({ answer: a === 'place' ? 'place' : 'skip' }))
      if (a === 'wait-trend')
        return { proposal: null, rule: rule('trend', 'Only with the 1-hour trend.'), reply: 'I’ll wait for the trend. I let this one go, and from now on I only trade with the 1-hour trend.', placed: null }
      return { proposal: null, rule: null, reply: a === 'place' ? placed : skipped, placed: a === 'place' ? { orderId: 7 } : null }
    },
    [demo, preview, answer, answerShown, addRule, change],
  )

  // ---- the paper: white, or black at night ----
  const [night, setNightNow] = useState(false)
  useEffect(() => setNightNow(document.documentElement.dataset.night === '1'), [])
  const setNight = useCallback((n: boolean) => {
    setNightNow(n)
    if (n) document.documentElement.dataset.night = '1'
    else delete document.documentElement.dataset.night
    try {
      localStorage.setItem('nv-night', n ? '1' : '0')
    } catch {}
  }, [])

  return (
    <Ctx.Provider
      value={{
        v,
        demo,
        example: demo != null,
        mode,
        setMode,
        ready,
        readiness,
        learned,
        crossed,
        today: demo ? made : v.real.today.pnl,
        proposals,
        proposal: proposals[0] ?? null,
        respond,
        rules,
        waits,
        waited,
        makeRule,
        agentPos,
        night,
        setNight,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}
