'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { post, reach } from '@/lib/client/hooks'
import { useWide } from '@/components/venue/lib'
import { signed, tone } from '../bits'
import { useHx } from '../state'
import { Cells, Hd, Lab, RuleRow } from './kit'

/**
 * Passing an agent on (app/api/agent/pass, app/api/pass/[code]): one link for one person. The skill passes: its
 * rules, the trades it learned from as lessons, and its record as of the day the link is made. The money, the
 * wallet, the account and its readiness never do: the new owner's agent practises with practice money and says
 * it's ready on their account before they can unlock it.
 */

const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type PassOut = { code: string; url: string; madeAt: number; usedAt: number | null; revokedAt: number | null; name: string; trades: number; follow: boolean }
type PassInfo = {
  status: 'open' | 'used' | 'revoked'
  name: string
  at: number
  record: { trades: number; wins: number; pnl: number; since: number | null }
  headline: string | null
  rules: { text: string; impact: number | null }[]
  best: { title: string; detail: string; impact: number }[]
  mistakes: { title: string; detail: string; impact: number }[]
  lessons: number
  follow: boolean
}

function Picture({ className = '' }: { className?: string }) {
  return (
    // The object: an agent is something you hand on. Rendered in Blender; no names or numbers on it.
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/object/pair.jpg" alt="Two agent objects, one handed on to the other" width={960} height={600} className={`k-photo block w-full h-auto rounded-[6px] ${className}`} style={{ background: 'var(--panel)' }} />
  )
}

const NEVER = ['Your money and your wallet', 'Your account and its history of orders', 'Its unlock: theirs practises first, and says when it’s ready']

// ---- give ----------------------------------------------------------------------------------------------------

