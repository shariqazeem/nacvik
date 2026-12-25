import type { Proposal } from '@/lib/client/agent'
import { MY_DEFAULTS, REAL_LIMITS, sizeOut, type RealView } from '@/lib/client/real'

/**
 * Dev-only previews of the real-money and return screens, for looking at them without a wallet:
 * ?preview=open|funded|small|test|key|proposal|tomorrow. small is a $10 account, Pacifica's least deposit; test is
 * that account with a live test running.
 * Every number here is EXAMPLE data and the screen says so. Production never reads this: the switch is
 * compiled out unless NODE_ENV is development.
 */

export type Preview = 'open' | 'funded' | 'small' | 'test' | 'key' | 'proposal' | 'tomorrow'
const ALL: Preview[] = ['open', 'funded', 'small', 'test', 'key', 'proposal', 'tomorrow']

/** Said out loud in each of them, so the build leaves what follows it out of everyone's page. */
export function readPreview(): Preview | null {
  if (process.env.NODE_ENV !== 'development') return null
  if (typeof window === 'undefined') return null
  const p = new URLSearchParams(window.location.search).get('preview')
  return (ALL as string[]).includes(p ?? '') ? (p as Preview) : null
}

export const EXAMPLE_WALLET = '7XRenfLyUug2HFMXpBVVnyMUfy7VGeekdXZ6E9gtk5sT'
export const EXAMPLE_WALLET_USDC = 142.5
export const EXAMPLE_TX = 'MpqJ239jxAkqF633E6SPvpiNbtfxDCtJrzyPjGyAafA6iriQz2sMeMnDCKYvXgaS8yfj2UKKYmz3TdsUsRuUkfMX'

const now = () => Math.floor(Date.now() / 1000)

/** The example real account for a preview, priced off the live SOL mark so its lines sit on the real chart. */
export function exampleReal(p: Preview, sol: number): RealView {
  if (process.env.NODE_ENV !== 'development') throw new Error('Previews are for development.')
  const t = now()
  const base: RealView = {
    declaredAt: null,
    state: 'open',
    wallet: EXAMPLE_WALLET,
    account: { balance: 0, equity: 0, available: 0, withdrawable: 0 },
    key: { bound: false, boundAt: null, agentWallet: null },
    agentMode: 'off',
    limits: REAL_LIMITS,
    size: sizeOut(),
    builder: { fee: 0.0003, words: '0.03%', approved: false },
    mine: { now: MY_DEFAULTS, next: null },
    today: { pnl: 0, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: REAL_LIMITS.dailyLossUsd },
    positions: [],
    orders: [],
    proposals: [],
    activity: [],
  }
  if (p === 'open') return base
  const deposit = { kind: 'deposit' as const, amount: 25, tx: EXAMPLE_TX, at: t - 5400, status: 'done' as const }
  const day = (equity: number, pnl = 0) => ({ pnl, stopped: false, mineStopped: false, stopUsd: Math.floor(equity * MY_DEFAULTS.dailyPct * 100) / 100, agentStopUsd: Math.min(REAL_LIMITS.dailyLossUsd, Math.floor(equity * MY_DEFAULTS.dailyPct * 100) / 100) })
  if (p === 'funded') return { ...base, account: { balance: 25, equity: 25, available: 25, withdrawable: 25 }, activity: [deposit], today: day(25) }
  if (p === 'small') return { ...base, account: { balance: 10, equity: 10, available: 10, withdrawable: 10 }, key: { bound: true, boundAt: t - 3000, agentWallet: 'AgNt4kq1V7nYq2mZ8wXc3LrT5uPdE9hB6sJfKoG2RaVx' }, activity: [{ ...deposit, amount: 10 }], today: day(10) }
  if (p === 'test') {
    const small = exampleReal('small', sol)
    const size = 10.62
    const its = { symbol: 'SOL', side: 'long' as const, amount: size / (sol * 0.997), entry: sol * 0.997, mark: sol, liquidation: sol * 0.67, upnl: size * 0.003, marginUsd: size / 3, leverage: 3, stop: sol * 0.982, target: sol * 1.037, who: 'agent' as const, openedAt: t - 1500 }
    return { ...small, positions: [its], test: { id: 1, startedAt: t - 90_000, until: t + 500_000, endedAt: null, end: null, trades: 4, open: 1, closed: 3, wins: 1, pnl: -0.09 }, today: day(9.94, -0.06) }
  }
  const entry = sol * 0.994
  const position = { symbol: 'SOL', side: 'long' as const, amount: 60 / entry, entry, mark: sol, liquidation: entry * (1 - 0.31), upnl: (60 / entry) * (sol - entry), marginUsd: 20, leverage: 3, stop: entry * 0.98, target: entry * 1.04, who: 'you' as const, openedAt: t - 2700 }
  const funded: RealView = {
    ...base,
    account: { balance: 25, equity: 25 + position.upnl, available: 4.95, withdrawable: 4.95 },
    key: { bound: true, boundAt: t - 3000, agentWallet: 'AgNt4kq1V7nYq2mZ8wXc3LrT5uPdE9hB6sJfKoG2RaVx' },
    agentMode: 'ask',
    positions: [position],
    orders: [{ id: 1, who: 'you', symbol: 'SOL', side: 'long', notional: 60, leverage: 3, stop: String(position.stop), target: String(position.target), why: null, orderId: 482913, error: null, at: t - 2700 }],
    activity: [deposit],
    today: day(25, position.upnl),
  }
  if (p === 'key') return funded
  if (p === 'proposal') {
    const stop = sol * 0.9835
    return {
      ...funded,
      positions: [],
      account: { balance: 25, equity: 25, available: 25, withdrawable: 25 },
      today: day(25),
      proposals: [{ id: 7, symbol: 'SOL', side: 'long', marginUsd: 20, leverage: 3, stop, target: sol * 1.033, worstUsd: 0.99, why: 'SOL is sitting on a level it held, with the 1-hour trend up. My stop goes just under the level.', at: t - 60, expiresAt: t + 540 }],
    }
  }
  return funded
}

/** What the preview's agent asks, as its own pages read a question (useHx().proposal). */
export function previewAsks(r: RealView): Proposal[] {
  if (process.env.NODE_ENV !== 'development') return []
  return r.proposals.map(p => {
    const size = p.marginUsd * p.leverage
    const entry = p.stop / 0.9835
    const best = p.target == null ? null : size * Math.abs(p.target / entry - 1) - size * 0.0014
    return { ...p, account: 'real', marketId: `pac-${p.symbol}`, bestUsd: best == null ? null : Math.round(best * 100) / 100, by: 'claude', was: null, meters: [], rule: null }
  })
}
