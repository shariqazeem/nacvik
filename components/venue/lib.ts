'use client'

import { createContext, useContext } from 'react'
import { levels } from '@/lib/ta/structure'
import type { Candle } from '@/lib/markets/types'
import { levelWas, type LevelWas } from '@/lib/levels'

/** Small things more than one page needs: the levels on a chart, an address in short, and your declaration. */

/** Whether someone without a wallet may trade with practice money here: this server's switch (lib/open.ts). */
export const StrangersTry = createContext(false)
export const useStrangersTry = () => useContext(StrangersTry)
/** Whether they may type how they trade, and see what that did (lib/open.ts). */
export const WordsOpen = createContext(true)
export const useWordsOpen = () => useContext(WordsOpen)
/** What Nacvik takes of an order (lib/live/builder.ts), for someone whose account nobody has read yet. Null where it takes nothing. */
export const OurFee = createContext<{ fee: number; words: string } | null>(null)

// ---- the agent's read of a chart -----------------------------------------------------------------

export type AgentLevel = { price: number; role: 'support' | 'resistance'; touches: number; was: LevelWas; at: number[] }
export type AgentRead = { support: AgentLevel | null; resistance: AgentLevel | null; days: number }

/**
 * The same read the agent makes when it trades (lib/agent/read.ts): levels price respected at least twice
 * on the hourly chart, the nearest below and above. Real candles, so the magenta lines are real.
 */
export function agentRead(h1: Candle[] | undefined, price: number | null): AgentRead | null {
  if (!h1 || h1.length < 40 || price == null) return null
  const win = h1.slice(-130)
  const found = levels(win).filter(l => l.touches >= 2)
  const toLevel = (l: (typeof found)[number] | undefined, role: AgentLevel['role']): AgentLevel | null =>
    l ? { price: l.price, role, touches: l.touches, was: levelWas(l), at: l.points.map(p => win[p.i]?.ts).filter((t): t is number => typeof t === 'number') } : null
  const sup = found.filter(l => l.price < price).sort((a, b) => b.price - a.price)[0]
  const res = found.filter(l => l.price > price).sort((a, b) => a.price - b.price)[0]
  const days = Math.max(1, Math.round((win[win.length - 1].ts - win[0].ts) / 86_400_000))
  return { support: toLevel(sup, 'support'), resistance: toLevel(res, 'resistance'), days }
}

export const shortAddr = (s: string, a = 4, b = 4) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s)
export const solscanTx = (tx: string) => `https://solscan.io/tx/${tx}`

/**
 * The real-money declaration: 18 or older, and not living where Pacifica isn't available. Self-declared
 * once per wallet on this device, on the first real-money step (Add USDC or Approve trading). Never in practice.
 */
const declaredKey = (wallet: string | null | undefined) => `nv-declared-${wallet ?? 'wallet'}`
export function isDeclared(wallet: string | null | undefined): boolean {
  try {
    return window.localStorage.getItem(declaredKey(wallet)) === '1'
  } catch {
    return false
  }
}
export function setDeclared(wallet: string | null | undefined, on: boolean) {
  try {
    if (on) window.localStorage.setItem(declaredKey(wallet), '1')
    else window.localStorage.removeItem(declaredKey(wallet))
  } catch {}
}
