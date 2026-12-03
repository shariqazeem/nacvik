'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { Learned } from '@/lib/agent/learn'
import type { RealProposal } from '@/lib/client/real'
import { useAnswer, useCoach, usePracticeMode, useProposals, useSetRule, type Answer, type AnswerResult, type CoachRule, type Proposal } from '@/lib/client/agent'
import { tell } from '@/components/venue/bits'
import { px } from '@/lib/client/format'
import { useCandles } from '@/components/venue/Chart'
import { agentRead, readLine, type AgentRead } from '@/components/venue/lib'
import { useVenue } from '@/components/venue/store'

/**
 * The handover, as one model every screen reads. Trading is eight jobs. Each job is in your hands (the
 * ink dot) or your agent's (the magenta ring), and it only changes hands on evidence. Live sessions read
 * the app's own account; `?demo=` shows the states a fresh account can't reach yet, with EXAMPLE numbers.
 */

export type Seat = 'you' | 'together' | 'agent'
export type JobKey = 'read' | 'notice' | 'learn' | 'propose' | 'place' | 'manage' | 'close' | 'debrief'
export type Who = 'you' | 'agent'
export type View = 'desk' | 'agent' | 'pass' | 'markets'
export type Demo = 'grad' | 'beside' | 'ask' | 'auto' | 'back' | 'night' | 'idle'
const DEMOS: Demo[] = ['grad', 'beside', 'ask', 'auto', 'back', 'night']

export const JOBS: { key: JobKey; short: string; verb: string; noun: string; yours: string; agents: string }[] = [
  { key: 'read', short: 'Reading the chart', verb: 'Reads', noun: 'Read the chart', yours: 'You read the chart', agents: 'It reads the chart' },
  { key: 'notice', short: 'Noticing you', verb: 'Notices', noun: 'Notice what you do', yours: 'Nobody is watching how you trade', agents: 'It notices what you do' },
  { key: 'learn', short: 'Your strategy', verb: 'Learns', noun: 'Write your strategy', yours: 'Your strategy is in your head', agents: 'It wrote your strategy down' },
  { key: 'propose', short: 'Finding trades', verb: 'Proposes', noun: 'Find the trade', yours: 'You find the trade', agents: 'It finds the trade' },
  { key: 'place', short: 'Placing orders', verb: 'Places', noun: 'Place the order', yours: 'You place the order', agents: 'It places the order' },
  { key: 'manage', short: 'Managing', verb: 'Manages', noun: 'Manage the trade', yours: 'You manage the trade', agents: 'It manages the trade' },
  { key: 'close', short: 'Closing', verb: 'Closes', noun: 'Close the trade', yours: 'You close the trade', agents: 'It closes the trade' },
  { key: 'debrief', short: 'Debriefing', verb: 'Debriefs', noun: 'Debrief the trade', yours: 'Nobody reviews your trades', agents: 'It debriefs every trade' },
]

export const SEAT_NAME: Record<Seat, string> = { you: 'You trade', together: 'It asks you first', agent: 'Your agent trades' }

export type Step = { at: number; job: JobKey; text: string; money?: number; skipped?: boolean }
export type Record2 = { you: { pnl: number; trades: number; curve: number[] }; agent: { pnl: number; trades: number; curve: number[] } }

