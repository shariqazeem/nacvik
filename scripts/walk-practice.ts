import '../engine/env'
import path from 'node:path'
import type { Strategy } from '../lib/agent/learn'
import type { Position } from '../lib/practice/book'

/**
 * The practice walk: one test wallet through your agent's practice loop, end to end, against a local DB with
 * live prices and no real money.
 *
 *   proposal → "smaller" and "less leverage" → the rules they write → place → a close at its stop or take
 *   profit → "Would you have taken it?" → a second proposal sized by those rules → "wait for the trend" →
 *   the steps → the summary
 *
 *   npx tsx scripts/walk-practice.ts                       the local DB (var/parallaxpay.db, or DB_FILE)
 *   DB_FILE=/path/to/walk.db npx tsx scripts/walk-practice.ts --plain
 *
 * When the engine is running on the same DB (it looked in the last three minutes), the engine closes the
 * trade and the walk waits for it. Otherwise the walk marks the trade itself every 3 seconds, with the
 * engine's own code. To close within minutes, the walk moves the trade's stop to 0.1% under its entry and
 * its take profit to 0.2% over it (your agent's trades keep the strategy's stops; only this walk does this).
 *
 *   --engine        insist on the running engine: stop if it hasn't looked in the last three minutes
 *   --plain         no Claude: the summary's plain sentence (otherwise Claude writes it: one call a walk)
 *   --wait=<min>    how long the close may take before the walk gives up (15 by default)
 *
 * No real money: the test wallet is a guest (every real-money path refuses guests) with no Pacifica
 * account; nothing is signed or ordered. Pacifica is only read, for prices and candles. The wallet's rows
 * are cleared at the start of each walk and kept after it, to look at. Exits 1 when a check fails.
 */

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const waitArg = Number(args.find(a => a.startsWith('--wait='))?.slice('--wait='.length))
const WAIT_MIN = Number.isFinite(waitArg) && waitArg > 0 ? waitArg : 15
const unknown = args.filter(a => !['--engine', '--plain'].includes(a) && !a.startsWith('--wait='))
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(' ')}. Use --engine, --plain or --wait=<minutes>.`)
  process.exit(2)
}
if (process.env.NODE_ENV === 'production') {
  console.error('The practice walk is for a local DB, and NODE_ENV is production. Nothing was changed.')
  process.exit(2)
}
if (flag('plain')) delete process.env.ANTHROPIC_API_KEY

/** A guest id: practice only, and never a Solana address. */
const WALLET = 'guest_practice_walk'
const WHY = 'A practice walk: a long on SOL at the live price, sized by your strategy and your rules.'
const DB = process.env.DB_FILE ?? path.join(process.cwd(), 'var', 'parallaxpay.db')

const { db, now } = await import('../lib/db')
const book = await import('../lib/practice/book')
const { getMarket, pricesFor, livePrice } = await import('../lib/markets/universe')
const { readMarket } = await import('../lib/agent/read')
const { afterClose, agentOf } = await import('../lib/agent/trader')
const { proposePractice } = await import('../lib/agent/proposals')
const inbox = await import('../lib/agent/inbox')
const coach = await import('../lib/agent/coach')
const { heartbeat, signed, stepsOf } = await import('../lib/agent/steps')
const { wouldYou } = await import('../lib/agent/would')
const { latestOf, summaryDeps, summaryFor } = await import('../lib/agent/summary')
const { claudeOn } = await import('../lib/agent/claude')
const { px } = await import('../lib/client/format')

// ---- the walk's bookkeeping ----

const results: { name: string; ok: boolean }[] = []
function check(name: string, ok: boolean, detail: string) {
  results.push({ name, ok })
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`)
}
const head = (s: string) => console.log(`\n${s}`)
const clock = (at: number) => new Date(at * 1000).toISOString().slice(11, 19)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const cents = (n: number) => Math.round(n * 100) / 100
const markdown = /[*_`#]|^\s*[-•]\s/m

class Stop extends Error {}
function must<T>(v: T | null | undefined, why: string): T {
  if (v == null) throw new Stop(why)
  return v
}

/** A read from Pacifica, tried a few times: one slow answer shouldn't end the walk. */
async function retry<T>(read: () => Promise<T | null | undefined>, tries = 4): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const v = await read().catch(() => null)
    if (v != null) return v
    if (i < tries - 1) await sleep(2_000 * (i + 1))
  }
  return null
}
const liveSol = () => retry(async () => {
  const m = await getMarket('pac-SOL')
  return m?.price ? { ...m, price: m.price } : null
})

/** Clears the test wallet's rows, so every walk starts from nothing. Only this wallet's. */
function wipe() {
  const d = db()
  const has = (t: string) => Boolean(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t))
  const tables = ['positions', 'accounts', 'events', 'agents', 'agent_minds', 'agent_steps', 'agent_steps_filled', 'agent_proposals', 'agent_summaries', 'agent_verdicts', 'coach_rules', 'push_outbox', 'push_subs', 'users']
  d.transaction(() => {
    for (const t of tables) if (has(t)) d.prepare(`DELETE FROM ${t} WHERE wallet = ?`).run(WALLET)
  })()
}

/** What agentTick does after Claude's yes, asking you first: the strategy with your rules over it, sized from the agent's practice balance. */
async function propose(strategy: Strategy): Promise<number> {
  const market = must(await liveSol(), 'No live SOL price from Pacifica right now. Try again in a minute.')
  const mark = market.price
  const read = must(await retry(() => readMarket(market.id, mark)), 'No SOL candles from Pacifica right now. Try again in a minute.')
  const { strategy: s, maxMarginUsd } = coach.coached(WALLET, strategy, 'practice')
  const balance = book.balanceOf(WALLET, 'agent')
  const { equity } = book.equityOf(WALLET, 'agent', new Map())
  const margin = Math.min(balance * 0.98, equity * s.marginPct, maxMarginUsd ?? Infinity)
  const leverage = Math.max(1, Math.min(s.leverage, market.maxLeverage))
  const { size: sizeRule, leverage: leverageRule } = coach.correctionValues(WALLET)
  const id = proposePractice({
    wallet: WALLET,
    market,
    side: 'long',
    marginUsd: Math.floor(margin * 100) / 100,
    leverage,
    mark,
    stop: mark * (1 - s.stopPct),
    target: mark * (1 + s.targetPct),
    why: WHY,
    by: 'rules',
    read,
    balance,
    sizeRule,
    leverageRule,
  })
  return must(id, 'Your agent already has a SOL trade open or waiting.')
}

function showProposal(id: number) {
  const p = must(
    inbox.proposalsFor(WALLET).find(x => x.id === id && x.account === 'practice'),
    'The proposal isn’t waiting.',
  )
  console.log(`  #${p.id} ${p.side} ${p.symbol}: $${p.marginUsd} at ${p.leverage}×, stop ${px(p.stop)}, take profit ${p.target != null ? px(p.target) : 'none'}, at most −$${p.worstUsd.toFixed(2)}, waits until ${clock(p.expiresAt)}`)
  console.log(`  meters: ${p.meters.map(m => `${m.label} ${m.used}/${m.max}${m.unit === 'usd' ? ' USD' : m.unit === 'x' ? '×' : '%'}`).join(' · ')}`)
  return p
}

