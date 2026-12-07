'use client'

import { motion } from 'framer-motion'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import type { Market } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { readFillsNow, useMarket, useMarkets, useMe, usePrices, useSession, type Me, type Prices } from '@/lib/client/hooks'
import * as realApi from '@/lib/client/real'
import { MY_DEFAULTS, REAL_LIMITS, feeRate, sizeOut, useReal, type MyLimits, type RealPosition, type RealView } from '@/lib/client/real'
import { useSignIn } from '@/components/wallet/Wallet'
import { habitsOf, isDeclared, notedCount, type Habit, type Tab } from './lib'
import { EXAMPLE_TX, EXAMPLE_WALLET_USDC, exampleReal, readPreview, type Preview } from './preview'

/**
 * The venue: one context so the desk, the markets, your agent and the handover read the same account, the
 * same market and the same agent. Money is real: your Pacifica account from useReal (or, in development
 * only, a labelled EXAMPLE preview). What your agent learned comes from /api/me. It also carries the agent's
 * small notes (a ring leaves the word you changed, flies to the agent's ring and lands) and the debrief that
 * opens whenever one of your trades closes.
 */

export type Pos = {
  key: string
  by: 'you' | 'agent'
  marketId: string
  symbol: string
  icon: string | null
  side: Side
  lev: number
  margin: number
  entry: number
  liq: number | null
  stop: number | null
  target: number | null
  openedAt: number | null
  /** Pacifica's own numbers. */
  real: RealPosition
}
/** One of your trades that just closed: what the desk debriefs until you write the next one. */
export type Closed = {
  symbol: string
  marketId: string
  side: Side
  margin: number
  lev: number
  entry: number
  /** When it left the account (Unix seconds). */
  at: number
  /** The last result Pacifica showed while it was open, until the fill is read. */
  pnl: number
  /** You pressed Close; otherwise its stop or take profit filled on Pacifica. */
  how: 'you' | 'order'
  /** The last price seen while it was open: the exit, until the fill says. */
  exit: number | null
  /** When it opened (Unix seconds), when known. */
  openedAt: number | null
  stop: number | null
  target: number | null
}
export type Noticed = { id: number; text: string }
export type SheetName = null | 'onboard' | 'deposit' | 'withdraw' | 'approve' | 'key' | 'limits' | 'market' | 'everything'
export type Back = { since: number }
type Flight = { id: number; x: number; y: number; tx: number; ty: number; text: string }

export type Money = {
  /** True when these actions run on EXAMPLE data (a development preview): nothing is signed or sent. */
  example: boolean
  walletUsdc: () => Promise<number | null>
  /** The SOL your wallet holds for Solana's network fee, or null when Solana didn't answer. */
  walletSol: () => Promise<number | null>
  deposit: (amount: number, onStep: (s: 'approve' | 'confirming' | 'done') => void) => Promise<{ tx: string }>
  withdraw: (amount: number) => Promise<void>
  approve: () => Promise<void>
  /** Nacvik's fee: one more signature, for exactly the rate shown (when Nacvik charges one). */
  approveFee: () => Promise<void>
  place: (o: { market: string; side: Side; marginUsd: number; leverage: number; stopPct: number; targetPct: number | null; log?: unknown; price: number }) => Promise<{ orderId: number | null; fill: number | null; check?: { pacifica: number; coingecko: number | null } }>
  close: (symbol: string) => Promise<void>
  setAgentMode: (m: 'off' | 'ask' | 'auto') => Promise<void>
  answer: (id: number, a: 'place' | 'skip') => Promise<void>
  takeKeyBack: () => Promise<void>
  /** Your limits: tighter applies now, looser from the next 00:00 UTC. */
  setLimits: (want: Partial<MyLimits>) => Promise<{ now: MyLimits; later: Partial<MyLimits> | null }>
}

