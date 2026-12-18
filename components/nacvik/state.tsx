'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { Learned } from '@/lib/agent/learn'
import type { RealProposal } from '@/lib/client/real'
import { readinessOf, type Readiness } from '@/lib/agent/readiness'
import type { PastRun } from '@/lib/agent/backtest'
import { useAnswer, useCoach, useMakeRule, useProposals, useSetRule, useWaited, type Answer, type AnswerResult, type CoachRule, type Proposal } from '@/lib/client/agent'
import { tell } from '@/components/venue/bits'
import { px } from '@/lib/client/format'
import { useCandles } from '@/components/venue/Chart'
import { agentRead, readLine, type AgentRead } from '@/components/venue/lib'
import { useVenue } from '@/components/venue/store'
import { readyOf, type Ready } from '@/lib/agent/ready'
import { callRule } from '@/lib/course/rules'
import { lossAtStop } from '@/lib/live/limits'
import { pairRecord, type PairRecord } from '@/lib/agent/pairrecord'

/**
 * You and your agent, as one model every screen reads. It learns from what you do and practises with practice
 * money (Learning), says when it's ready on its own evidence (Ready, lib/agent/readiness.ts), and trades your
 * balance once you unlock it (Trading). Trading is eight jobs, each in your hands (the ink dot) or its (the
 * magenta ring). Live sessions read your Pacifica account; `?demo=` shows states a fresh account can't reach yet,
 * with EXAMPLE numbers: `learning` (or `today`), `ready`, `trading` (or `auto`), `ask`, `read`.
 */

export type Seat = 'you' | 'together' | 'agent'
export type JobKey = 'read' | 'notice' | 'learn' | 'propose' | 'place' | 'manage' | 'close' | 'debrief'
export type Who = 'you' | 'agent'
const DESK_DEMOS: string[] = ['today', 'ready', 'auto', 'ask', 'back', 'night', 'idle']

export type View = 'today' | 'desk' | 'agent' | 'pass' | 'markets' | 'replays' | 'agents'
export type Demo = 'beside' | 'ask' | 'auto' | 'back' | 'night' | 'closed' | 'read' | 'idle' | 'today' | 'ready'
const DEMOS: Demo[] = ['beside', 'ask', 'auto', 'back', 'night', 'closed', 'read', 'today', 'ready']
/** The three states' own names for the examples: Learning is `today`, Trading is `auto`. */
const DEMO_ALIAS: Record<string, Demo> = { learning: 'today', trading: 'auto' }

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

/**
 * Where it is, inside the model: 0 learning before it has your strategy, 1 learning and practising it, 2 trading
 * and asking you before each trade, 3 trading on its own. Screens show the three states (lib/agent/ready.ts).
 */