export function PassOn() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const qc = useQueryClient()
  const ex = h.example
  const stranger = !ex && (!v.signedIn || v.guest)
  const mine = useQuery({
    queryKey: ['passes', v.me?.wallet ?? null],
    enabled: !ex && !stranger,
    queryFn: async () => {
      const r = await reach('/api/agent/pass', { cache: 'no-store' })
      if (!r.ok) return { passes: [] as PassOut[] }
      return (await r.json()) as { passes: PassOut[] }
    },
  })
  const [name, setName] = useState('')
  const [follow, setFollow] = useState(false)
  const [made, setMade] = useState<PassOut | null>(null)
  const [copied, setCopied] = useState(false)
  const make = useMutation({
    mutationFn: (b: { name?: string; follow?: boolean }) => post<{ pass: PassOut; passes: PassOut[] }>('/api/agent/pass', b),
    onSuccess: j => {
      setMade(j.pass)
      qc.setQueryData(['passes', v.me?.wallet ?? null], { passes: j.passes })
      qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
  const back = useMutation({
    mutationFn: (code: string) => post<{ passes: PassOut[] }>('/api/agent/pass', { revoke: code }),
    onSuccess: j => qc.setQueryData(['passes', v.me?.wallet ?? null], { passes: j.passes }),
  })
  // Your later trades, shared or not, link by link: off unless you choose it, and you can stop any time.
  const share = useMutation({
    mutationFn: (b: { code: string; follow: boolean }) => post<{ passes: PassOut[] }>('/api/agent/pass', b),
    onSuccess: (j, b) => {
      qc.setQueryData(['passes', v.me?.wallet ?? null], { passes: j.passes })
      setMade(m => (m && m.code === b.code ? { ...m, follow: b.follow } : m))
    },
  })

  const L = h.learned
  const own = Boolean(L?.strategy) && L?.inherited?.keep !== 'theirs'
  const rules = L?.strategy?.lines?.length ?? 0
  const trades = L?.trades ?? 0
  const pub = v.me?.public?.name ?? null
  const named = pub ?? (name.trim() ? name.trim().toLowerCase() : null)
  const need = Math.max(1, h.readiness?.need ?? L?.needed ?? 5)
  const copy = async (url: string) => {
    try {
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) await navigator.share({ url, title: `${made?.name ?? named}’s agent` })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      }
    } catch {
      // The share sheet was closed: nothing to do.
    }
  }

  const passes = (mine.data?.passes ?? []).filter(p => p.code !== made?.code)
  // Off unless you choose it: whether the person who takes the link also sees the trades you close next.
  const shareBox = (off: boolean) => (
    <label className={`flex items-start gap-2.5 mt-3.5 ${off ? '' : 'cursor-pointer'}`} data-pass-follow>
      <input type="checkbox" checked={!off && follow} disabled={off} onChange={e => setFollow(e.target.checked)} className="mt-[3px] w-4 h-4 shrink-0" style={{ accentColor: 'var(--ink)' }} />
      <span className="min-w-0">
        <span className="block text-[14px] leading-[19px] font-semibold">Share my later trades too</span>
        <span className="k-small block">Each trade you close from now on shows to them as a lesson. You can stop it any time.</span>
      </span>
    </label>
  )
  const what = (
    <div data-pass-what>
      <Hd l="What passes" r={ex ? 'an example' : `as of ${dateOf(Date.now() / 1000)}`} />
      <Cells
        items={[
          { key: 'rules', l: 'Its rules', v: own || ex ? String(rules) : 'none yet', s: 'with what each made or cost' },
          { key: 'trades', l: 'Your trades', v: String(trades), s: 'as lessons, losses included' },
          { key: 'rec', l: 'The record', v: trades ? signed(h.record?.you.pnl ?? L?.pnl ?? 0) : 'none yet', tone: trades ? tone(h.record?.you.pnl ?? L?.pnl ?? 0) : 'var(--ink-3)', s: L ? `${L.wins} of ${trades} won` : 'dated the day you make the link' },
        ]}
      />
      <Hd l="What never passes" />
      <ul className="px-4 pb-3 grid gap-1.5" data-pass-never>
        {NEVER.map(t => (
          <li key={t} className="text-[14px] leading-[19px] flex gap-2.5" style={{ color: 'var(--ink-2)' }}>
            <span aria-hidden style={{ color: 'var(--ink-3)' }}>
              ×
            </span>
            {t}
          </li>
        ))}
      </ul>
    </div>
  )

  const form = stranger ? (
    <div className="px-4 py-4" data-pass-form>
      <p className="text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
        Connect your wallet. Your agent passes on once it has written a strategy from your own trades.
      </p>
      <button type="button" className="k-btn w-full mt-3" onClick={() => v.connect()}>
        Connect a wallet
      </button>
    </div>
  ) : ex ? (
    <div className="px-4 py-4" data-pass-form>
      <p className="k-small">An example. Connect your own wallet to make a real link.</p>
      {shareBox(true)}
      <button type="button" className="k-btn w-full mt-3" disabled>
        Make the link
      </button>
    </div>
  ) : !own ? (
    <div className="px-4 py-4" data-pass-form>
      <p className="text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>
        {L?.inherited?.keep === 'theirs' ? `Your agent trades by ${L.inherited.name}’s skill. It passes on once it trades by a strategy from your own trades.` : `Your agent passes on once it writes a strategy from your trades: ${plural(need, 'more trade')}.`}
      </p>
      <button type="button" className="k-btn w-full mt-3" disabled>
        Make the link
      </button>
    </div>
  ) : made ? (
    <div className="px-4 py-4" data-pass-made>
      <Lab>The link, for one person</Lab>
      <p className="k-num text-[14px] font-semibold mt-1 break-all" data-pass-url>
        {made.url}
      </p>
      <div className="flex gap-2.5 mt-3">
        <button type="button" className="k-btn flex-1" onClick={() => copy(made.url)} data-pass-copy>
          {copied ? 'Copied' : 'Copy the link'}
        </button>
        <button type="button" className="k-btn q" disabled={back.isPending} onClick={() => back.mutate(made.code, { onSuccess: () => setMade(null) })}>
          Take it back
        </button>
      </div>
      <p className="k-small mt-2.5">
        It opens as {made.name}’s agent, as of today.{made.follow ? ' Each trade you close from now on shows to them as a lesson.' : ''} You can take it back until it’s used.
      </p>
    </div>
  ) : (
    <div className="px-4 py-4" data-pass-form>
      {pub ? (
        <p className="text-[14px] leading-[19px]">
          It passes as <b>{pub}’s agent</b>.
        </p>
      ) : (
        <label className="block">
          <Lab>Your name, as they’ll see it</Lab>
          <input
            value={name}
            onChange={e => setName(e.target.value.replace(/\s+/g, '-'))}
            maxLength={24}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="your-name"
            className="mt-1.5 w-full h-11 px-3 rounded-[6px] text-[15px] k-num outline-none"
            style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--paper)' }}
            data-pass-name
          />
          <span className="k-small block mt-1">{named ? `They see ${named}’s agent.` : '3 to 24 letters, numbers or dashes.'} It stays private unless you make your agent public.</span>
        </label>
      )}
      {shareBox(false)}
      <button type="button" className="k-btn w-full mt-3" disabled={make.isPending || !named} onClick={() => make.mutate(pub ? { follow } : { name: named ?? undefined, follow })} data-pass-make>
        {make.isPending ? 'Making the link…' : 'Make the link'}
      </button>
      {make.error && (
        <p className="text-[13.5px] mt-2" style={{ color: 'var(--down)' }} role="alert">
          {make.error.message}
        </p>
      )}
      <p className="k-small mt-2.5">One link, one person. You can take it back until it’s used.</p>
    </div>
  )

  const list = passes.length ? (
    <div data-pass-list>
      <Hd l="Your links" r={`${passes.length}`} />
      {passes.map(p => (
        <div key={p.code} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-[14px]" style={{ borderBottom: '1px solid var(--line)' }} data-pass-row={p.usedAt ? 'used' : p.revokedAt ? 'revoked' : 'open'}>
          <span className="min-w-0">
            <span className="block font-semibold">{p.name}’s agent · {plural(p.trades, 'trade')}</span>
            <span className="k-small">
              made {dateOf(p.madeAt)}
              {p.usedAt ? ` · used ${dateOf(p.usedAt)}` : p.revokedAt ? ' · taken back' : ' · waiting to be used'}
            </span>
            {!p.revokedAt && (
              <button type="button" className="k-small block underline underline-offset-2 mt-0.5 text-left" disabled={share.isPending} onClick={() => share.mutate({ code: p.code, follow: !p.follow })} data-pass-share={p.follow ? 'on' : 'off'}>
                {p.follow ? 'Your later trades are shared. Stop sharing' : 'Share your later trades'}
              </button>
            )}
          </span>
          {!p.usedAt && !p.revokedAt ? (
            <button type="button" className="k-btn sm q" disabled={back.isPending} onClick={() => back.mutate(p.code)}>
              Take it back
            </button>
          ) : (
            <span />
          )}
        </div>
      ))}
    </div>
  ) : null

  const head = (
    <div className="px-4 pt-4 pb-3">
      <h1 className="k-disp" style={{ fontSize: 30, lineHeight: '32px' }}>
        Pass your agent on.
      </h1>
      <p className="text-[15px] leading-[21px] mt-2" style={{ color: 'var(--ink-2)' }}>
        One person gets what your agent learned from your trades: a child, a student, a friend. Their agent practises it with practice money first, in their own account, inside their own limits.
      </p>
    </div>
  )

  if (!wide)
    return (
      <div className="k-page" data-pass-on>
        <div className="px-4 pt-3">
          <Picture />
        </div>
        {head}
        {what}
        <div style={{ borderTop: '1px solid var(--line)' }}>{form}</div>
        {list}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'minmax(0, 1fr) 480px' }} data-pass-on>
      <div className="p-8 flex flex-col gap-6 mx-auto w-full max-w-[880px]">
        <Picture />
        <After />
      </div>
      <div className="k-stick">
        {head}
        {what}
        <div style={{ borderTop: '1px solid var(--line)' }}>{form}</div>
        {list}
      </div>
    </div>
  )
}