type V = {
  tab: Tab
  go: (t: Tab) => void
  marketId: string
  pick: (id: string) => void
  market: Market | undefined
  price: number | null
  change: number | null
  perps: Market[]
  trending: Market[]
  prices: Prices | undefined
  iconOf: (id: string) => string | null
  /** A session: your wallet (or an old guest session, which trades nothing). */
  signedIn: boolean
  /** An old practice session with no wallet. */
  guest: boolean
  wallet: string | null
  loading: boolean
  me: Me | undefined
  real: RealView
  /** Your account has USDC in it. */
  funded: boolean
  /** Trading is approved: Nacvik holds a trading key for your Pacifica account. */
  approved: boolean
  preview: Preview | null
  money: Money
  habits: Habit[]
  noted: number
  /** Every open position on your Pacifica account, yours and your agent's. */
  positions: () => Pos[]
  /** What the agent noticed while you built this trade, newest first. */
  noticed: Noticed[]
  note: (text: string, from?: Element | null) => void
  clearNoticed: () => void
  pulse: number
  anchor: (el: HTMLElement | null) => void
  sheet: SheetName
  open: (s: Exclude<SheetName, null>) => void
  close: () => void
  /** Connect your Solana wallet; the first time, meet your agent while it reads your history. */
  connect: () => void
  /** The trade that just closed, for the debrief; null once you write the next one. */
  closed: Closed | null
  setClosed: (c: Closed | null) => void
  /** Its lesson once the fill is read: your closed trade with your agent's note on it. */
  lessonOf: (c: Closed) => PositionView | null
  back: Back | null
  dismissBack: () => void
  /** Scrolls the ticket into view. */
  toTicket: () => void
}

const Ctx = createContext<V | null>(null)
export const useVenue = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('Venue context missing')
  return v
}

const nowS = () => Math.floor(Date.now() / 1000)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const TAB_OF = (path: string): Tab => (path.startsWith('/markets') ? 'markets' : path.startsWith('/agent') ? 'agent' : path.startsWith('/account') ? 'account' : 'trade')
const HREF: Record<Tab, string> = { trade: '/', markets: '/markets', agent: '/agent', account: '/account' }
const metKey = (w: string) => `nv-met-${w}`