export type StepN = 0 | 1 | 2 | 3
export { STATES, type AgentState, type Ready } from '@/lib/agent/ready'
/** Who does what right now, as two short sentences, each with its own mark: the ink dot or the magenta ring. */
export type Relation = { first: { who: Who; text: string }; second: { who: Who; text: string }; next: string }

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
      { key: 'level', text: 'Buy SOL at a level it has held.', why: '6 trades like this made $11.40.', impact: 11.4, from: 'from your SOL trades' },
      { key: 'wait', text: 'After a loss, wait an hour.', why: '4 trades straight after a loss lost $9.60.', impact: -9.6, from: 'from your SOL trades' },
      { key: 'trend', text: 'Trade with the 1-hour trend.', why: '4 trades against it lost $6.12.', impact: -6.12, from: 'from your SOL trades' },
      { key: 'stop', text: 'A stop loss on every trade, about 2% away.', why: 'You set one 14 times out of 14.', from: 'from all your trades' },
      { key: 'leverage', text: '3× on real money. Never 20×.', why: 'Two 20× trades were liquidated: $2.50.', impact: -2.5, from: 'from your SOL trades' },
    ],
  },
  needed: 0,
}
/** The EXAMPLE agent's practice trades, newest first: ten closed, six won, +$4.06 after fees. Learning has the oldest seven. */
const EX_PRACTICE = [0.76, -0.48, 1.2, -0.7, 1.2, 0.92, -0.8, 1.1, 1.2, -0.34]
/** The example's last n practice trades, newest first: what each made after fees. */
export const exPractice = (n: number): number[] => EX_PRACTICE.slice(EX_PRACTICE.length - n).reverse()
/** The pair of the example's practice trade i (newest first): its own SOL, or ETH, one of the busiest pairs. */
export const exPairOf = (i: number) => (i % 2 ? 'ETH' : 'SOL')
/** The example's practice by pair, from the same ten trades. */
export const exPairs = (n: number): PairRecord[] => {
  const by = new Map<string, number[]>()
  exPractice(n).forEach((pnl, i) => by.set(exPairOf(i), [...(by.get(exPairOf(i)) ?? []), pnl]))
  return [...by].map(([symbol, list]) => pairRecord(symbol, list.map(pnl => ({ pnl, closedAt: 0 })), Infinity))
}
/** The EXAMPLE agent's rules on past prices: nine trades at $25 and 3×, four won, each stop −$1.59 and take profit +$2.91. */
export const EX_PAST: PastRun = { days: 30, trades: 9, wins: 4, pnl: 3.69, worstDay: -1.59, markets: ['SOL'], from: 0, to: 0, list: [], open: 0, marginUsd: 25, leverage: 3, curve: [0, -1.59, 1.32, -0.27, 2.64, 1.05, -0.54, 2.37, 0.78, 3.69] }
/**
 * The EXAMPLE agent's 31 practice trades before those ten, newest first. Ready means its practice beat luck
 * (lib/agent/readiness.ts), which takes a long record: these 41 trades, 23 won, +$14.19 after fees, take luck to 1 in 22.
 * Each risked $0.50 (its stop at entry, fees in).
 */
const EX_EARLIER = [0.94, -0.5, 1.06, 0.88, -0.47, -0.52, 1.12, -0.49, 0.97, 1.04, -0.46, 0.9, -0.51, 1.08, -0.48, 0.86, 1.15, -0.53, -0.5, 1.02, 0.94, -0.5, 1.06, 0.88, -0.47, -0.52, 1.12, -0.49, 0.97, 1.04, -0.46]
const exTrade = (pnl: number) => ({ pnl, reason: pnl > 0 ? 'target' : 'stop', risk: 0.5 })
/** The example's whole practice record, after fees: what its ready line quotes. */
export const EX_PRACTICE_PNL = Math.round([...EX_PRACTICE, ...EX_EARLIER].reduce((a, b) => a + b, 0) * 100) / 100
/**
 * An example agent's readiness: before ten practice trades it's learning on the first n of them; from ten, its whole
 * record (the ten shown and the 31 before them), and ready. Labelled as an example wherever it shows.
 */
export const exReadiness = (n: number, yours = 14, marks = 9, open = 0): Readiness =>
  readinessOf({ strategy: true, yours, need: 0, marks, practice: (n >= 10 ? [...EX_PRACTICE, ...EX_EARLIER] : exPractice(n)).map(exTrade), open, past: EX_PAST })
const exCurve = (pnls: number[]) => {
  let x = 0
  return [0, ...[...pnls].reverse().map(p => (x = Math.round((x + p) * 100) / 100))]
}
const exRecord = (n: number): Record2 => {
  const its = EX_PRACTICE.slice(EX_PRACTICE.length - n)
  return {
    you: { pnl: -6.82, trades: 14, curve: [0, 1.9, 0.7, -1.7, -4.1, -2.2, -0.3, -2.8, -5.2, -3.3, -1.4, -3.9, -5.1, -4.2, -6.82] },
    agent: { pnl: Math.round(its.reduce((a, b) => a + b, 0) * 100) / 100, trades: its.length, curve: exCurve(its) },
  }
}

