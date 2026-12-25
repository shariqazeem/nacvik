import { COINGECKO_ID } from '@/lib/coingecko'
import { db, keeps, now } from '@/lib/db'
import { andList } from '@/lib/client/format'
import { maintenanceRate } from '@/lib/practice/math'
import { REAL_LIMITS } from '@/lib/live/limits'
import { BASICS } from './basics'
import type { SAID, WordsDraft } from './claude'
import type { Learned, Rule, Strategy } from './learn'
import { AGENT_LIMITS } from './limits'
import { SAYS } from './lines'
import { PRACTICE_PER_DAY } from './pairrecord'
import { RANGE_H, RSI_LOW, rangeFrom, rsiFrom, type Way } from './ways'

/**
 * A strategy you give your agent in your own words. Claude reads your words into fields and fills in nothing
 * (lib/agent/claude.ts, readWords); this file turns them into the strategy it trades. What you said is kept, inside its
 * limits. What you didn't say comes from the basics. Every rule you read on screen is written here from the final
 * numbers and says which it is, so the screen is what it trades.
 *
 * It then lives like any strategy of yours: tested on past prices, practised with practice money, and ready only on
 * its evidence, counted from the moment you gave it. It takes the place of the one written from your trades until you
 * go back to that one, which keeps learning underneath.
 */

export const WORDS_MAX = 600

/** Where a rule came from: your words, the basics (you didn't say), or your words brought inside a limit. */
export type From = 'you' | 'basics' | 'limit'
export type TaughtRule = { key: string; text: string; from: From; note?: string }
export type LeftOut = { what: string; why: string }
export type Taught = {
  id: number
  words: string
  strategy: Strategy
  rules: TaughtRule[]
  leftOut: LeftOut[]
  /** When you gave it, and when it last became (or stopped being) the one it trades by. Unix seconds; null while it's only read. */
  at: number | null
  since: number | null
  /** `given`: it trades by your words. `trades`: by the strategy from your trades. */
  keep: 'given' | 'trades'
}

type Market = Strategy['markets'][number]

