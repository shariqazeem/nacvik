import './env'
import { budgetNotice } from '@/lib/agent/budget'
import { isWriting } from '@/lib/agent/mind'
import { afterClose, agentsTick, relearnOlder } from '@/lib/agent/trader'
import { announceAll } from '@/lib/agent/gates'
import { leavePractice } from '@/lib/agent/leaving'
import { busyPairs } from '@/lib/agent/pairs'
import { driftAll, pastAll, pastDeps } from '@/lib/agent/past'
import { setupsRound } from '@/lib/agent/readymade'
import { beat, LOOK_SEC } from '@/lib/agent/steps'
import { watchAlerts } from '@/lib/alerts'
import { watchSetups } from '@/lib/setupalerts'
import { now } from '@/lib/db'
import { watchAtPrice } from '@/lib/live/atpricewatch'
import { reconcileOrders, watchReal } from '@/lib/live/closes'
import { historyRound } from '@/lib/live/learnreal'
import { liveTick } from '@/lib/live/real'
import { bePatient } from '@/lib/patient'
import { olderAhead } from '@/lib/markets/history'
import { withPriority } from '@/lib/markets/pacbudget'
import { pricesFor } from '@/lib/markets/universe'
import { allOpen, tick } from '@/lib/practice/book'
import { endIfDelisted } from '@/lib/practice/delisted'
import { drainPush } from '@/lib/push/send'

bePatient()
// The engine looks for a change when its rules lose on past prices; the web leaves that work here.
pastDeps.adapt = true

/**
 * The engine, always on: every few seconds it marks every open practice position to the live price
 * (stops, take profits, liquidations, funding) and sends any notifications that are due; every minute it
 * follows your agent's real trades on Pacifica to see whether a stop or take profit closed them, and lets
 * each agent that's on look for its next trade. Following real trades, looking for new ones, practice, the tests on
 * past prices and the sending each run beside the marking and beside each other, so a slow look (Claude thinking) or a
 * slow push service never holds up a stop. The orders of yours that wait at a price are followed at every turn, and what
 * fills of one gets its stop before anything else (lib/live/atpricewatch.ts). The price alerts on lines people drew are
 * compared at every turn too (lib/alerts.ts). Each minute leaves a heartbeat, for "Next look in". The day Claude's
 * budget runs out, it says so in one line (lib/agent/budget.ts).
 */

const TICK_MS = 3_000
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)

async function markAll() {
  const open = allOpen()
  if (!open.length) return
  const prices = await pricesFor([...new Set(open.map(p => p.market_id))], 2_000)
  for (const p of open) {
    const q = prices.get(p.market_id)
    const closed = q ? tick(p, q.price, p.kind === 'perp' ? q.funding : null) : await endIfDelisted(p)
    if (closed) {
      afterClose(closed)
      log(`closed #${closed.id} ${closed.who} ${closed.symbol} ${closed.reason} ${closed.pnl?.toFixed(2)}`)
    }
  }
}

let following = false
/**
 * Your agent's real trades, once a minute: the orders the exchange didn't confirm, then what closed, with every open
 * one's stop checked. It waits for nothing else: a look for a new trade may be waiting for Claude, and practice for room
 * in Pacifica's window. Each part is on its own, so one failing never skips the next.
 */
async function follow() {
  following = true
  try {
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
  } finally {
    following = false
  }
}

let looking = false
/** The look for a new real trade, after that minute's closes are read: a loss a moment ago is in its record before it decides. */
async function realLook() {
  if (looking) return
  looking = true
  try {
    const live = await liveTick()
    if (live.placed || live.proposed) log(`real money: ${live.placed} orders placed, ${live.proposed} proposals`)
  } catch (e) {
    log('real money failed', e instanceof Error ? e.message : e)
  } finally {
    looking = false
  }
}