type Hx = {
  v: ReturnType<typeof useVenue>
  demo: Demo | null
  example: boolean
  view: View
  /**
   * What home shows: Today for your own account (and the `today` example), the live chart with lesson one for
   * everyone else, and nothing until the session has answered, so it never flashes the wrong one.
   */
  /** What / shows: Today for your account, the landing for a visitor, the trade screen in an example. */
  home: 'today' | 'trade' | 'landing' | 'wait'
  /** The trade screen is on screen: Trade, or home for a visitor. */
  onTrade: boolean
  /** Go to a view; `hash` lands on a part of it (`#call`: the call to judge on the agent page). */
  go: (v: View, hash?: string) => void
  seat: Seat
  /** Null when the next step can be taken now; otherwise the plain reason it can't yet. */
  locked: string | null
  /** The same, for any step: why your agent can't ask first, or trade on its own, yet. */
  lockedFor: (s: Seat) => string | null
  setSeat: (s: Seat) => void
  /** Whether it's ready to trade your balance, line by line (lib/agent/readiness.ts). */
  readiness: Readiness | null
  jobs: Record<JobKey, Who>
  agentJobs: number
  /** The state that just changed, for a few seconds: ready, unlocked, or taken back. */
  crossed: { key: JobKey; to: Who; id: number; state: Ready['state'] } | null
  learned: Learned | null
  /** Your real trades beside its calls. */
  record: Record2 | null
  balance: number
  today: number
  /** What every open trade on this account loses if its stop fills (its margin, when it has none). */
  atRisk: number
  /** What your agent asks right now, with real money. EXAMPLE under ?demo=ask. */
  proposals: Proposal[]
  proposal: Proposal | null
  /** Place it, skip it or correct it. Resolves with the agent's reply in its own voice. */
  respond: (p: Proposal, a: Answer) => Promise<AnswerResult>
  answer: (a: 'place' | 'skip') => void
  /** The playbook's rules: the ones you made first, then the strategy's own. */
  rules: CoachRule[]
  setRule: (key: string, active: boolean) => void
  /** Times you waited at the ticket because of each rule, since it was made. */
  waits: Record<string, number>
  /**
   * Writes the lesson of a closed trade into the playbook, "from trade N". In the example account the rule
   * (`local`) is kept on screen only. Resolves with the rule, or null when it didn't go through.
   */
  makeRule: (tradeId: number, local: CoachRule, pick?: { key: string; value?: number | null }) => Promise<CoachRule | null>
  /** You waited at the ticket because of a rule: it counts as keeping it. */
  waited: (key: string, context?: unknown) => void
  /** The agent's own real trade, in the demos where it has one. */
  agentPos: { side: 'long' | 'short'; entry: number; stop: number; target: number; margin: number; lev: number; openedAt: number } | null
  steps: Step[]
  read: AgentRead | null
  readText: string
  night: boolean
  setNight: (n: boolean) => void
  back: boolean
  endBack: () => void
  sheet: null | 'markets' | 'account'
  setSheet: (s: null | 'markets' | 'account') => void
  /** Where it is inside the model: 0 learning (no strategy yet), 1 learning and practising, 2 trading and asking first, 3 trading. */
  step: StepN
  relation: Relation
  /** Its state (Learning, Ready, Trading), its checks and what's next. */
  ready: Ready
  /** A trade to play back (Replays, or the one that just closed). */
  replay: ReplayRef | null
  setReplay: (r: ReplayRef | null) => void
}
/**
 * Which trade the replay plays: a closed trade by id (yours, its real ones, or one of its calls), or a lesson on a
 * real past chart. A lesson marked call is shown as one of its calls, in an example.
 */