export function VenueProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const qc = useQueryClient()
  const tab = TAB_OF(pathname)

  const session = useSession()
  const me = useMe()
  const lists = useMarkets()
  const [marketId, setMarketId] = useState('pac-SOL')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [sheet, setSheet] = useState<SheetName>(null)
  const [closed, setClosed] = useState<Closed | null>(null)
  const [back, setBack] = useState<Back | null>(null)
  const [booted, setBooted] = useState(false)

  // The market in the address (?m=), and a development preview if one is asked for.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const m = q.get('m')
    if (m) setMarketId(m)
    setPreview(readPreview())
    setBooted(true)
  }, [])

  const market = useMarket(marketId)
  // The last good market lists, kept for this tab: a slow venue never empties the desk.
  const [keptLists, setKeptLists] = useState<{ perps: Market[]; trending: Market[] } | null>(null)
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem('nv-markets')
      if (raw) setKeptLists(JSON.parse(raw))
    } catch {}
  }, [])
  useEffect(() => {
    if (!lists.data?.perps?.length) return
    try {
      window.sessionStorage.setItem('nv-markets', JSON.stringify({ perps: lists.data.perps, trending: lists.data.trending ?? [] }))
    } catch {}
  }, [lists.data])
  const listsNow = lists.data?.perps?.length ? lists.data : (keptLists ?? lists.data)
  const perps = useMemo(() => listsNow?.perps ?? [], [listsNow])
  const trending = useMemo(() => listsNow?.trending ?? [], [listsNow])
  const live = useReal()

  // ---- your account: the live one, or (development only) a labelled EXAMPLE preview -----------------
  const [pv, setPv] = useState<RealView | null>(null)
  const callIds = useMemo(() => (me.data?.agent.open ?? []).map(p => p.market_id), [me.data])
  const realSymbols = useMemo(() => (pv ?? live.data)?.positions.map(p => `pac-${p.symbol}`) ?? [], [pv, live.data])
  const prices = usePrices([marketId, 'pac-SOL', ...callIds, ...realSymbols])
  const solPrice = prices.data?.['pac-SOL']?.price ?? perps.find(p => p.id === 'pac-SOL')?.price ?? null
  useEffect(() => {
    if (!preview || pv || solPrice == null) return
    setPv(exampleReal(preview, solPrice))
  }, [preview, pv, solPrice])

  const wallet = session.data?.wallet ?? null
  const guest = Boolean(session.data?.guest)
  const signedIn = Boolean(wallet)

  // The last balance Pacifica gave: a moment when it doesn't answer never shows $0.00.
  const keptAccount = useRef<RealView['account']>(null)
  const real: RealView = useMemo(() => {
    if (pv) return pv
    if (live.data) {
      if (live.data.account) keptAccount.current = live.data.account
      else if (live.data.stale?.account && keptAccount.current) return { ...live.data, account: keptAccount.current }
      return live.data
    }
    // Until the account answers, say only what the session itself proves.
    return {
      declaredAt: null,
      state: !signedIn ? 'signed-out' : guest ? 'guest' : 'open',
      wallet: guest ? null : wallet,
      account: null,
      key: { bound: false, boundAt: null, agentWallet: null },
      agentMode: 'off',
      limits: REAL_LIMITS,
      size: sizeOut(),
      builder: null,
      mine: { now: MY_DEFAULTS, next: null },
      today: { pnl: 0, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: REAL_LIMITS.dailyLossUsd },
      positions: [],
      orders: [],
      proposals: [],
      activity: [],
    }
  }, [pv, live.data, signedIn, guest, wallet])
  const funded = (real.account?.balance ?? 0) > 0 || (real.account?.equity ?? 0) > 0
  const approved = real.key.bound

  const listed = perps.find(p => p.id === marketId) ?? trending.find(p => p.id === marketId)
  const price = prices.data?.[marketId]?.price ?? market.data?.price ?? listed?.price ?? null
  const change = prices.data?.[marketId]?.change24h ?? market.data?.change24h ?? listed?.change24h ?? null
  const iconOf = useCallback((id: string) => perps.find(p => p.id === id)?.icon ?? trending.find(p => p.id === id)?.icon ?? null, [perps, trending])

  // What your agent has noticed comes from your real trades, as it learned them.
  const lessons = useMemo(() => me.data?.you.closed ?? [], [me.data])
  const habits = useMemo(() => habitsOf(lessons), [lessons])

  const positions = useCallback(
    (): Pos[] =>
      real.positions.map((p, i) => {
        const lev = p.leverage ?? 1
        return {
          key: `real-${p.symbol}-${i}`,
          by: p.who ?? 'you',
          marketId: `pac-${p.symbol}`,
          symbol: p.symbol,
          icon: iconOf(`pac-${p.symbol}`),
          side: p.side,
          lev,
          margin: p.marginUsd ?? (p.amount * p.entry) / Math.max(1, lev),
          entry: p.entry,
          liq: p.liquidation,
          stop: p.stop,
          target: p.target,
          openedAt: p.openedAt,
          real: p,
        }
      }),
    [real.positions, iconOf],
  )

  // ---- the debrief: a trade of yours that leaves the account, by your Close or by its own stop -------
  const closing = useRef(new Set<string>())
  const seen = useRef<Map<string, RealPosition> | null>(null)
  const realReady = Boolean(pv || live.data)
  useEffect(() => {
    if (!realReady) return
    // Positions Pacifica didn't send this time prove nothing: a trade only closes on a read that answered.
    if (!pv && live.data?.stale?.positions) return
    const now = new Map(real.positions.filter(p => (p.who ?? 'you') === 'you').map(p => [p.symbol, p]))
    const was = seen.current
    seen.current = now
    if (!was) return
    // One that came back (a read that missed it) ends the debrief that read opened.
    setClosed(c => (c && c.how === 'order' && now.has(c.symbol) ? null : c))
    for (const [sym, p] of was) {
      if (now.has(sym)) continue
      const lev = p.leverage ?? 1
      // Until the fill is read, the estimate counts the fees both ways, as the fill will.
      const last = prices.data?.[`pac-${sym}`]?.price ?? p.mark ?? null
      const fees = p.amount * (p.entry + (last ?? p.entry)) * feeRate(real)
      // The estimate is the move to the price it closed near, minus the fees both ways: the same numbers the
      // result's rows show, so the sign is right from the first frame. The fill replaces it within seconds.
      const move = last != null ? (p.side === 'long' ? 1 : -1) * (last - p.entry) * p.amount : (p.upnl ?? 0)
      setClosed({ symbol: sym, marketId: `pac-${sym}`, side: p.side, margin: p.marginUsd ?? (p.amount * p.entry) / Math.max(1, lev), lev, entry: p.entry, at: nowS(), pnl: move - fees, how: closing.current.has(sym) ? 'you' : 'order', exit: last, openedAt: p.openedAt != null && p.openedAt > 0 ? p.openedAt : null, stop: p.stop, target: p.target })
      closing.current.delete(sym)
      // The fill goes to your agent now, not at its next round.
      if (!pv) void readFillsNow().then(() => qc.invalidateQueries({ queryKey: ['me'] }))
    }
  }, [real.positions, realReady, pv, qc, live.data?.stale?.positions]) // eslint-disable-line react-hooks/exhaustive-deps
  const lessonOf = useCallback((c: Closed): PositionView | null => lessons.find(p => p.symbol === c.symbol && p.side === c.side && (p.closed_at ?? 0) >= c.at - 300) ?? null, [lessons])

  // ---- getting around ------------------------------------------------------------------------------
  const go = useCallback(
    (t: Tab) => {
      if (t === 'trade' && marketId !== 'pac-SOL') router.push(`/?m=${encodeURIComponent(marketId)}`)
      else router.push(HREF[t])
    },
    [router, marketId],
  )
  const pick = useCallback(
    (id: string) => {
      setMarketId(id)
      setClosed(null)
      const url = id === 'pac-SOL' ? '/' : `/?m=${encodeURIComponent(id)}`
      if (TAB_OF(window.location.pathname) === 'trade') window.history.replaceState(null, '', url)
      else router.push(url)
    },
    [router],
  )

  // ---- connecting: your wallet, then (the first time) your agent, reading your history --------------
  const signIn = useSignIn()
  const wanted = useRef(false)
  const connect = useCallback(() => {
    wanted.current = true
    signIn.open()
  }, [signIn])
  useEffect(() => {
    if (!wallet || guest) return
    let met = true
    try {
      met = localStorage.getItem(metKey(wallet)) === '1'
      localStorage.setItem(metKey(wallet), '1')
    } catch {}
    // A first sign-in on this device meets the agent; so does any sign-in you started here just now.
    if (!met || wanted.current) setSheet('onboard')
    wanted.current = false
  }, [wallet, guest])

  // ---- the agent's notes: a ring leaves what you touched, flies to its ring and lands ---------------
  const rings = useRef(new Set<HTMLElement>())
  const seq = useRef(1)
  const [flights, setFlights] = useState<Flight[]>([])
  const [noticed, setNoticed] = useState<Noticed[]>([])
  const [pulse, setPulse] = useState(0)
  const anchor = useCallback((el: HTMLElement | null) => {
    if (el) rings.current.add(el)
  }, [])
  const land = useCallback((text: string) => {
    setPulse(p => p + 1)
    setNoticed(n => (n[0]?.text === text ? n : [{ id: Date.now() + Math.random(), text }, ...n].slice(0, 8)))
  }, [])
  const note = useCallback(
    (text: string, from?: Element | null) => {
      // The agent's ring that is on screen now (the strip under the chart on a phone, its column on desktop).
      for (const el of rings.current) if (!document.body.contains(el)) rings.current.delete(el)
      const target = [...rings.current].find(el => el.offsetParent !== null)
      const to = target ? target.getBoundingClientRect() : null
      const a = from?.getBoundingClientRect()
      const still = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!to || !a || still || to.bottom < 0 || to.top > window.innerHeight) return land(text)
      setFlights(fs => [...fs, { id: seq.current++, x: a.left + a.width / 2, y: a.top + a.height / 2, tx: to.left + to.width / 2, ty: to.top + to.height / 2, text }])
    },
    [land],
  )
  const clearNoticed = useCallback(() => setNoticed([]), [])
  const noted = useMemo(() => notedCount(lessons) + noticed.length, [lessons, noticed.length])

  // ---- coming back: what happened since your last visit ---------------------------------------------
  useEffect(() => {
    let last = 0
    try {
      last = Number(localStorage.getItem('nv-last-visit') ?? 0)
    } catch {}
    const t = nowS()
    if (readPreview() === 'tomorrow') setBack({ since: t - 14 * 3600 })
    else if (last > 0 && t - last > 6 * 3600) setBack({ since: last })
    const stamp = () => {
      try {
        localStorage.setItem('nv-last-visit', String(nowS()))
      } catch {}
    }
    stamp()
    const id = setInterval(stamp, 60_000)
    return () => clearInterval(id)
  }, [])

  // ---- money ----------------------------------------------------------------------------------------
  const adapter = useWallet()
  const { connection } = useConnection()
  const money: Money = useMemo(() => {
    if (pv) {
      // EXAMPLE: the preview account changes on screen only. Nothing is signed, sent or stored.
      const mut = (f: (r: RealView) => RealView) => setPv(r => (r ? f(r) : r))
      return {
        example: true,
        walletUsdc: async () => EXAMPLE_WALLET_USDC,
        walletSol: async () => 0.05,
        deposit: async (amount, onStep) => {
          onStep('approve')
          await wait(1300)
          onStep('confirming')
          await wait(1100)
          onStep('done')
          mut(r => ({ ...r, account: { balance: (r.account?.balance ?? 0) + amount, equity: (r.account?.equity ?? 0) + amount, available: (r.account?.available ?? 0) + amount, withdrawable: (r.account?.withdrawable ?? 0) + amount }, activity: [{ kind: 'deposit', amount, tx: EXAMPLE_TX, at: nowS(), status: 'done' }, ...r.activity] }))
          return { tx: EXAMPLE_TX }
        },
        withdraw: async amount => {
          await wait(1200)
          mut(r => ({ ...r, account: r.account ? { balance: r.account.balance - amount, equity: r.account.equity - amount, available: Math.max(0, r.account.available - amount), withdrawable: Math.max(0, r.account.withdrawable - amount) } : r.account, activity: [{ kind: 'withdraw', amount, tx: null, at: nowS(), status: 'pending' }, ...r.activity] }))
        },
        approve: async () => {
          await wait(1200)
          mut(r => ({ ...r, key: { bound: true, boundAt: nowS(), agentWallet: 'AgNt4kq1V7nYq2mZ8wXc3LrT5uPdE9hB6sJfKoG2RaVx' } }))
        },
        approveFee: async () => {
          await wait(1000)
          mut(r => ({ ...r, builder: r.builder ? { ...r.builder, approved: true } : r.builder }))
        },
        place: async o => {
          await wait(1100)
          const symbol = o.market.replace(/^pac-/, '')
          const entry = o.price * (o.side === 'long' ? 1.0002 : 0.9998)
          const dir = o.side === 'long' ? 1 : -1
          const size = o.marginUsd * o.leverage
          const orderId = 482917 + Math.floor(Math.random() * 40)
          mut(r => ({
            ...r,
            account: r.account ? { ...r.account, available: Math.max(0, r.account.available - o.marginUsd), withdrawable: Math.max(0, r.account.withdrawable - o.marginUsd) } : r.account,
            positions: [...r.positions, { symbol, side: o.side, amount: size / entry, entry, mark: o.price, liquidation: entry * (1 - dir * (1 / o.leverage - 0.025)), upnl: 0, marginUsd: o.marginUsd, leverage: o.leverage, stop: entry * (1 - dir * o.stopPct), target: o.targetPct != null ? entry * (1 + dir * o.targetPct) : null, who: 'you', openedAt: nowS() }],
            orders: [{ id: orderId, who: 'you', symbol, side: o.side, notional: size, leverage: o.leverage, stop: null, target: null, why: null, orderId, error: null, at: nowS() }, ...r.orders],
          }))
          return { orderId, fill: entry }
        },
        close: async symbol => {
          closing.current.add(symbol)
          await wait(900)
          mut(r => {
            const p = r.positions.find(x => x.symbol === symbol)
            const back = (p?.marginUsd ?? 0) + (p?.upnl ?? 0)
            return { ...r, positions: r.positions.filter(x => x.symbol !== symbol), account: r.account ? { ...r.account, balance: r.account.balance + (p?.upnl ?? 0), equity: r.account.balance + (p?.upnl ?? 0), available: r.account.available + back, withdrawable: r.account.withdrawable + back } : r.account }
          })
        },
        setAgentMode: async m => mut(r => ({ ...r, agentMode: m })),
        answer: async (id, a) => {
          await wait(a === 'place' ? 1000 : 250)
          mut(r => {
            const p = r.proposals.find(x => x.id === id)
            if (!p || a === 'skip') return { ...r, proposals: r.proposals.filter(x => x.id !== id) }
            const mark = solPrice ?? p.stop / 0.98
            const size = p.marginUsd * p.leverage
            return {
              ...r,
              proposals: r.proposals.filter(x => x.id !== id),
              account: r.account ? { ...r.account, available: Math.max(0, r.account.available - p.marginUsd), withdrawable: Math.max(0, r.account.withdrawable - p.marginUsd) } : r.account,
              positions: [...r.positions, { symbol: p.symbol, side: p.side, amount: size / mark, entry: mark, mark, liquidation: mark * (p.side === 'long' ? 0.69 : 1.31), upnl: 0, marginUsd: p.marginUsd, leverage: p.leverage, stop: p.stop, target: p.target, who: 'agent', openedAt: nowS() }],
            }
          })
        },
        takeKeyBack: async () => {
          await wait(700)
          mut(r => ({ ...r, key: { bound: false, boundAt: null, agentWallet: null }, agentMode: 'off', proposals: [] }))
        },
        setLimits: async want => {
          await wait(400)
          let out = { now: MY_DEFAULTS, later: null as Partial<MyLimits> | null }
          mut(r => {
            const cur = r.mine.now
            const now = { ...cur }
            const later: Partial<MyLimits> = {}
            for (const k of Object.keys(want) as (keyof MyLimits)[]) {
              const x = want[k]
              if (x == null) continue
              if (x <= cur[k]) now[k] = x
              else later[k] = x
            }
            out = { now, later: Object.keys(later).length ? later : null }
            return { ...r, mine: { now, next: out.later ? { ...out.later, from: Math.floor(nowS() / 86_400) + 1 } : null } }
          })
          return out
        },
      }
    }
    const needWallet = () => {
      if (adapter.connected && adapter.publicKey) return
      signIn.open()
      throw new Error('Connect your wallet first, then try again.')
    }
    const refresh = () => void qc.invalidateQueries({ queryKey: ['real'] })
    return {
      example: false,
      walletUsdc: async () => (real.wallet ? realApi.walletUsdc(real.wallet) : null),
      walletSol: async () => (real.wallet ? realApi.walletSol(real.wallet) : null),
      deposit: async (amount, onStep) => {
        needWallet()
        // The declaration travels with the deposit record (the server keeps the first time).
        const out = await realApi.depositUsdc(adapter, connection, amount, onStep, { declared: isDeclared(adapter.publicKey?.toBase58()) })
        refresh()
        return out
      },
      withdraw: async amount => {
        needWallet()
        await realApi.withdrawUsdc(adapter, amount)
        refresh()
      },
      approve: async () => {
        needWallet()
        await realApi.approveTrading(adapter, { declared: isDeclared(adapter.publicKey?.toBase58()) })
        refresh()
      },
      approveFee: async () => {
        needWallet()
        await realApi.approveFee(adapter)
        refresh()
      },
      place: async ({ price: _price, ...o }) => {
        const out = await realApi.placeRealOrder(o)
        refresh()
        return out
      },
      close: async symbol => {
        closing.current.add(symbol)
        try {
          await realApi.closeRealPosition(symbol)
        } catch (e) {
          closing.current.delete(symbol)
          throw e
        }
        refresh()
      },
      setAgentMode: async m => {
        await realApi.setAgentMode(m)
        refresh()
        void qc.invalidateQueries({ queryKey: ['me'] })
      },
      answer: async (id, a) => {
        await realApi.answerProposal(id, a)
        refresh()
      },
      takeKeyBack: async () => {
        await realApi.takeKeyBack()
        refresh()
      },
      setLimits: async want => {
        const out = await realApi.setMyLimits(want)
        refresh()
        return out
      },
    }
  }, [pv, adapter, connection, signIn, qc, real.wallet, solPrice])

  const toTicket = useCallback(() => {
    const el = document.querySelector('[data-ticket]')
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [])

  const v: V = {
    tab,
    go,
    marketId,
    pick,
    market: market.data ?? listed,
    price,
    change,
    perps,
    trending,
    prices: prices.data,
    iconOf,
    signedIn,
    guest,
    wallet,
    // Nothing shows as signed out, or as empty, until the session and the account have answered.
    loading: !booted || session.isLoading || (signedIn && me.isLoading) || (signedIn && !guest && !pv && live.isLoading) || (preview != null && !pv && solPrice == null),
    me: me.data,
    real,
    funded,
    approved,
    preview,
    money,
    habits,
    noted,
    positions,
    noticed,
    note,
    clearNoticed,
    pulse,
    anchor,
    sheet,
    open: setSheet,
    close: useCallback(() => setSheet(null), []),
    connect,
    closed,
    setClosed,
    lessonOf,
    back,
    dismissBack: useCallback(() => setBack(null), []),
    toTicket,
  }

  return (
    <Ctx.Provider value={v}>
      {children}
      <div className="pointer-events-none fixed inset-0 z-[95]" aria-hidden>
        {flights.map(f => (
          <motion.span
            key={f.id}
            className="absolute left-0 top-0 block w-[14px] h-[14px] -ml-[7px] -mt-[7px] rounded-full border-[2.6px] border-agent bg-white"
            initial={{ x: f.x, y: f.y, scale: 0.2 }}
            animate={{ x: f.tx, y: f.ty, scale: [0.2, 1.25, 1, 0.7] }}
            transition={{ x: { duration: 0.6, ease: [0.5, 0, 0.2, 1] }, y: { duration: 0.6, ease: [0.3, -0.25, 0.3, 1] }, scale: { duration: 0.6, times: [0, 0.25, 0.7, 1] } }}
            onAnimationComplete={() => {
              setFlights(fs => fs.filter(x => x.id !== f.id))
              land(f.text)
            }}
          />
        ))}
      </div>
    </Ctx.Provider>
  )
}
