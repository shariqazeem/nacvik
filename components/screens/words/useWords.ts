'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useHx } from '@/components/app/state'
import { wrong as wrongOf } from '@/components/ui/kit'
import { useStrangersTry } from '@/components/venue/lib'
import type { LeftOut, TaughtRule } from '@/lib/agent/taught'
import { useGiveWords, useReadWords, useTaught, useTestWords } from '@/lib/client/agent'
import { useClaimTry, useTryRun, useTryWords } from '@/lib/client/try'

/** As much as it reads (lib/agent/taught.ts, WORDS_MAX). */
export const MOST = 600

/** One for each way it goes in: something to change into your own, not advice on what to trade. */
export const STARTS = [
  { name: 'A breakout', words: 'Buy when price closes above the last 24 hours’ high, and short when it closes below the low. Stop 1.5%, take profit 4%. Any pair.' },
  { name: 'A dip in a trend', words: 'Buy a dip while the 1-hour trend is up, and short a bounce while it’s down. Stop 1.5%, take profit 3%. After a loss, wait an hour.' },
  { name: 'An RSI turn', words: 'Buy when RSI falls under 30 and turns back up. Long only. Stop 2%, take profit 4%, at most two trades a day.' },
  { name: 'Two averages', words: 'Buy when the 9 EMA crosses above the 21 EMA on the 1-hour chart, while price is above the 200 EMA. Stop 1.5%, take profit 3%.' },
  { name: 'A level', words: 'Buy at a level price has held before, only while the 1-hour trend is up. 2×, stop 1%, take profit 3%.' },
]

/** What it read: the rules it would trade by, and what it left out. A draft of your agent's has a number; one you only tried doesn't. */
export type Read = { id: number | string; words: string; rules: TaughtRule[]; leftOut: LeftOut[] }

/** Your words outlive a reload, and a trip to your wallet and back; so does what it read in them, for as long as the server has it. */
const KEY = 'nv-words'
type Kept = { text: string; tried?: { id: string; at: number } }
const load = (): Kept | null => {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null
    return k && typeof k.text === 'string' ? k : null
  } catch {
    return null
  }
}
const save = (k: Kept | null) => {
  try {
    if (k) sessionStorage.setItem(KEY, JSON.stringify(k))
    else sessionStorage.removeItem(KEY)
  } catch {}
}
const HALF_HOUR = 30 * 60_000

export function useWords() {
  const h = useHx()
  const { v } = h
  /** There's an agent of yours to give it to. */
  const yours = v.signedIn && !v.guest && !h.demo && v.preview == null
  const given = useTaught().data
  const readIt = useReadWords()
  const tryIt = useTryWords()
  const claim = useClaimTry()
  const giveIt = useGiveWords()

  const [text, set] = useState('')
  const [read, setRead] = useState<Read | null>(null)
  const [ask, setAsk] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  /** Without a wallet it reads nothing here: this server says so at once, and it said so to your words if that has changed since. */
  const open = useStrangersTry()
  const [closed, setClosed] = useState(false)
  const typed = useRef(false)

  const setText = useCallback((t: string) => {
    typed.current = true
    set(t)
    setAsk(null)
    setWrong(null)
    save(t.trim() ? { text: t } : null)
  }, [])

  // It opens on what you last wrote here, or on the words your agent has.
  useEffect(() => {
    const k = load()
    if (k) (typed.current = true), set(k.text)
  }, [])
  useEffect(() => {
    if (!typed.current && yours && given?.words) set(given.words)
  }, [given?.words, yours])

  const send = async (): Promise<boolean> => {
    const words = text.replace(/\s+/g, ' ').trim()
    if (words.length < 6 || readIt.isPending || tryIt.isPending) return false
    setAsk(null)
    setWrong(null)
    try {
      if (yours) {
        const r = await readIt.mutateAsync(words)
        if ('ask' in r) return setAsk(r.ask), false
        setRead(r.draft)
      } else {
        const r = await tryIt.mutateAsync(words)
        if ('ask' in r) return setAsk(r.ask), false
        setRead({ ...r.tried, words })
        save({ text, tried: { id: r.tried.id, at: Date.now() } })
      }
      return true
    } catch (e) {
      const say = wrongOf(e)
      if (!yours && /^Connect a wallet/.test(say)) setClosed(true)
      setWrong(say)
      return false
    }
  }

  // You connected: what you tried is your agent's now, to give it or not.
  const claimed = useRef<string | null>(null)
  const [coming, setComing] = useState(false)
  useEffect(() => {
    if (!yours) return
    setClosed(false)
    const t = load()?.tried
    if (!t || Date.now() - t.at > HALF_HOUR || claimed.current === t.id) return
    claimed.current = t.id
    setComing(true)
    claim.mutate(t.id, {
      onSuccess: r => {
        setRead(r.draft)
        save({ text: r.draft.words })
      },
      // It's gone from there: your words are still here to read again.
      onError: () => {
        setRead(null)
        save({ text: load()?.text ?? '' })
      },
      onSettled: () => setComing(false),
    })
  }, [yours]) // eslint-disable-line react-hooks/exhaustive-deps

  const own = useTestWords(yours && typeof read?.id === 'number' ? read.id : null)
  const its = useTryRun(typeof read?.id === 'string' ? read.id : null)
  const test = typeof read?.id === 'number' ? own : its

  const give = async (): Promise<boolean> => {
    if (typeof read?.id !== 'number') return false
    setWrong(null)
    try {
      await giveIt.mutateAsync(read.id)
      save(null)
      return true
    } catch (e) {
      setWrong(wrongOf(e))
      return false
    }
  }

  return {
    yours,
    text,
    setText,
    read,
    ask,
    wrong,
    closed: closed || (v.known && !yours && !open),
    coming,
    reading: readIt.isPending || tryIt.isPending,
    /** Undefined while it's being tried, null when it couldn't be. */
    run: read && !test.data?.reading ? test.data?.run : undefined,
    /** It needs prices from further back first, and is reading them. */
    older: Boolean(read && test.data?.reading),
    failed: test.isError,
    send,
    give,
  }
}