// ---- from fields to a strategy ---------------------------------------------------------------------------

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Claude's text set the way the rest of the screen is: curly apostrophes, single spaces. */
const typed = (s: string) => s.replace(/(\w)'(\w)/g, '$1’$2').replace(/\s+/g, ' ').trim()

/** The pairs an "any pair" strategy looks at first; the rest take their turns (lib/agent/pairrecord.ts). */
export const FIRST_PAIRS = 5
/** The most pairs it keeps to when you name them. */
const MOST_NAMED = 8

/** The pair someone means: "sol", "SOL-PERP", "EUR/USD", "PEPE" for kPEPE. The name as they typed it comes first. */
function pairOf(name: string, all: Market[]): Market | null {
  const typed = name.trim().replace(/^\$/, '').toLowerCase()
  const bare = typed.replace(/[-/ ]?(perp|usdc|usdt|usd)$/, '')
  for (const s of [typed, typed.replace(/[-/ ]/g, ''), bare, bare && `k${bare}`]) {
    const m = s ? all.find(x => x.symbol.toLowerCase() === s) : undefined
    if (m) return m
  }
  return null
}

/**
 * The strategy your words make. `all` is every pair there is, `busy` the busiest now, `words` what you typed. Pure.
 */
export function strategyOf(d: WordsDraft, all: Market[], busy: Market[], words = ''): { strategy: Strategy; rules: TaughtRule[]; leftOut: LeftOut[] } {
  const rules: TaughtRule[] = []
  const leftOut: LeftOut[] = d.leftOut.slice(0, 6).map(x => ({ what: cap(typed(x.what).replace(/\.+$/, '')).slice(0, 80), why: cap(typed(x.why)).slice(0, 160) }))
  const add = (key: string, text: string, from: From, note?: string) => rules.push({ key, text, from, ...(note ? { note } : {}) })
  /** A number your words gave, or null; a percent comes back as a share. */
  const num = (f: (typeof SAID)[number]): number | null => {
    const x = d.numbers.find(n => n.field === f)?.value
    return typeof x === 'number' && Number.isFinite(x) && (x > 0 || (x === 0 && f === 'waitMinutes')) ? (f.endsWith('Pct') ? x / 100 : x) : null
  }

  // Which pairs. Named, it keeps to them; not named, any pair, the busiest first.
  const named: Market[] = []
  for (const p of d.pairs.slice(0, 40)) {
    const m = pairOf(p, all)
    if (m && !named.some(x => x.symbol === m.symbol)) named.push(m)
    else if (!m) leftOut.push({ what: p.trim().slice(0, 20), why: 'There’s no pair by that name here.' })
  }
  const only = named.length > 0
  const markets = only ? named.slice(0, MOST_NAMED) : busy.slice(0, FIRST_PAIRS)
  if (named.length > MOST_NAMED) leftOut.push({ what: andList(named.slice(MOST_NAMED).map(m => m.symbol)), why: `It keeps to ${MOST_NAMED} pairs at most: the first ones you named.` })

  // How it goes in.
  const entry: Way = d.entry
  const sides = (['long', 'short'] as const).filter(x => d.sides.includes(x))
  const both = sides.length ? sides : (['long', 'short'] as const)
  const heard = entry === 'reversal' ? num('rsi') : entry === 'breakout' ? num('hours') : null
  const rsi = entry === 'reversal' && heard != null ? rsiFrom(heard) : undefined
  const rangeH = entry === 'breakout' && heard != null ? rangeFrom(heard) : undefined
  const waysOwn = entry === 'reversal' ? rsi != null : entry === 'breakout' ? rangeH != null : true
  const kept = entry === 'reversal' ? heard == null || rsi === Math.round(heard) || rsi === 100 - Math.round(heard) : heard == null || rangeH === heard
  const closest = d.entryIs === 'the closest'
  add('entry', SAYS.entry({ sides: [...both], entry, rsi, rangeH }), kept && !closest ? 'you' : 'limit', closest ? 'The closest it has to what you said.' : !kept ? (entry === 'breakout' ? 'It reads 4, 12 or 24 hours.' : `It reads an RSI low of 15 to 45.`) : !waysOwn ? (entry === 'reversal' ? `You didn’t say where RSI turns: ${RSI_LOW} is the usual.` : `You didn’t say how far back: ${RANGE_H} hours is its usual.`) : undefined)

  const saidAny = /\b(any|every|all)\s+(\w+\s+)?(pairs?|coins?|markets?|tokens?|perps?)\b/i.test(words)
  // Its real orders are checked against CoinGecko's price, so a pair without one (a stock, gold, oil) is practice only.
  const noCoin = only ? markets.filter(m => !COINGECKO_ID[m.symbol]).map(m => m.symbol) : []
  const pairsNote = noCoin.length ? `Practice money only on ${andList(noCoin)}: its real orders need CoinGecko’s price too.` : !only && d.pairs.length ? 'None of the pairs you named are here.' : undefined
  add('pairs', only ? `${andList(markets.map(m => m.symbol))} only.` : 'Any pair, the busiest first.', only || saidAny ? 'you' : d.pairs.length ? 'limit' : 'basics', pairsNote)

  // The 1-hour trend. A level waits for the trend unless you say otherwise, as the basics do; a breakout and an RSI
  // turn say their own direction, so nothing is added to your words.
  const withTrendOnly = entry === 'trend' ? true : (d.trend === 'not said' ? (entry === 'level' ? BASICS.withTrendOnly : false) : d.trend === 'with')
  if (entry !== 'trend') add('trend', SAYS.trend({ withTrendOnly }), d.trend !== 'not said' ? 'you' : 'basics')

  // The stop and the take profit: yours, or the basics' own; one given and not the other keeps the basics' two to one.
  const saidStop = num('stopPct')
  const saidTarget = num('takeProfitPct')
  const stopPct = clamp(saidStop ?? (saidTarget != null ? saidTarget / 2 : BASICS.stopPct), AGENT_LIMITS.stopPct)
  const targetPct = clamp(saidTarget ?? (saidStop != null ? stopPct * 2 : BASICS.targetPct), AGENT_LIMITS.targetPct)
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const bounds = ([lo, hi]: readonly [number, number]) => `${pc(lo)} to ${pc(hi)}`
  add('stop', SAYS.stop({ stopPct }), saidStop == null ? 'basics' : near(saidStop, stopPct) ? 'you' : 'limit', saidStop != null && !near(saidStop, stopPct) ? `You said ${pc(saidStop)}. Its stops are ${bounds(AGENT_LIMITS.stopPct)}.` : saidStop == null && saidTarget != null ? 'Half your take profit.' : undefined)
  add('target', SAYS.target({ targetPct }), saidTarget == null ? 'basics' : near(saidTarget, targetPct) ? 'you' : 'limit', saidTarget != null && !near(saidTarget, targetPct) ? `You said ${pc(saidTarget)}. Its take profits are ${bounds(AGENT_LIMITS.targetPct)}.` : saidTarget == null && saidStop != null ? 'Twice your stop.' : undefined)

  // Leverage: inside what its trades use, practice and real (3×), and the pairs' own, and low enough that the stop fills
  // well before liquidation.
  const saidLev = num('leverage')
  const pairMax = Math.min(...markets.map(m => m.maxLeverage), REAL_LIMITS.maxLeverage)
  // Whole numbers, and never more than you said.
  const wantLev = Math.max(1, Math.floor(saidLev ?? BASICS.leverage))
  let leverage = Math.max(1, Math.min(wantLev, pairMax))
  const beforeStop = leverage
  // The pair closest to liquidation at that leverage decides.
  const tightest = Math.max(1, Math.min(...markets.map(m => m.maxLeverage)))
  while (leverage > 1 && stopPct >= 0.8 * (1 / leverage - maintenanceRate(tightest))) leverage -= 1
  const most = `${pairMax}× is the most it uses${pairMax < REAL_LIMITS.maxLeverage ? ' on these pairs' : ''}.`
  const levNote = leverage < beforeStop ? 'Lower, so the stop fills well before liquidation.' : leverage !== wantLev ? (saidLev == null ? most : `You said ${saidLev}×. ${most}`) : saidLev != null && saidLev !== leverage ? `You said ${saidLev}×. It uses whole numbers.` : undefined
  add('leverage', SAYS.leverage({ leverage }), levNote ? 'limit' : saidLev == null ? 'basics' : 'you', levNote)

  const saidMargin = num('marginPct')
  const marginPct = clamp(saidMargin ?? BASICS.marginPct, AGENT_LIMITS.marginPct)
  add('size', `${pc(marginPct)} of the balance a trade, inside your limits.`, saidMargin == null ? 'basics' : near(saidMargin, marginPct) ? 'you' : 'limit', saidMargin != null && !near(saidMargin, marginPct) ? `You said ${pc(saidMargin)}. Its trades are ${bounds(AGENT_LIMITS.marginPct)}.` : undefined)

  const saidWait = num('waitMinutes')
  const cooldownMin = Math.round(clamp(saidWait ?? BASICS.cooldownMin, AGENT_LIMITS.cooldownMin))
  add('wait', SAYS.wait({ cooldownMin }), saidWait == null ? 'basics' : Math.round(saidWait) === cooldownMin ? 'you' : 'limit', saidWait != null && Math.round(saidWait) !== cooldownMin ? `Its wait is ${AGENT_LIMITS.cooldownMin[0]} to ${AGENT_LIMITS.cooldownMin[1]} minutes.` : undefined)

  const saidDay = num('tradesADay')
  const maxPerDay = Math.round(clamp(saidDay ?? BASICS.maxPerDay, AGENT_LIMITS.maxPerDay))
  add('day', `${plural(maxPerDay, 'trade')} a day at most.`, saidDay == null ? 'basics' : Math.round(saidDay) === maxPerDay ? 'you' : 'limit', saidDay != null && Math.round(saidDay) !== maxPerDay ? `You said ${Math.round(saidDay)}. ${AGENT_LIMITS.maxPerDay[1]} is its most.` : !only && maxPerDay < PRACTICE_PER_DAY ? `With your money. Its practice takes up to ${PRACTICE_PER_DAY} a day.` : undefined)

  const saidMove = num('fastMovePct')
  const maxMove1h = clamp(saidMove ?? BASICS.maxMove1h, [0.005, 0.2])
  add('chase', SAYS.chase({ maxMove1h }), saidMove == null ? 'basics' : near(saidMove, maxMove1h) ? 'you' : 'limit')

  const WHY: Record<From, string> = { you: '', basics: 'You didn’t say, so it’s from the basics.', limit: 'Inside its limits.' }
  const lines: Rule[] = rules.map(r => ({ key: `said-${r.key}`, text: r.text, why: r.note ?? WHY[r.from], ...(r.from === 'basics' ? {} : { from: 'from your words' }) }))
  return {
    strategy: {
      markets,
      ...(only ? { only: true } : {}),
      sides: [...both],
      withTrendOnly,
      entry,
      ...(rsi != null ? { rsi } : {}),
      ...(rangeH != null ? { rangeH } : {}),
      maxMove1h,
      leverage,
      marginPct,
      stopPct,
      targetPct,
      cooldownMin,
      maxPerDay,
      rules: rules.map(r => r.text),
      lines,
      headline: typed(d.headline).slice(0, 140),
      by: 'you',
    },
    rules,
    leftOut,
  }
}

// ---- what is kept ----------------------------------------------------------------------------------------

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_taught (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      words TEXT NOT NULL,
      strategy TEXT NOT NULL,
      rules TEXT NOT NULL,
      left_out TEXT NOT NULL,
      made_at INTEGER NOT NULL,
      at INTEGER,
      since INTEGER,
      keep TEXT NOT NULL DEFAULT 'given'
    );
    CREATE INDEX IF NOT EXISTS agent_taught_by_wallet ON agent_taught (wallet, at);
  `)
  ready = keeps()
}

type Row = { id: number; wallet: string; words: string; strategy: string; rules: string; left_out: string; made_at: number; at: number | null; since: number | null; keep: 'given' | 'trades' }
const out = (r: Row): Taught => ({ id: r.id, words: r.words, strategy: JSON.parse(r.strategy) as Strategy, rules: JSON.parse(r.rules) as TaughtRule[], leftOut: JSON.parse(r.left_out) as LeftOut[], at: r.at, since: r.since, keep: r.keep })

/** The strategy you last gave it in words, whether or not it trades by it now. */
export function taughtOf(wallet: string): Taught | null {
  table()
  const r = db().prepare('SELECT * FROM agent_taught WHERE wallet = ? AND at IS NOT NULL ORDER BY at DESC, id DESC LIMIT 1').get(wallet) as Row | undefined
  return r ? out(r) : null
}

/** The same, only while it trades by it. */
export function givenOf(wallet: string): Taught | null {
  const t = taughtOf(wallet)
  return t?.keep === 'given' ? t : null
}

/** One it has read and you haven't given it yet, or null. */
export function draftOf(wallet: string, id: number): Taught | null {
  table()
  const r = db().prepare('SELECT * FROM agent_taught WHERE wallet = ? AND id = ?').get(wallet, id) as Row | undefined
  return r ? out(r) : null
}

/** Keeps what it read from your words until you give it, or read others (one waits at a time). */
export function saveDraft(wallet: string, words: string, s: ReturnType<typeof strategyOf>): Taught {
  table()
  const strategy: Strategy = { ...s.strategy, at: now() }
  const id = db()
    .transaction(() => {
      db().prepare('DELETE FROM agent_taught WHERE wallet = ? AND at IS NULL').run(wallet)
      return Number(db().prepare('INSERT INTO agent_taught (wallet, words, strategy, rules, left_out, made_at) VALUES (?, ?, ?, ?, ?, ?)').run(wallet, words, JSON.stringify(strategy), JSON.stringify(s.rules), JSON.stringify(s.leftOut), now()).lastInsertRowid)
    })
    .immediate()
  return draftOf(wallet, id)!
}

/** You give it: from now it trades by your words, and its practice counts from here. */
export function giveDraft(wallet: string, id: number): Taught {
  const d = draftOf(wallet, id)
  if (!d) throw new Error('Read your words again first: this one is gone.')
  const t = now()
  db().prepare("UPDATE agent_taught SET at = ?, since = ?, keep = 'given', strategy = ? WHERE wallet = ? AND id = ?").run(t, t, JSON.stringify({ ...d.strategy, at: t }), wallet, id)
  return draftOf(wallet, id)!
}

/** Trade by your words, or by the strategy from your trades. Its practice counts from the switch. False when nothing changed. */
export function setTaughtKeep(wallet: string, keep: Taught['keep']): boolean {
  const t = taughtOf(wallet)
  if (!t || t.keep === keep) return false
  db().prepare('UPDATE agent_taught SET keep = ?, since = ? WHERE wallet = ? AND id = ?').run(keep, now(), wallet, t.id)
  return true
}

/** What the screens show of it, beside what it learned. Your words themselves stay in /api/agent/teach. */
export type TaughtInfo = { at: number; since: number; keep: Taught['keep'] }

/** What your agent knows, with the strategy you gave it laid in while it trades by it. What it learned stays underneath. */
export function withTaught(learned: Learned, wallet: string): Learned {
  const t = taughtOf(wallet)
  if (!t || t.at == null) return learned
  const taught: TaughtInfo = { at: t.at, since: t.since ?? t.at, keep: t.keep }
  return t.keep === 'given' ? { ...learned, strategy: t.strategy, needed: 0, taught } : { ...learned, taught }
}