const EX_LEARNED: Learned = {
  trades: 14,
  wins: 6,
  pnl: -6.82,
  best: [{ key: 'level', kind: 'best', title: 'Longs off a level', detail: 'Longs you took at a level SOL had held won 5 of 6 and made $11.40.', trades: [], impact: 11.4 }],
  mistakes: [
    { key: 'revenge', kind: 'mistake', title: 'Jumping back in after a loss', detail: '4 trades opened within 15 minutes of a loss lost $9.60.', trades: [3, 6, 9, 12], impact: -9.6 },
    { key: 'against-trend', kind: 'mistake', title: 'Trading against the trend', detail: 'Against the 1-hour trend you won 1 of 4 and lost $6.12.', trades: [2, 5, 8, 13], impact: -6.12 },
    { key: 'lev', kind: 'mistake', title: '20× on a hunch', detail: 'Two trades at 20× were liquidated inside an hour and lost $2.50.', trades: [1, 4], impact: -2.5 },
  ],
  strategy: {
    markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }],
    sides: ['long'],
    withTrendOnly: true,
    entry: 'level',
    maxMove1h: 0.04,
    leverage: 3,
    marginPct: 0.1,
    stopPct: 0.02,
    targetPct: 0.04,
    cooldownMin: 60,
    maxPerDay: 4,
    rules: [],
    headline: 'You are good at one thing: buying SOL at a level it has held, with a stop under it.',
    by: 'claude',
    lines: [
      { key: 'level', text: 'Buy SOL at a level it has held.', why: '6 trades like this made $11.40.', impact: 11.4 },
      { key: 'wait', text: 'After a loss, wait an hour.', why: '4 trades straight after a loss lost $9.60.', impact: -9.6 },
      { key: 'trend', text: 'Trade with the 1-hour trend.', why: '4 trades against it lost $6.12.', impact: -6.12 },
      { key: 'stop', text: 'A stop loss on every trade, about 2% away.', why: 'You set one 14 times out of 14.' },
      { key: 'leverage', text: '3× on real money. Never 20×.', why: 'Two 20× trades were liquidated: $2.50.', impact: -2.5 },
    ],
  },
  needed: 0,
}
const EX_RECORD: Record2 = {
  you: { pnl: -6.82, trades: 14, curve: [0, 1.9, 0.7, -1.7, -4.1, -2.2, -0.3, -2.8, -5.2, -3.3, -1.4, -3.9, -5.1, -4.2, -6.82] },
  agent: { pnl: 5.36, trades: 9, curve: [0, 0, 0, 0, 0, 1.2, 2.3, 1.5, 2.9, 2.9, 4.1, 3.4, 4.6, 4.6, 5.36] },
}

type Hx = {
  v: ReturnType<typeof useVenue>
  demo: Demo | null
  example: boolean
  view: View
  go: (v: View) => void
  seat: Seat
  /** Null when the seat can change now; otherwise the plain reason it can't yet. */
  locked: string | null
  setSeat: (s: Seat) => void
  jobs: Record<JobKey, Who>
  agentJobs: number
  /** The job that just changed hands, for a few seconds. */
  crossed: { key: JobKey; to: Who; id: number } | null
  learned: Learned | null
  clean: number
  needed: number
  graduated: boolean
  trial: boolean
  startTrial: () => void
  record: Record2 | null
  money: 'practice' | 'real'
  balance: number
  today: number
  /** What every open trade on this account loses if its stop fills (its margin, when it has none). */
  atRisk: number
  /** What your agent asks right now, practice and real. EXAMPLE under ?demo=ask. */
  proposals: Proposal[]
  proposal: Proposal | null
  /** Place it, skip it or correct it. Resolves with the agent's reply in its own voice. */
  respond: (p: Proposal, a: Answer) => Promise<AnswerResult>
  answer: (a: 'place' | 'skip') => void
  /** The Playbook's rules, corrections first. */
  rules: CoachRule[]
  setRule: (key: string, active: boolean) => void
  /** The agent's own real trade, in the demos where it has one. */
  agentPos: { side: 'long' | 'short'; entry: number; stop: number; target: number; margin: number; lev: number; openedAt: number } | null
  steps: Step[]
  read: AgentRead | null
  readText: string
  night: boolean
  setNight: (n: boolean) => void
  grad: boolean
  endGrad: () => void
  back: boolean
  endBack: () => void
  sheet: null | 'markets' | 'account'
  setSheet: (s: null | 'markets' | 'account') => void
}

const Ctx = createContext<Hx | null>(null)
export const useHx = () => {
  const h = useContext(Ctx)
  if (!h) throw new Error('Handover context missing')
  return h
}

const nowS = () => Math.floor(Date.now() / 1000)

