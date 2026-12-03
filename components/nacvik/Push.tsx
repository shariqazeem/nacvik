'use client'

import { useState } from 'react'
import { usePush } from '@/lib/client/push'
import { tell } from '@/components/venue/bits'
import { Ring } from './bits'

/**
 * "Tell me when it asks": notices for this browser. It is offered where you choose "It asks you first",
 * and as a quiet switch in the account sheet. Nothing shows until the browser has said what it can do.
 */
export function TellMe({ quiet = false, className = '' }: { quiet?: boolean; className?: string }) {
  const push = usePush()
  const [busy, setBusy] = useState(false)
  const run = (f: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    // Called straight from the tap: the browser only asks for permission then.
    f()
      .catch(e => tell(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 'error'))
      .finally(() => setBusy(false))
  }
  if (push.needsHomeScreen)
    return (
      <p className={`text-[13.5px] leading-snug flex items-start gap-2 ${className}`} style={{ color: 'var(--ink-2)' }} data-push="home">
        <Ring size={11} className="mt-[4px] shrink-0" /> Add Nacvik to your Home Screen to get notices.
      </p>
    )
  if (push.state === 'unsupported') return null
  if (push.state === 'denied')
    return (
      <p className={`text-[13.5px] leading-snug ${className}`} style={{ color: 'var(--ink-3)' }} data-push="denied">
        Notices are blocked for Nacvik in this browser’s settings.
      </p>
    )
  const on = push.state === 'on'
  if (quiet)
    return (
      <div className={`flex items-center justify-between gap-3 ${className}`} data-push={push.state}>
        <span className="text-[14.5px] font-medium">Tell me when it asks</span>
        <button type="button" role="switch" aria-checked={on} aria-label="Tell me when it asks" disabled={busy} onClick={() => run(on ? push.disable : push.enable)} className="press h-8 px-3.5 rounded-full text-[13px] font-medium disabled:opacity-50" style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--ink-3)', color: 'var(--ink-2)' }}>
          {on ? 'On' : 'Off'}
        </button>
      </div>
    )
  return on ? (
    <div className={`flex items-center justify-between gap-3 text-[14px] ${className}`} data-push="on">
      <span className="flex items-center gap-2 font-medium">
        <Ring size={12} live /> It tells you here when it asks.
      </span>
      <button type="button" disabled={busy} onClick={() => run(push.disable)} className="press h-9 px-3 rounded-full text-[13px] font-medium disabled:opacity-50" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink-2)' }}>
        Stop notices
      </button>
    </div>
  ) : (
    <button type="button" disabled={busy} onClick={() => run(push.enable)} data-push="off" className={`press w-full h-12 rounded-[16px] text-[15px] font-medium flex items-center justify-center gap-2.5 disabled:opacity-50 ${className}`} style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' }}>
      <Ring size={13} /> Tell me when it asks
    </button>
  )
}
