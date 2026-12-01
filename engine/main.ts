import './env'
import { afterClose, agentsTick } from '@/lib/agent/trader'
import { ensureDaily } from '@/lib/days/daily'
import { liveTick } from '@/lib/live/live'
import { pricesFor } from '@/lib/markets/universe'
import { allOpen, tick } from '@/lib/practice/book'

/**
 * The engine, always on: every few seconds it marks every open practice position to the live price
 * (stops, take profits, liquidations, funding), and every minute it lets each running agent look for
 * its next trade. The web app writes orders; this keeps them honest while nobody is watching.
 */

const TICK_MS = 3_000
const AGENT_MS = 60_000
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)

async function markAll() {
  const open = allOpen()
  if (!open.length) return
  const prices = await pricesFor([...new Set(open.map(p => p.market_id))], 2_000)
  for (const p of open) {
    const q = prices.get(p.market_id)
    if (!q) continue
    const closed = tick(p, q.price, p.kind === 'perp' ? q.funding : null)
    if (closed) {
      afterClose(closed)
      log(`closed #${closed.id} ${closed.who} ${closed.symbol} ${closed.reason} ${closed.pnl?.toFixed(2)}`)
    }
  }
}

let lastAgents = 0
let lastDaily = 0
const DAILY_MS = 10 * 60_000
async function loop() {
  for (;;) {
    const t = Date.now()
    try {
      await markAll()
    } catch (e) {
      log('mark failed', e instanceof Error ? e.message : e)
    }
    if (t - lastAgents >= AGENT_MS) {
      lastAgents = t
      try {
        const n = await agentsTick()
        if (n) log(`agents opened ${n}`)
        const live = await liveTick()
        if (live) log(`live orders placed ${live}`)
      } catch (e) {
        log('agents failed', e instanceof Error ? e.message : e)
      }
    }
    // Today's Hard Day: yesterday's biggest mover, fetched once just after midnight UTC.
    if (t - lastDaily >= DAILY_MS) {
      lastDaily = t
      ensureDaily()
        .then(id => id && log(`daily ${id}`))
        .catch(e => log('daily failed', e instanceof Error ? e.message : e))
    }
    await new Promise(r => setTimeout(r, Math.max(250, TICK_MS - (Date.now() - t))))
  }
}

log('engine up')
void loop()
