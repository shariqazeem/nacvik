'use client'

import { useEffect, useMemo, useState } from 'react'
import { Btn, Do, Go, Main, X } from '@/components/ui/kit'
import type { Alerts } from '@/lib/client/alerts'
import { usePrices } from '@/lib/client/hooks'
import { listed, type Listed } from './listed'

/**
 * Everything that tells you, on every market: your indicators' signals, and the prices you drew. A tap opens one on its
 * chart, the cross takes it back. `onDone`: also when nothing is left of them.
 */
export function AlertList({ alerts, symbol, now, onDone }: { alerts: Alerts; symbol: string; now: number; onDone: () => void }) {
  const { all } = alerts
  const prices = usePrices(useMemo(() => all.alerts.map(a => `pac-${a.symbol}`), [all.alerts])).data
  const rows = listed(all, symbol, s => prices?.[`pac-${s}`]?.price ?? null, now)
  const none = rows.length === 0
  useEffect(() => {
    if (none) onDone()
  }, [none, onDone])
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onDone()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onDone])
  /** Being taken back. */
  const [going, setGoing] = useState<string | null>(null)
  const off = async (r: Listed) => {
    if (going) return
    setGoing(r.id)
    try {
      await ('setup' in r ? alerts.unhear(r.setup) : alerts.off(r.price, r.symbol))
    } catch (e) {
      alerts.say(e instanceof Error && e.message ? e.message : 'It’s still on. Try again.')
    } finally {
      setGoing(null)
    }
  }
  return (
    <Do className="told">
      <ul className="rows small">
        {rows.map(r => (
          <li key={r.id} className="row" data-going={going === r.id || undefined}>
            <Go href={r.href} onClick={onDone}>
              <span>
                {r.symbol} <span className="grey">{r.words}</span>
              </span>
              {r.right && <span className="num">{r.right}</span>}
            </Go>
            <X label={`Cancel the alert: ${r.symbol}, ${r.words}`} onPress={() => void off(r)} />
          </li>
        ))}
      </ul>
      <Main>
        <Btn onPress={onDone}>Done</Btn>
      </Main>
    </Do>
  )
}
