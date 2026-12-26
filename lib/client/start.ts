'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { cleanState, type StartAnswers, type StartState } from '@/lib/course/start'
import { post, useSession } from './hooks'

/**
 * What you answered in the first lessons, or showed in your practice trades: kept in this browser, and on your account
 * once you connect, where your agent practises the strategy it wrote (lib/agent/start.ts). The newer of the two wins when
 * you connect.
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

export function useStart() {
  const s = useSyncExternalStore(subscribe, read, () => EMPTY)
  const session = useSession()
  const wallet = session.data?.wallet && !session.data.guest ? session.data.wallet : null
  const qc = useQueryClient()

  // On connecting: the account's, if they're further along, else this browser's go to the account.
  useEffect(() => {
    account = wallet
    if (!wallet) return
    let gone = false
    fetch('/api/learn/start', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((b: { start: StartState | null } | null) => {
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
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [wallet, qc])

  return { ...s, answer: (a: StartAnswers) => write({ ...s, answers: { ...s.answers, ...a }, skipped: false }) }
}
