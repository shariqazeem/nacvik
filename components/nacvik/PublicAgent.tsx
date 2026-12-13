'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePublicAgents, useSetPublic } from '@/lib/client/agent'
import { tell } from '@/components/venue/bits'
import { cx, Ring } from './bits'
import { useHx } from './state'

/** Your agent in public: the switch for its page, and "See a real agent at work" on the front door. The page itself is desk/PublicDesk. */

/** "See a real agent at work": the newest public agent, and only when one exists. */
export function SeeReal({ className = '' }: { className?: string }) {
  const q = usePublicAgents()
  const first = q.data?.agents?.[0]
  if (!first) return null
  return (
    <Link href={`/r/${encodeURIComponent(first.name)}`} data-see-real className={cx('press inline-flex items-center gap-2 text-[14.5px] font-semibold underline underline-offset-4', className)}>
      <Ring size={12} /> See a real agent at work
    </Link>
  )
}

/** The owner's switch: a name, public on or off, and whether the wallet shows. Then the link, to copy. */
export function PublicSwitch({ bare = false }: { bare?: boolean } = {}) {
  const h = useHx()
  const { v } = h
  const set = useSetPublic()
  const cur = v.me?.public ?? null
  const [name, setName] = useState('')
  useEffect(() => {
    if (cur?.name) setName(cur.name)
  }, [cur?.name])
  if (h.example) return null
  const guest = v.guest || !v.wallet
  const run = (b: { on: boolean; name?: string; showWallet?: boolean }) =>
    set.mutate(b, { onError: e => tell(e.message || 'That didn’t go through. Try again.', 'error'), onSuccess: d => d.public.on && !cur?.on && tell('Your agent is public.', 'ok') })
  const on = Boolean(cur?.on)
  const link = cur?.url ?? ''
  return (
    <div data-public-owner>
      {!bare && <h2 className="sent text-[22px] lg:text-[24px] leading-none">Your agent in public</h2>}
      {guest ? (
        <p className="text-[15px] leading-snug mt-3" style={{ color: 'var(--ink-2)' }} data-public-guest>
          Connect your Solana wallet to make your agent public.
        </p>
      ) : (
        <>
          <p className="text-[14.5px] leading-snug mt-2.5" style={{ color: 'var(--ink-2)' }}>
            A page anyone can open: its practice beside your trades, its rules, its work and its real orders. Off until you switch it on.
          </p>
          <label className="block mt-3.5">
            <span className="block text-[13px] font-medium mb-1.5" style={{ color: 'var(--ink-3)' }}>
              Its name, in the link
            </span>
            <span className="flex gap-2">
              <input value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24))} placeholder="yourname" data-public-name aria-label="Public name" className="flex-1 min-w-0 h-11 rounded-[14px] px-3.5 text-[15.5px] font-medium outline-none" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)' }} />
              {on && name && name !== cur?.name && (
                <button type="button" disabled={set.isPending} onClick={() => run({ on: true, name, showWallet: cur?.showWallet ?? false })} className="press h-11 px-4 rounded-[14px] text-[14.5px] font-semibold disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                  Save
                </button>
              )}
            </span>
          </label>
          <div className="mt-3.5">
            <Switch busy={set.isPending} k="on" label="Make my agent public" note={on ? 'Anyone with the link can see it.' : 'Only you can see it now.'} checked={on} onChange={() => run({ on: !on, name: name || undefined, showWallet: cur?.showWallet ?? false })} />
            <Switch busy={set.isPending} k="wallet" label="Show my wallet" note="Adds your address and a Solscan link to each deposit. Off unless you choose it." checked={Boolean(cur?.showWallet)} onChange={() => run({ on, name: name || cur?.name || undefined, showWallet: !cur?.showWallet })} />
          </div>
          {on && link && (
            <div className="mt-1 flex items-center gap-2 rounded-[14px] pl-3.5 pr-1.5 h-12" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)' }} data-public-link>
              <a href={link} target="_blank" rel="noreferrer" className="flex-1 min-w-0 text-[14.5px] font-medium num break-all leading-tight">
                {link.replace(/^https?:\/\//, '')}
              </a>
              <button type="button" onClick={() => navigator.clipboard?.writeText(link).then(() => tell('Link copied.', 'ok'))} className="press h-9 px-3.5 rounded-full text-[13.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                Copy
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** An on/off row. Declared here, not inside its owner, so a refetch mid-tap can't remount the button and lose the tap. */
function Switch({ label, note, checked, onChange, k, busy }: { label: string; note: string; checked: boolean; onChange: () => void; k: string; busy: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3" style={{ borderTop: '1px solid var(--line)' }}>
      <span className="min-w-0">
        <span className="block text-[15.5px] font-semibold">{label}</span>
        <span className="block text-[13.5px] leading-snug mt-0.5" style={{ color: 'var(--ink-2)' }}>
          {note}
        </span>
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={busy} onClick={onChange} data-public-switch={k} className="press shrink-0 h-9 px-4 rounded-full text-[13.5px] font-semibold disabled:opacity-50" style={checked ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)', color: 'var(--ink-2)' }}>
        {checked ? 'On' : 'Off'}
      </button>
    </div>
  )
}
