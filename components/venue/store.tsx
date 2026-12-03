'use client'

import { motion } from 'framer-motion'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import type { Market } from '@/lib/markets/types'
import type { RealPath } from '@/lib/path'
import type { Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { post, useMarket, useMarkets, useMe, usePrices, useSession, type Me, type Prices } from '@/lib/client/hooks'
import * as realApi from '@/lib/client/real'
import { REAL_LIMITS, useReal, type RealPosition, type RealView } from '@/lib/client/real'
import { useSignIn } from '@/components/wallet/Wallet'
import { habitsOf, isDeclared, notedCount, type Habit, type Mode, type Tab } from './lib'
import { EXAMPLE_TX, EXAMPLE_WALLET_USDC, exampleReal, readPreview, type Preview } from './preview'

/**
 * The venue: one context so Trade, Markets, Agent and Account read the same account, the same market
 * and the same agent. Practice comes from /api/me; real money from useReal (or, in development only,
 * a labelled EXAMPLE preview). It also carries the agent's small notes: a ring that leaves the word you
 * changed, flies to the agent's ring and lands.
 */

export type Pos = {
  key: string
  account: Mode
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
  /** The practice book's row, for a practice trade. */
  row?: PositionView
  /** Pacifica's own numbers, for a real position. */
  real?: RealPosition
  why?: string
}
export type Noticed = { id: number; text: string }
export type SheetName = null | 'onboard' | 'road' | 'deposit' | 'withdraw' | 'approve' | 'key' | 'market' | 'everything'
export type Back = { since: number }
type Flight = { id: number; x: number; y: number; tx: number; ty: number; text: string }

export type Money = {
  /** True when these actions run on EXAMPLE data (a development preview): nothing is signed or sent. */
  example: boolean
  walletUsdc: () => Promise<number | null>
  deposit: (amount: number, onStep: (s: 'approve' | 'confirming' | 'done') => void) => Promise<{ tx: string }>
  withdraw: (amount: number) => Promise<void>
  approve: () => Promise<void>
  place: (o: { market: string; side: Side; marginUsd: number; leverage: number; stopPct: number; targetPct: number | null; log?: unknown; price: number }) => Promise<{ orderId: number | null; fill: number | null }>
  close: (symbol: string) => Promise<void>
  setAgentMode: (m: 'off' | 'ask' | 'auto') => Promise<void>
  answer: (id: number, a: 'place' | 'skip') => Promise<void>
  takeKeyBack: () => Promise<void>
}

type V = {
  tab: Tab
  go: (t: Tab) => void
  mode: Mode
  setMode: (m: Mode) => void
  marketId: string
  pick: (id: string) => void
  market: Market | undefined
  price: number | null
  change: number | null
  perps: Market[]
  trending: Market[]
  prices: Prices | undefined
  iconOf: (id: string) => string | null
  /** Any session: a wallet or a guest. */
  signedIn: boolean
  guest: boolean
  wallet: string | null
  loading: boolean
  me: Me | undefined
  path: RealPath
  practice: { equity: number; free: number; inPositions: number; pnl: number; trades: number }
  real: RealView
  realOpen: boolean
  preview: Preview | null
  money: Money
  habits: Habit[]
  noted: number
  positions: (account: Mode) => Pos[]
  /** What the agent noticed while you built this trade, newest first. */
  noticed: Noticed[]
  note: (text: string, from?: Element | null) => void
  clearNoticed: () => void
  pulse: number
  anchor: (el: HTMLElement | null) => void
  sheet: SheetName
  open: (s: Exclude<SheetName, null>) => void
  close: () => void
  /** Makes sure a practice account exists behind this browser (a guest one if needed) before a trade. */
  ready: () => Promise<void>
  tradeDone: (kind: 'open' | 'close' | 'stops', p: PositionView) => void
  debrief: PositionView | null
  setDebrief: (p: PositionView | null) => void
  graduating: PositionView | 'replay' | null
  endGraduation: () => void
  back: Back | null
  dismissBack: () => void
  /** Scrolls the ticket into view, for "Build my first trade". */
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
const EMPTY_PATH: RealPath = { clean: 0, needed: 5, ready: false, recent: [] }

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
  const [modeRaw, setModeRaw] = useState<Mode>('practice')
  const [sheet, setSheet] = useState<SheetName>(null)
  const [debrief, setDebrief] = useState<PositionView | null>(null)
  const [graduating, setGraduating] = useState<PositionView | 'replay' | null>(null)
  const [back, setBack] = useState<Back | null>(null)
  const [booted, setBooted] = useState(false)

  // The market in the address (?m=), and a development preview if one is asked for.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const m = q.get('m')
    if (m) setMarketId(m)
    const p = readPreview()
    setBooted(true)
    if (p) {
      setPreview(p)
      if (p === 'graduation') setGraduating('replay')
      else if (p !== 'tomorrow') setModeRaw('real')
    }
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

  // ---- real money: the live account, or (development only) a labelled EXAMPLE preview --------------
  const [pv, setPv] = useState<RealView | null>(null)
  const openIdsPractice = useMemo(() => [...(me.data?.you.open ?? []), ...(me.data?.agent.open ?? [])].map(p => p.market_id), [me.data])
  const realSymbols = useMemo(() => (pv ?? live.data)?.positions.map(p => `pac-${p.symbol}`) ?? [], [pv, live.data])
  const prices = usePrices([marketId, 'pac-SOL', ...openIdsPractice, ...realSymbols])
  const solPrice = prices.data?.['pac-SOL']?.price ?? perps.find(p => p.id === 'pac-SOL')?.price ?? null
  useEffect(() => {
    if (!preview || pv || solPrice == null) return
    setPv(exampleReal(preview, solPrice))
  }, [preview, pv, solPrice])

  const wallet = session.data?.wallet ?? null
  const guest = Boolean(session.data?.guest)
  const signedIn = Boolean(wallet)
  const path: RealPath = me.data?.path ?? EMPTY_PATH

  const real: RealView = useMemo(() => {
    if (pv) return pv
    if (live.data) return live.data
    // Until the account answers, say only what the session itself proves.
    return {
      declaredAt: null,
      state: !signedIn ? 'signed-out' : guest ? 'guest' : 'road',
      path: { clean: path.clean, needed: path.needed, ready: path.ready },
      wallet: guest ? null : wallet,
      account: null,
      key: { bound: false, boundAt: null, agentWallet: null },
      agentMode: 'off',
      limits: REAL_LIMITS,
      today: { pnl: 0, stopped: false },
      positions: [],
      orders: [],
      proposals: [],
      activity: [],
    }
  }, [pv, live.data, signedIn, guest, wallet, path.clean, path.needed, path.ready])
  const realOpen = real.state === 'open'
  const mode: Mode = modeRaw === 'real' && realOpen ? 'real' : 'practice'

  const listed = perps.find(p => p.id === marketId) ?? trending.find(p => p.id === marketId)
  const price = prices.data?.[marketId]?.price ?? market.data?.price ?? listed?.price ?? null
  const change = prices.data?.[marketId]?.change24h ?? market.data?.change24h ?? listed?.change24h ?? null
  const iconOf = useCallback((id: string) => perps.find(p => p.id === id)?.icon ?? trending.find(p => p.id === id)?.icon ?? null, [perps, trending])

  const practice = useMemo(() => {
    const y = me.data?.you
    return { equity: y?.equity ?? 1000, free: y?.balance ?? 1000, inPositions: y?.inPositions ?? 0, pnl: (y?.equity ?? 1000) - (y?.start ?? 1000), trades: y?.stats.trades ?? 0 }
  }, [me.data])

  const mine = useMemo(() => (me.data ? [...me.data.you.open, ...me.data.you.closed] : []), [me.data])
  const habits = useMemo(() => habitsOf(mine), [mine])

  // ---- practice trades shown at once, before the account refreshes ---------------------------------
  const [opened, setOpened] = useState<PositionView[]>([])
  const [gone, setGone] = useState<number[]>([])
  const patchMe = useCallback((f: (m: Me) => Me) => qc.setQueryData<Me>(['me', wallet], old => (old ? f(old) : old)), [qc, wallet])
  const tradeDone = useCallback(
    (kind: 'open' | 'close' | 'stops', p: PositionView) => {
      if (kind === 'open') {
        setOpened(o => [p, ...o.filter(x => x.id !== p.id)])
        patchMe(m => ({ ...m, you: { ...m.you, balance: m.you.balance - p.margin - (p.fee_open ?? 0), inPositions: m.you.inPositions + p.margin } }))
      }
      if (kind === 'stops') {
        setOpened(o => o.map(x => (x.id === p.id ? { ...x, stop: p.stop, target: p.target } : x)))
        patchMe(m => ({ ...m, you: { ...m.you, open: m.you.open.map(x => (x.id === p.id ? { ...x, stop: p.stop, target: p.target } : x)) } }))
      }
      if (kind === 'close') {
        setGone(g => [...g, p.id])
        setOpened(o => o.filter(x => x.id !== p.id))
        patchMe(m => ({ ...m, you: { ...m.you, open: m.you.open.filter(x => x.id !== p.id), closed: [p, ...m.you.closed.filter(x => x.id !== p.id)] } }))
      }
      void qc.invalidateQueries({ queryKey: ['me'] })
    },
    [patchMe, qc],
  )

  const positions = useCallback(
    (account: Mode): Pos[] => {
      if (account === 'real')
        return real.positions.map((p, i) => {
          const lev = p.leverage ?? 1
          return {
            key: `real-${p.symbol}-${i}`,
            account,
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
        })
      const out: Pos[] = []
      const yours = me.data?.you.open ?? []
      const youOpen = [...opened.filter(o => !yours.some(m => m.id === o.id)), ...yours].filter(p => !gone.includes(p.id))
      const agentOpen = (me.data?.agent.open ?? []).filter(p => !gone.includes(p.id))
      for (const [by, ps] of [
        ['you', youOpen],
        ['agent', agentOpen],
      ] as const)
        for (const p of ps) out.push({ key: `p${p.id}`, account, by, marketId: p.market_id, symbol: p.symbol, icon: iconOf(p.market_id), side: p.side, lev: p.leverage, margin: p.margin, entry: p.entry, liq: p.liq, stop: p.stop, target: p.target, openedAt: p.opened_at, row: p, why: p.why ?? undefined })
      return out
    },
    [real.positions, me.data, opened, gone, iconOf],
  )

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
      setDebrief(null)
      const url = id === 'pac-SOL' ? '/' : `/?m=${encodeURIComponent(id)}`
      if (TAB_OF(window.location.pathname) === 'trade') window.history.replaceState(null, '', url)
      else router.push(url)
    },
    [router],
  )
  const setMode = useCallback(
    (m: Mode) => {
      if (m === 'real' && !realOpen) return setSheet('road')
      setModeRaw(m)
      setDebrief(null)
    },
    [realOpen],
  )

  const making = useRef<Promise<void> | null>(null)
  const ready = useCallback(async () => {
    if (wallet) return
    making.current ??= post<{ wallet: string }>('/api/auth/guest', {})
      .then(async () => {
        await qc.invalidateQueries({ queryKey: ['session'] })
        void qc.invalidateQueries({ queryKey: ['me'] })
      })
      .catch(e => {
        making.current = null
        throw e
      })
    await making.current
  }, [wallet, qc])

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
  const noted = useMemo(() => notedCount(mine) + noticed.length, [mine, noticed.length])

  // ---- graduation: the fifth clean trade, seen once ------------------------------------------------
  const wasReady = useRef<boolean | null>(null)
  const lastClose = useRef<PositionView | null>(null)
  useEffect(() => {
    if (!me.data || !wallet) return
    const ready = me.data.path.ready
    if (wasReady.current === false && ready) {
      let seen = false
      try {
        seen = localStorage.getItem(`nv-graduated-${wallet}`) === '1'
        localStorage.setItem(`nv-graduated-${wallet}`, '1')
      } catch {}
      if (!seen) setGraduating(lastClose.current ?? me.data.you.closed[0] ?? 'replay')
    }
    wasReady.current = ready
  }, [me.data, wallet])
  const setDebriefAnd = useCallback((p: PositionView | null) => {
    if (p) lastClose.current = p
    setDebrief(p)
  }, [])

  // ---- coming back: what happened since your last visit ---------------------------------------------
  useEffect(() => {
    let last = 0
    try {
      last = Number(localStorage.getItem('nv-last-visit') ?? 0)
    } catch {}
    const t = nowS()
    const p = readPreview()
    if (p === 'tomorrow') setBack({ since: t - 14 * 3600 })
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

  // ---- real-money actions ---------------------------------------------------------------------------
  const adapter = useWallet()
  const { connection } = useConnection()
  const signIn = useSignIn()
  const money: Money = useMemo(() => {
    if (pv) {
      // EXAMPLE: the preview account changes on screen only. Nothing is signed, sent or stored.
      const mut = (f: (r: RealView) => RealView) => setPv(r => (r ? f(r) : r))
      return {
        example: true,
        walletUsdc: async () => EXAMPLE_WALLET_USDC,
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
      place: async ({ price: _price, ...o }) => {
        const out = await realApi.placeRealOrder(o)
        refresh()
        return out
      },
      close: async symbol => {
        await realApi.closeRealPosition(symbol)
        refresh()
      },
      setAgentMode: async m => {
        await realApi.setAgentMode(m)
        refresh()
      },
      answer: async (id, a) => {
        await realApi.answerProposal(id, a)
        refresh()
      },
      takeKeyBack: async () => {
        await realApi.takeKeyBack()
        refresh()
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
    mode,
    setMode,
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
    // Nothing shows as signed out, or as not yet open, until the session and the accounts have answered.
    loading: !booted || session.isLoading || (signedIn && me.isLoading) || (signedIn && !guest && !pv && live.isLoading) || (preview != null && !pv && solPrice == null),
    me: me.data,
    path,
    practice,
    real,
    realOpen,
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
    ready,
    tradeDone,
    debrief,
    setDebrief: setDebriefAnd,
    graduating,
    endGraduation: useCallback(() => setGraduating(null), []),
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
