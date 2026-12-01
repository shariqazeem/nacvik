'use client'

import Link from 'next/link'
import { CURVE } from '@/lib/graduation/curve'
import { cleanCheck, RULE_TEXT, type TradeFacts } from '@/lib/graduation/rules'
import { IconCurve } from '../icons'
import { cx } from '../ui'

/**
 * What this trade does to your graduation curve, before you open it: clean adds to it, a broken rule
 * takes from it and says which. The same check the server runs when the trade opens (it also checks for
 * chasing a move, which needs the market read at that moment).
 */
export function CurvePreview({ facts, className = '' }: { facts: TradeFacts; className?: string }) {
  const { clean, broken } = cleanCheck(facts)
  return (
    <Link href="/graduate" className={cx('flex items-start gap-2 text-[13.5px] leading-snug group', className)} aria-label={clean ? `A clean trade: adds ${CURVE.clean} to your curve` : `Breaks a rule: ${RULE_TEXT[broken[0]]}. Takes ${CURVE.broken} from your curve`}>
      <IconCurve size={16} weight={2.2} className={cx('mt-[1px] shrink-0', clean ? 'text-ink' : 'text-down')} />
      {clean ? (
        <span className="text-ink-2">
          <span className="font-semibold text-ink">A clean trade:</span> +{CURVE.clean} to your curve.
        </span>
      ) : (
        <span className="text-ink-2">
          <span className="font-semibold text-down">Breaks a rule:</span> {RULE_TEXT[broken[0]].replace(/^./, c => c.toLowerCase())}
          {broken.length > 1 ? ` and ${broken.length - 1} more` : ''}. −{CURVE.broken} from your curve.
        </span>
      )}
    </Link>
  )
}