/** Waits for the trade's stop or take profit: the engine's marking when it's running, the walk's own otherwise. */
async function awaitClose(id: number, engineOnly: boolean): Promise<{ closed: Position; by: 'engine' | 'walk' } | null> {
  const deadline = Date.now() + WAIT_MIN * 60_000
  let said = 0
  while (Date.now() < deadline) {
    const cur = must(book.positionById(id), 'The trade disappeared.')
    if (cur.status === 'closed') return { closed: cur, by: 'engine' }
    const engine = heartbeat().nextLookAt != null
    let mark: number | null = null
    if (!engine && !engineOnly) {
      const q = (await pricesFor([cur.market_id], 2_000)).get(cur.market_id)
      if (q) {
        mark = q.price
        const closed = book.tick(cur, q.price, q.funding)
        if (closed) {
          afterClose(closed)
          return { closed, by: 'walk' }
        }
      }
    }
    if (Date.now() - said >= 30_000) {
      said = Date.now()
      mark ??= (await pricesFor([cur.market_id], 5_000)).get(cur.market_id)?.price ?? null
      console.log(`  ${clock(now())} SOL ${mark != null ? px(mark) : '?'}, waiting for the stop ${px(cur.stop ?? 0)} or the take profit ${px(cur.target ?? 0)} (${engine ? 'the engine marks it' : 'the walk marks it'})`)
    }
    await sleep(engine ? 2_000 : 3_000)
  }
  return null
}

