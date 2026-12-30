import { db, event, now } from '@/lib/db'
import { styleFor, yourLevelsFor } from './marks'
import { getMarket, pricesFor } from '@/lib/markets/universe'
import { balanceOf, coverPractice, equityOf, lastClosed, lastLoss, openPosition, positionsOf, saveNote, takesToOpen, type Position } from '@/lib/practice/book'
import { lessonsOf } from '@/lib/live/realtrades'
import { skillsFrom } from './skills'
import { callSize } from '@/lib/live/callsize'
import type { Side } from '@/lib/practice/math'
import { learn, LEARN_V, noteFor, type Learned, type Strategy } from './learn'
import { linesFor } from './chartstop'
import { decide } from './decide'
import { goesWith, overAlready, readMarket, tradeContext } from './read'
import { movedBy, olderMinds, overlay, refreshMind } from './mind'
import { debriefText, practiceCloseText, practicePlaceText, signed, step } from './steps'
import { coached, correctionValues } from './coach'
import { forgetVerdict, verdictFor } from './verdict'
import { tradesBy, withInherited } from './inherit'
import { withTaught } from './taught'
import { ensureProposals, expirePractice, practiceRecentlyAnswered, practiceWaiting, proposePractice } from './proposals'
import { BASICS_WORDS, basicsOn } from './basics'
import { busyPairs, pairNews, pairRecords, practiceDay, practiceFrom, practicePairs } from './pairs'
import { mayCall } from '@/lib/markets/pacbudget'
import { andList } from '@/lib/client/format'
import { lowerFirst } from '@/lib/course/rules'
import { countFromNow } from './since'
import { LOOK_SEC } from './steps'
import { zoneHalfOf } from './style'
import { startingFor, startOf } from './start'
import { onlyStops, shownTarget } from './own'
import { setupBy } from './setups'
import { notify, setupNotice, tellsPractice } from '@/lib/push/notify'
import { lessonsWords } from '@/lib/course/start'

/**
 * Your agent's life: it learns from every real trade you close, and as soon as it has a strategy it makes
 * calls: trades with no money on live prices, each the size its real trade would be on your Pacifica account
 * (your equity, your limits, its earned size and 3×; lib/live/callsize.ts). Its calls are its record beside yours,
 * and they are how it earns the next step (lib/agent/gates.ts): asking you first with real money, then
 * trading on its own.
 */

export type AgentStatus = 'learning' | 'ready' | 'trading' | 'asking' | 'paused'
export type AgentRow = { wallet: string; status: AgentStatus; learned: Learned | null; trained_on: number; version: number; started_at: number | null; updated_at: number }

export function agentOf(wallet: string): AgentRow | null {
  const r = db().prepare('SELECT * FROM agents WHERE wallet = ?').get(wallet) as (Omit<AgentRow, 'learned'> & { learned: string | null }) | undefined
  if (!r) return null
  return { ...r, learned: r.learned ? (JSON.parse(r.learned) as Learned) : null }
}

/** What it learned, with the six skills drawn from the same trades. */
const withSkills = (l: Learned, lessons: Position[]): Learned => ({ ...l, skills: skillsFrom(lessons, l) })

/**
 * What your agent trades by, laid together: what your trades taught it and Claude's writing of it, then a skill passed
 * on to you (./inherit.ts), then a strategy you gave it in words (./taught.ts). The last one in force is the one.
 */
const composed = (raw: Learned, lessons: Position[], wallet: string): Learned => withTaught(withInherited(withSkills(overlay(raw, wallet), lessons), wallet), wallet)

/** The strategy from your trades, whether or not it trades by it now. Null before there are enough of them. */
export const fromTrades = (wallet: string) => overlay(learn(lessonsOf(wallet)), wallet).strategy ?? null

