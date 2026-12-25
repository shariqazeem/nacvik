import { useCallback, useSyncExternalStore } from 'react'
import { reach } from '@/lib/client/hooks'

/**
 * One question at a time, and its answer as it writes it. It's kept outside the page, so opening a trade it named and
 * coming back finds the answer where it was, still being written if it was.
 */
export type Asked = {
  /** Whose agent it was: another account starts with nothing asked. */
  who: string
  q: string
  a: string
  state: 'waiting' | 'writing' | 'done'
  /** Why there's no answer, or no more of it. */
  no: string | null
}

export const MOST = 400

let now: Asked | null = null
let on: AbortController | null = null
const ears = new Set<() => void>()
const put = (x: Asked | null) => {
  now = x
  ears.forEach(f => f())
}
const hear = (f: () => void) => {
  ears.add(f)
  return () => void ears.delete(f)
}

/** What it writes, without the marks it might write it in (the server takes most of them out already). */
const tidy = (t: string) => t.replace(/\*\*|__|`/g, '').replace(/^#{1,6}\s*/gm, '').replace(/^\s*[-*•]\s+/gm, '').replace(/\n{3,}/g, '\n\n')

async function ask(who: string, q: string) {
  on?.abort()
  const c = (on = new AbortController())
  const mine = () => on === c
  put({ who, q, a: '', state: 'waiting', no: null })
  let a = ''
  try {
    const r = await reach('/api/agent/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q, history: [] }), signal: c.signal })
    if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Your agent didn’t answer. Try again.')
    const [reader, dec] = [r.body.getReader(), new TextDecoder()]
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      a += dec.decode(value, { stream: true })
      if (mine() && a.trim()) put({ who, q, a: tidy(a), state: 'writing', no: null })
    }
    if (mine()) put({ who, q, a: tidy(a).trim(), state: 'done', no: a.trim() ? null : 'Your agent didn’t answer. Try again.' })
  } catch (e) {
    if (!mine()) return
    // You stopped it: what it had written stays.
    const stopped = e instanceof DOMException && e.name === 'AbortError'
    // A TypeError is the connection going in the middle of it.
    put({ who, q, a: tidy(a).trim(), state: 'done', no: stopped ? null : e instanceof TypeError ? 'The connection dropped while it was answering. Ask again.' : e instanceof Error && e.message ? e.message : 'Your agent didn’t answer. Try again.' })
  } finally {
    if (mine()) on = null
  }
}

/** An example's own answer (example.ts), once the example is here: nothing is sent, and it comes in as your agent's does. */
async function tell(who: string, q: string, answer: () => string | null) {
  on?.abort()
  const c = (on = new AbortController())
  const pause = (ms: number) => new Promise(f => setTimeout(f, ms))
  put({ who, q, a: '', state: 'waiting', no: null })
  await pause(650)
  while (on === c && !c.signal.aborted && answer() == null) await pause(150)
  const words = answer()?.match(/\S+\s*/g) ?? []
  let said = 0
  while (on === c && !c.signal.aborted && said < words.length) {
    said = Math.min(words.length, said + 2)
    put({ who, q, a: words.slice(0, said).join(''), state: 'writing', no: null })
    await pause(60)
  }
  if (on !== c) return
  put({ who, q, a: words.slice(0, said).join('').trim(), state: 'done', no: null })
  on = null
}

export function useAsk(who: string | null) {
  const last = useSyncExternalStore(hear, () => now, () => null)
  return {
    last: last && last.who === who ? last : null,
    ask: useCallback((q: string) => void (who && ask(who, q)), [who]),
    tell: useCallback((q: string, answer: () => string | null) => void (who && tell(who, q, answer)), [who]),
    stop: useCallback(() => on?.abort(), []),
    clear: useCallback(() => {
      on?.abort()
      on = null
      put(null)
    }, []),
  }
}