// ---- the walk ----

async function walk() {
  console.log(`Practice walk on ${DB}`)
  console.log(`Test wallet ${WALLET}. Claude: ${claudeOn() ? 'on (the summary’s one sentence)' : 'off (plain sentences)'}.`)
  const beat = heartbeat()
  const engine = beat.nextLookAt != null
  console.log(engine ? `The engine is running on this DB (its last look: ${clock(beat.lastLookAt ?? 0)} UTC): it closes the trade.` : 'No engine on this DB: the walk marks the trade itself.')
  if (flag('engine') && !engine) throw new Stop('The engine hasn’t looked in the last three minutes on this DB. Start it, or run the walk without --engine.')

  wipe()
  const start = now()
  book.ensureUser(WALLET)
  const sol = must(await liveSol(), 'No live SOL price from Pacifica right now. Try again in a minute.')
  const strategy: Strategy = {
    markets: [{ id: sol.id, symbol: sol.symbol, maxLeverage: sol.maxLeverage }],
    sides: ['long'],
    withTrendOnly: false,
    entry: 'trend',
    maxMove1h: 0.03,
    leverage: 5,
    marginPct: 0.1,
    stopPct: 0.02,
    targetPct: 0.04,
    cooldownMin: 30,
    maxPerDay: 3,
    rules: ['Long SOL: 10% of the balance at 5×, a stop 2% away and a take profit 4% away.'],
    by: 'rules',
  }
  // The walk's agent has this strategy and stays off, so the engine never looks for it (and never asks Claude).
  db().prepare("UPDATE agents SET status = 'ready', learned = ?, trained_on = 0, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 0, wins: 0, pnl: 0, best: [], mistakes: [], strategy, needed: 0 }), start, WALLET)

  head('1. Your agent asks first')
  const id1 = await propose(strategy)
  const p1 = showProposal(id1)
  check('proposal', p1.marginUsd === 100 && p1.leverage === 5 && p1.was == null, `$${p1.marginUsd} at ${p1.leverage}× from $1,000 of practice USDC (10% at 5×)`)
  check('meters', p1.meters.map(m => m.label).join('|') === 'Per trade|Leverage|Stop vs liquidation', p1.meters.map(m => m.label).join(', '))
  check('times in seconds', p1.at > 1e9 && p1.at < 1e11 && p1.expiresAt - p1.at === 600, `at ${p1.at}, expiresAt ${p1.expiresAt} (10 minutes)`)

  head('2. You correct it: smaller, then less leverage')
  const a1 = await inbox.answer(WALLET, 'practice', id1, 'smaller')
  console.log(`  agent: ${a1.reply}`)
  check('smaller', a1.proposal?.marginUsd === 60 && a1.proposal.was?.marginUsd === 100 && a1.rule?.key === 'size', `$${a1.proposal?.marginUsd}, was $${a1.proposal?.was?.marginUsd}; rule “${a1.rule?.text}”`)
  const a2 = await inbox.answer(WALLET, 'practice', id1, 'less-leverage')
  console.log(`  agent: ${a2.reply}`)
  check('less leverage', a2.proposal?.leverage === 4 && a2.proposal.marginUsd === 60 && a2.rule?.key === 'leverage', `${a2.proposal?.leverage}×; rule “${a2.rule?.text}”`)
  showProposal(id1)

  head('3. You place it')
  // Placing reads the live price; a missing price or read from Pacifica is worth another try, anything else isn't.
  let placing: Awaited<ReturnType<typeof inbox.answer>> | null = null
  for (let i = 0; placing == null; i++) {
    try {
      placing = await inbox.answer(WALLET, 'practice', id1, 'place')
    } catch (e) {
      if (i >= 3 || !(e instanceof Error) || !/^No (live price|market read)/.test(e.message)) throw e
      await sleep(2_000 * (i + 1))
    }
  }
  const a3 = must(placing, 'Placing didn’t go through.')
  console.log(`  agent: ${a3.reply}`)
  const pos = must(a3.placed?.positionId != null ? book.positionById(a3.placed.positionId) : undefined, 'Placing didn’t open a trade.')
  check('placed', pos.who === 'agent' && pos.status === 'open' && pos.margin === 60 && pos.leverage === 4, `#${pos.id}: $${pos.margin} long SOL at ${pos.leverage}×, entry ${px(pos.entry)}, liquidation ${px(pos.liq)}`)
  check('nothing waiting', inbox.proposalsFor(WALLET).length === 0, 'the proposal is placed, not waiting')

  head('4. It closes at its stop or take profit')
  const tight = book.setStops(pos, pos.entry * 0.999, pos.entry * 1.002)
  console.log(`  The walk moves the stop to ${px(tight.stop ?? 0)} (−0.1%) and the take profit to ${px(tight.target ?? 0)} (+0.2%), so the live price closes it in minutes.`)
  const done = await awaitClose(pos.id, flag('engine'))
  let closed: Position
  if (done) {
    closed = done.closed
    check('closed', closed.reason === 'stop' || closed.reason === 'target', `${closed.reason === 'target' ? 'take profit' : closed.reason} at ${px(closed.exit ?? 0)}, ${signed(closed.pnl ?? 0)} after fees, by ${done.by === 'engine' ? 'the engine' : 'the walk’s marking'} at ${clock(closed.closed_at ?? 0)}`)
    if (engine) check('by the engine', done.by === 'engine', done.by === 'engine' ? 'the running engine marked it and closed it' : 'the walk closed it: the engine stopped looking')
  } else {
    const cur = must(book.positionById(pos.id), 'The trade disappeared.')
    const mark = must(await retry(() => livePrice(cur.market_id)), 'No live SOL price to close at.')
    closed = book.closePosition(cur, mark, 'manual')
    afterClose(closed)
    check('closed', false, `neither its stop nor its take profit filled in ${WAIT_MIN} minutes; the walk closed it at ${px(mark)} (${signed(closed.pnl ?? 0)}) to finish`)
  }
  const pnl = cents(closed.pnl ?? 0)
  const afterSteps = stepsOf(WALLET, { since: start, limit: 100 })
  const closeStep = afterSteps.find(s => s.job === 'close' && s.ref?.positionId === pos.id)
  check('close step', Boolean(closeStep) && closeStep?.money != null && cents(closeStep.money) === pnl, closeStep ? `“${closeStep.text}”` : 'missing')

  head('5. Would you have taken it?')
  wouldYou(WALLET, { positionId: pos.id, would: true })
  const latest = latestOf(WALLET)
  check('your answer', latest?.positionId === pos.id && latest.would === true, `latest: #${latest?.positionId} ${latest?.symbol} ${latest?.side}, would ${String(latest?.would)}`)

  head('6. The next proposal follows your rules')
  const id2 = await propose(strategy)
  const p2 = showProposal(id2)
  check('sized by your rules', p2.marginUsd <= 60 && p2.leverage <= 4, `$${p2.marginUsd} at ${p2.leverage}× (your rules: $60 a trade, 4×; the strategy alone says $100 at 5×)`)
  const a4 = await inbox.answer(WALLET, 'practice', id2, 'wait-trend')
  console.log(`  agent: ${a4.reply}`)
  check('wait for the trend', a4.rule?.key === 'trend' && a4.placed == null && inbox.proposalsFor(WALLET).length === 0, `rule “${a4.rule?.text}”; nothing placed, nothing waiting`)

  head('7. The Playbook')
  const agent = must(agentOf(WALLET), 'The walk’s agent is missing.')
  const rules = coach.rulesFor(WALLET, agent.learned?.strategy ?? null, agent.updated_at)
  for (const r of rules) console.log(`  ${r.active ? 'on ' : 'off'} ${r.text} (${r.source === 'correction' ? 'your correction' : 'your strategy'}${r.locked ? ', always on' : ''}) ${r.why}`)
  const mine = rules.filter(r => r.source === 'correction').map(r => r.key).sort().join(',')
  check('rules from your corrections', mine === 'leverage,size,trend', mine)

  head('8. The steps, oldest first')
  const steps = stepsOf(WALLET, { since: start, limit: 100 }).reverse()
  for (const s of steps) console.log(`  ${clock(s.at)} ${s.job.padEnd(7)} ${s.text}${s.money != null ? ` [${signed(s.money)}]` : ''}${s.skipped ? ' [skipped]' : ''}${s.by ? ` [${s.by}]` : ''}`)
  const jobs = steps.map(s => s.job)
  const want = ['propose', 'learn', 'learn', 'place', 'close', 'learn', 'propose', 'propose', 'learn']
  const core = jobs.filter(j => j !== 'debrief')
  check('steps', core.join(',') === want.join(','), `${steps.length} steps: ${jobs.join(', ')}`)
  check('plain words', steps.every(s => !markdown.test(s.text) && !s.text.includes('!')), 'no markdown, no exclamation marks')

  head('9. Since you left')
  // Counts the calls to Claude: one for the day at most, however often the screen asks.
  let calls = 0
  const write = summaryDeps.write
  summaryDeps.write = async facts => {
    calls++
    return write(facts)
  }
  const sum = await summaryFor(WALLET, start)
  const again = await summaryFor(WALLET, start)
  summaryDeps.write = write
  const kept = db().prepare('SELECT sentence FROM agent_summaries WHERE wallet = ? AND day = ?').get(WALLET, Math.floor(now() / 86_400)) as { sentence: string | null } | undefined
  console.log(`  headline: ${sum.headline}`)
  console.log(`  sentence: ${sum.sentence}`)
  console.log(`  ${kept?.sentence && kept.sentence === sum.sentence ? 'Claude wrote the sentence (kept for today)' : 'the plain sentence'}; since ${clock(sum.since)} UTC, ${sum.trades} trade, ${signed(sum.pnl)}; worst ${sum.worst ? `${signed(sum.worst.usd)} against −$${sum.worst.limitUsd} a day` : 'none'}; ${sum.steps.length} steps`)
  console.log(`  latest: ${JSON.stringify(sum.latest)}`)
  check('numbers', sum.trades === 1 && sum.pnl === pnl && (pnl < 0 ? sum.worst?.usd === pnl : sum.worst === null), `1 trade, ${signed(sum.pnl)}`)
  check('headline', sum.headline === `Your agent made 1 trade while you were away. ${signed(pnl)}`, sum.headline)
  check('sentence', Boolean(sum.sentence) && !markdown.test(sum.sentence ?? '') && !(sum.sentence ?? '').includes('!'), 'one plain sentence')
  check('one Claude call a day', calls === (claudeOn() ? 1 : 0) && again.sentence === sum.sentence, `${calls} call${calls === 1 ? '' : 's'} to Claude for two looks; the same sentence both times`)
}

try {
  await walk()
} catch (e) {
  results.push({ name: 'walk', ok: false })
  console.log(`\n  FAIL ${e instanceof Stop ? e.message : `the walk stopped: ${e instanceof Error ? e.message : String(e)}`}`)
}
const failed = results.filter(r => !r.ok)
console.log(`\n${failed.length ? `FAIL: ${failed.map(r => r.name).join(', ')}` : `PASS: ${results.length} checks`}`)
process.exit(failed.length ? 1 : 0)
