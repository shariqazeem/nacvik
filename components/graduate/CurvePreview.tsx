'use client'

import Link from 'next/link'
import { cleanCheck, RULE_TEXT, type TradeFacts } from '@/lib/graduation/rules'
import { IconLiveRing } from '../icons'
import { cx } from '../ui'

/**
 * What this trade does for your road to real money, before you open it: a clean trade counts, a broken
 * rule doesn't, and it says which. The same check the server runs when the trade closes (it also checks
 * for chasing a move, which needs the market read at the moment you open).
 */
export function CurvePreview({ facts, path, className = '' }: { facts: TradeFacts; path?: { clean: number; needed: number; ready: boolean } | null; className?: string }) {
  const { clean, broken } = cleanCheck(facts)
  const left = path && !path.ready ? path.needed - path.clean : 0
  return (
    <Link href="/live" className={cx('flex items-start gap-2 text-[13.5px] leading-snug', className)}>
      <IconLiveRing size={16} weight={2.2} className={cx('mt-[1px] shrink-0', clean ? 'text-ink' : 'text-down')} />
      {clean ? (
        <span className="text-ink-2">
          <span className="font-semibold text-ink">A clean trade.</span> {path?.ready ? 'You trade like this with real money too.' : left > 0 ? `It counts toward real money: ${left} more to go.` : 'It counts toward real money.'}
        </span>
      ) : (
        <span className="text-ink-2">
          <span className="font-semibold text-down">Doesn’t count toward real money:</span> {RULE_TEXT[broken[0]].replace(/^./, c => c.toLowerCase())}
          {broken.length > 1 ? ` and ${broken.length - 1} more` : ''}.
        </span>
      )}
    </Link>
  )
}
