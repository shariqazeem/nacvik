import { relearn } from '@/lib/agent/trader'
import { onStreamFills, watchAccount } from '@/lib/markets/pacstream'
import { keepFills } from './history'
import { readEntries } from './realtrades'

/**
 * Fills from Pacifica's live stream go straight into your history, so a close shows its real result (fees
 * in) and moves your agent within a second, instead of waiting for the next history read. The history
 * read still runs and stays the record: it rewrites each fill with Pacifica's own numbers.
 */

const g = globalThis as unknown as { __streamFills?: boolean; __relearnSoon?: Map<string, ReturnType<typeof setTimeout>> }
const soon = (g.__relearnSoon ??= new Map())

function listen() {
  if (g.__streamFills) return
  g.__streamFills = true
  onStreamFills((wallet, fills) => {
    if (!keepFills(wallet, fills)) return
    // A close is often two or three fills a few milliseconds apart: learn once, after the last. Then the chart
    // as it stood at the entry (two candle reads), so what it took from this trade has its context.
    const closing = fills.some(f => f.side.startsWith('close'))
    clearTimeout(soon.get(wallet))
    soon.set(
      wallet,
      setTimeout(() => {
        soon.delete(wallet)
        const learn = () => {
          try {
            relearn(wallet)
          } catch (e) {
            console.error('relearn after a fill', e instanceof Error ? e.message : e)
          }
        }
        learn()
        if (closing)
          void readEntries(wallet, 2, 300)
            .then(n => {
              if (n) learn()
            })
            .catch(() => {})
      }, 700),
    )
  })
}

/** Follows the account on the live stream and keeps its fills. `pinMs` keeps following with no one looking. */
export function followAccount(wallet: string, pinMs = 0) {
  if (!wallet || wallet.startsWith('guest_')) return
  listen()
  watchAccount(wallet, pinMs)
}
