'use client'

import { useRef, useState } from 'react'
import { AgentRing } from './AgentMarks'
import { cx } from '../ui'

/**
 * Ask your agent: it answers from your own record (your trades, the read when you took them, your reasons,
 * what it found), streamed as it writes. A few starting questions for when you don't know what to ask.
 */

const STARTERS = ['What’s my biggest mistake?', 'Which of my trades should I repeat?', 'Am I ready for real money?', 'What would you change about my last trade?']

type Turn = { role: 'user' | 'assistant'; text: string }

export function AskAgent({ trades }: { trades: number }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const stop = useRef<AbortController | null>(null)

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || busy) return
    setErr(null)
    setBusy(true)
    setQ('')
    const history = turns
    setTurns(t => [...t, { role: 'user', text }, { role: 'assistant', text: '' }])
    const ctrl = new AbortController()
    stop.current = ctrl
    try {
      const r = await fetch('/api/agent/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: text, history }), signal: ctrl.signal })
      if (!r.ok || !r.body) {
        const body = (await r.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? 'Your agent didn’t answer. Try again.')
      }
      const reader = r.body.getReader()
      const dec = new TextDecoder()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const chunk = dec.decode(value, { stream: true })
        setTurns(t => {
          const next = [...t]
          next[next.length - 1] = { role: 'assistant', text: next[next.length - 1].text + chunk }
          return next
        })
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErr(e instanceof Error ? e.message : 'Your agent didn’t answer. Try again.')
      setTurns(t => (t[t.length - 1]?.text ? t : t.slice(0, -2)))
    } finally {
      setBusy(false)
      stop.current = null
    }
  }

  return (
    <section className="rounded-[24px] border border-line p-5 md:p-6" aria-label="Ask your agent">
      <div className="flex items-center gap-2.5">
        <AgentRing size={18} />
        <h2 className="font-heading font-black tight text-[22px]">Ask your agent</h2>
      </div>
      <p className="text-[14px] text-ink-2 mt-1 leading-snug">It answers from your {trades} {trades === 1 ? 'trade' : 'trades'}: the read when you took each one, your reasons, what it found.</p>

      {turns.length > 0 && (
        <div className="mt-4 grid gap-3" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} className={cx('rounded-[18px] px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap', t.role === 'user' ? 'bg-ink text-white ml-8' : 'bg-paper-2 text-ink mr-4')}>
              {t.text || (busy && i === turns.length - 1 ? <span className="text-ink-3">Thinking it through…</span> : null)}
            </div>
          ))}
        </div>
      )}

      {turns.length === 0 && (
        <div className="mt-4 flex gap-2 flex-wrap">
          {STARTERS.map(s => (
            <button key={s} onClick={() => ask(s)} disabled={busy} className="h-10 px-3.5 rounded-full bg-paper-2 text-[14px] font-semibold press hover:bg-[#EDEDEA] disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        className="mt-4 flex gap-2"
        onSubmit={e => {
          e.preventDefault()
          ask(q)
        }}
      >
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask about your trades" maxLength={600} className="flex-1 min-w-0 h-12 rounded-[14px] border border-line px-4 text-[15px] outline-none focus:border-ink" aria-label="Your question" />
        {busy ? (
          <button type="button" onClick={() => stop.current?.abort()} className="h-12 px-4 rounded-[14px] border border-line text-[15px] font-semibold press">
            Stop
          </button>
        ) : (
          <button type="submit" disabled={!q.trim()} className="h-12 px-5 rounded-[14px] bg-ink text-white text-[15px] font-semibold press disabled:opacity-40">
            Ask
          </button>
        )}
      </form>
      {err && (
        <p className="text-[13.5px] text-down mt-2" role="alert">
          {err}
        </p>
      )}
    </section>
  )
}
