'use client'

import { useEffect, useRef, useState } from 'react'
import type { Answer, AnswerResult, Proposal } from '@/lib/client/agent'
import { fateOf, lastLine, type Reading } from './fate'
import { backOf, type Said } from './line'
import { LONG, usePast } from './press'
import { createSent, hear, useSent, type Going } from './sent'

/**
 * What you answer when your agent asks, and what becomes of it. Its question stays on the screen until the trade it's
 * about is open, or until it's known that it isn't. A correction changes the question, and it remembers it.
 */

/** Its questions you said yes to, on their way, each on its own market. */
const yeses = createSent<Going & { p: Proposal }>()
/** For someone who isn't looking at it, while nobody knows. */
const UNSURE = 'The exchange hasn’t answered yet. Your account will show whether its trade opened.'

/** How long its last word stays once the question is settled. */
const STAYS = 20_000

const wordsOf = (e: unknown, or: string) => (e instanceof Error && e.message ? e.message : or)

export function useAsk(o: {
  marketId: string
  /** Whose account it asks about. */
  whose: string
  /** What it asks about this market now. */
  asked: Proposal | null
  /** What the account says. */
  account: Reading
  /** Something lies over the page. */
  covered: boolean
  respond: (p: Proposal, a: Answer) => Promise<AnswerResult>
}) {
  const { asked, account, respond, whose } = o
  const of = `${whose}:${o.marketId}`
  const all = useSent(yeses, of, o.covered)
  const last = all[of]
  const sent = last?.is === 'going' ? last : null
  const slow = usePast(sent?.at ?? null, LONG)
  const [busy, setBusy] = useState<{ id: number; a: Answer } | null>(null)
  const [no, setNo] = useState<{ id: number; words: string } | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const p = sent?.p ?? asked

  useEffect(() => {
    if (!said || said.id != null) return
    const t = setTimeout(() => setSaid(null), STAYS)
    return () => clearTimeout(t)
  }, [said])

  // It ran out while it stood there, and you hadn't answered.
  const was = useRef<Proposal | null>(null)
  const answered = useRef<number | null>(null)
  useEffect(() => {
    const last = was.current
    was.current = asked
    if (last && asked?.id !== last.id && answered.current !== last.id && Date.now() / 1000 >= last.expiresAt - 1) setSaid({ id: null, why: `Its ${last.symbol} question ran out`, more: `It won’t ask about ${last.symbol} for half an hour` })
  }, [asked])

  const answer = async (a: Answer) => {
    if (!p || busy?.id === p.id || yeses.all()[of]?.is === 'going') return
    setNo(null)
    if (a !== 'place') {
      setBusy({ id: p.id, a })
      try {
        const r = await respond(p, a)
        if (a === 'skip' || a === 'wait-trend') answered.current = p.id
        setSaid(backOf(a, p, r))
      } catch (e) {
        setNo({ id: p.id, words: wordsOf(e, 'That didn’t reach it. Try again.') })
      }
      return setBusy(b => (b?.id === p.id ? null : b))
    }
    answered.current = p.id
    // What it made of your correction stays while this is on its way: other words would move the page under your finger.
    setSaid(s => (s?.id === p.id ? s : null))
    // By the time it's answered you may be on another market, or another page: from here on only `mine` is spoken to.
    const mine = yeses.send(of, { of, symbol: p.symbol, whose, after: lastLine(account.orders), p })
    try {
      await respond(p, a)
      mine.taken()
    } catch (e) {
      const words = wordsOf(e, 'The order didn’t go through.')
      if (fateOf(words) === 'unknown') mine.unsure(UNSURE)
      else mine.refused(words)
    }
  }
  // What the account says about it, each time it's read.
  useEffect(() => hear(yeses, 'agent', whose, account, s => `Its ${s.symbol} ${s.p.side} is open`), [all, whose, account])

  return {
    /** The question on the screen: also while your yes to it is on its way. */
    p,
    answer,
    /** The correction that's on its way, for the question on the screen. */
    busy: busy?.id === p?.id ? (busy?.a ?? null) : null,
    going: sent ? (slow || (sent.ended != null && !sent.taken) ? ('checking' as const) : ('opening' as const)) : null,
    /** The exchange said it has it, and your account doesn't show it yet. */
    taken: !!sent?.taken,
    /** Why a correction didn't go, about the question that still stands. */
    no: no && no.id === p?.id ? no.words : null,
    /** Your yes was refused, and nothing was sent. */
    failed: last?.is === 'not' && last.words ? { p: last.p, words: last.words } : null,
    forget: () => yeses.forget(of),
    said,
  }
}
export type AskState = ReturnType<typeof useAsk>