/** What happens when the link is taken, in order: told to the giver, or to the person taking it. */
function After({ you = false }: { you?: boolean }) {
  const steps = you
    ? [
        'Your agent takes its rules and its trades as lessons. No money, wallet or account comes with them.',
        'It practises with practice money on live prices. Real money waits until it says it’s ready on your account, and you unlock it.',
        'You choose whose strategy it trades by: theirs, or your own after five of your trades. You can drop it any time.',
      ]
    : [
        'Their agent takes its rules and its trades as lessons. No money, wallet or account comes with them.',
        'It practises with practice money on live prices. Real money waits until it says it’s ready on their account, and they unlock it.',
        'They choose whose strategy it trades by: yours, or their own after five of their trades. They can drop it any time.',
      ]
  return (
    <div data-pass-after>
      <Lab>{you ? 'What happens when you take it' : 'What happens when they take it'}</Lab>
      <ol className="mt-2 grid gap-2">
        {steps.map((t, i) => (
          <li key={i} className="grid grid-cols-[22px_minmax(0,1fr)] gap-2 text-[14.5px] leading-[20px]" style={{ color: 'var(--ink-2)' }}>
            <span className="k-num font-semibold" style={{ color: 'var(--ink)' }}>
              {i + 1}
            </span>
            {t}
          </li>
        ))}
      </ol>
    </div>
  )
}

