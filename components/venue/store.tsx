'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Market } from '@/lib/markets/types'
import type { Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { useWithLive } from '@/lib/client/live'
import { readFillsNow, useMarket, useMarkets, useMe, usePrices, useSession, type Me, type Prices } from '@/lib/client/hooks'
import * as realApi from '@/lib/client/real'
import { MY_DEFAULTS, REAL_LIMITS, feeRate, serverNow, sizeOut, useReal, type MyLimits, type RealPosition, type RealView } from '@/lib/client/real'
import { priceWords } from '@/lib/live/limits'
import { TEST_DAYS, type TestPlan } from '@/lib/live/livetest'
import { step } from '@/components/app/back'
import { useSignIn } from '@/components/wallet/Wallet'
import { fillOf, goneOf } from './gone'
import { isDeclared, OurFee } from './lib'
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
/** One of your trades that just closed: what Trade shows until you begin the next one. */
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
  /** When it was last seen open (Unix seconds, by the server's clock). */
  seen?: number
  stop: number | null
  target: number | null
}
/** What stands in the page's column (components/app/column.tsx). */
export type SheetName = null | 'onboard' | 'deposit' | 'withdraw' | 'approve' | 'key' | 'limits'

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
  /** `price` is the one on your screen when you tapped. */
  place: (o: realApi.RealOrderAsk & { price: number }) => Promise<{ orderId: number | null; fill: number | null; check?: { pacifica: number; coingecko: number | null } }>
  /**
   * An order that waits on the exchange at `price` until the market comes to it (lib/client/real.ts, placeAtPrice): a long
   * under the market's price, a short over it. `id` is its own among `real.atPrice`, which says what became of it.
   */
  placeAt: (o: realApi.RealOrderAsk & { price: number }) => Promise<{ id: number; orderId: number | null }>
  /** Cancels one that waits, by that `id`, and says what became of it: all or some of it can have filled first. */
  cancelAt: (id: number) => Promise<realApi.CancelledAtPrice>
  close: (symbol: string) => Promise<void>
  /** Moves the stop or the take profit of an open trade of yours, or sets one it hasn't got. Resolves with where both stand; a stop can't be taken away. */
  move: (o: { symbol: string; stop?: number | null; target?: number | null }) => Promise<realApi.Lines>
  setAgentMode: (m: 'off' | 'ask' | 'auto') => Promise<void>
  /** Your agent's live test (lib/live/livetest.ts): what its first order would be, and starting or stopping it. */
  testPlan: () => Promise<TestPlan>
  liveTest: (go: 'start' | 'stop') => Promise<void>
  answer: (id: number, a: 'place' | 'skip') => Promise<void>
  /** Orders that wait at a price are cancelled first; `left` names the ones that couldn't be, in a sentence, or is null. */
  takeKeyBack: () => Promise<{ left: string | null }>
  /** Your limits, changed at once. */
  setLimits: (want: Partial<MyLimits>) => Promise<{ now: MyLimits; later: Partial<MyLimits> | null }>
}

type V = {
  marketId: string
  pick: (id: string) => void
  market: Market | undefined
  price: number | null
  change: number | null
  perps: Market[]
  prices: Prices | undefined
  /** A session: your wallet (or an old guest session, which trades nothing). */
  signedIn: boolean
  known: boolean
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
  /** Every open position on your Pacifica account, yours and your agent's. */
  positions: () => Pos[]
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
}

const Ctx = createContext<V | null>(null)
export const useVenue = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('Venue context missing')
  return v
}

const nowS = () => Math.floor(Date.now() / 1000)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const metKey = (w: string) => `nv-met-${w}`
/** The same address with what stays in it as you move: a labelled example, and a development preview. */
const kept = (href: string) => {
  const was = new URLSearchParams(window.location.search)
  const [path, query] = href.split('?')
  const q = new URLSearchParams(query)
  for (const k of ['demo', 'preview']) if (was.get(k)) q.set(k, was.get(k)!)
  return q.size ? `${path}?${q}` : path
}

