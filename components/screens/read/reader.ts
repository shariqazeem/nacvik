'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReadLine } from '@/app/api/read/route'
import { byWeight, coinsOf, type Coins } from '@/lib/agent/chance'
import type { Finding } from '@/lib/agent/learn'
import type { Example } from '@/lib/example'
import type { AddressRead } from '@/lib/live/readaddress'
import { legOf } from '../account/wire'
import { foundIn } from './found'
import type { Went } from './line'

/** Someone's trades, read: what came of them, and what they show. */
export type Known = {
  /** Another one each time, so what's shown of the last one goes. */
  key: string
  /** A short address, or null for the example's trader. */
  who: string | null
  /** Closed ones, oldest first. */
  trades: Went[]
  wins: number
  /** After every fee. */
  net: number
  /** How often coin flips would do as well (lib/agent/chance.ts), or null with too few trades to say. */
  coins: Coins | null
  /** What pays and what costs: first what's more than luck, then what could be. */
  found: Finding[]
  markets: number
  /** When the first of them opened, in milliseconds. */
  first: number | null
  /** The fills they were made of, and whether that's all there are. */
  fills: number
  complete: boolean
}

/** Where a read has got: what it's waiting for, or what it's reading now. */
export type On = { fills: number; at: 'fills' | 'orders' | 'trades'; waits: string | null }

export type Reader = { is: 'start'; wrong: string | null } | { is: 'reading'; who: string; on: On } | { is: 'known'; known: Known }

export const looksLikeAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

const STOPPED = 'The read stopped before the end. Try again in a minute.'
const FAILED = 'That didn’t work. Try again in a minute.'

let reads = 0
export function known(who: string, r: AddressRead): Known {
  // How each one went on the way isn't in it, only what it came to: its loop bends as much as it made or lost, beside the others.
  const usual = r.results.map(t => Math.abs(t.pnl)).sort((a, b) => a - b)[r.results.length >> 1] || 1
  return {
    key: `${who} ${++reads}`,
    who,
    trades: r.results.map(t => ({ ...t, went: null, path: [0, Math.max(-1.5, Math.min(2.5, t.pnl / usual))] })),
    wins: r.wins,
    net: r.net,
    coins: r.coins,
    found: [...r.best, ...r.mistakes].sort(byWeight),
    markets: r.markets,
    first: r.first,
    fills: r.fills,
    complete: r.complete,
  }
}

/** The example's trader, in the same shape. */
export function knownOf(ex: Example): Known {
  const { closed, stats } = ex.me.you
  const [pays, costs] = foundIn(ex.me.agent.learned, 3)
  const list = [...closed].sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0))
  return {
    key: `example ${++reads}`,
    who: null,
    trades: list.map(p => ({ id: p.id, symbol: p.symbol, pnl: p.pnl ?? 0, at: (p.closed_at ?? 0) * 1000, went: legOf(p, 'you', ex.paths.you[p.id]).went, path: ex.paths.you[p.id] ?? [0, 0] })),
    wins: stats.wins,
    net: stats.pnl,
    coins: coinsOf(list),
    found: [...pays, ...costs].sort(byWeight),
    markets: new Set(list.map(p => p.symbol)).size,
    first: list.length ? Math.min(...list.map(p => p.opened_at)) * 1000 : null,
    fills: list.length * 2,
    complete: true,
  }
}

/**
 * Reads anyone's trades by their address (POST /api/read, which says how far it is as it goes). The address goes in the
 * request's body and nowhere else: not in this page's own address, not in a log. Nothing is saved.
 */
export function useReader() {
  const [state, setState] = useState<Reader>({ is: 'start', wrong: null })
  const going = useRef<AbortController | null>(null)
  useEffect(() => () => going.current?.abort(), [])

  const read = useCallback(async (address: string) => {
    if (!looksLikeAddress(address)) return setState({ is: 'start', wrong: 'That isn’t a Solana address.' })
    going.current?.abort()
    const own = (going.current = new AbortController())
    const who = short(address)
    let on: On = { fills: 0, at: 'fills', waits: null }
    const say = (s: Reader) => own === going.current && !own.signal.aborted && setState(s)
    const now = (change: Partial<On>) => {
      on = { ...on, waits: null, ...change }
      say({ is: 'reading', who, on })
    }
    now({})
    let end: Reader | null = null
    const take = (l: ReadLine) => {
      if (l.step === 'queued') now({ waits: l.ahead === 1 ? 'One read is ahead of this one.' : `${l.ahead} reads are ahead of this one.` })
      else if (l.step === 'waiting') now({ waits: `Pacifica lets it go on in ${l.seconds} s.` })
      else if (l.step === 'fills') now({ at: 'fills', fills: l.fills })
      else if (l.step === 'orders') now({ at: 'orders' })
      else if (l.step === 'trades') now({ at: 'trades' })
      else if (l.step === 'done') end = { is: 'known', known: known(who, l.read) }
      else if (l.step === 'error') end = { is: 'start', wrong: l.error }
    }
    try {
      const res = await fetch('/api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }), signal: own.signal })
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null
        return say({ is: 'start', wrong: j?.error ?? FAILED })
      }
      const from = res.body.getReader()
      const dec = new TextDecoder()
      let rest = ''
      for (;;) {
        const { value, done } = await from.read()
        if (done) break
        const lines = (rest + dec.decode(value, { stream: true })).split('\n')
        rest = lines.pop()!
        for (const l of lines) if (l.trim()) take(JSON.parse(l) as ReadLine)
      }
      if (rest.trim()) take(JSON.parse(rest) as ReadLine)
      say(end ?? { is: 'start', wrong: STOPPED })
    } catch {
      say({ is: 'start', wrong: FAILED })
    }
  }, [])

  /** Back to the field, with what was typed still in it. */
  const back = useCallback(() => {
    going.current?.abort()
    going.current = null
    setState({ is: 'start', wrong: null })
  }, [])
  const show = useCallback((k: Known) => {
    going.current?.abort()
    going.current = null
    setState({ is: 'known', known: k })
  }, [])
  return { state, read, back, show }
}
