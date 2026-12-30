'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useHx } from '@/components/app/state'
import { tell, wrong as wrongOf } from '@/components/ui/kit'
import { useWordsOpen } from '@/components/venue/lib'
import { SETUPS } from '@/lib/agent/setups'
import type { LeftOut, TaughtRule } from '@/lib/agent/taught'
import { typedKey, type TypedKey } from '@/lib/alertplace'
import { useGiveWords, useReadWords, useTaught, useTestWords } from '@/lib/client/agent'
import { onWords, useAlerts } from '@/lib/client/alerts'
import { refused, surely } from '@/lib/client/hooks'
import { canShow } from '@/lib/client/push'
import { useClaimTry, useOpenWords, useTryRun, useTryWords } from '@/lib/client/try'

/** As much as it reads (lib/agent/taught.ts, WORDS_MAX). */
export const MOST = 600

/** What you could begin from: the setups it comes with, to change into your own. */
export const STARTS = SETUPS

/** What it read: the rules it would trade by, and what it left out. A draft of your agent's has a number; one you only tried doesn't. `on`: your agent trades by it already. */
export type Read = { id: number | string; words: string; rules: TaughtRule[]; leftOut: LeftOut[]; alert: TypedKey; on?: boolean }

/** Your words outlive a reload, and a trip to your wallet and back; so does what it read in them, for as long as the server has it. */
const KEY = 'nv-words'
type Kept = { text: string; tried?: { id: string; at: number }; /** The alert that's on the words it read last: changed, they can take it along. */ rang?: TypedKey }
const load = (): Kept | null => {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null
    return k && typeof k.text === 'string' ? k : null
  } catch {
    return null
  }
}
const save = (k: Kept | null) => {
  const rang = k?.rang ?? load()?.rang
  try {
    if (k || rang) sessionStorage.setItem(KEY, JSON.stringify({ text: '', ...k, rang }))
    else sessionStorage.removeItem(KEY)
  } catch {}
}
const HALF_HOUR = 30 * 60_000
/** Its page opens on these words, to change them. */
export const fillWords = (text: string) => save({ text })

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
  const alerts = useAlerts('', !h.demo && v.preview == null, null, tell)
  /** The alert that's on these words. */
  const rings = onWords(alerts.all, read?.alert)
  /** The one on the words you've changed since: it goes on for those, until you say it goes along. Also after a look at the chart, or a reload. */
  const [was, setWas] = useState<TypedKey | null>(null)
  const left = rings ? null : onWords(alerts.all, was)
  const rang = rings?.key
  useEffect(() => {
    if (!rang) return
    setWas(rang)
    save({ ...(load() ?? { text: '' }), rang })
  }, [rang])
  const [ask, setAsk] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  /** Without a wallet it reads nothing here: this server says so at once, and it said so to your words if that has changed since. */
  const open = useWordsOpen()
  const [closed, setClosed] = useState(false)
  const typed = useRef(false)

  const setText = useCallback((t: string) => {
    typed.current = true
    set(t)
    setAsk(null)
    setWrong(null)
    setClosed(false)
    save(t.trim() ? { text: t } : null)
  }, [])

  // It opens on what you last wrote here, or on the words your agent has.
  useEffect(() => {
    const k = load()
    if (k?.text) (typed.current = true), set(k.text)
    if (k?.rang) setWas(k.rang)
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
      if (!yours && /connect a wallet/i.test(say)) setClosed(true)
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
    if (!t || claimed.current === t.id) return
    claimed.current = t.id
    /** It's gone from there: your words are still here to read again. What an alert opened meanwhile stays. */
    const gone = () => {
      setRead(r => (r?.id === t.id ? null : r))
      save({ text: load()?.text ?? '' })
    }
    if (Date.now() - t.at > HALF_HOUR) return gone()
    setComing(true)
    claim.mutate(t.id, {
      onSuccess: r => {
        setRead(r.draft)
        save({ text: r.draft.words })
      },
      onError: gone,
      onSettled: () => setComing(false),
    })
  }, [yours]) // eslint-disable-line react-hooks/exhaustive-deps

  // An alert on them led back here: they stand as they were read when you set it.
  const again = typedKey(useSearchParams().get('again'))
  const openIt = useOpenWords()
  const { mutateAsync: openAgain } = openIt
  /** Which one is open, or is over. */
  const [opened, setOpened] = useState<TypedKey | null>(null)
  /** It's still to be opened: no answer came, and a press asks again, or it's your wallet's and that isn't connected any more. */
  const [stuck, setStuck] = useState<'lost' | 'wallet' | null>(null)
  const [presses, setPresses] = useState(0)
  useEffect(() => {
    if (!again || h.demo) return
    let gone = false
    surely(() => openAgain(again)).then(
      r => {
        if (gone) return
        const x = 'draft' in r ? r.draft : r.tried
        typed.current = true
        set(x.words)
        setRead(x)
        if ('tried' in r) save({ text: x.words, tried: { id: r.tried.id, at: Date.now() } })
        setOpened(again)
      },
      e => {
        if (gone) return
        if ((e as { status?: number }).status === 401) {
          // What you tried before stays where it is: connected, this is what you came for.
          save({ text: load()?.text ?? '' })
          return setStuck('wallet')
        }
        setWrong(wrongOf(e))
        if (refused(e)) setOpened(again)
        else setStuck('lost')
      },
    )
    return () => {
      gone = true
    }
  }, [again, h.demo, openAgain, presses])
  const reopen = useCallback(() => {
    setStuck(null)
    setWrong(null)
    setPresses(n => n + 1)
  }, [])
  /** Opened as your wallet connects. While this page still thinks that it is, asking again would only get the same answer. */
  const had = useRef(yours)
  useEffect(() => {
    if (stuck === 'wallet' && yours && !had.current) reopen()
    had.current = yours
  }, [stuck, yours, reopen])

  // ---- your phone, each time it comes up ----
  const { known, followWords } = alerts
  /** The reading its alert was last held against. Set anew on another device meanwhile, it isn't this page's to change back. */
  const held = useRef<Read | null>(null)
  useEffect(() => {
    if (!read || !known || coming || held.current === read) return
    held.current = read
    // It was set on the same words as they were read then. What you read here is what it waits for.
    if (rings && rings.key !== read.alert) void surely(() => followWords(read.id)).catch(() => null)
  }, [read, known, coming, rings, followWords])
  /** On these words, or with `instead`, along from the ones before; or taken back when it's on. */
  const turnBell = async (instead?: TypedKey) => {
    if (!read) return
    setWrong(null)
    try {
      if (rings) return await alerts.unhear(rings.key)
      const key = await alerts.hearWords(read.id, instead)
      // Your own rules may have changed since it was read: it goes by them as they are now.
      if (key && key !== read.alert) setRead(r => r && { ...r, alert: key })
    } catch (e) {
      setWrong(wrongOf(e))
    }
  }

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
    /** Its words are on their way back, from an alert on them. */
    opening: again != null && !h.demo && opened !== again,
    /** They didn't come, and a press asks for them again. */
    reopen: stuck === 'lost' ? reopen : null,
    /** The alert is your wallet's, and they come once that's connected. */
    locked: stuck === 'wallet',
    /**
     * The alert on them. `can`: whether this browser could ring at all, or on an iPhone once Nacvik is on the Home Screen.
     * `move`: the one on your setup from before is still on, and goes along to this. Null where nothing is kept, in an example.
     */
    bell: h.demo || v.preview != null ? null : { on: rings, can: read ? canShow() : false, turn: () => turnBell(), move: left && (() => turnBell(left.key)) },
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
