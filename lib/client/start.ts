'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { cleanState, START_N, type StartAnswers, type StartState } from '@/lib/course/start'
import { post, useSession } from './hooks'

/**
 * Start here, as you go: kept in this browser from the first step, and on your account once you connect, where your
 * agent practises the strategy your answers wrote (lib/agent/start.ts). The newer of the two wins when you connect.
 */

const KEY = 'nacvik.start.v1'
const EMPTY: StartState = { step: 0, answers: {}, skipped: false }
let cur: StartState | null = null
const subs = new Set<() => void>()

function read(): StartState {
  if (cur) return cur
  if (typeof window === 'undefined') return EMPTY
  try {
    cur = cleanState(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    cur = EMPTY
  }
  return cur
}

let account: string | null = null
function write(next: StartState) {
  cur = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Private mode: kept for this visit.
  }
  subs.forEach(f => f())
  if (account) void post('/api/learn/start', next).catch(() => {})
}

const subscribe = (f: () => void) => (subs.add(f), () => subs.delete(f))
const begun = (s: StartState) => s.step > 0 || Object.keys(s.answers).length > 0 || s.skipped

/** Where you are in Start here, and the ways to move: answer, go to a step, finish or skip. */
export function useStart() {
  const s = useSyncExternalStore(subscribe, read, () => EMPTY)
  const session = useSession()
  const wallet = session.data?.wallet && !session.data.guest ? session.data.wallet : null
  const qc = useQueryClient()
  // Whether the account's copy has been read: until then a new browser would show step 1, then jump to yours.
  // At most 2.5 s, then it shows what this browser has.
  const [synced, setSynced] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setSynced(true), 2500)
    return () => clearTimeout(id)
  }, [])

  // On connecting: the account's Start here if it's further along, else this browser's goes to the account.
  useEffect(() => {
    account = wallet
    if (!wallet) return
    let gone = false
    fetch('/api/learn/start', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((b: { start: StartState | null } | null) => {
        if (!gone) setSynced(true)
        if (gone || !b) return
        const here = read()
        const there = b.start ? cleanState(b.start) : null
        if (there && (there.step > here.step || (there.step === here.step && Object.keys(there.answers).length >= Object.keys(here.answers).length))) {
          cur = there
          try {
            localStorage.setItem(KEY, JSON.stringify(there))
          } catch {}
          subs.forEach(f => f())
        } else if (begun(here)) void post('/api/learn/start', here).then(() => qc.invalidateQueries({ queryKey: ['me'] })).catch(() => {})
      })
      .catch(() => !gone && setSynced(true))
    return () => {
      gone = true
    }
  }, [wallet, qc])

  return {
    ...s,
    begun: begun(s),
    done: s.step >= START_N,
    connected: wallet != null,
    /** This browser's place is final: signed out, or the account's copy has answered (or 2.5 s passed). */
    synced: !session.isLoading && (wallet == null || synced),
    /** Keeps an answer, and moves on when `next` says so. */
    answer: (a: StartAnswers, next = false) => write({ ...s, answers: { ...s.answers, ...a }, step: next ? Math.min(START_N, s.step + 1) : s.step, skipped: false }),
    go: (step: number) => write({ ...s, step: Math.max(0, Math.min(START_N, step)), skipped: false }),
    /** All of it is done, with the last answer when there's one. */
    finish: (a: StartAnswers = {}) => write({ ...s, answers: { ...s.answers, ...a }, step: START_N, skipped: false }),
    skip: () => write({ ...s, skipped: true }),
    restart: () => write({ ...EMPTY }),
  }
}
export type StartHook = ReturnType<typeof useStart>