let practising = false
/** Practice for every agent that's on, and what follows from it: an agent that's ready says so. */
async function practiceLook() {
  practising = true
  try {
    try {
      // The ways out you gave it, before it looks for another trade: a pair it leaves now is free again.
      const left = await withPriority('background', () => leavePractice())
      if (left) log(`practice trades closed by their rule: ${left}`)
    } catch (e) {
      log('leaving failed', e instanceof Error ? e.message : e)
    }
    try {
      // Practice reads wait for room in Pacifica's window, so the charts people are looking at come first. A busy
      // window skips one agent's look for a minute (each look is caught on its own).
      const n = await withPriority('background', () => agentsTick())
      if (n) log(`agents opened ${n}`)
    } catch (e) {
      log('agents failed', e instanceof Error ? e.message : e)
    }
    try {
      const ready = announceAll()
      if (ready) log(`agents ready: ${ready}`)
    } catch (e) {
      log('ready check failed', e instanceof Error ? e.message : e)
    }
    try {
      const notice = budgetNotice()
      if (notice) log(notice)
    } catch (e) {
      log('budget check failed', e instanceof Error ? e.message : e)
    }
  } finally {
    practising = false
  }
}

let testing = false
/**
 * Rules tested on past prices, for up to two agents that are due. When rules lose, it tries up to 90 changes to them,
 * half a minute's work on five pairs, one run at a time with everything else let in between: beside the looks, never in one.
 * Then one of the setups it comes with, for the page that shows what each would have done.
 */
async function testRound() {
  if (testing) return
  testing = true
  try {
    const tested = await pastAll(2)
    if (tested) log(`past prices tested: ${tested}`)
    // Under an edit of yours, what your newer trades changed: said once each (a step's key keeps it to one line).
    driftAll()
  } catch (e) {
    log('past prices failed', e instanceof Error ? e.message : e)
  }
  try {
    const setup = await setupsRound()
    if (setup) log(`setup tried: ${setup}`)
  } catch (e) {
    log('setups failed', e instanceof Error ? e.message : e)
  }
  try {
    // One page a minute of the busiest pairs' longer charts, until they're all kept: a strategy that looks far back is tested at once.
    const page = await olderAhead((await busyPairs()).map(p => p.symbol))
    if (page) log(`older prices kept: ${page}`)
  } catch (e) {
    log('older prices failed', e instanceof Error ? e.message : e)
  } finally {
    testing = false
  }
}

// After a deploy both processes start at once and Pacifica limits bursts: the web app warms its caches first.
const FIRST_LOOK_MS = 15_000
const PRACTICE_WAIT_MS = 20_000
let lastLook = Date.now() - LOOK_SEC * 1000 + FIRST_LOOK_MS
let lastPractice = lastLook
async function loop() {
  for (;;) {
    const t = Date.now()
    // Real money first, and beside everything: nothing here waits for it, and it waits for nothing.
    void watchAtPrice().catch(e => log('orders at a price failed', e instanceof Error ? e.message : e))
    void watchAlerts()
      .then(n => n && log(`price alerts: ${n} told`))
      .catch(e => log('price alerts failed', e instanceof Error ? e.message : e))
    void watchSetups()
      .then(n => n && log(`indicator alerts: ${n} told`))
      .catch(e => log('indicator alerts failed', e instanceof Error ? e.message : e))
    try {
      await markAll()
    } catch (e) {
      log('mark failed', e instanceof Error ? e.message : e)
    }
    if (t - lastLook >= LOOK_SEC * 1000) {
      lastLook = t
      beat(now(), now() + LOOK_SEC)
      // One that's still reading from the minute before goes on to its look by itself.
      if (!following) void follow().then(realLook)
      void testRound()
      try {
        // Strategies from older writing rules, one a minute until none is left. An account with too few trades that count has nothing to write one from.
        const again = relearnOlder()
        if (again && isWriting(again)) log('asked Claude to write a strategy from older writing rules again')
      } catch (e) {
        log('relearn failed', e instanceof Error ? e.message : e)
      }
    } else if (!practising && lastPractice < lastLook && ((!following && !looking) || t - lastLook >= PRACTICE_WAIT_MS)) {
      // Practice follows real money's look, reading the candles that one just kept, and never waits long for it.
      lastPractice = t
      void practiceLook()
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
