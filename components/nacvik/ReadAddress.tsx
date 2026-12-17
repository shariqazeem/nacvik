'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ReadLine } from '@/app/api/read/route'
import type { AddressRead } from '@/lib/live/readaddress'
import { SPRING } from './bits'
import { useHx } from './state'
import { Findings, FirstRules, ItsWords, Reading, ResultBlock, type ReadStage } from './Reveal'
import { Its, Lab } from './desk/kit'

/**
 * Read my trades by address (17 Dec, the clean round). Paste a Solana address that trades on Pacifica, and the agent
 * reads its public history in three stages: the fills counting in, one mark each; the result after fees drawn trade by
 * trade; then what pays, what costs and the rules it would start from. Each sentence opens on a tap. Nothing is saved.
 */

const looksLikeAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
const monthOf = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
/** "1–3×" stays on one line: a word joiner on each side of a dash between numbers. */
const keepRanges = (s: string) => s.replace(/(\d)–(\d)/g, '$1⁠–⁠$2')

export function ReadAddress() {
  const { v } = useHx()
  const [address, setAddress] = useState('')
  const [reading, setReading] = useState(false)
  const [stage, setStage] = useState<ReadStage>('fills')
  const [wait, setWait] = useState<string | null>(null)
  const [fills, setFills] = useState(0)
  const [who, setWho] = useState('')
  const [read, setRead] = useState<AddressRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function go(raw: string) {
    const a = raw.trim()
    if (!looksLikeAddress(a)) {
      setError('That isn’t a Solana address.')
      return
    }
    setError(null)
    setRead(null)
    setFills(0)
    setStage('fills')
    setWait(null)
    setWho(short(a))
    setReading(true)
    let failed: string | null = null
    try {
      const res = await fetch('/api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: a }) })
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null
        failed = j?.error ?? 'That didn’t work. Try again in a minute.'
        return
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      let ended = false
      const take = (line: ReadLine) => {
        if (line.step === 'queued') setWait(line.ahead === 1 ? '1 read ahead' : `${line.ahead} reads ahead`)
        else if (line.step === 'waiting') setWait(`Waiting ${line.seconds} s`)
        else if (line.step === 'fills') {
          setWait(null)
          setStage('fills')
          setFills(line.fills)
        } else if (line.step === 'orders') {
          setWait(null)
          setStage('orders')
        } else if (line.step === 'trades' || line.step === 'writing') {
          setWait(null)
          setStage('trades')
        } else if (line.step === 'done') {
          ended = true
          setFills(line.read.fills)
          setRead(line.read)
        } else if (line.step === 'error') {
          ended = true
          failed = line.error
        }
      }
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (line) take(JSON.parse(line) as ReadLine)
        }
      }
      if (!ended) failed = 'The read stopped before the end. Try again in a minute.'
    } catch {
      failed = 'That didn’t work. Try again in a minute.'
    } finally {
      // A read that fails goes back to the field, with the address still in it and what happened under it.
      if (failed) setError(failed)
      setReading(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void go(address)
  }
  const again = () => {
    setRead(null)
    setError(null)
    setFills(0)
    setAddress('')
    requestAnimationFrame(() => input.current?.focus())
  }

  // ---- 1. paste -----------------------------------------------------------------------------------------------
  if (!reading && !read)
    return (
      <div className="k-page" data-read-address>
        <div className="mx-auto max-w-[620px] px-4 lg:px-0 pt-7 lg:pt-24 pb-10">
          <Lab className="flex items-center gap-2">
            <Its /> Read your trades
          </Lab>
          <h1 className="k-disp mt-3">See how you trade.</h1>
          <form onSubmit={submit} className="mt-6" data-read-form>
            <input
              ref={input}
              value={address}
              onChange={e => setAddress(e.target.value)}
              onPaste={e => {
                const t = e.clipboardData.getData('text').trim()
                if (looksLikeAddress(t)) {
                  e.preventDefault()
                  setAddress(t)
                  void go(t)
                }
              }}
              placeholder="Solana address that trades on Pacifica"
              aria-label="Solana address"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full h-[52px] rounded-[6px] px-4 text-[16px] font-medium num outline-none focus:shadow-[inset_0_0_0_1.5px_var(--ink)]"
              style={{ background: 'var(--paper)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
              data-read-input
            />
            <motion.button whileTap={{ scale: 0.97 }} transition={SPRING} type="submit" className="k-btn w-full mt-2.5" style={{ height: 52, fontSize: 16 }} data-read-go>
              Read my trades
            </motion.button>
            {error && (
              <p className="mt-2.5 text-[14px] font-semibold" role="alert" data-read-error>
                {error}
              </p>
            )}
            <p className="k-small mt-2.5">Read only. Nothing is saved.</p>
          </form>
          <div className="flex flex-wrap gap-2 mt-6" aria-label="What comes back" data-read-chips>
            <span className="k-chip">What pays</span>
            <span className="k-chip">What costs</span>
            <span className="k-chip flex items-center gap-1.5">
              <Its /> Its first rules
            </span>
          </div>
          <p className="k-small mt-8">
            New to perps?{' '}
            <Link href="/trade?start" className="underline underline-offset-2">
              Start here
            </Link>
          </p>
        </div>
      </div>
    )

  // ---- 2. reading -----------------------------------------------------------------------------------------------
  if (reading || !read)
    return (
      <div className="k-page" data-read-address data-reading="1">
        <div className="mx-auto max-w-[620px] px-4 lg:px-0 pt-7 lg:pt-24 pb-10">
          <Reading who={<span data-read-who>{who}</span>} fills={fills} stage={stage} wait={wait} />
        </div>
      </div>
    )

  // ---- 3. the reveal ----------------------------------------------------------------------------------------------
  return <ReadReveal read={read} who={who} again={again} connected={Boolean(v.wallet)} connect={() => v.connect()} />
}

function ReadReveal({ read, who, again, connected, connect }: { read: AddressRead; who: string; again: () => void; connected: boolean; connect: () => void }) {
  const [drawn, setDrawn] = useState(read.results.length === 0)
  const [ringed, setRinged] = useState<number[]>([])
  const best = read.best.filter(f => f.impact > 0.005)
  const costs = read.mistakes.filter(f => f.impact < -0.005)
  // As the costs land, the trades behind the first one are ringed on the line.
  useEffect(() => {
    if (!drawn || !costs.length) return
    const id = window.setTimeout(() => setRinged(costs[0].trades), Math.min(2, best.length) * 95 + 320)
    return () => window.clearTimeout(id)
  }, [drawn]) // eslint-disable-line react-hooks/exhaustive-deps
  const none = read.trades === 0
  const head = (
    <Lab className="flex items-center gap-2 flex-wrap" style={{ letterSpacing: 0, textTransform: 'none', fontSize: 13 }}>
      <Its />
      <span className="k-num" style={{ color: 'var(--ink)' }} data-read-who>
        {who}
      </span>
      <span>
        · {read.trades === 1 ? '1 trade' : `${read.trades} trades`}
        {read.markets ? ` · ${read.markets === 1 ? '1 market' : `${read.markets} markets`}` : ''}
        {read.first ? ` · since ${monthOf(read.first)}` : ''}
      </span>
    </Lab>
  )
  const actions = (
    <div className="flex gap-2.5 mt-5" data-read-next>
      {connected ? (
        <Link href="/agent" className="k-btn flex-1" data-read-agent>
          Your agent
        </Link>
      ) : (
        <motion.button whileTap={{ scale: 0.97 }} transition={SPRING} type="button" onClick={connect} className="k-btn flex-1" data-read-connect>
          Connect this wallet
        </motion.button>
      )}
      <button type="button" onClick={again} className="k-btn line flex-1" data-read-again>
        Read another
      </button>
    </div>
  )
  const risk = <p className="k-small mt-3">Past trades, not a promise. You can lose what you put in.</p>

  if (none)
    return (
      <div className="k-page" data-read-address data-read-none>
        <div className="mx-auto max-w-[620px] px-4 lg:px-0 pt-7 lg:pt-24 pb-10">
          {head}
          <div className="mt-3 k-loud xl">
            0
          </div>
          <p className="text-[17px] font-semibold mt-2">No closed trade yet.</p>
          {actions}
        </div>
      </div>
    )

  return (
    <div className="k-page" data-read-address data-read-result>
      <div className="mx-auto max-w-[1180px] px-4 lg:px-10 pt-6 pb-12 lg:pt-20 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-6 lg:gap-14 lg:items-start">
        <div className="min-w-0">
          {head}
          <div className="mt-3">
            <ResultBlock net={read.net} results={read.results} wins={read.wins} ringed={ringed} onDrawn={() => setDrawn(true)} />
          </div>
          {!read.complete && <p className="k-small mt-3">Its newest {read.fills.toLocaleString('en-US')} fills.</p>}
        </div>
        <div className="min-w-0 lg:pt-8">
          <Findings best={best} mistakes={costs} landed={drawn} />
          {drawn && (
            <>
              <FirstRules rules={read.rules} needed={read.needed} k0={Math.min(2, best.length) + Math.min(2, costs.length)} />
              <ItsWords sentence={read.sentence && keepRanges(read.sentence)} />
              {actions}
              {risk}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
