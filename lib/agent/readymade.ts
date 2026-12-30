import { createHash } from 'node:crypto'
import { db, keeps, now } from '@/lib/db'
import { mayCall, withPriority } from '@/lib/markets/pacbudget'
import { pacMarkets } from '@/lib/markets/pacifica'
import type { PastRun } from './backtest'
import { CHART_STOPS, chartBy, chartParts, pairsOf, withoutEach, withParts, type ChartKey, type ChartSetup, type Part } from './chartsetup'
import type { WordsDraft } from './claude'
import type { Strategy } from './learn'
import { busyPairs } from './pairs'
import { pastDeps, pastMarketsOf, pastSize, stillReading } from './past'
import { SETUPS, setupBy, thinOf, type ReadyKey, type SetupKey, type SetupRun, type SetupView } from './setups'
import { FIRST_PAIRS, strategyOf } from './taught'
import { heldBack, type Part as LeftOff } from './without'

/**
 * The setups your agent comes with (./setups.ts), as strategies: read from their words once, by hand, so giving one asks
 * Claude nothing. What each did on the last 30 days is the same for everyone. The engine works it out about once an hour,
 * one a minute, and keeps it here, so a page shows all five at once and no request waits for a test. One from an indicator
 * on someone's chart (./chartsetup.ts) is read the same way, and tried when it's looked at: there are too many to keep.
 */

// ---- their words, read ----

type Cond = WordsDraft['conditions'][number]
const val = (of: Cond['a']['of'], candles: Cond['a']['candles'], length = 0): Cond['a'] => ({ of, candles, length, factor: 0, ago: 0 })
const cond = (said: string, a: Cond['a'], is: Cond['is'], b: Cond['a']): Cond => ({ for: 'going in', side: 'long', either: 1, said, a, is, b, times: 1, within: 0, run: 1 })
const draft = (o: Partial<Omit<WordsDraft, 'numbers'>> & { entry: WordsDraft['entry']; numbers: Partial<Record<WordsDraft['numbers'][number]['field'], number>> }): WordsDraft => ({
  ok: true,
  ask: '',
  headline: '',
  entryIs: 'what I said',
  conditions: [],
  hours: [],
  days: [],
  sides: ['long', 'short'],
  pairs: [],
  trend: 'not said',
  leftOut: [],
  ...o,
  numbers: Object.entries(o.numbers).map(([field, value]) => ({ field: field as WordsDraft['numbers'][number]['field'], value: value! })),
})

const READ: Record<ReadyKey, WordsDraft> = {
  breakout: draft({ entry: 'breakout', numbers: { hours: 24, stopPct: 1.5, takeProfitPct: 4 } }),
  dip: draft({ entry: 'trend', trend: 'with', numbers: { stopPct: 1.5, takeProfitPct: 3, waitMinutes: 60 } }),
  turn: draft({ entry: 'reversal', sides: ['long'], numbers: { rsi: 30, stopPct: 2, takeProfitPct: 4, tradesADay: 2 } }),
  averages: draft({
    entry: 'own',
    sides: ['long'],
    conditions: [cond('the 9 EMA crosses above the 21 EMA', val('ema', '1h', 9), 'crosses-above', val('ema', '1h', 21)), cond('price is above the 200 EMA', val('close', '1h'), 'above', val('ema', '1h', 200))],
    numbers: { stopPct: 1.5, takeProfitPct: 3 },
  }),
  level: draft({ entry: 'level', sides: ['long'], trend: 'with', numbers: { leverage: 2, stopPct: 1, takeProfitPct: 3 } }),
}

/** The same for one from a chart: its two sides, what has to agree on each, and the stop its candles need. */
function readChart(s: ChartSetup): WordsDraft {
  const { long, down, buy, short } = chartParts(s)
  const beside = withParts(s)
  const value = (v: Part[2]): Cond['a'] => (v == null ? val('number', s.tf) : typeof v === 'number' ? val('number', s.tf, v) : { ...val(v[0], s.tf, v[1]), factor: v[2] ?? 0 })
  const side = (side: Cond['side'], said: string, parts: Part[]) => parts.map(([a, is, b]): Cond => ({ ...cond(said, value(a), is, value(b)), side }))
  const [stopPct, takeProfitPct] = CHART_STOPS[s.tf]
  return draft({ entry: 'own', conditions: [...side('long', buy, [...long, ...beside.long]), ...side('short', short, [...down, ...beside.short])], numbers: { stopPct, takeProfitPct }, pairs: s.only ? [s.on] : [] })
}