export function HxProvider({ children }: { children: ReactNode }) {
  const v = useVenue()
  const q = useSearchParams()
  const demoQ = q.get('demo')
  const demo = (DEMOS as string[]).includes(demoQ ?? '') ? (demoQ as Demo) : null
  const path = usePathname() ?? '/'
  const router = useRouter()
  const view: View = path.startsWith('/agent') ? 'agent' : path.startsWith('/account') ? 'pass' : path.startsWith('/markets') ? 'markets' : 'desk'
  const marketId = v.marketId
  const go = useCallback(
    (n: View) => {
      const href = n === 'agent' ? '/agent' : n === 'pass' ? '/account' : n === 'markets' ? '/markets' : '/'
      const p = new URLSearchParams()
      if (demo) p.set('demo', demo)
      if (n === 'desk' && marketId !== 'pac-SOL') p.set('m', marketId)
      const qs = p.toString()
      router.push(qs ? `${href}?${qs}` : href)
    },
    [router, demo, marketId],
  )

  const h1 = useCandles(v.marketId, '1h')
  const read = useMemo(() => agentRead(h1.data, v.price), [h1.data, v.price == null, v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const readText = v.market ? readLine(v.market.symbol, read, px) : ''

  // ---- who is trading ------------------------------------------------------------------------------
  const [demoSeat, setDemoSeat] = useState<Seat>(demo === 'ask' ? 'together' : demo === 'auto' || demo === 'back' || demo === 'night' ? 'agent' : 'you')
  const pm = usePracticeMode()
  const onReal = !demo && v.mode === 'real' && v.realOpen
  const seatOf = (m: 'off' | 'ask' | 'auto'): Seat => (m === 'auto' ? 'agent' : m === 'ask' ? 'together' : 'you')
  const liveSeat: Seat = onReal ? (v.real.key.bound ? seatOf(v.real.agentMode) : 'you') : v.signedIn ? seatOf(pm.mode) : 'you'
  const seat = demo ? demoSeat : liveSeat
  const graduated = demo ? true : v.path.ready
  const realLearned = v.me?.agent.learned ?? null
  const learned = demo ? EX_LEARNED : realLearned
  const clean = demo ? 5 : v.path.clean
  const needed = v.path.needed || 5
  const trial = demo ? demo !== 'grad' : pm.mode !== 'off'
  const pmSet = pm.set
  const startTrial = useCallback(() => {
    if (!demo && !pm.pending) pmSet('auto').catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
  }, [demo, pm.pending, pmSet])

  const locked = demo
    ? demo === 'grad'
      ? 'Add USDC and approve trading first.'
      : null
    : !v.signedIn
      ? 'Start with practice USDC first.'
      : onReal
        ? !(v.real.account && v.real.account.balance > 0)
          ? 'Add USDC to your real account first.'
          : !v.real.key.bound
            ? 'Approve trading first.'
            : v.real.today.stopped
              ? 'Today’s loss limit was reached. Your agent waits for tomorrow.'
              : null
        : !realLearned?.strategy
          ? `Your agent needs ${Math.max(1, realLearned?.needed ?? 3)} more of your trades before it can trade.`
          : null
  const setRealMode = v.money.setAgentMode
  const setSeat = useCallback(
    (s: Seat) => {
      if (demo) return setDemoSeat(s)
      const m = s === 'agent' ? 'auto' : s === 'together' ? 'ask' : 'off'
      ;(onReal ? setRealMode(m) : pmSet(m)).catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
    },
    [demo, onReal, setRealMode, pmSet],
  )

  const closedN = v.me?.you.closed.length ?? 0
  const jobs = useMemo(() => {
    const j = {} as Record<JobKey, Who>
    j.read = 'agent'
    j.notice = demo || v.noted > 0 || closedN > 0 ? 'agent' : 'you'
    j.learn = learned?.strategy ? 'agent' : 'you'
    j.propose = seat === 'you' ? 'you' : 'agent'
    j.place = seat === 'agent' ? 'agent' : 'you'
    j.manage = seat === 'you' ? 'you' : 'agent'
    j.close = seat === 'you' ? 'you' : 'agent'
    j.debrief = demo || closedN > 0 ? 'agent' : 'you'
    return j
  }, [demo, v.noted, closedN, learned?.strategy, seat])
  const agentJobs = JOBS.filter(j => jobs[j.key] === 'agent').length

  const prev = useRef<Record<JobKey, Who> | null>(null)
  const settled = useRef(false)
  const [crossed, setCrossed] = useState<Hx['crossed']>(null)
  useEffect(() => {
    // Nothing "just changed hands" while the account is still loading.
    if (v.loading) return
    if (!settled.current) {
      settled.current = true
      prev.current = jobs
      return
    }
    const was = prev.current
    prev.current = jobs
    if (!was) return
    const changed = JOBS.filter(j => was[j.key] !== jobs[j.key])
    if (!changed.length) return
    const last = changed[changed.length - 1]
    const id = Date.now()
    setCrossed({ key: last.key, to: jobs[last.key], id })
    const t = setTimeout(() => setCrossed(c => (c?.id === id ? null : c)), 3600)
    return () => clearTimeout(t)
  }, [jobs, v.loading])

  // ---- the record beside you ------------------------------------------------------------------------
  const record: Record2 | null = useMemo(() => {
    if (demo) return demo === 'grad' ? null : EX_RECORD
    const me = v.me
    if (!me) return null
    const curve = (ps: { pnl: number | null; closed_at: number | null }[]) => {
      let s = 0
      return [0, ...[...ps].sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0)).map(p => (s += p.pnl ?? 0))]
    }
    return {
      you: { pnl: me.you.stats.pnl, trades: me.you.stats.trades, curve: curve(me.you.closed) },
      agent: { pnl: me.agent.stats.pnl, trades: me.agent.stats.trades, curve: curve(me.agent.closed) },
    }
  }, [demo, v.me])

  // ---- EXAMPLE real money, priced off the live mark so it sits on the real chart ----------------------
  const sol = v.price
  // One page can walk the whole handover: from `beside`, each hold moves the example account on.
  const mode: Demo | null = demo === 'beside' || demo === 'ask' || demo === 'auto' ? (seat === 'together' ? 'ask' : seat === 'agent' ? 'auto' : demo === 'beside' ? 'beside' : 'idle' as Demo) : demo
  const base = useRef<{ p: number; t: number } | null>(null)
  if (demo && sol != null && !base.current) base.current = { p: sol, t: nowS() }
  const b = base.current
  const [answered, setAnswered] = useState<null | 'place' | 'skip'>(null)
  const exReal = mode != null && mode !== 'grad' && mode !== 'beside'
  const realMoney = exReal
  const hasSup = Boolean(read?.support)
  const sup = read?.support?.price ?? (b ? b.p * 0.986 : 0)
  const exRaw: RealProposal | null =
    mode === 'ask' && b && !answered
      ? { id: 7, symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stop: sup * 0.994, target: b.p + 2 * (b.p - sup * 0.994), worstUsd: (60 * (b.p - sup * 0.994)) / b.p + 0.05, why: hasSup ? `SOL is back near ${px(sup)}, a level it has held. My stop goes just under it.` : `SOL fits your strategy here: small size, 3×, a stop 2% away. I’d take it.`, at: b.t - 40, expiresAt: b.t + 560 }
      : null
  // The EXAMPLE proposal can be coached like a real one: each correction resizes it and writes a rule, on screen only.
  const [exFix, setExFix] = useState<{ marginUsd: number; leverage: number; was: Proposal['was'] }>({ marginUsd: 20, leverage: 3, was: null })
  const [exRules, setExRules] = useState<CoachRule[]>([])
  const [exOff, setExOff] = useState<string[]>([])
  const exProposal: Proposal | null = useMemo(() => {
    if (!exRaw || !b) return null
    const size = exFix.marginUsd * exFix.leverage
    const fee = size * 0.0008
    const worstUsd = (size * (b.p - exRaw.stop)) / b.p + fee
    const bestUsd = exRaw.target != null ? (size * (exRaw.target - b.p)) / b.p - fee : null
    const stopPct = ((b.p - exRaw.stop) / b.p) * 100
    return {
      ...exRaw,
      account: 'real',
      marketId: 'pac-SOL',
      marginUsd: exFix.marginUsd,
      leverage: exFix.leverage,
      worstUsd,
      bestUsd,
      by: 'claude',
      at: (b.t > 1e11 ? Math.floor(b.t / 1000) : b.t) - 40,
      expiresAt: (b.t > 1e11 ? Math.floor(b.t / 1000) : b.t) + 560,
      was: exFix.was,
      meters: [
        { label: 'Per trade', used: exFix.marginUsd, max: 25, unit: 'usd' },
        { label: 'Leverage', used: exFix.leverage, max: 3, unit: 'x' },
        { label: 'Stop vs liquidation', used: Math.round(stopPct * 10) / 10, max: Math.round((100 / exFix.leverage) * 0.9 * 10) / 10, unit: 'pct' },
        { label: 'Today', used: Math.round(worstUsd * 100) / 100, max: 10, unit: 'usd' },
      ],
    }
  }, [exRaw, b, exFix])
  const liveP = useProposals()
  const ans = useAnswer()
  const coach = useCoach()
  const setRuleM = useSetRule()
  const liveProposals = liveP.data?.proposals
  const proposals: Proposal[] = useMemo(() => (demo ? (exProposal ? [exProposal] : []) : (liveProposals ?? [])), [demo, exProposal, liveProposals])
  const proposal = proposals[0] ?? null
  const ansAsync = ans.mutateAsync
  const respond = useCallback(
    async (p: Proposal, a: Answer): Promise<AnswerResult> => {
      if (!demo) return ansAsync({ id: p.id, account: p.account, answer: a })
      await new Promise(r => setTimeout(r, 450))
      const rule = (key: string, text: string): CoachRule => ({ key, text, why: 'From your correction, today.', source: 'correction', at: nowS(), active: true })
      const add = (r: CoachRule) => setExRules(x => [r, ...x.filter(y => y.key !== r.key)])
      if (a === 'smaller') {
        if (p.marginUsd <= 12) throw new Error('That’s already the smallest trade Pacifica takes.')
        setExFix(x => ({ ...x, marginUsd: 12, was: { marginUsd: p.marginUsd, leverage: p.leverage } }))
        const r = rule('size', '$12 a trade.')
        add(r)
        return { proposal: p, rule: r, reply: 'Too big. I’ve cut it to $12 and I’ll size the next ones the same.', placed: null }
      }
      if (a === 'less-leverage') {
        if (p.leverage <= 2) throw new Error('It’s already at 2×, the lowest I trade at.')
        setExFix(x => ({ ...x, leverage: 2, was: { marginUsd: p.marginUsd, leverage: p.leverage } }))
        const r = rule('leverage', '2× at most.')
        add(r)
        return { proposal: p, rule: r, reply: 'Too much leverage. I’ve taken it to 2× and I’ll keep the next ones there.', placed: null }
      }
      if (a === 'wait-trend') {
        setAnswered('skip')
        const r = rule('trend', 'Only with the 1-hour trend.')
        add(r)
        return { proposal: null, rule: r, reply: 'I’ll wait for the trend. I let this one go, and from now on I only trade with the 1-hour trend.', placed: null }
      }
      setAnswered(a)
      return { proposal: null, rule: null, reply: a === 'place' ? `Placed on Pacifica: $${p.marginUsd} at ${p.leverage}×, with the stop in the order.` : 'Skipped. I won’t ask about SOL again for an hour.', placed: a === 'place' ? { orderId: 7 } : null }
    },
    [demo, ansAsync],
  )
  const liveRules = coach.data?.rules
  const rules: CoachRule[] = useMemo(() => {
    if (!demo) return [...(liveRules ?? [])].sort((x, y) => Number(y.source === 'correction') - Number(x.source === 'correction') || y.at - x.at)
    if (demo === 'grad') return []
    const mine = (EX_LEARNED.strategy?.lines ?? []).filter(l => !exRules.some(r => r.key === l.key)).map(l => ({ key: l.key, text: l.text, why: l.why ?? '', source: 'trades' as const, at: 0, active: true, impact: l.impact, locked: l.key === 'stop' }))
    return [...exRules, ...mine].map(r => ({ ...r, active: !exOff.includes(r.key) }))
  }, [demo, liveRules, exRules, exOff])
  const setRuleAsync = setRuleM.mutateAsync
  const setRule = useCallback(
    (key: string, active: boolean) => {
      if (demo) return setExOff(x => (active ? x.filter(k => k !== key) : [...x, key]))
      setRuleAsync({ key, active }).catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
    },
    [demo, setRuleAsync],
  )
  const holding = (mode === 'ask' && answered === 'place') || mode === 'auto'
  const agentPos = useMemo(() => {
    if (!b || !holding) return null
    const entry = demo === 'auto' ? b.p * 0.9958 : b.p * 1.0002
    const stop = Math.min(sup * 0.994, entry * 0.985)
    return { side: 'long' as const, entry, stop, target: entry + 2 * (entry - stop), margin: 20, lev: 3, openedAt: demo === 'auto' ? b.t - 2520 : b.t }
  }, [b, holding, demo, sup])
  const upnl = agentPos && sol != null ? (60 / agentPos.entry) * (sol - agentPos.entry) - 0.05 : 0
  // ---- the three readouts: you have, at risk now, today ------------------------------------------------
  const account = onReal ? 'real' : 'practice'
  const open = v.positions(account)
  const prices = v.prices
  const live = useMemo(() => {
    let risk = 0
    let un = 0
    for (const p of open) {
      const size = p.margin * p.lev
      risk += p.stop != null ? Math.min(p.margin, (size * Math.abs(p.entry - p.stop)) / p.entry) : p.margin
      const mark = p.real?.mark ?? prices?.[p.marketId]?.price ?? null
      if (p.real?.upnl != null) un += p.real.upnl
      else if (mark != null) un += (size / p.entry) * (p.side === 'long' ? mark - p.entry : p.entry - mark)
    }
    return { risk, un }
  }, [open, prices])
  const closedToday = useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    const from = d.getTime() / 1000
    const all = [...(v.me?.you.closed ?? []), ...(v.me?.agent.closed ?? [])]
    return all.filter(p => (p.closed_at ?? 0) >= from).reduce((a, p) => a + (p.pnl ?? 0), 0)
  }, [v.me])
  const exRisk = agentPos ? (60 * (agentPos.entry - agentPos.stop)) / agentPos.entry : 0
  const today = exReal ? (demo === 'back' ? 1.18 : demo === 'night' ? 1.52 : upnl) : onReal ? v.real.today.pnl : closedToday + live.un
  const balance = exReal ? 25 + (demo === 'back' ? 1.18 : demo === 'night' ? 1.52 : 0) : onReal ? (v.real.account?.equity ?? 0) : v.practice.equity
  const atRisk = exReal ? exRisk : live.risk

  const steps: Step[] = useMemo(() => {
    if (!b || !realMoney) return []
    const t = b.t
    const lvl = hasSup ? `${px(sup)}, a level it has held` : `${px(sup)}, where your strategy buys`
    if (mode === 'idle') return []
    if (mode === 'ask')
      return answered === 'place'
        ? [
            { at: t, job: 'manage', text: `Holding. My stop is at ${px(sup * 0.994)}, just under the level.` },
            { at: t, job: 'place', text: `You said yes. Placed on Pacifica: $${exFix.marginUsd} at ${exFix.leverage}×, with the stop in the order.` },
            { at: t - 40, job: 'propose', text: `Long SOL near ${px(sup)}. It matches your strategy.` },
            { at: t - 60, job: 'read', text: `SOL came back to ${lvl}.` },
          ]
        : [
            ...(answered === 'skip' ? [{ at: t, job: 'propose' as JobKey, text: 'You said skip. I’ll remember this one.', skipped: true }] : []),
            { at: t - 40, job: 'propose', text: `Long SOL near ${px(sup)}. It matches your strategy. Waiting for your answer.` },
            { at: t - 60, job: 'read', text: `SOL came back to ${lvl}.` },
          ]
    if (mode === 'auto')
      return [
        { at: t - 600, job: 'manage', text: `Holding. Stop ${px(agentPos?.stop ?? 0)}, take profit ${px(agentPos?.target ?? 0)}.` },
        { at: t - 2520, job: 'place', text: 'Placed on Pacifica: $20 at 3×, with the stop in the order. Inside your limits.' },
        { at: t - 2540, job: 'propose', text: `Long SOL near ${px(sup)}. It fits your strategy.` },
        { at: t - 2600, job: 'read', text: `SOL came back to ${lvl}.` },
        { at: t - 9000, job: 'propose', text: 'Skipped a long 6 minutes after a loss. That habit is yours, not mine.', skipped: true },
      ]
    return [
      { at: t - 1500, job: 'debrief', text: 'Two trades, both at a level you’d have picked. One skipped: too soon after a loss.' },
      { at: t - 3900, job: 'close', text: 'Take profit filled on the second SOL long.', money: 1.34 },
      { at: t - 9200, job: 'manage', text: 'Moved nothing. The stop stayed where I set it.' },
      { at: t - 12600, job: 'place', text: 'Placed a SOL long: $20 at 3×, stop in the order.' },
      { at: t - 16800, job: 'propose', text: 'Skipped a long 6 minutes after a loss. That habit is yours, not mine.', skipped: true },
      { at: t - 17200, job: 'close', text: 'Stop filled on the first SOL long.', money: -0.52 },
      { at: t - 24100, job: 'place', text: 'Placed a SOL long: $20 at 3×, stop in the order.' },
      { at: t - 24200, job: 'read', text: `SOL came back to ${lvl}.` },
      ...(demo === 'night' ? [{ at: t - 30000, job: 'close' as JobKey, text: 'Take profit filled on the morning SOL long.', money: 0.7 }] : []),
    ]
  }, [b, realMoney, demo, mode, answered, sup, hasSup, agentPos?.stop, agentPos?.target, exFix.marginUsd, exFix.leverage])

  const [night, setNightRaw] = useState(demo === 'night')
  useEffect(() => {
    setNightRaw(document.documentElement.dataset.night === '1')
  }, [])
  const setNight = useCallback((n: boolean) => {
    setNightRaw(n)
    if (n) document.documentElement.dataset.night = '1'
    else delete document.documentElement.dataset.night
    try {
      localStorage.setItem('nv-night', n ? '1' : '0')
    } catch {}
  }, [])
  const [grad, setGrad] = useState(demo === 'grad')
  const [back, setBack] = useState(demo === 'back')
  const [sheet, setSheet] = useState<Hx['sheet']>(null)
  useEffect(() => {
    if (v.graduating) setGrad(true)
  }, [v.graduating])
  const endGrad = useCallback(() => {
    setGrad(false)
    v.endGraduation()
  }, [v])

  const h: Hx = {
    v,
    demo,
    example: demo != null,
    view,
    go,
    seat,
    locked,
    setSeat,
    jobs,
    agentJobs,
    crossed,
    learned,
    clean,
    needed,
    graduated,
    trial,
    startTrial,
    record,
    money: realMoney || onReal ? 'real' : 'practice',
    balance,
    today,
    atRisk,
    proposals,
    proposal,
    respond,
    answer: setAnswered,
    rules,
    setRule,
    agentPos,
    steps,
    read,
    readText,
    night,
    setNight,
    grad,
    endGrad,
    back,
    endBack: useCallback(() => setBack(false), []),
    sheet,
    setSheet,
  }
  return <Ctx.Provider value={h}>{children}</Ctx.Provider>
}