export type ReplayRef = { kind: 'trade'; id: number; fresh?: boolean } | { kind: 'lesson'; key: string; call?: boolean }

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
  const demoRaw = q.get('demo') ?? ''
  const demoQ = DEMO_ALIAS[demoRaw] ?? demoRaw
  const demo = (DEMOS as string[]).includes(demoQ) ? (demoQ as Demo) : null
  const path = usePathname() ?? '/'
  const router = useRouter()
  const view: View = path.startsWith('/agents') ? 'agents' : path.startsWith('/agent') ? 'agent' : path.startsWith('/account') ? 'pass' : path.startsWith('/markets') ? 'markets' : path.startsWith('/learn') || path.startsWith('/replays') || path.startsWith('/playbook') ? 'replays' : path.startsWith('/trade') ? 'desk' : 'today'
  // A demo of the desk (today, ready, auto, ask, back, night, idle) opens on the Desk; the trade demos on Trade.
  const home: Hx['home'] = demo ? (DESK_DEMOS.includes(demo) ? 'today' : 'trade') : !v.known ? 'wait' : v.signedIn && !v.guest ? 'today' : 'landing'
  const onTrade = view === 'desk' || (view === 'today' && home === 'trade')
  const marketId = v.marketId
  const go = useCallback(
    (n: View, hash?: string) => {
      const href = n === 'agent' ? '/agent' : n === 'agents' ? '/agents' : n === 'pass' ? '/account' : n === 'markets' ? '/markets' : n === 'replays' ? '/learn' : n === 'desk' ? '/trade' : '/'
      const p = new URLSearchParams()
      if (demo) p.set('demo', demo)
      if (n === 'desk' && marketId !== 'pac-SOL') p.set('m', marketId)
      const qs = p.toString()
      router.push((qs ? `${href}?${qs}` : href) + (hash ?? ''))
    },
    [router, demo, marketId],
  )

  const h1 = useCandles(v.marketId, '1h')
  const read = useMemo(() => agentRead(h1.data, v.price), [h1.data, v.price == null, v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const readText = v.market ? readLine(v.market.symbol, read, px) : ''

  // ---- who is trading ------------------------------------------------------------------------------
  const [demoSeat, setDemoSeat] = useState<Seat>(demo === 'ask' ? 'together' : demo === 'auto' || demo === 'back' || demo === 'night' ? 'agent' : 'you')
  const seatOf = (m: 'off' | 'ask' | 'auto'): Seat => (m === 'auto' ? 'agent' : m === 'ask' ? 'together' : 'you')
  const liveSeat: Seat = v.approved ? seatOf(v.real.agentMode) : 'you'
  const seat = demo ? demoSeat : liveSeat
  const realLearned = v.me?.agent.learned ?? null
  const learned = demo ? EX_LEARNED : realLearned
  // The example's own answer to its ask, kept here so the ask example can be walked through.
  const [answered, setAnswered] = useState<null | 'place' | 'skip'>(null)
  // The read example ends where a trader who just connected stands: strategy written, no practice yet. Learning is
  // seven practice trades in; every other example is ready.
  const readiness: Readiness | null = demo === 'read' ? exReadiness(0) : demo === 'today' || demo === 'idle' ? exReadiness(7) : demo ? exReadiness(10) : (v.me?.readiness ?? null)

  // Unlocking waits for your agent to say it's ready (lib/agent/readiness.ts). Then your money has to be ready for
  // it: USDC in the account, trading approved, and the day not stopped. Once unlocked, asking first or not is yours.
  const lockedFor = useCallback(
    (s: Seat): string | null => {
      if (s === 'you') return null
      if (demo) return readiness?.ready ? null : (readiness?.next ?? 'Your agent isn’t ready yet.')
      // A dev preview stands in for a connected wallet, with example money.
      if ((!v.signedIn || v.guest) && !v.preview) return 'Connect your Solana wallet first.'
      if (liveSeat === 'you' && !readiness?.ready) return readiness?.next ?? 'Your agent isn’t ready yet.'
      if (!v.funded) return 'Add USDC to your account first.'
      if (!v.approved) return 'Approve trading first.'
      if (v.real.today.stopped) return 'Today’s loss limit is reached. Your agent waits for tomorrow.'
      return null
    },
    [demo, v.signedIn, v.guest, v.preview, readiness, liveSeat, v.funded, v.approved, v.real.today.stopped],
  )
  const nextSeat: Seat | null = seat === 'you' ? 'together' : seat === 'together' ? 'agent' : null
  const locked = nextSeat ? lockedFor(nextSeat) : null
  const setRealMode = v.money.setAgentMode
  const setSeat = useCallback(
    (s: Seat) => {
      if (demo) return setDemoSeat(s)
      const m = s === 'agent' ? 'auto' : s === 'together' ? 'ask' : 'off'
      setRealMode(m).catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
    },
    [demo, setRealMode],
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

  // ---- the step it is on, and who does what, in words ------------------------------------------------
  const step: StepN = seat === 'agent' ? 3 : seat === 'together' ? 2 : learned?.strategy ? 1 : 0
  const strangerNow = !demo && !v.preview && (!v.signedIn || v.guest)
  const ready: Ready = useMemo(() => readyOf({ readiness, mode: seat === 'agent' ? 'auto' : seat === 'together' ? 'ask' : 'off', stranger: strangerNow }), [readiness, seat, strangerNow])
  const relation: Relation = useMemo(() => {
    if (ready.state === 'trading')
      return ready.asks
        ? { first: { who: 'agent', text: 'Your agent asks.' }, second: { who: 'you', text: 'You say yes.' }, next: 'Inside your limits. One tap takes it back.' }
        : { first: { who: 'agent', text: 'Your agent trades.' }, second: { who: 'you', text: 'You watch.' }, next: 'Inside your limits. One tap takes it back.' }
    if (ready.state === 'ready') return { first: { who: 'agent', text: 'Your agent is ready.' }, second: { who: 'you', text: 'You decide.' }, next: 'Unlock lets it trade your balance on its own.' }
    return { first: { who: 'you', text: 'You trade.' }, second: { who: 'agent', text: 'Your agent learns and practises.' }, next: ready.next }
  }, [ready])

  const prevState = useRef<Ready['state'] | null>(null)
  const [crossed, setCrossed] = useState<Hx['crossed']>(null)
  useEffect(() => {
    // Nothing "just changed" while the account is still loading.
    if (v.loading) return
    const was = prevState.current
    const now = ready.state
    prevState.current = now
    if (was == null || was === now) return
    const id = Date.now()
    const up = (was === 'learning' && now !== 'learning') || (was === 'ready' && now === 'trading')
    setCrossed({ key: now === 'trading' ? 'place' : now === 'ready' ? 'learn' : 'place', to: up ? 'agent' : 'you', id, state: now })
    const t = setTimeout(() => setCrossed(c => (c?.id === id ? null : c)), 3600)
    return () => clearTimeout(t)
  }, [ready.state, v.loading])

  // ---- the record beside you: your real trades, and its calls ---------------------------------------
  const record: Record2 | null = useMemo(() => {
    if (demo) return exRecord(demo === 'read' ? 0 : demo === 'today' || demo === 'idle' ? 7 : 10)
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
  const exReal = mode != null && mode !== 'beside'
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
    // The worst case a real proposal shows: the move to the stop, the slippage allowed, fees both ways.
    const worstUsd = lossAtStop(size, (b.p - exRaw.stop) / b.p)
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
  const makeRuleM = useMakeRule()
  const waitedM = useWaited()
  const liveRules = coach.data?.rules
  const rules: CoachRule[] = useMemo(() => {
    if (!demo) return [...(liveRules ?? [])].sort((x, y) => Number(y.source !== 'trades') - Number(x.source !== 'trades') || y.at - x.at)
    const mine = (EX_LEARNED.strategy?.lines ?? []).filter(l => !exRules.some(r => r.key === l.key)).map(l => ({ key: l.key, text: l.text, why: l.why ?? '', source: 'trades' as const, at: 0, active: true, impact: l.impact, locked: l.key === 'stop', from: l.from }))
    return [...exRules, ...mine].map(r => ({ ...r, active: !exOff.includes(r.key) }))
  }, [demo, liveRules, exRules, exOff])
  // The EXAMPLE proposal names the example playbook's rule it keeps, the way a real one names yours.
  const exRule = useMemo(() => {
    if (!exProposal || !b) return null
    const size = exProposal.marginUsd * exProposal.leverage
    return callRule(rules, {
      id: 0,
      side: 'long',
      leverage: exProposal.leverage,
      margin: exProposal.marginUsd,
      size,
      entry: b.p,
      stop: exProposal.stop,
      target: exProposal.target,
      pnl: null,
      fees: size * 0.0008,
      opened_at: exProposal.at,
      closed_at: null,
      context: { atLevel: hasSup ? true : null },
    })
  }, [exProposal, b, rules, hasSup])
  const liveProposals = liveP.data?.proposals
  const proposals: Proposal[] = useMemo(() => (demo ? (exProposal ? [{ ...exProposal, rule: exRule }] : []) : (liveProposals ?? []).filter(p => p.account === 'real')), [demo, exProposal, exRule, liveProposals])
  const proposal = proposals[0] ?? null
  const ansAsync = ans.mutateAsync
  const respond = useCallback(
    async (p: Proposal, a: Answer): Promise<AnswerResult> => {
      if (!demo) return ansAsync({ id: p.id, account: p.account, answer: a })
      await new Promise(r => setTimeout(r, 450))
      const rule = (key: string, text: string): CoachRule => ({ key, text, why: 'From your correction, today.', source: 'correction', at: nowS(), active: true })
      const add = (r: CoachRule) => setExRules(x => [r, ...x.filter(y => y.key !== r.key)])
      if (a === 'smaller') {
        if (p.marginUsd <= 12) throw new Error('That’s already the smallest SOL trade.')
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
      return { proposal: null, rule: null, reply: a === 'place' ? `Placed: $${p.marginUsd} at ${p.leverage}×, with the stop in the order.` : 'Skipped. I won’t ask about SOL again for an hour.', placed: a === 'place' ? { orderId: 7 } : null }
    },
    [demo, ansAsync],
  )
  const setRuleAsync = setRuleM.mutateAsync
  const setRule = useCallback(
    (key: string, active: boolean) => {
      if (demo) return setExOff(x => (active ? x.filter(k => k !== key) : [...x, key]))
      setRuleAsync({ key, active }).catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
    },
    [demo, setRuleAsync],
  )
  const makeRuleAsync = makeRuleM.mutateAsync
  const makeRule = useCallback(
    async (tradeId: number, local: CoachRule, pick?: { key: string; value?: number | null }): Promise<CoachRule | null> => {
      if (demo) {
        setExRules(x => [local, ...x.filter(y => y.key !== local.key)])
        return local
      }
      try {
        return (await makeRuleAsync({ tradeId, ...pick })).rule
      } catch (e) {
        tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error')
        return null
      }
    },
    [demo, makeRuleAsync],
  )
  const waitedAsync = waitedM.mutateAsync
  const [exWaits, setExWaits] = useState<Record<string, number>>({})
  const waited = useCallback(
    (key: string, context?: unknown) => {
      if (demo) return setExWaits(x => ({ ...x, [key]: (x[key] ?? 0) + 1 }))
      waitedAsync({ key, context }).catch(() => {})
    },
    [demo, waitedAsync],
  )
  const liveWaits = coach.data?.waits
  const waits = useMemo(() => (demo ? exWaits : (liveWaits ?? {})), [demo, exWaits, liveWaits])
  const holding = (mode === 'ask' && answered === 'place') || mode === 'auto'
  const agentPos = useMemo(() => {
    if (!b || !holding) return null
    if (demo === 'auto') {
      const entry = b.p * 0.9958
      const stop = Math.min(sup * 0.994, entry * 0.985)
      return { side: 'long' as const, entry, stop, target: entry + 2 * (entry - stop), margin: 20, lev: 3, openedAt: b.t - 2520 }
    }
    // The trade it asked about, as you answered it: its stop and target, at the size after your corrections.
    const stop = sup * 0.994
    return { side: 'long' as const, entry: b.p * 1.0002, stop, target: b.p + 2 * (b.p - stop), margin: exFix.marginUsd, lev: exFix.leverage, openedAt: b.t }
  }, [b, holding, demo, sup, exFix.marginUsd, exFix.leverage])
  const exSize = agentPos ? agentPos.margin * agentPos.lev : 0
  const upnl = agentPos && sol != null ? (exSize / agentPos.entry) * (sol - agentPos.entry) - exSize * 0.0008 : 0
  // ---- the three readouts: you have, at risk now, today ------------------------------------------------
  const open = v.positions()
  const risk = useMemo(() => open.reduce((s, p) => s + (p.stop != null ? Math.min(p.margin, (p.margin * p.lev * Math.abs(p.entry - p.stop)) / p.entry) : p.margin), 0), [open])
  const exRisk = agentPos ? (exSize * (agentPos.entry - agentPos.stop)) / agentPos.entry : 0
  const today = exReal ? (demo === 'back' ? 1.18 : demo === 'night' ? 1.52 : upnl) : v.real.today.pnl
  const balance = exReal ? 25 + (demo === 'back' ? 1.18 : demo === 'night' ? 1.52 : 0) : (v.real.account?.equity ?? 0)
  const atRisk = exReal ? exRisk : risk

  const steps: Step[] = useMemo(() => {
    if (!b || !realMoney) return []
    const t = b.t
    const lvl = hasSup ? `${px(sup)}, a level it has held` : `${px(sup)}, where your strategy buys`
    if (mode === 'idle') return []
    if (mode === 'ask')
      return answered === 'place'
        ? [
            { at: t, job: 'manage', text: `Holding. My stop is at ${px(sup * 0.994)}, just under the level.` },
            { at: t, job: 'place', text: `You said yes. Placed: $${exFix.marginUsd} at ${exFix.leverage}×, with the stop in the order.` },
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
        { at: t - 2520, job: 'place', text: 'Placed: $20 at 3×, with the stop in the order. Inside your limits.' },
        { at: t - 2540, job: 'propose', text: `Long SOL near ${px(sup)}. It fits your strategy.` },
        { at: t - 2600, job: 'read', text: `SOL came back to ${lvl}.` },
        { at: t - 9000, job: 'propose', text: 'Skipped a long 6 minutes after a loss. That habit is yours, not mine.', skipped: true },
        // The day before you left: what it had already done, so coming back reads as one record.
        { at: t - 88000, job: 'close', text: 'Take profit filled on the SOL long.', money: 0.92 },
        { at: t - 96500, job: 'place', text: 'Placed a SOL long: $20 at 3×, stop in the order.' },
        { at: t - 96600, job: 'read', text: `SOL came back to ${lvl}.` },
        { at: t - 104000, job: 'propose', text: 'Skipped a long after SOL ran 2.4% in an hour. Your record says chasing loses.', skipped: true },
        { at: t - 118000, job: 'close', text: 'Stop filled on a SOL long.', money: -0.48 },
        { at: t - 125000, job: 'place', text: 'Placed a SOL long: $20 at 3×, stop in the order.' },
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
  const [back, setBack] = useState(demo === 'back')
  const [sheetNow, setSheetNow] = useState<Hx['sheet']>(null)
  const [replay, setReplay] = useState<ReplayRef | null>(null)
  const setSheet = useCallback((s: Hx['sheet']) => setSheetNow(s), [])
  const sheet = sheetNow

  const h: Hx = {
    v,
    demo,
    example: demo != null,
    view,
    home,
    onTrade,
    go,
    seat,
    locked,
    lockedFor,
    setSeat,
    readiness,
    jobs,
    agentJobs,
    crossed,
    learned,
    record,
    balance,
    today,
    atRisk,
    proposals,
    proposal,
    respond,
    answer: setAnswered,
    rules,
    setRule,
    waits,
    makeRule,
    waited,
    agentPos,
    steps,
    read,
    readText,
    night,
    setNight,
    back,
    endBack: useCallback(() => setBack(false), []),
    sheet,
    setSheet,
    step,
    relation,
    ready,
    replay,
    setReplay,
  }
  return <Ctx.Provider value={h}>{children}</Ctx.Provider>
}