/** Re-reads every real trade you've closed (on Nacvik and on Pacifica itself) and updates what the agent knows and its strategy. */
export function relearn(wallet: string): Learned {
  const lessons = lessonsOf(wallet)
  const raw = learn(lessons)
  // Claude's strategy, written from your record, when it has one; it rewrites it in the background below.
  const learned = composed(raw, lessons, wallet)
  const given = learned.taught?.keep === 'given'
  const cur = agentOf(wallet)
  const seen = new Set((cur?.learned?.mistakes ?? []).map(f => f.key))
  // Its practice starts on its own once there's a strategy, and never asks: asking you first is for real money. Without
  // one (you went back to your trades, and there aren't five yet) it's learning, and practises the basics.
  const status: AgentStatus = learned.strategy ? 'trading' : 'learning'
  const changed = (cur?.trained_on ?? 0) !== learned.trades
  // Worked out by rule, it changes as you trade. Another way in is another strategy, as when Claude writes it again
  // (./mind.ts), so its practice counts from here.
  const mine = (l: Learned | null | undefined) => (l && l.taught?.keep !== 'given' && l.inherited?.keep !== 'theirs' ? l.strategy : null)
  const [was, is] = [mine(cur?.learned), mine(learned)]
  const moved = was && is ? movedBy(wallet, was, is, false) : []
  db()
    .transaction(() => {
      db()
        .prepare('UPDATE agents SET learned = ?, trained_on = ?, version = version + ?, status = ?, started_at = CASE WHEN ? THEN COALESCE(started_at, ?) ELSE started_at END, updated_at = ? WHERE wallet = ?')
        .run(JSON.stringify(learned), learned.trades, changed && learned.strategy ? 1 : 0, status, status === 'trading' ? 1 : 0, now(), now(), wallet)
      if (moved.length) countFromNow(wallet)
    })
    .immediate()
  if (moved.length) step(wallet, 'practice', 'learn', `Your trades changed my rules (${andList(moved)}), so my practice counts from here.`, { key: `count:trades:${now()}` })
  // An inherited skill says where it came from when it is accepted (lib/agent/pass.ts), and one you gave it in words
  // when you give it (lib/agent/teach.ts), not here.
  if ((cur?.status ?? 'learning') === 'learning' && learned.strategy && !learned.inherited && !given) {
    const id = event(wallet, 'agent_ready', 'Your agent has a strategy from your trades. It practises it now: practice money on live prices, sized like its real trades. It tells you when it’s ready.')
    step(wallet, 'practice', 'learn', 'I have a strategy from your trades. I practise it now: practice money, live prices, sized like my real trades.', { key: `e:${id}` })
  }
  // A habit it hadn't seen in your trades before: noticed once.
  if (cur?.learned) {
    for (const f of learned.mistakes) if (!seen.has(f.key)) step(wallet, 'practice', 'notice', `I noticed: ${f.title}. ${signed(f.impact)} so far.`, { key: `n:${f.key}` })
  }
  // While it trades by your words, the strategy from your trades isn't in use: Claude writes it again when you go back.
  if (given) return learned
  refreshMind(wallet, raw, () => {
    const again = lessonsOf(wallet)
    const fresh = composed(learn(again), again, wallet)
    db().prepare('UPDATE agents SET learned = ?, version = version + 1, updated_at = ? WHERE wallet = ?').run(JSON.stringify(fresh), now(), wallet)
  })
  return learned
}

/** The accounts whose findings were kept by an older way of working them out. A paused agent waits for your next trade, which starts it again anyway. */
const olderFindings = () =>
  (db().prepare("SELECT wallet FROM agents WHERE status IN ('learning', 'trading') AND learned IS NOT NULL AND COALESCE(json_extract(learned, '$.v'), 1) < ? AND substr(wallet, 1, 6) != 'guest_' ORDER BY updated_at DESC LIMIT 1000").all(LEARN_V) as { wallet: string }[]).map(r => r.wallet)

const wroteAgain = new Map<string, number>()
/**
 * One strategy Claude wrote under older writing rules (./mind.ts), written again in the background: the engine's, one a
 * minute, so a deploy never asks Claude for all of them at once. One it couldn't write is tried again after half an
 * hour, and one you put aside for a strategy in your own words is written again when you go back to it. After those,
 * findings kept by an older way of working them out, one a minute too. Whose it was, or null when none is left.
 */
export function relearnOlder(t = now()): string | null {
  const due = (x: string) => t - (wroteAgain.get(x) ?? 0) >= 1800
  const w = olderMinds().find(x => due(x) && tradesBy(x) !== 'given') ?? olderFindings().find(due)
  if (!w) return null
  wroteAgain.set(w, t)
  relearn(w)
  return w
}