// ---- receive ---------------------------------------------------------------------------------------------------

export function Receive({ code }: { code: string }) {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['pass', code],
    queryFn: async () => {
      const r = await reach(`/api/pass/${encodeURIComponent(code)}`, { cache: 'no-store' })
      const j = (await r.json().catch(() => ({}))) as { pass?: PassInfo; error?: string }
      if (!r.ok || !j.pass) throw new Error(j.error ?? 'That link isn’t right. Ask for a new one.')
      return j.pass
    },
    retry: false,
  })
  const take = useMutation({
    mutationFn: () => post<{ inherited: unknown }>(`/api/pass/${encodeURIComponent(code)}`, {}),
    onSuccess: () => qc.invalidateQueries(),
  })
  const signedIn = v.signedIn && !v.guest
  const p = q.data

  if (q.isPending)
    return (
      <div className="k-page px-4 pt-6" data-receive="loading">
        <div className="skel h-[200px]" />
      </div>
    )
  if (!p)
    return (
      <div className="k-page px-4 pt-8" data-receive="missing">
        <h1 className="k-disp" style={{ fontSize: 28, lineHeight: '30px' }}>
          This link doesn’t open.
        </h1>
        <p className="text-[15px] mt-2" style={{ color: 'var(--ink-2)' }}>
          {q.error?.message ?? 'That link isn’t right. Ask for a new one.'}
        </p>
        <Link href="/" className="k-btn line mt-5">
          Go to Nacvik
        </Link>
      </div>
    )

  const r = p.record
  const best = p.best[0] ?? null
  const worst = p.mistakes[0] ?? null
  const top = (
    <div className="px-4 pt-4 pb-3">
      <Lab>Passed on to you · as of {dateOf(p.at)}</Lab>
      <h1 className="k-disp mt-1.5" style={{ fontSize: 30, lineHeight: '32px' }}>
        {p.name}’s agent
      </h1>
      {p.headline && (
        <p className="text-[15px] leading-[21px] mt-2" style={{ color: 'var(--ink-2)' }}>
          {p.headline}
        </p>
      )}
    </div>
  )
  const record = (
    <div data-receive-record>
      <Cells
        items={[
          { key: 'trades', l: 'Its trades', v: String(r.trades), s: `${r.wins} won · ${r.trades - r.wins} lost` },
          { key: 'pnl', l: 'Their result', v: signed(r.pnl), tone: tone(r.pnl), s: r.since ? `since ${dateOf(r.since)}` : 'fees in' },
          { key: 'lessons', l: 'Lessons', v: String(p.lessons), s: p.follow ? 'and each trade they close next' : 'their trades, to learn from' },
        ]}
      />
      {p.follow && (
        <p className="px-4 pb-3 k-small" data-receive-follow>
          {p.name} shares their later trades too: each one they close shows in your Learn, as a lesson. They can stop it any time.
        </p>
      )}
      {(best || worst) && (
        <div data-receive-moves>
          {best && <RuleRow r={`Best move: ${best.title}`} f={best.detail} v={signed(best.impact)} tone="var(--up)" />}
          {worst && <RuleRow r={`Mistake: ${worst.title}`} f={worst.detail} v={signed(worst.impact)} tone="var(--ink-3)" />}
        </div>
      )}
      {p.rules.length > 0 && (
        <div data-receive-rules>
          <Hd l="The rules it trades by" r={String(p.rules.length)} />
          {p.rules.map((x, i) => (
            <RuleRow key={i} r={x.text} v={x.impact != null ? signed(x.impact) : undefined} tone={x.impact == null ? undefined : x.impact > 0 ? 'var(--up)' : 'var(--ink-3)'} />
          ))}
        </div>
      )}
      <p className="px-4 py-3 k-small">Past trades, shown with their losses. Not advice, and not a promise.</p>
    </div>
  )
  const done = take.isSuccess
  const action =
    p.status !== 'open' && !done ? (
      <div className="px-4 py-4" data-receive-action="closed">
        <p className="text-[15px] font-semibold">{p.status === 'used' ? 'This link was already used.' : 'This link was taken back.'}</p>
        <p className="k-small mt-1">Ask {p.name} for a new one.</p>
      </div>
    ) : done ? (
      <div className="px-4 py-4" data-receive-action="done">
        <p className="text-[15px] font-semibold">Your agent starts from {p.name}’s skill.</p>
        <p className="k-small mt-1">It practises with practice money first, and tells you when it’s ready.</p>
        <Link href="/agent" className="k-btn w-full mt-3">
          See your agent
        </Link>
      </div>
    ) : (
      <div className="px-4 py-4" data-receive-action="open">
        {signedIn ? (
          <button type="button" className="k-btn w-full" disabled={take.isPending} onClick={() => take.mutate()} data-receive-accept>
            {take.isPending ? 'Taking it…' : `Take ${p.name}’s skill`}
          </button>
        ) : (
          <button type="button" className="k-btn w-full" onClick={() => v.connect()} data-receive-connect>
            Connect a wallet to take it
          </button>
        )}
        {take.error && (
          <p className="text-[13.5px] mt-2" style={{ color: 'var(--down)' }} role="alert">
            {take.error.message}
          </p>
        )}
        <p className="k-small mt-2.5">If your agent trades real money now, it stops until it says it’s ready again and you unlock it. Perps are risky: you can lose what you put in.</p>
      </div>
    )

  if (!wide)
    return (
      <div className="k-page" data-receive>
        <div className="px-4 pt-3">
          <Picture />
        </div>
        {top}
        {record}
        <div className="px-4 pt-3 pb-1" style={{ borderTop: '1px solid var(--line)' }}>
          <After you />
        </div>
        {action}
      </div>
    )
  return (
    <div className="k-cols" style={{ gridTemplateColumns: 'minmax(0, 1fr) 480px' }} data-receive>
      <div className="p-8 flex flex-col gap-6 mx-auto w-full max-w-[880px]">
        <Picture />
        <After you />
      </div>
      <div className="k-stick">
        {top}
        {record}
        {action}
      </div>
    </div>
  )
}
