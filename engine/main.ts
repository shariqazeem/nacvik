import './env'
import { budgetNotice } from '@/lib/agent/budget'
import { afterClose, agentsTick } from '@/lib/agent/trader'
import { announceAll } from '@/lib/agent/gates'
import { driftAll, pastAll, pastDeps } from '@/lib/agent/past'
import { beat, LOOK_SEC } from '@/lib/agent/steps'
import { now } from '@/lib/db'
import { reconcileOrders, watchReal } from '@/lib/live/closes'
import { historyRound } from '@/lib/live/learnreal'
import { liveTick } from '@/lib/live/live'
import { withPriority } from '@/lib/markets/pacbudget'
import { pricesFor } from '@/lib/markets/universe'
import { allOpen, tick } from '@/lib/practice/book'
import { drainPush } from '@/lib/push/send'

// The engine looks for a change when its rules lose on past prices; the web leaves that work here.
pastDeps.adapt = true

/**
 * The engine, always on: every few seconds it marks every open practice position to the live price
 * (stops, take profits, liquidations, funding) and sends any notifications that are due; every minute it
 * lets each agent that's on look for its next trade, and follows your agent's real trades on Pacifica to
 * see whether a stop or take profit closed them. The look and the sending run beside the marking, so a
 * slow look (Claude thinking) or a slow push service never holds up a stop. Each look leaves a heartbeat,
 * for "Next look in". The day Claude's budget runs out, it says so in one line (lib/agent/budget.ts).
 */

const TICK_MS = 3_000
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

let looking = false
/** One look for every agent that's on: practice, then real money, each on its own so one failing never skips the other. */
async function look() {
  looking = true
  const start = now()
  beat(start, start + LOOK_SEC)
  try {
    try {
      // Practice reads wait for room in Pacifica's window, so the charts people are looking at come first. A busy
      // window skips one agent's look for a minute (each look is caught on its own); real money below never waits.
      const n = await withPriority('background', () => agentsTick())
      if (n) log(`agents opened ${n}`)
    } catch (e) {
      log('agents failed', e instanceof Error ? e.message : e)
    }
    try {
      const tested = await pastAll(2)
      if (tested) log(`past prices tested: ${tested}`)
      // Under an edit of yours, what your newer trades changed: said once each (a step's key keeps it to one line).
      driftAll()
    } catch (e) {
      log('past prices failed', e instanceof Error ? e.message : e)
    }
    try {
      const ready = announceAll()
      if (ready) log(`agents ready: ${ready}`)
    } catch (e) {
      log('ready check failed', e instanceof Error ? e.message : e)
    }
    // Orders the exchange didn't confirm are found first, then closes are read (with every open trade's stop checked),
    // and only then does it look for a new trade: a loss a moment ago is in its record before it decides.
    try {
      const found = await reconcileOrders()
      if (found) log(`real money: ${found} unconfirmed orders found filled`)
    } catch (e) {
      log('reconcile failed', e instanceof Error ? e.message : e)
    }
    try {
      const closed = await watchReal()
      if (closed) log(`real money: ${closed} agent trades closed on Pacifica`)
    } catch (e) {
      log('real closes failed', e instanceof Error ? e.message : e)
    }
    try {
      const live = await liveTick()
      if (live.placed || live.proposed) log(`real money: ${live.placed} orders placed, ${live.proposed} proposals`)
    } catch (e) {
      log('real money failed', e instanceof Error ? e.message : e)
    }
    try {
      const notice = budgetNotice()
      if (notice) log(notice)
    } catch (e) {
      log('budget check failed', e instanceof Error ? e.message : e)
    }
  } finally {
    looking = false
    // A look that ran past the next one's time: the next one starts now.
    const end = now()
    if (end > start + LOOK_SEC) beat(start, end)
  }
}

// After a deploy both processes start at once and Pacifica limits bursts: the web app warms its caches first.
const FIRST_LOOK_MS = 15_000
let lastLook = Date.now() - LOOK_SEC * 1000 + FIRST_LOOK_MS
async function loop() {
  for (;;) {
    const t = Date.now()
    try {
      await markAll()
    } catch (e) {
      log('mark failed', e instanceof Error ? e.message : e)
    }
    if (!looking && t - lastLook >= LOOK_SEC * 1000) {
      lastLook = t
      void look()
    }
    // Your real trades, as your agent reads them: what's new on Pacifica for every wallet, every two minutes.
    void historyRound()
      .then(r => {
        if (r.added) log(`history: ${r.added} new fills across ${r.wallets} wallets`)
      })
      .catch(e => log('history failed', e instanceof Error ? e.message : e))
    void drainPush()
      .then(r => {
        if (r.sent || r.dropped) log(`push: ${r.sent} sent${r.dropped ? `, ${r.dropped} not sent` : ''}`)
      })
      .catch(e => log('push failed', e instanceof Error ? e.message : e))
    await new Promise(r => setTimeout(r, Math.max(250, TICK_MS - (Date.now() - t))))
  }
}

log('engine up')
void loop()