/** The calls' state, for tests and older agents: making calls, asking first (no longer offered) or paused. Waiting proposals end with a change. */
export function setAgentStatus(wallet: string, status: 'trading' | 'asking' | 'paused') {
  const cur = agentOf(wallet)
  if (!cur?.learned?.strategy) throw new Error('Your agent needs a few more of your trades first.')
  db().prepare('UPDATE agents SET status = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE wallet = ?').run(status, now(), now(), wallet)
  ensureProposals()
  db().prepare("UPDATE agent_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
  const text = { trading: 'Your agent practises your strategy: practice money, live prices.', asking: 'Your agent asks you first before each practice trade.', paused: 'Your agent’s practice is paused.' }[status]
  event(wallet, status === 'trading' ? 'agent_start' : status === 'asking' ? 'agent_ask' : 'agent_pause', text)
}

/** After any close, yours or the agent's: its note on the trade, and for yours, a fresh look at you. */
export function afterClose(p: Position) {
  const note = noteFor(p)
  saveNote(p.id, note)
  const ref = { positionId: p.id, symbol: p.symbol }
  const at = p.closed_at ?? undefined
  // A call closing is its record, not news: no notice. Real money sends its own (lib/live/real.ts).
  if (p.who === 'agent') step(p.wallet, 'practice', 'close', practiceCloseText(p), { key: `p-close:${p.id}`, at, ref, money: p.pnl })
  // Its remembered yes on this market ends with the trade, as with real money (lib/live/closes.ts).
  if (p.who === 'agent') forgetVerdict(p.wallet, 'practice', p.market_id)
  // A pair that starts resting, or one its practice earned, is said once.
  if (p.who === 'agent' && !p.wallet.startsWith('guest_')) pairNews(p)
  const debrief = debriefText(p, note)
  if (debrief) step(p.wallet, 'practice', 'debrief', debrief, { key: `p-note:${p.id}`, at, ref })
  // An old practice session's last open trade can still close at its stop; its agent learns nothing from it.
  if (p.who === 'you' && !p.wallet.startsWith('guest_')) relearn(p.wallet)
}

/** What it trades by at this moment, your rules and edits laid over it: compared again right before a trade opens. */
function rulesNow(wallet: string): string {
  const s = agentOf(wallet)?.learned?.strategy
  return s ? JSON.stringify(coached(wallet, s, 'practice')) : 'basics'
}

/** What its practice opened today, what waits for your answer, and how many it may. Another strategy starts its own day: what the last one opened this morning doesn't use it up. */
export function practiceToday(wallet: string, s: Pick<Strategy, 'maxPerDay' | 'only'>, basics: boolean) {
  const from = Math.max(Math.floor(now() / 86_400) * 86_400, basics ? 0 : practiceFrom(wallet))
  const opened = db().prepare("SELECT market_id, opened_at FROM positions WHERE wallet = ? AND who = 'agent' AND opened_at >= ?").all(wallet, from) as { market_id: string; opened_at: number }[]
  const waiting = practiceWaiting(wallet)
  const day = practiceDay(s.maxPerDay, basics || Boolean(s.only))
  return { opened, waiting, day, full: opened.length + waiting.length >= day.inAll }
}
/** Until when it waits after its last loss (Unix seconds). Null when it doesn't. */
export function afterLoss(wallet: string, s: Pick<Strategy, 'own' | 'anyLoss' | 'cooldownMin'>): number | null {
  const until = (lastLoss(wallet, 'agent', !onlyStops(s)) ?? 0) + s.cooldownMin * 60
  return now() < until ? until : null
}

/** What the strategy it practises is called, where only its name fits. */
function setupName(l: Learned | null | undefined): string {
  const given = l?.taught?.keep === 'given'
  const its = given && l!.taught!.setup ? setupBy(l!.taught!.setup) : null
  return its ? its.name : !given && l?.inherited?.keep === 'theirs' ? `${l.inherited.name}’s setup` : 'Your setup'
}

/**
 * One look at the market for one agent's practice. Before it has your strategy it practises the basics on the
 * busiest pairs (lib/agent/basics.ts), which never count toward ready. With your strategy it practises it on any pair:
 * yours, then the busiest in turn, six trades a day in all and two on one pair at most; a pair where its last trades
 * lost rests for a week (lib/agent/pairs.ts). A strategy you kept to pairs you named stays on them, at its own day. Each trade is the size its real trade would be on your account, or its
 * first real trade while there's no USDC yet. Your rules are laid over your strategy first, Claude says yes or no
 * to each setup of yours (remembered while the setup lasts; the basics are the rules alone), and the last check
 * before a trade or a proposal shares one write transaction with it, so the engine and the web app can't both
 * act on the same market, and a strategy you changed while it was thinking never opens one on the old rules.
 */
export async function agentTick(wallet: string, look = Math.floor(now() / LOOK_SEC)): Promise<number> {
  const a = agentOf(wallet)
  if (!a || a.status === 'paused') return 0
  const learnedStrategy = a.learned?.strategy ?? null
  const basics = !learnedStrategy
  const began = rulesNow(wallet)
  if (basics ? a.status !== 'learning' : a.status === 'learning') return 0
  const asking = !basics && a.status === 'asking'
  // Before your trades write it: the strategy your lessons wrote in Start here, else the basics (lib/agent/start.ts).
  const start = basics ? startingFor(wallet, []) : null
  const lessons = Boolean(start?.lessons)
  const { strategy: s, maxMarginUsd, rules } = learnedStrategy ? coached(wallet, learnedStrategy, 'practice') : { strategy: lessons ? start!.s : practiceDeps.basics([]), maxMarginUsd: null, rules: [] as string[] }
  expirePractice(wallet)
  const open = positionsOf(wallet, 'agent', 'open')
  const { opened, waiting, day, full } = practiceToday(wallet, s, basics)
  const opensToday = opened.length
  if (full) return 0
  const last = lastClosed(wallet, 'agent')
  if (afterLoss(wallet, s) != null) return 0
  if (basics) (lessons ? saidLessons(wallet) : saidBasics(wallet))
  // How you analyse: when you draw zones, its touch is your zone's half-width (lib/agent/style.ts).
  const zoneHalf = zoneHalfOf(styleFor(wallet))
  // Its practice goes where its real trades can: Pacifica's markets. Yours first, then the busiest in turn.
  const own = s.markets.filter(x => x.id.startsWith('pac-'))
  const pairs = practicePairs(own, s.only ? [] : await busyPairs(), pairRecords(wallet, { basics }), look)
  let acted = 0
  for (const { pair: m, yours } of pairs) {
    if (open.some(p => p.market_id === m.id) || waiting.includes(m.id)) continue
    if (opensToday + waiting.length + acted >= day.inAll) break
    if (opened.filter(o => o.market_id === m.id).length >= day.onOne) continue
    // Beyond your pairs only while Pacifica's budget has room for the extra reads.
    if (!yours && !mayCall('background', 4)) continue
    if (asking && practiceRecentlyAnswered(wallet, m.id)) continue
    const market = await getMarket(m.id)
    if (!market?.price) continue
    // Its read of the market, with your marks there as the levels it trades at first.
    const read = await readMarket(m.id, market.price, yourLevelsFor(wallet, m.symbol, market.price), zoneHalf, s.own)
    if (!read) continue
    const leave = goesWith(s.own, read)
    // Your own conditions coming true is one trade, as it is on past prices: one it has opened since is that trade.
    if (s.entry === 'own' && opened.some(o => o.market_id === m.id && o.opened_at * 1000 >= (read.own?.at ?? 0))) continue
    const call = decide(s, read)
    if (!call) continue
    readStep(wallet, 'practice', m.symbol, call.side, call.why)
    // A practice trade is the real trade it would place on your account now (lib/live/callsize.ts), sized before
    // Claude is asked. A setup it couldn't take for real says why, once per setup each half hour, and asks Claude
    // nothing; the key is the one its real trades use, so the same reason is one step.
    const symbol = m.id.slice(4)
    /** Its stop or its take profit can't stand where the chart says: no trade, and why, once per setup each half hour. */
    const noPlace = (no: string) => step(wallet, 'practice', 'propose', `I passed on ${m.symbol}: ${no}`, { skipped: true, key: `nostop:${symbol}:${call.side}:${Math.floor(now() / 1800)}`, ref: { symbol: m.symbol } })
    const planned = linesFor(s, read, call.side, market.price)
    if ('no' in planned) {
      noPlace(planned.no)
      continue
    }
    const size = await callSize(wallet, { symbol, marginPct: s.marginPct, leverage: s.leverage, stopPct: planned.stopPct, maxMarginUsd })
    if (!size) continue
    if ('why' in size) {
      step(wallet, 'practice', 'propose', `I passed on ${m.symbol}: ${size.why}`, { skipped: true, private: true, key: `nosize:${symbol}:${call.side}:${Math.floor(now() / 1800)}`, ref: { symbol: m.symbol } })
      continue
    }
    // Claude decides whether this is a setup you'd take now, from your strategy, your rules, the read and
    // CoinGecko's context. It only says yes or no and why; size, stop and leverage stay the strategy's. The
    // basics are the textbook, not yours, so they're the rules alone.
    const verdict = basics
      ? { take: true as const, why: `${lessons ? 'From your lessons' : 'The basics'}: ${lowerFirst(call.why)}`, by: 'rules' as const, fresh: false }
      : await verdictFor({
          wallet,
          account: 'practice',
          marketId: m.id,
          symbol: m.symbol,
          side: call.side,
          found: call.why,
          strategy: s,
          rules,
          lines: planned,
          read,
          mark: market.price,
          recentTrades: positionsOf(wallet, 'agent', 'closed', 5).map(p => ({ symbol: p.symbol, side: p.side, pnl: p.pnl, how: p.reason })),
          money: { openCalls: open.length, thisCall: { marginUsd: size.marginUsd, leverage: size.leverage, sizedAs: size.starting ? 'its first real trade: there’s no USDC on your account yet' : 'its real trade on your account now' } },
        })
    if (!verdict) continue
    if (!verdict.take) {
      if (verdict.fresh) passed(wallet, 'practice', m.symbol, verdict.why)
      continue
    }
    const { why, by } = verdict
    // Its way out can come true while Claude thinks, on a candle that has just closed: the trade would only close again.
    const over = await overAlready(symbol, leave, call.side)
    if (over) {
      step(wallet, 'practice', 'propose', passedOver(m.symbol, over), { skipped: true, key: `over:${symbol}:${call.side}:${leave!.from}`, ref: { symbol: m.symbol } })
      continue
    }
    const { marginUsd: margin, leverage } = size
    // Claude may have thought about it for half a minute: it goes in at the price there is now, as its real trade would.
    const prices = await pricesFor([...open.map(p => p.market_id), m.id], 1_000)
    const mark = prices.get(m.id)?.price
    if (!mark) continue
    const lines = linesFor(s, read, call.side, mark)
    if ('no' in lines) {
      noPlace(lines.no)
      continue
    }
    const { stop, target } = lines
    coverPractice(wallet, takesToOpen(margin, leverage))
    // What it can still open with, once that's covered.
    const { equity } = equityOf(wallet, 'agent', prices)
    const balance = balanceOf(wallet, 'agent')
    // Anything opened or proposed for this market since the look began (the web app's first look, say) wins.
    const changed = () => (rulesNow(wallet) === began ? null : 'Your agent’s rules have just changed. It looks again in a minute.')
    const taken = () => (db().prepare("SELECT 1 FROM positions WHERE wallet = ? AND who = 'agent' AND market_id = ? AND status = 'open' LIMIT 1").get(wallet, m.id) ? `Your agent’s ${m.symbol} trade is already open.` : null)
    if (asking) {
      const { size: sizeRule, leverage: leverageRule } = correctionValues(wallet)
      const id = proposePractice({ wallet, market, side: call.side, marginUsd: Math.floor(margin * 100) / 100, leverage, mark, stop, target, why, by, read, balance, sizeRule, leverageRule })
      if (id != null) acted++
      continue
    }
    try {
      const p = await openPosition({
        wallet,
        who: 'agent',
        market,
        side: call.side,
        margin,
        leverage,
        stop,
        target,
        mark,
        equity,
        context: (entry, eq) => ({ ...tradeContext(read, { side: call.side, leverage, margin, equity: eq, entry, stop, target }, last, now()), why, by, ...(s.by === 'you' ? { given: true } : {}), ...(leave ? { leave } : {}), ...(basics ? { basics: true, ...(lessons ? { lessons: true } : {}) } : {}) }),
        guard: () => taken() ?? changed() ?? (practiceWaiting(wallet).includes(m.id) ? `Your agent is already asking you about ${m.symbol}.` : null),
      })
      step(wallet, 'practice', 'place', practicePlaceText(p, why), { key: `p-open:${p.id}`, at: p.opened_at, ref: { positionId: p.id, symbol: p.symbol }, by })
      // Your setup has come up: you can take it too. Only for whoever asked to hear of it.
      if (!basics && tellsPractice(wallet)) notify(wallet, setupNotice({ id: p.id, name: setupName(a.learned), symbol: p.symbol, side: p.side, entry: p.entry, stop: p.stop, target: shownTarget(leave, p.entry, p.target), why: call.why }))
      acted++
    } catch {
      // A stop that would sit past liquidation, too little balance, or this market taken a moment ago: skip it.
    }
  }
  return acted
}

/** The basics' rules (lib/agent/basics.ts); a test swaps them to fire on its own candles. */
export const practiceDeps = { basics: basicsOn }

// The first look on your lessons' strategy says what it is, once for each version of it.
function saidLessons(wallet: string) {
  const st = startOf(wallet)
  if (!st) return
  const words = lessonsWords(st.answers)
  try {
    step(wallet, 'practice', 'learn', `Until your trades write your strategy, I practise the one your lessons wrote: ${words}. It doesn’t count toward ready, and your trades replace it.`, { key: `lessons:${words}` })
  } catch {
    // Said next time.
  }
}

// The first look on the basics says what it's doing, once.
const basicsSaid = new Set<string>()
function saidBasics(wallet: string) {
  if (basicsSaid.has(wallet)) return
  basicsSaid.add(wallet)
  if (basicsSaid.size > 20_000) basicsSaid.clear()
  step(wallet, 'practice', 'learn', `Until I have your strategy, I practise the basics on the busiest pairs: ${BASICS_WORDS}. They don’t count toward ready, and your trades replace them.`, { key: 'basics:start' })
}

/** A setup it found, and let go because what closes the trade had come true meanwhile. */
export const passedOver = (symbol: string, over: string) => `I passed on ${symbol}: what closes that trade came true already (${over}).`

// Each fresh no is a step (a verdict stands half an hour, so that's at most twice an hour per market). The
// older event feed gets one an hour, and a step that has its event shares the event's key, so the log's
// fill-in never writes it twice.
const lastPass = new Map<string, number>()
export function passed(wallet: string, account: 'practice' | 'real', symbol: string, why: string) {
  const text = `I passed on ${symbol}: ${why}`
  const data = { skipped: true, by: 'claude' as const, ref: { symbol } }
  const k = `${wallet}:${symbol}`
  if (account !== 'practice' || now() - (lastPass.get(k) ?? 0) < 3600) return step(wallet, account, 'propose', text, data)
  lastPass.set(k, now())
  if (lastPass.size > 20_000) lastPass.clear()
  const id = event(wallet, 'agent_pass', `${symbol}: ${why}`)
  step(wallet, account, 'propose', text, { ...data, key: `e:${id}` })
}

// A setup it found, logged once while it lasts (the same market and side within half an hour is the same setup).
const lastRead = new Map<string, number>()
export function readStep(wallet: string, account: 'practice' | 'real', symbol: string, side: Side, why: string) {
  const k = `${account}:${wallet}:${symbol}:${side}`
  if (now() - (lastRead.get(k) ?? 0) < 1800) return
  lastRead.set(k, now())
  if (lastRead.size > 20_000) lastRead.clear()
  step(wallet, account, 'read', `I read ${symbol}: ${lowerFirst(why)}`, { ref: { symbol } })
}

/** Every agent that practises, one look each: with your strategy, or on the basics before it. */
export async function agentsTick(): Promise<number> {
  expirePractice()
  // Agents from before calls started on their own (ready to start, paused, or asking you first about calls)
  // make calls now. Asking you first is for real money (lib/live/real.ts).
  // An old practice session (a guest) has no wallet to learn from or trade for, so its agent stays still:
  // no calls, and none of Claude's day spent on it.
  db()
    .prepare("UPDATE agents SET status = 'trading', started_at = COALESCE(started_at, ?), updated_at = ? WHERE status IN ('ready', 'paused', 'asking') AND json_extract(learned, '$.strategy') IS NOT NULL AND substr(wallet, 1, 6) != 'guest_'")
    .run(now(), now())
  // Agents with your strategy practise always; before it, the basics, while you've been here in the last week.
  const rows = db()
    .prepare(
      "SELECT a.wallet FROM agents a WHERE substr(a.wallet, 1, 6) != 'guest_' AND (a.status IN ('trading', 'asking') OR (a.status = 'learning' AND json_extract(a.learned, '$.strategy') IS NULL AND EXISTS (SELECT 1 FROM users u WHERE u.wallet = a.wallet AND u.last_seen >= ?)))",
    )
    .all(now() - 7 * 86_400) as { wallet: string }[]
  const look = Math.floor(now() / LOOK_SEC)
  // Each look starts one agent further on, so when Pacifica's window is tight no agent is always the one that waits.
  const k = rows.length ? look % rows.length : 0
  let n = 0
  for (const r of [...rows.slice(k), ...rows.slice(0, k)]) n += await agentTick(r.wallet, look).catch(() => 0)
  return n
}