export function VenueProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const qc = useQueryClient()

  const session = useSession()
  const me = useMe()
  const lists = useMarkets()
  // The market the address names, from the first picture on.
  const named = useSearchParams().get('m')
  const [marketId, setMarketId] = useState(named ?? 'pac-SOL')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [sheet, setSheet] = useState<SheetName>(null)
  const [closed, setClosed] = useState<Closed | null>(null)
  const [booted, setBooted] = useState(false)

  // A development preview, if one is asked for.
  useEffect(() => {
    setPreview(readPreview())
    setBooted(true)
  }, [])
  const turn = useCallback((id: string) => {
    setMarketId(id)
    setClosed(c => (c && c.marketId !== id ? null : c))
  }, [])
  // A link opens Trade on another market, or Back does: the page comes with it already.
  const link = pathname.startsWith('/trade') ? named : null
  const [opened, setOpened] = useState(link)
  if (link !== opened) {
    setOpened(link)
    if (link) turn(link)
  }
  // Trade's address always names its market, so Back, a reload and a copied link bring that one again. (Not before the
  // router listens to the address: it starts to after the first picture.)
  useEffect(() => {
    if (!booted || !pathname.startsWith('/trade') || named) return
    const u = new URL(window.location.href)
    u.searchParams.set('m', marketId)
    window.history.replaceState(null, '', u)
  }, [booted, pathname, named, marketId])
  // The front page is Trade as well, once you have an account. Its address stays short, and its place in the browser's
  // history remembers the market.
  useEffect(() => {
    if (pathname === '/' && window.location.pathname === '/') window.history.replaceState({ ...window.history.state, nvMarket: marketId }, '')
  }, [pathname, marketId])
  useEffect(() => {
    const back = (e: PopStateEvent) => {
      const m = (e.state as { nvMarket?: string } | null)?.nvMarket
      if (m && window.location.pathname === '/') turn(m)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [turn])

  const market = useMarket(marketId)
  // The last good list of markets, kept for this tab: a slow exchange never empties the page.
  const [keptList, setKeptList] = useState<Market[] | null>(null)
  useEffect(() => {
    try {
      const list = (JSON.parse(window.sessionStorage.getItem('nv-markets') ?? '{}') as { perps?: Market[] }).perps
      if (Array.isArray(list) && list.length) setKeptList(list)
    } catch {}
  }, [])
  useEffect(() => {
    if (!lists.data?.perps?.length) return
    try {
      window.sessionStorage.setItem('nv-markets', JSON.stringify({ perps: lists.data.perps }))
    } catch {}
  }, [lists.data])
  const listNow = lists.data?.perps?.length ? lists.data.perps : (keptList ?? lists.data?.perps)
  const perps = useMemo(() => listNow ?? [], [listNow])
  const live = useReal()

  // ---- your account: the live one, or (development only) a labelled EXAMPLE preview -----------------
  const [pv, setPv] = useState<RealView | null>(null)
  const callIds = useMemo(() => (me.data?.agent.open ?? []).map(p => p.market_id), [me.data])
  const realSymbols = useMemo(() => (pv ?? live.data)?.positions.map(p => `pac-${p.symbol}`) ?? [], [pv, live.data])
  const prices = useWithLive(usePrices([marketId, 'pac-SOL', ...callIds, ...realSymbols]).data, marketId)
  const solPrice = prices?.['pac-SOL']?.price ?? perps.find(p => p.id === 'pac-SOL')?.price ?? null
  useEffect(() => {
    if (!preview || pv || solPrice == null) return
    setPv(exampleReal(preview, solPrice))
  }, [preview, pv, solPrice])

  const wallet = session.data?.wallet ?? null
  const guest = Boolean(session.data?.guest)
  const signedIn = Boolean(wallet)

  // The last balance Pacifica gave: a moment when it doesn't answer never shows $0.00.
  const keptAccount = useRef<{ wallet: string | null; account: RealView['account'] }>({ wallet: null, account: null })
  const ours = useContext(OurFee)
  const real: RealView = useMemo(() => {
    if (pv) return pv
    if (live.data) {
      const kept = keptAccount.current.wallet === wallet ? keptAccount.current.account : null
      if (live.data.account) keptAccount.current = { wallet, account: live.data.account }
      else if (live.data.stale?.account && kept) return { ...live.data, account: kept }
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
      // What an order would pay on top of the exchange's: said before you connect, not after.
      builder: ours && { ...ours, approved: false },
      mine: { now: MY_DEFAULTS, next: null },
      today: { pnl: 0, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: REAL_LIMITS.dailyLossUsd },
      positions: [],
      orders: [],
      atPrice: [],
      proposals: [],
      activity: [],
    }
  }, [pv, live.data, signedIn, guest, wallet, ours])
  const funded = (real.account?.balance ?? 0) > 0 || (real.account?.equity ?? 0) > 0
  const approved = real.key.bound

  const listed = perps.find(p => p.id === marketId)
  const price = prices?.[marketId]?.price ?? market.data?.price ?? listed?.price ?? null
  const change = prices?.[marketId]?.change24h ?? market.data?.change24h ?? listed?.change24h ?? null

  // What your agent has noticed comes from your real trades, as it learned them.
  const lessons = useMemo(() => me.data?.you.closed ?? [], [me.data])

  const positions = useCallback(
    (): Pos[] =>
      real.positions.map((p, i) => {
        const lev = p.leverage ?? 1
        return {
          key: `real-${p.symbol}-${i}`,
          by: p.who ?? 'you',
          marketId: `pac-${p.symbol}`,
          symbol: p.symbol,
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
    [real.positions],
  )

  // ---- the debrief: a trade of yours that leaves the account, by your Close or by its own stop -------
  const closing = useRef(new Set<string>())
  /** Your open trades as the last reading had them: whose, and when that was (Unix seconds). */
  const seen = useRef<{ wallet: string | null; at: number; yours: RealPosition[] } | null>(null)
  const realReady = Boolean(pv || live.data)
  useEffect(() => {
    // Somebody else is here now: what the last one had open isn't theirs, and hasn't closed.
    if (seen.current && seen.current.wallet !== wallet) {
      seen.current = null
      closing.current.clear()
      setClosed(null)
    }
    if (!realReady) return
    // Positions Pacifica didn't send this time prove nothing: a trade only closes on a read that answered.
    if (!pv && live.data?.stale?.positions) return
    const was = seen.current
    seen.current = { wallet, at: Math.floor(serverNow() / 1000), yours: real.positions.filter(p => (p.who ?? 'you') === 'you') }
    if (!was) return
    // One that came back (a read that missed it) ends the debrief that read opened.
    setClosed(c => (c && c.how === 'order' && real.positions.some(p => p.symbol === c.symbol && p.side === c.side) ? null : c))
    for (const p of goneOf(was.yours, real.positions)) {
      const sym = p.symbol
      const lev = p.leverage ?? 1
      // Until the fill is read, the estimate counts the fees both ways, as the fill will.
      const last = prices?.[`pac-${sym}`]?.price ?? p.mark ?? null
      const fees = p.amount * (p.entry + (last ?? p.entry)) * feeRate(real)
      // The estimate is the move to the price it closed near, minus the fees both ways: the same numbers the
      // result's rows show, so the sign is right from the first frame. The fill replaces it within seconds.
      const move = last != null ? (p.side === 'long' ? 1 : -1) * (last - p.entry) * p.amount : (p.upnl ?? 0)
      setClosed({ symbol: sym, marketId: `pac-${sym}`, side: p.side, margin: p.marginUsd ?? (p.amount * p.entry) / Math.max(1, lev), lev, entry: p.entry, at: nowS(), pnl: move - fees, how: closing.current.has(sym) ? 'you' : 'order', exit: last, openedAt: p.openedAt != null && p.openedAt > 0 ? p.openedAt : null, seen: was.at, stop: p.stop, target: p.target })
      closing.current.delete(sym)
      // The fill goes to your agent now, not at its next round.
      if (!pv) void readFillsNow().then(() => qc.invalidateQueries({ queryKey: ['me'] }))
    }
  }, [real.positions, realReady, wallet, pv, qc, live.data?.stale?.positions]) // eslint-disable-line react-hooks/exhaustive-deps
  const lessonOf = useCallback((c: Closed): PositionView | null => fillOf(c, lessons), [lessons])

  // ---- getting around ------------------------------------------------------------------------------
  const front = (signedIn && !guest) || preview != null
  const pick = useCallback(
    (id: string) => {
      setMarketId(id)
      setClosed(null)
      const url = kept(`/trade?m=${encodeURIComponent(id)}`)
      const at = window.location.pathname
      // On Trade, wherever it stands, the page stays and only its market changes.
      if (at.startsWith('/trade') || (at === '/' && front)) step(url)
      else router.push(url)
    },
    [router, front],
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

  // ---- money ----------------------------------------------------------------------------------------
  const money: Money = useMemo(() => {
    if (process.env.NODE_ENV === 'development' && pv) {
      // EXAMPLE: the preview account changes on screen only. Nothing is signed, sent or stored, and no real page has this.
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
          const stop = o.stopPrice ?? (o.stopPct != null ? entry * (1 - dir * o.stopPct) : null)
          const target = o.targetPrice ?? (o.targetPct != null ? entry * (1 + dir * o.targetPct) : null)
          const orderId = 482917 + Math.floor(Math.random() * 40)
          mut(r => ({
            ...r,
            account: r.account ? { ...r.account, available: Math.max(0, r.account.available - o.marginUsd), withdrawable: Math.max(0, r.account.withdrawable - o.marginUsd) } : r.account,
            positions: [...r.positions, { symbol, side: o.side, amount: size / entry, entry, mark: o.price, liquidation: entry * (1 - dir * (1 / o.leverage - 0.025)), upnl: 0, marginUsd: o.marginUsd, leverage: o.leverage, stop, target, who: 'you', openedAt: nowS() }],
            orders: [{ id: orderId, who: 'you', symbol, side: o.side, notional: size, leverage: o.leverage, stop: null, target: null, why: null, orderId, error: null, at: nowS() }, ...r.orders],
          }))
          return { orderId, fill: entry }
        },
        placeAt: async o => {
          await wait(1100)
          const symbol = o.market.replace(/^pac-/, '')
          const dir = o.side === 'long' ? 1 : -1
          const notional = o.marginUsd * o.leverage
          const stop = o.stopPrice ?? o.price * (1 - dir * (o.stopPct ?? 0.02))
          const id = 31 + Math.floor(Math.random() * 9_000)
          mut(r => ({
            ...r,
            account: r.account ? { ...r.account, available: Math.max(0, r.account.available - o.marginUsd), withdrawable: Math.max(0, r.account.withdrawable - o.marginUsd) } : r.account,
            atPrice: [
              {
                id, symbol, side: o.side, price: o.price, marginUsd: o.marginUsd, leverage: o.leverage, notional, stop, target: o.targetPrice ?? (o.targetPct != null ? o.price * (1 + dir * o.targetPct) : null),
                worstUsd: Math.ceil(notional * (Math.abs(o.price - stop) / o.price + 0.0024) * 100) / 100, at: nowS(), expiresAt: nowS() + 30 * 86_400, filled: 0,
                is: 'waiting', words: `It waits until ${symbol} ${o.side === 'long' ? 'falls' : 'rises'} to ${priceWords(o.price)}.`, endedAt: null,
              },
              ...r.atPrice,
            ],
          }))
          return { id, orderId: 483_000 + id }
        },
        cancelAt: async id => {
          await wait(700)
          const its = pv.atPrice.find(x => x.id === id)
          const words = `You cancelled your ${its?.symbol ?? 'SOL'} order at ${priceWords(its?.price ?? 0)}.`
          mut(r => ({
            ...r,
            account: r.account && its ? { ...r.account, available: r.account.available + its.marginUsd, withdrawable: r.account.withdrawable + its.marginUsd } : r.account,
            atPrice: r.atPrice.map(x => (x.id === id ? { ...x, is: 'cancelled' as const, words, endedAt: nowS() } : x)),
          }))
          return { became: 'cancelled', words }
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
        move: async ({ symbol, stop, target }) => {
          await wait(500)
          const p = pv.positions.find(x => x.symbol === symbol)
          const at = { stop: stop ?? p?.stop ?? null, target: target ?? p?.target ?? null }
          mut(r => ({ ...r, positions: r.positions.map(x => (x.symbol === symbol ? { ...x, ...at } : x)) }))
          return at
        },
        setAgentMode: async m => mut(r => ({ ...r, agentMode: m })),
        testPlan: async () => {
          await wait(500)
          return { symbol: 'SOL', only: false, marginUsd: 3.55, leverage: 3, worstUsd: 0.23, dayStopUsd: 0.5 }
        },
        liveTest: async go => {
          await wait(500)
          mut(r => ({ ...r, test: go === 'start' ? { id: 1, startedAt: nowS(), until: nowS() + TEST_DAYS * 86_400, endedAt: null, end: null, trades: 0, open: 0, closed: 0, wins: 0, pnl: 0 } : r.test ? { ...r.test, endedAt: nowS(), end: 'you' } : null }))
        },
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
          const key = nowS()
          mut(r => ({ ...r, key: { bound: false, boundAt: null, agentWallet: null }, agentMode: 'off', proposals: [], atPrice: r.atPrice.map(x => (x.endedAt == null ? { ...x, is: 'cancelled' as const, words: `You took the key back, so your ${x.symbol} order at ${priceWords(x.price)} was cancelled.`, endedAt: key } : x)) }))
          return { left: null }
        },
        setLimits: async want => {
          await wait(400)
          // As on the server: a change applies at once, tighter or looser.
          let out = { now: MY_DEFAULTS, later: null as Partial<MyLimits> | null }
          mut(r => {
            const now = { ...r.mine.now }
            for (const k of Object.keys(want) as (keyof MyLimits)[]) {
              const x = want[k]
              if (x != null) now[k] = x
            }
            out = { now, later: null }
            return { ...r, mine: { now, next: null } }
          })
          return out
        },
      }
    }
    const needWallet = async () => {
      // The one you used last is connected again without asking which.
      const box = await signIn.ready()
      if (box.wallet.connected && box.wallet.publicKey) return box
      signIn.open()
      throw new Error('Connect your wallet first, then try again.')
    }
    const refresh = () => void qc.invalidateQueries({ queryKey: ['real'] })
    return {
      example: false,
      walletUsdc: async () => (real.wallet ? realApi.walletUsdc(real.wallet) : null),
      walletSol: async () => (real.wallet ? realApi.walletSol(real.wallet) : null),
      deposit: async (amount, onStep) => {
        const { wallet: mine, connection } = await needWallet()
        // The declaration travels with the deposit record (the server keeps the first time).
        const out = await realApi.depositUsdc(mine, connection, amount, onStep, { declared: isDeclared(mine.publicKey?.toBase58()) })
        refresh()
        return out
      },
      withdraw: async amount => {
        const { wallet: mine } = await needWallet()
        await realApi.withdrawUsdc(mine, amount)
        refresh()
      },
      approve: async () => {
        const { wallet: mine } = await needWallet()
        await realApi.approveTrading(mine, { declared: isDeclared(mine.publicKey?.toBase58()) })
        refresh()
      },
      approveFee: async () => {
        const { wallet: mine } = await needWallet()
        await realApi.approveFee(mine)
        refresh()
      },
      place: async ({ price: _price, ...o }) => {
        const out = await realApi.placeRealOrder(o)
        refresh()
        return out
      },
      placeAt: o => realApi.placeAtPrice(o),
      cancelAt: id => realApi.cancelAtPrice(id),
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
      move: ({ symbol, ...lines }) => realApi.moveRealLines(symbol, lines),
      setAgentMode: async m => {
        await realApi.setAgentMode(m)
        refresh()
        void qc.invalidateQueries({ queryKey: ['me'] })
      },
      testPlan: () => realApi.testPlan(),
      liveTest: async go => {
        await realApi.liveTest(go)
        refresh()
      },
      answer: async (id, a) => {
        await realApi.answerProposal(id, a)
        refresh()
      },
      takeKeyBack: async () => {
        const out = await realApi.takeKeyBack()
        refresh()
        return out
      },
      setLimits: async want => {
        const out = await realApi.setMyLimits(want)
        refresh()
        return out
      },
    }
  }, [pv, signIn, qc, real.wallet, solPrice])

  const v: V = {
    marketId,
    pick,
    market: market.data ?? listed,
    price,
    change,
    perps,
    prices,
    signedIn,
    guest,
    wallet,
    /** The session has answered: signed in or not is known. */
    known: booted && !session.isLoading,
    // Nothing shows as signed out, or as empty, until the session and the account have answered.
    loading: !booted || session.isLoading || (signedIn && me.isLoading) || (signedIn && !guest && !pv && live.isLoading) || (preview != null && !pv && solPrice == null),
    me: me.data,
    real,
    funded,
    approved,
    preview,
    money,
    positions,
    sheet,
    open: setSheet,
    close: useCallback(() => setSheet(null), []),
    connect,
    closed,
    setClosed,
    lessonOf,
  }

  return <Ctx.Provider value={v}>{children}</Ctx.Provider>
}
