'use client'

import { useRef, useState } from 'react'
import { usd } from '@/lib/client/format'
import { reach } from '@/lib/client/hooks'
import { cx, Dot, Ring } from './bits'
import { useHx } from './state'

/** What Claude writes, without the marks it writes it in. */
const tidy = (t: string) =>
  t
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '· ')
    .replace(/\*(\S[^*\n]*)\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')

/** Ask your agent: real Claude, answering from your own record, streamed as it writes. */
export function Ask({ bare = false }: { bare?: boolean }) {
  const [info, setInfo] = useState(false)
  const { v, example } = useHx()
  // It answers from your record, so it needs your wallet (an old practice session has no record now).
  const on = v.signedIn && !v.guest
  const [q, setQ] = useState('')
  const [a, setA] = useState('')
  const [asked, setAsked] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ctrl = useRef<AbortController | null>(null)
  const ask = async (text: string) => {
    const t = text.trim()
    if (!t || busy) return
    setErr(null)
    setBusy(true)
    setAsked(t)
    setA('')
    setQ('')
    const c = new AbortController()
    ctrl.current = c
    try {
      const r = await reach('/api/agent/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: t, history: [] }), signal: c.signal })
      if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Your agent didn’t answer. Try again.')
      const reader = r.body.getReader()
      const dec = new TextDecoder()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const chunk = dec.decode(value, { stream: true })
        setA(x => x + chunk)
      }
    } catch (e) {
      // A TypeError here is the connection dropping mid-answer: plain words, not the browser's.
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErr(e instanceof TypeError ? 'The connection dropped while your agent was answering. Ask again.' : e instanceof Error ? e.message : 'Your agent didn’t answer. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section data-ask>
      {!bare && <h2 className="sent text-[22px] lg:text-[24px] leading-none">Ask your agent</h2>}
      {asked && (
        <div className={bare ? '' : 'mt-4'}>
          <p className="text-[14px] font-semibold flex items-center gap-2.5">
            <Dot size={9} /> {asked}
          </p>
          <div className="mt-2.5 flex gap-2.5">
            <Ring size={12} className="mt-[6px] shrink-0" live={busy} />
            <div className="text-[15px] leading-[21px] flex-1 min-w-0 grid gap-2" style={{ color: 'var(--agent-ink)' }} data-answer>
              {a ? (
                tidy(a)
                  .split(/\n\n+/)
                  .map((para, i) => (
                    <p key={i} className="whitespace-pre-wrap">
                      {para}
                    </p>
                  ))
              ) : busy ? (
                <span className="grid gap-2 py-1">
                  <span className="skel block h-[13px] w-[88%]" />
                  <span className="skel block h-[13px] w-[52%]" />
                </span>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {!asked && (
        <div className={cx('flex gap-2 flex-wrap', bare ? '' : 'mt-4')}>
          {['What’s my biggest mistake?', 'Is my agent ready to trade for me?'].map(st => (
            <button key={st} type="button" data-starter onClick={() => ask(st)} disabled={!on} className="k-btn sm q">
              {st}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-2 mt-3"
        onSubmit={e => {
          e.preventDefault()
          void ask(q)
        }}
      >
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={on ? 'Why do I keep losing after a loss?' : 'Connect your wallet, then ask'} maxLength={400} aria-label="Your question" className="flex-1 min-w-0 h-11 rounded-[6px] px-3.5 text-[15px] outline-none bg-transparent" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' }} />
        <button type="submit" disabled={!on || !q.trim() || busy} className="k-btn" style={{ height: 44 }}>
          Ask
        </button>
        {bare && (
          <button type="button" className="k-btn line press shrink-0" style={{ height: 44, width: 44, padding: 0, fontWeight: 700 }} aria-label="How it answers" aria-expanded={info} onClick={() => setInfo(o => !o)} data-ask-info>
            i
          </button>
        )}
      </form>
      {err && (
        <p className="text-[13.5px] mt-2" style={{ color: 'var(--down)' }} role="alert">
          {err}
        </p>
      )}
      <p className="k-small mt-2" hidden={bare && !info}>
        {example ? (
          'Your agent runs on Claude. Here it answers from the example’s record.'
        ) : (
          <>
            Your agent runs on Claude. It answers from your record: {v.me?.you.stats.trades ?? 0} closed {(v.me?.you.stats.trades ?? 0) === 1 ? 'trade' : 'trades'}
            {(v.real.account?.equity ?? 0) > 0 ? `, ${usd(v.real.account?.equity ?? 0)} in your account` : ''}.
          </>
        )}
      </p>
    </section>
  )
}
