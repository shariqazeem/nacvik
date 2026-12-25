'use client'

import { useState } from 'react'
import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { Btn, cash, Slide, tell } from '@/components/ui/kit'
import { cents, usd } from '@/lib/client/format'
import { MY_BOUNDS, usePart, type MyLimits } from '@/lib/client/real'
import { askedNow, CHECKING, nobodyYet, useAsk } from './asking'

/** A share as you'd say it: 0.5%, 2%. */
export const share = (f: number) => `${Number((f * 100).toFixed(1))}%`

/** What was last saved, for a step that's opened again while that's still out. */
let saving: MyLimits | null = null

/** Your limits: three lines to slide. Nothing changes until you save, and then it counts at once. */
export function Limits() {
  const { v } = useHx()
  const { real, money } = v
  const { shut } = useColumn()
  const was = real.mine.now
  const [mine, setMine] = useState<MyLimits>(() => (askedNow('limits')?.going && saving) || was)
  const changed = mine.riskPct !== was.riskPct || mine.maxLeverage !== was.maxLeverage || mine.dailyPct !== was.dailyPct
  const { ask, going: busy, wrong, setWrong } = useAsk<unknown>('limits', (_, here) => {
    if (here) shut()
    tell('Saved. Your new limits count from now.', 'ok')
  })
  const checking = usePart('limits') === 'checking'
  const has = real.account?.equity ?? 0
  const now = (f: number) => (has > 0 ? `, ${usd(cents(has * f))} now` : '')
  const set = (x: Partial<MyLimits>) => {
    setWrong(null)
    setMine(m => ({ ...m, ...x }))
  }
  const save = () => {
    saving = mine
    return ask(() => money.setLimits(mine), { wallet: false })
  }
  const size = real.size.perTradeUsd
  const its = `Your agent stays inside these and its own: ${size != null ? `${cash(size)}\u00a0a\u00a0trade, ` : ''}${real.limits.maxLeverage}×, and its day ends at −${cash(real.today.agentStopUsd)}.`
  const pc = (k: 'riskPct' | 'dailyPct') => ({ min: MY_BOUNDS[k][0] * 100, max: MY_BOUNDS[k][1] * 100, value: Math.round(mine[k] * 1000) / 10, was: Math.round(was[k] * 1000) / 10, show: (x: number) => `${x}%`, disabled: busy })
  return (
    <Step
      name="limits"
      title="Your limits"
      wrong={wrong}
      leave={busy ? 'Close. It carries on.' : 'Leave them as they were'}
      main={
        <Btn onPress={save} busy={busy} doing={checking ? CHECKING : 'Saving'} disabled={!changed && !busy} data-go="limits">
          Save
        </Btn>
      }
    >
      <div className="stack">
        <Slide name={`a trade can lose at its stop${now(mine.riskPct)}`} {...pc('riskPct')} step={0.5} onSlide={x => set({ riskPct: Math.round(x * 10) / 1000 })} />
        <Slide name={`a day can lose${now(mine.dailyPct)}`} {...pc('dailyPct')} step={1} onSlide={x => set({ dailyPct: Math.round(x * 10) / 1000 })} />
        <Slide name="leverage at most" value={mine.maxLeverage} was={was.maxLeverage} min={MY_BOUNDS.maxLeverage[0]} max={MY_BOUNDS.maxLeverage[1]} show={x => `${x}×`} onSlide={x => set({ maxLeverage: x })} disabled={busy} />
      </div>
      <p className="sub num" aria-live="polite">
        {checking ? nobodyYet('Nacvik') : real.today.mineStopped ? 'Today stays stopped until 00:00 UTC, whatever\u00a0you\u00a0change.' : its}
      </p>
    </Step>
  )
}
