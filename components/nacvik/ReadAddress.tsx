'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { useRef, useState, type FormEvent } from 'react'
import type { ReadLine } from '@/app/api/read/route'
import type { AddressRead } from '@/lib/live/readaddress'
import { Ring, SPRING, tone } from './bits'
import { money, ReadBody, type Row } from './Read'
import { useHx } from './state'
import { Lab, RuleRow } from './desk/kit'

/**
 * Read my trades by address. Paste a Solana address that trades on Pacifica: the agent reads its public
 * history and says how it trades, what pays, what costs, and the rules it would start from. The count climbs
 * as Pacifica's pages arrive and each line under it is the step the server is really on. Nothing is saved.
 */

const looksLikeAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
const monthOf = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
const rowsOf = (fs: AddressRead['best']): Row[] => fs.map(f => ({ title: f.title, usd: f.impact, trades: f.trades.length }))

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
/** "1–3×" stays on one line: a word joiner on each side of a dash between numbers. */
const keepRanges = (s: string) => s.replace(/(\d)–(\d)/g, '$1\u2060–\u2060$2')

/** What the server is doing now, in one line. */
function noteOf(line: ReadLine): string | null {
  switch (line.step) {
    case 'queued':
      return `${line.ahead === 1 ? 'One read' : `${line.ahead} reads`} ahead of yours. It reads one address at a time.`
    case 'waiting':
      return `Waiting about ${line.seconds} s for room in Pacifica’s rate limit.`
    case 'fills':
      return 'Reading its fills, a page at a time.'
    case 'orders':
      return 'Reading the orders around them, for the stops.'
    case 'trades':
      return `${line.trades} closed ${line.trades === 1 ? 'trade' : 'trades'} found. Working out what pays.`
    case 'writing':
      return 'Writing it in one sentence.'
    default:
      return null
  }
}