/** One of them on these pairs, as if its words had just been read. */
export function readySetup(key: SetupKey, pairs: Strategy['markets']): { words: string; read: ReturnType<typeof strategyOf> } {
  const s = setupBy(key)!
  const from = chartBy(key)
  const read = strategyOf({ ...(from ? readChart(from) : READ[key as ReadyKey]), headline: s.says }, pairs, pairs, s.words)
  if (!from) return { words: s.words, read }
  // The pair whose chart it's from comes before the busiest ones, or it's the only one, and the rule says so.
  const text = pairsOf(from)
  const first = <T extends { key: string; text: string }>(list: T[], key: string) => list.map(r => (r.key === key ? { ...r, text } : r))
  return { words: s.words, read: { ...read, rules: first(read.rules, 'pairs'), strategy: { ...read.strategy, lines: first(read.strategy.lines ?? [], 'said-pairs') } } }
}

// ---- what each did ----

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_setups (key TEXT PRIMARY KEY, sig TEXT NOT NULL, at INTEGER NOT NULL, tried INTEGER NOT NULL, run TEXT);
    CREATE TABLE IF NOT EXISTS agent_setups_pairs (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER NOT NULL, pairs TEXT NOT NULL);
  `)
  ready = keeps()
}

/** Tried again this often, as the 30 days move on; and this long after a try that couldn't. */
const AGAIN = 3_600
const RETRY = 600
/** The pairs they're all tried on are picked once a day, so a result doesn't change its pairs under you. */
const PICKED = 86_400

export const setupDeps = {
  busy: busyPairs as () => Promise<Strategy['markets']>,
  /** Every pair there is. */
  all: async (): Promise<Strategy['markets']> => (await pacMarkets()).filter(m => !m.symbol.includes('-')).map(m => ({ id: `pac-${m.symbol}`, symbol: m.symbol, maxLeverage: m.maxLeverage })),
}

/** The five busiest pairs, as picked today. Empty when Pacifica hasn't answered yet. */
export async function setupPairs(): Promise<Strategy['markets']> {
  table()
  const was = db().prepare('SELECT at, pairs FROM agent_setups_pairs WHERE one = 1').get() as { at: number; pairs: string } | undefined
  if (was && now() - was.at < PICKED) return JSON.parse(was.pairs) as Strategy['markets']
  const busy = (await setupDeps.busy()).slice(0, FIRST_PAIRS)
  // Fewer than usual is a list that didn't come whole: the last ones stand.
  if (busy.length < FIRST_PAIRS) return was ? (JSON.parse(was.pairs) as Strategy['markets']) : busy
  db().prepare('INSERT INTO agent_setups_pairs (one, at, pairs) VALUES (1, ?, ?) ON CONFLICT(one) DO UPDATE SET at = excluded.at, pairs = excluded.pairs').run(now(), JSON.stringify(busy))
  return busy
}

/** The pairs a setup is tried and practised on: those five, and before them the one whose chart it's from, or that one alone. Empty when there's no such pair. */
export async function pairsFor(key: SetupKey): Promise<Strategy['markets']> {
  const busy = await setupPairs()
  const { on, only } = chartBy(key) ?? {}
  if (!on) return busy
  const its = busy.find(m => m.symbol === on) ?? (await setupDeps.all()).find(m => m.symbol === on)
  return !its ? [] : only ? [its] : [its, ...busy.filter(m => m.id !== its.id)].slice(0, FIRST_PAIRS)
}

/** What its result depends on: every number it trades by, and the pairs. */
const sigOf = (s: Strategy) => createHash('sha1').update(JSON.stringify({ ...s, lines: undefined, rules: undefined, headline: undefined })).digest('hex').slice(0, 16)

type Row = { key: SetupKey; sig: string; at: number; tried: number; run: string | null }
const row = (key: SetupKey) => (table(), db().prepare('SELECT key, sig, at, tried, run FROM agent_setups WHERE key = ?').get(key) as Row | undefined)
const rows = () => new Map(SETUPS.flatMap(({ key }) => ((r: Row | undefined) => (r ? [[r.key, r] as const] : []))(row(key))))

const due = (r: Row | undefined, sig: string) => !r || now() - r.tried >= (r.sig === sig && r.at === r.tried ? AGAIN : RETRY) || (r.sig !== sig && r.at === r.tried)

/** What can come off the chart one at a time, by name, each with the setup that's left. Nothing but a signal: its conditions. */
function offOf(key: ChartKey, s: Strategy): LeftOff[] | undefined {
  const each = withoutEach(key).map(x => ({ words: x.name, signal: false, s: { ...s, own: readySetup(x.key, s.markets).read.strategy.own } }))
  return each.length ? each : undefined
}

/** Tries one and keeps what it did. One that couldn't be tried keeps what it did before, and is tried again in a while. */
async function tryIt(key: SetupKey, s: Strategy, sig: string): Promise<void> {
  let run: PastRun | null = null
  try {
    const markets = await pastMarketsOf(s)
    if (markets.length) {
      const o = { s, markets, to: Date.now(), ...pastSize(s) }
      run = pastDeps.run(o)
      // One from a chart that found nothing says which part of it was in the way.
      if (!run.trades && !run.open && chartBy(key)) run = { ...run, held: (await heldBack(o, offOf(key as ChartKey, s))) ?? undefined }
    }
  } catch (e) {
    console.error('setup', key, e instanceof Error ? e.message : e)
  }
  const t = now()
  if (run) db().prepare('INSERT INTO agent_setups (key, sig, at, tried, run) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET sig = excluded.sig, at = excluded.at, tried = excluded.tried, run = excluded.run').run(key, sig, t, t, JSON.stringify(thinOf(run)))
  else db().prepare('INSERT INTO agent_setups (key, sig, at, tried, run) VALUES (?, ?, 0, ?, NULL) ON CONFLICT(key) DO UPDATE SET tried = excluded.tried').run(key, sig, t)
}

/** Tries one that's due and keeps what it did. Which one, or null with nothing to do or no room for it. */
export async function setupsRound(): Promise<SetupKey | null> {
  const pairs = await setupPairs()
  if (!pairs.length) return null
  const kept = rows()
  for (const { key } of SETUPS) {
    const s = readySetup(key, pairs).read.strategy
    const sig = sigOf(s)
    const r = kept.get(key)
    if (!due(r, sig)) continue
    if (!mayCall('background', 4)) return null
    await tryIt(key, s, sig)
    return key
  }
  return null
}

/** One from a chart is let go of so long after it was last tried. */
const LET_GO = 2 * 86_400
let line: Promise<unknown> = Promise.resolve()
const trying = new Map<string, Promise<void>>()
/** The ones that wait for prices from further back, so asking again isn't asking for more. */
const waits = new Set<string>()

/**
 * One from someone's chart, for whoever looks at it: what it did, tried now unless somebody has within the hour, one at a
 * time. `may`: asked before there's any work. `reading`: it needs prices from further back, and they're on their way.
 * Null when there's no such pair, and 'later' without leave to try it.
 */
export async function setupNow(key: ChartKey, may: () => boolean): Promise<(SetupView & { reading?: true }) | 'later' | null> {
  const pairs = await pairsFor(key)
  if (!pairs.length) return null
  const s = readySetup(key, pairs).read.strategy
  const sig = sigOf(s)
  const view = (): SetupView => ((r: Row | undefined) => (r?.run && r.sig === sig ? { key, run: JSON.parse(r.run) as SetupRun, at: r.at } : { key, run: null, at: null }))(row(key))
  if (!due(row(key), sig)) return view()
  let on = trying.get(key)
  if (!on) {
    if (!waits.has(key) && !may()) return view().run ? view() : 'later'
    if (stillReading(s)) {
      if (waits.size > 500) waits.clear()
      waits.add(key)
      return { ...view(), reading: true }
    }
    waits.delete(key)
    on = line.then(() => withPriority('view', () => tryIt(key, s, sig))).finally(() => trying.delete(key))
    line = on.catch(() => {})
    trying.set(key, on)
    db().prepare(`DELETE FROM agent_setups WHERE tried < ? AND key GLOB '*-*'`).run(now() - LET_GO)
  }
  await on
  return view()
}

const began = Date.now()
/** The engine keeps them. Only where there's none, or it's late with all of them, does the web try them itself: one after another. */
const ENGINE_FIRST = process.env.NODE_ENV === 'production' ? 180_000 : 0
let going: Promise<void> | null = null
function startMissing() {
  if (going || Date.now() - began < ENGINE_FIRST) return
  going = (async () => {
    for (let i = 0; i < SETUPS.length && (await setupsRound()); i++) await new Promise(r => setImmediate(r))
  })()
    .catch(e => console.error('setups', e instanceof Error ? e.message : e))
    .finally(() => (going = null))
}

/** All of them, in their order, each with what it did: the same for everyone. */
export function setupsNow(): SetupView[] {
  const kept = rows()
  if (SETUPS.some(s => !kept.get(s.key)?.run)) startMissing()
  return SETUPS.map(({ key }) => {
    const r = kept.get(key)
    return { key, run: r?.run ? (JSON.parse(r.run) as SetupRun) : null, at: r?.run ? r.at : null }
  })
}