export function ReadAddress() {
  const { v } = useHx()
  const [address, setAddress] = useState('')
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState('Reading its fills, a page at a time.')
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
    setNote('Reading its fills, a page at a time.')
    setWho(short(a))
    setReading(true)
    try {
      const res = await fetch('/api/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: a }) })
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null
        setError(j?.error ?? 'That didn’t work. Try again in a minute.')
        return
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      let ended = false
      const take = (line: ReadLine) => {
        const n = noteOf(line)
        if (n) setNote(n)
        if (line.step === 'fills') setFills(line.fills)
        else if (line.step === 'done') {
          ended = true
          setFills(line.read.fills)
          setRead(line.read)
        } else if (line.step === 'error') {
          ended = true
          setError(line.error)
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
      if (!ended) setError('The read stopped before the end. Try again in a minute.')
    } catch {
      setError('That didn’t work. Try again in a minute.')
    } finally {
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

  const started = reading || read != null
  const none = read != null && read.trades === 0
  const result = read != null && !none
  // What next: under the count on a desktop, under the read on a phone.
  const nextBox = reading ? null : (
    <div className="mt-6 lg:mt-8 rounded-[6px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-read-next>
      <p className="text-[15px] font-semibold leading-snug">
        {v.wallet ? 'Your agent learns from your own wallet’s trades.' : 'Connect this wallet, and your agent starts from these trades.'}
      </p>
      <p className="k-small mt-1">It practises with practice money first and tells you when it’s ready. Only you can unlock it.</p>
      <div className="mt-3 flex flex-wrap gap-2.5">
        {v.wallet ? (
          <Link href="/agent" className="k-btn" data-read-agent>
            Your agent
          </Link>
        ) : (
          <motion.button whileTap={{ scale: 0.97 }} transition={SPRING} type="button" onClick={() => v.connect()} className="k-btn" data-read-connect>
            Connect a wallet
          </motion.button>
        )}
        <button type="button" onClick={again} className="k-btn line" data-read-again>
          Read another address
        </button>
      </div>
    </div>
  )

  const form = (
    <form onSubmit={submit} className="mt-6 lg:mt-8 max-w-[560px]" data-read-form>
      <div className="flex flex-col sm:flex-row gap-2.5">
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
          placeholder="Your Solana address"
          aria-label="Solana address"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          className="min-w-0 w-full sm:w-auto sm:flex-1 h-[48px] shrink-0 rounded-[6px] px-3.5 text-[15px] font-medium num outline-none focus:shadow-[inset_0_0_0_1.5px_var(--ink)]"
          style={{ background: 'var(--paper)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
          data-read-input
        />
        <button type="submit" className="k-btn sm:px-6" disabled={reading} data-read-go>
          Read my trades
        </button>
      </div>
      {error && (
        <p className="mt-2.5 text-[14px] font-semibold" role="alert" data-read-error>
          {error}
        </p>
      )}
      <p className="k-small mt-2.5">Read only, from Pacifica’s public trade history. No wallet needed, and nothing is saved.</p>
    </form>
  )

  if (!started)
    return (
      <div className="k-page lg:max-w-[760px] lg:mx-auto" data-read-address>
        <div className="px-4 lg:px-0 pt-6 lg:pt-16 pb-10">
          <Lab className="flex items-center gap-2">
            <Ring size={10} /> Read your trades
          </Lab>
          <h1 className="k-disp mt-3">See how you trade.</h1>
          <p className="k-body mt-3 max-w-[520px]" style={{ color: 'var(--ink-2)' }}>
            Paste a Solana address that trades on Pacifica. Your <span style={{ color: 'var(--agent)' }}>agent</span> reads its trades and tells you what pays you, what costs you, and the rules it would start from.
          </p>
          {form}
          <p className="k-small mt-8">
            New to perps?{' '}
            <Link href="/trade?start" className="underline underline-offset-2">
              Start here
            </Link>
            , on the live chart with example money.
          </p>
        </div>
      </div>
    )

  return (
    <div className="k-page" data-read-address data-reading={reading ? '1' : undefined}>
      <div className="mx-auto max-w-[1180px] px-4 lg:px-10 pt-6 pb-12 lg:pt-14 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-7 lg:gap-14 lg:items-start">
        <div className="min-w-0">
          <div className="text-[13px] lg:text-[14px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
            <Ring size={10} live={reading} /> {reading ? 'Your agent is reading' : 'Your agent read'} <span data-read-who>{who}</span>
          </div>
          <div className="wide num text-[56px] lg:text-[88px] leading-[0.98] mt-2" data-read-fills>
            {fills.toLocaleString('en-US')}
          </div>
          <h1 className="sent text-[22px] lg:text-[28px] leading-[1.2] mt-1.5 [text-wrap:balance]">
            {reading || !read
              ? `${fills === 1 ? 'fill' : 'fills'} read so far, newest first.`
              : none
                ? `${fills === 1 ? 'fill' : 'fills'} read, and no closed trade among them yet.`
                : `${fills === 1 ? 'fill' : 'fills'} read: ${read.trades} ${read.trades === 1 ? 'trade' : 'trades'}${read.markets ? ` in ${read.markets} ${read.markets === 1 ? 'market' : 'markets'}` : ''}${read.first ? `, back to ${monthOf(read.first)}` : ''}.`}
          </h1>
          <p className="text-[15px] lg:text-[17px] leading-snug mt-2 font-medium" style={{ color: 'var(--ink-2)' }} data-read-phase>
            {reading ? note : read?.complete ? 'Its whole history, read only. Nothing was saved.' : 'Its most recent trades, read only. Nothing was saved.'}
          </p>
          {error && (
            <p className="mt-3 text-[15px] font-semibold" role="alert" data-read-error>
              {error}
            </p>
          )}
          {nextBox && <div className={result ? 'hidden lg:block' : undefined}>{nextBox}</div>}
        </div>
        <div className="min-w-0">
          {reading ? (
            <div aria-hidden data-read-wait>
              <span className="skel block h-[24px] w-[88%]" />
              <span className="skel block h-[24px] w-[64%] mt-2" />
              <span className="skel block h-[14px] w-[40%] mt-6" />
              <span className="skel block h-[40px] w-full mt-2" />
              <span className="skel block h-[40px] w-full mt-1.5" />
              <span className="skel block h-[14px] w-[48%] mt-5" />
              <span className="skel block h-[40px] w-full mt-2" />
            </div>
          ) : read && !none ? (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} data-read-result>
              <ReadBody sentence={read.sentence && keepRanges(read.sentence)} edge={rowsOf(read.best)} leaks={rowsOf(read.mistakes)} net={read.net} trades={read.trades} big />
              <div className="mt-7" data-read-rules>
                <div className="text-[12.5px] lg:text-[13px] font-semibold pb-1.5" style={{ color: 'var(--ink-3)' }}>
                  The rules your agent would start from
                </div>
                {read.rules.length ? (
                  <div style={{ borderTop: '1px solid var(--line)' }}>
                    {read.rules.map(r => (
                      <RuleRow key={r.key} flush r={r.text} f={r.why ?? 'Where your trades say nothing yet, it starts here.'} v={r.impact != null ? money(r.impact) : undefined} tone={r.impact != null ? tone(r.impact) : undefined} />
                    ))}
                  </div>
                ) : (
                  <p className="text-[15px] font-medium pt-2" style={{ color: 'var(--ink-2)', borderTop: '1px solid var(--line)' }}>
                    {read.needed} more closed {read.needed === 1 ? 'trade' : 'trades'}, and it writes them.
                  </p>
                )}
              </div>
              <p className="k-small mt-6">How this account has traded, not a promise of how it will. You can lose what you put in.</p>
              {nextBox && <div className="lg:hidden">{nextBox}</div>}
            </motion.div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
